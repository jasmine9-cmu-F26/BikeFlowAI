import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  Bike,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock3,
  Footprints,
  Info,
  LocateFixed,
  RefreshCw,
  Route as RouteIcon,
  Settings2,
  TriangleAlert,
  X,
} from "lucide-react";
import RideMap, { COLORS, RISK_HORIZON, type MapLayer } from "./Map";
import DockInsight, { destinationStation } from "./DockInsight";
import Onboarding, {
  markOnboardingSeen,
  shouldShowOnboarding,
} from "./Onboarding";
import {
  MethodNotice,
  WalkChoice,
  needsWiderWalk,
  nextWalk,
  widerIsBetter,
} from "./PlanNotices";
import { routeOnMap } from "./routeOnMap";
import RouteChoices from "./RouteChoices";
import TripDirections, { useTripDirections } from "./TripDirections";
import { errorText, noPlanText, warningText } from "./messages";
import { debounced } from "./autoReplan";
import {
  checkResult,
  revealAttempts,
  type Against,
  type Outcome,
} from "./reveal";
import { routeReasons, stopWarnings } from "./why";
import { replanChange } from "./replanChange";
import {
  arrivalTime,
  goWord,
  legNudge,
  routeChoices,
  skipNote,
  timeline,
  type Step,
} from "./tripSheet";
import {
  api,
  clock,
  historical,
  type Endpoint,
  type Health,
  type Method,
  type Mode,
  type Plan,
  type Request,
  type Route,
  type Snapshot,
  type Station,
} from "./api";

const HIST = "2021-07-20T08:06";
// Guided replay stories on real tune-split data (July 12-25, 2021). Chosen from
// tune-only labels for demonstration; final-test data is never used here.
type Story = {
  id: string;
  name: string;
  // One line on the first screen: what the rider runs into.
  blurb: string;
  when: string;
  origin: string;
  destination: string;
  walk: number;
  method: Method;
  layer: MapLayer;
};
const STORIES: Story[] = [
  {
    id: "dock-commute",
    name: "The dock fills up",
    blurb: "Chinatown to Michigan Ave: open docks now. Will they last?",
    // Times end in 6: replay decisions snap to :x6, and RL only runs on the grid.
    // From 8:06 Michigan & Lake is full at every check from 8:16 to 8:36, so the
    // outcome does not hinge on how fast the rider actually rides.
    when: "2021-07-13T08:06",
    origin: "chicago:42",
    destination: "chicago:52",
    walk: 5,
    method: "B3",
    layer: "dock",
  },
  {
    id: "evening-oldtown",
    name: "Full at the evening rush",
    blurb: "Into Old Town after work: two docks now. Will they last?",
    when: "2021-07-22T17:46",
    origin: "chicago:21",
    destination: "chicago:23",
    walk: 10,
    method: "B3",
    layer: "dock",
  },
  {
    id: "walk-more",
    name: "No bikes at your corner",
    blurb: "Evening rush: the nearest bikes are a short walk away",
    when: "2021-07-21T17:36",
    origin: "chicago:28",
    destination: "chicago:31",
    // At a 5-min limit no method finds a bike here; bikes only return after 30 min.
    walk: 10,
    method: "B3",
    layer: "bike",
  },
  {
    id: "weekday",
    name: "An ordinary weekday",
    blurb: "Pilsen to the West Loop, when nothing goes wrong",
    when: "2021-07-20T08:06",
    origin: "chicago:14",
    destination: "chicago:21",
    walk: 10,
    method: "B3",
    layer: "bike",
  },
];
// Never show a probability as a certainty.
const pct = (p: number | null) =>
  p === null ? "Unavailable" : Math.min(Math.round(p * 100), 99) + "%";
// Planning methods in rider words; the B/RL codes stay under "Plan details".
const methods: Record<Method, string> = {
  B3: "Our forecast (default)",
  RL: "AI policy (RL)",
  B2: "Usual patterns",
  B1: "Current counts only",
};
const replayDate = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Chicago",
});
// Legs show a small icon left of the rail, where stations show their time;
// the rail itself stays unbroken and only stations sit on it.
const LEG_ICON: Partial<Record<Step["kind"], typeof Bike>> = {
  wait: Clock3,
  walk: Footprints,
  ride: Bike,
};

// A transit-style rail: CSS draws the line (solid on the bike, dotted on foot)
// and the circle / square at the two stations, matching the map's pin shapes.
function Timeline({ route }: { route: Route }) {
  const list = useRef<HTMLOListElement>(null);
  // Nudge each leg label toward the middle of its rail segment. It depends on
  // how tall the station blocks render (names wrap), so it is measured after
  // layout and again whenever the card changes width.
  useLayoutEffect(() => {
    const ol = list.current;
    if (!ol) return;
    const mid = (el: Element | null | undefined) => {
      const b = el?.getBoundingClientRect();
      return b ? b.top + b.height / 2 : 0;
    };
    const place = () => {
      const legs = [...ol.querySelectorAll<HTMLElement>(".leg")];
      for (const li of legs) li.style.setProperty("--nudge", "0px");
      for (const li of legs) {
        const top = mid(li.previousElementSibling?.querySelector(".step-mark"));
        const bottom = mid(li.nextElementSibling?.querySelector(".step-mark"));
        if (!top || !bottom) continue;
        const label = mid(li.querySelector("strong"));
        li.style.setProperty("--nudge", `${legNudge(top, label, bottom)}px`);
      }
    };
    place();
    const seen = new ResizeObserver(place);
    seen.observe(ol);
    return () => seen.disconnect();
  }, [route]);
  return (
    <ol className="timeline" ref={list}>
      {timeline(route).map((s, i) => {
        const Icon = LEG_ICON[s.kind];
        return (
          <li
            key={i}
            className={`step step-${s.kind}${Icon ? " leg" : ""}${s.low ? " low" : ""}`}
          >
            {Icon ? (
              <span className="step-icon" aria-hidden>
                <Icon size={15} strokeWidth={1.8} />
              </span>
            ) : (
              <time>{s.time ? clock(s.time) : ""}</time>
            )}
            <span className="step-mark" aria-hidden />
            <div>
              <strong>{s.title}</strong>
              {s.detail && <small>{s.detail}</small>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>("fixture");
  const [method, setMethod] = useState<Method>("B3");
  const [origin, setOrigin] = useState<Endpoint>("chicago:14");
  const [destination, setDestination] = useState<Endpoint>("chicago:21");
  const [when, setWhen] = useState(HIST);
  const [offset, setOffset] = useState(0);
  const [preference, setPreference] = useState<"balanced" | "least_walk">(
    "balanced",
  );
  const [walk, setWalk] = useState(5);
  // Fixture-only failure scenarios (stale data, missing model) stay for tests.
  const [scenario] = useState("normal");
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [registry, setRegistry] = useState<Station[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMap, setLoadingMap] = useState(false);
  const [selected, setSelected] = useState<Station | null>(null);
  const [selecting, setSelecting] = useState<"origin" | "destination" | null>(
    null,
  );
  const [settings, setSettings] = useState(false);
  // Desktop floats the trip column over the map; map fits keep clear of it.
  const [wide, setWide] = useState(
    () => window.matchMedia("(min-width: 901px)").matches,
  );
  const [phone, setPhone] = useState(
    () => window.matchMedia("(max-width: 580px)").matches,
  );
  useEffect(() => {
    const desktopQuery = window.matchMedia("(min-width: 901px)");
    const phoneQuery = window.matchMedia("(max-width: 580px)");
    const onDesktopChange = () => setWide(desktopQuery.matches);
    const onPhoneChange = () => setPhone(phoneQuery.matches);
    desktopQuery.addEventListener("change", onDesktopChange);
    phoneQuery.addEventListener("change", onPhoneChange);
    return () => {
      desktopQuery.removeEventListener("change", onDesktopChange);
      phoneQuery.removeEventListener("change", onPhoneChange);
    };
  }, []);
  const [previewEndpoints, setPreviewEndpoints] = useState(false);
  const [shownRoute, setShownRoute] = useState<Route | null>(null);
  const [selectedAlternativeIndex, setSelectedAlternativeIndex] = useState<
    number | null
  >(null);
  const editingOnMap = phone && (previewEndpoints || selecting !== null);
  const mapRoute = editingOnMap ? null : routeOnMap(plan, shownRoute);
  const {
    state: directions,
    open: openDirections,
    close: closeDirections,
  } = useTripDirections();
  // Station details close like a map app's place panel: Esc or a click on the map.
  useEffect(() => {
    if (!selected && !settings) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setSelected(null);
      setSettings(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, settings]);
  const [reload, setReload] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  // What the last "attempt failed" replan changed; cleared with `failed`.
  const [change, setChange] = useState<ReturnType<typeof replanChange> | null>(
    null,
  );
  // Endpoints of the plan on screen; the form may already hold new ones while
  // that plan is being replaced.
  const [routeOrigin, setRouteOrigin] = useState<Endpoint>(origin);
  const [routeDestination, setRouteDestination] =
    useState<Endpoint>(destination);
  const [revealResult, setRevealResult] = useState<{
    route: Route;
    b1Route: Route | null;
    compared: boolean;
    // What the route was checked against; `b1Route`/`b1` hold that route.
    against: Against;
    ours: Outcome[];
    b1: Outcome[];
    warning: string;
  } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState("");
  const revealRequestRef = useRef<AbortController | null>(null);
  const [layer, setLayer] = useState<MapLayer>("bike");
  const [story, setStory] = useState("");
  const [guide, setGuide] = useState(false);
  useEffect(() => setGuide(shouldShowOnboarding()), []);
  const closeGuide = () => {
    setGuide(false);
    markOnboardingSeen();
  };
  const [pendingRun, setPendingRun] = useState(false);
  const [wider, setWider] = useState<{ walk: number; plan: Plan } | null>(null);
  const [baseline, setBaseline] = useState<Plan | null>(null);
  const [comparing, setComparing] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const [didPlan, setDidPlan] = useState(false);
  const initialModeSelected = useRef(false);
  useEffect(() => {
    api<Health>("/health")
      .then((status) => {
        setHealth(status);
        if (!initialModeSelected.current) {
          initialModeSelected.current = true;
          if (status.status === "ready" && status.replay_data_ready) {
            setMode("replay");
            setWhen(
              (status.default_replay_time || "2021-07-20T08:06").slice(0, 16),
            );
          }
        }
      })
      .catch(() => {});
    api<{ stations: Station[] }>("/registry")
      .then((d) => setRegistry(d.stations))
      .catch(() => {});
  }, [reload]);
  useEffect(() => {
    const ctrl = new AbortController();
    setLoadingMap(true);
    setError("");
    setSnap(null);
    setSelected(null);
    const query = new URLSearchParams({ mode, scenario });
    if (mode !== "live") query.set("historical_timestamp", historical(when));
    api<Snapshot>("/stations?" + query, undefined, ctrl.signal)
      .then(setSnap)
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingMap(false);
      });
    return () => ctrl.abort();
  }, [mode, when, scenario, reload]);
  // Latest submit for the debounced auto replan, so it reads the newest inputs.
  const submitRef = useRef<() => void>(() => {});
  const auto = useMemo(() => debounced(() => submitRef.current()), []);
  useEffect(() => () => auto.cancel(), [auto]);
  useEffect(() => {
    // Facts about the old plan stop being true as soon as the trip changes.
    resetReveal();
    closeDirections();
    setBaseline(null);
    setWider(null);
    requestRef.current?.abort();
    // With a plan on screen, replan in place: the old result stays until the
    // new one arrives. A date being typed is skipped until it is complete.
    if (didPlan) {
      if (mode === "live" || when) auto.schedule();
      return;
    }
    requestRef.current?.abort();
    setLoading(false);
    setPlan(null);
    setShownRoute(null);
    setSelectedAlternativeIndex(null);
    setFailed([]);
    setChange(null);
    setRouteOrigin(origin);
    setRouteDestination(destination);
  }, [
    mode,
    when,
    offset,
    preference,
    walk,
    method,
    origin,
    destination,
    scenario,
    reload,
  ]);
  useEffect(
    () => () => {
      requestRef.current?.abort();
      revealRequestRef.current?.abort();
    },
    [],
  );
  // Plan once new inputs (a story, a longer walk) are applied, after the reset effect above.
  useEffect(() => {
    if (!pendingRun) return;
    setPendingRun(false);
    submit();
  }, [pendingRun]);
  function applyStory(id: string) {
    setStory(id);
    setSettings(false);
    const s = STORIES.find((x) => x.id === id);
    if (!s) return;
    initialModeSelected.current = true;
    setMode("replay");
    setWhen(s.when);
    setOffset(0);
    setPreference("balanced");
    setOrigin(s.origin);
    setDestination(s.destination);
    setWalk(s.walk);
    setMethod(s.method);
    setLayer(s.layer);
    setPendingRun(true);
  }
  // Back to the first screen and its stories. The trip fields stay filled in;
  // the plan and everything said about it goes.
  function startOver() {
    auto.cancel();
    requestRef.current?.abort();
    const replanned = failed.length > 0;
    setDidPlan(false);
    setLoading(false);
    setError("");
    setPlan(null);
    showRoute(null);
    setFailed([]);
    setChange(null);
    setBaseline(null);
    setWider(null);
    setRouteOrigin(origin);
    setRouteDestination(destination);
    // A replan moved the map to the failed attempt's time; load the chosen time again.
    if (replanned) setReload((n) => n + 1);
  }
  async function compareBaseline() {
    if (!plan) return;
    setComparing(true);
    try {
      // Same request, current-count ranking only; the plan's decision clock is reused.
      setBaseline(await api<Plan>("/plan", { ...body(), method: "B1" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setComparing(false);
    }
  }
  const stationName = (id: string) =>
    stations.find((s) => s.id === id)?.name ?? id;
  const stations = snap?.stations.length ? snap.stations : registry;
  // The check's answer: one verdict on the route on screen, the other as a note.
  const revealed = revealResult?.route === shownRoute ? revealResult : null;
  const check = revealed ? checkResult(revealed, stationName, walk) : null;
  const visibleError = error || revealError;
  const body = (): Request => {
    const now = mode === "live" ? new Date() : new Date(historical(when));
    return {
      origin,
      destination,
      mode,
      method,
      scenario,
      walk_limit_minutes: walk,
      preference,
      departure_time: new Date(
        now.getTime() + Math.max(0, offset) * 60000,
      ).toISOString(),
      ...(mode === "live" ? {} : { historical_timestamp: historical(when) }),
    };
  };
  async function submit() {
    auto.cancel();
    requestRef.current?.abort();
    const ctrl = new AbortController();
    requestRef.current = ctrl;
    setLoading(true);
    setError("");
    setDidPlan(true);
    setFailed([]);
    setChange(null);
    resetReveal();
    closeDirections();
    setBaseline(null);
    setWider(null);
    try {
      const request = body();
      const p = await api<Plan>("/plan", request, ctrl.signal);
      // The map's endpoints switch together with the route they belong to.
      setRouteOrigin(origin);
      setRouteDestination(destination);
      setPlan(p);
      showRoute(p.primary);
      // Check successive limits; a failed 10-minute search must not hide a 15-minute route.
      if (needsWiderWalk(p)) {
        for (let w = nextWalk(walk); w !== null; w = nextWalk(w)) {
          const wp = await api<Plan>(
            "/plan",
            { ...request, walk_limit_minutes: w },
            ctrl.signal,
          ).catch(() => null);
          if (!wp || ctrl.signal.aborted) break;
          if (widerIsBetter(p, wp)) {
            setWider({ walk: w, plan: wp });
            break;
          }
        }
      }
    } catch (e) {
      if (!ctrl.signal.aborted) {
        setError((e as Error).message);
        setPlan(null);
        showRoute(null);
      }
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }
  submitRef.current = submit;
  async function replan(phase: "pickup" | "return") {
    if (!shownRoute) return;
    const station = phase === "pickup" ? shownRoute.pickup : shownRoute.dropoff;
    if (!station) return;
    const failedIds = [...failed, station.id];
    // Explicit hypothetical failure clock. A future snapshot is read only after the
    // user confirms the attempt failed, never while producing the initial plan.
    const nextClock = new Date(station.estimated_arrival_time);
    const ctrl = new AbortController();
    requestRef.current?.abort();
    requestRef.current = ctrl;
    setLoading(true);
    setError("");
    closeDirections();
    const request = {
      ...body(),
      origin: station.id,
      ...(mode === "live"
        ? { departure_time: new Date().toISOString() }
        : {
            departure_time: nextClock.toISOString(),
            historical_timestamp: nextClock.toISOString(),
          }),
      failed_station_ids: failedIds,
      phase,
    };
    try {
      const p = await api<Plan>("/replan", request, ctrl.signal);
      setChange(replanChange(shownRoute, phase, p));
      setPlan(p);
      showRoute(p.primary);
      setRouteOrigin(station.id);
      setFailed(failedIds);
      const params = new URLSearchParams({
        mode,
        scenario,
        historical_timestamp: request.departure_time,
      });
      api<Snapshot>("/stations?" + params, undefined, ctrl.signal)
        .then(setSnap)
        .catch(() => {});
    } catch (e) {
      if (!ctrl.signal.aborted) setError((e as Error).message);
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }
  function resetReveal() {
    revealRequestRef.current?.abort();
    revealRequestRef.current = null;
    setRevealResult(null);
    setRevealError("");
    setRevealing(false);
  }
  function showRoute(
    route: Route | null,
    alternativeIndex: number | null = null,
  ) {
    resetReveal();
    closeDirections();
    setPreviewEndpoints(false);
    setShownRoute(route);
    setSelectedAlternativeIndex(alternativeIndex);
  }
  // One click: our trip and the current-count baseline (B1) checked together
  // against what the 2021 data recorded at each arrival.
  async function reveal() {
    if (!plan || !shownRoute) return;
    const route = shownRoute;
    revealRequestRef.current?.abort();
    const ctrl = new AbortController();
    revealRequestRef.current = ctrl;
    setRevealing(true);
    setRevealError("");
    setError("");
    try {
      // A picked alternative is checked against the recommended route: that is
      // the choice the rider just made. Otherwise against the counts-only app.
      const against: Against = route === plan.primary ? "b1" : "recommended";
      let b1Plan = baseline;
      if (against === "b1" && !b1Plan && plan.requested_method !== "B1") {
        b1Plan = await api<Plan>(
          "/plan",
          { ...body(), method: "B1" },
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return;
        setBaseline(b1Plan);
      }
      const b1Route =
        against === "recommended"
          ? plan.primary
          : plan.requested_method === "B1"
            ? null
            : (b1Plan?.primary ?? null);
      const batches = revealAttempts(route, b1Route);
      const fetchOutcomes = (attempts: typeof batches.ours) =>
        attempts.length
          ? api<{ outcomes: Outcome[]; warning: string }>(
              "/replay/reveal",
              { historical_timestamp: plan.decision_time, attempts },
              ctrl.signal,
            )
          : Promise.resolve({ outcomes: [], warning: "" });
      const [ours, b1] = await Promise.all([
        fetchOutcomes(batches.ours),
        fetchOutcomes(batches.b1),
      ]);
      if (ctrl.signal.aborted) return;
      setRevealResult({
        route,
        b1Route,
        compared: against === "recommended" || plan.requested_method !== "B1",
        against,
        warning: ours.warning,
        ours: ours.outcomes,
        b1: b1.outcomes,
      });
    } catch (e) {
      if (!ctrl.signal.aborted) setRevealError((e as Error).message);
    } finally {
      if (!ctrl.signal.aborted) {
        revealRequestRef.current = null;
        setRevealing(false);
      }
    }
  }
  function showEndpointMap() {
    if (phone) setPreviewEndpoints(true);
  }
  function chooseEndpoint(field: "origin" | "destination", value: Endpoint) {
    if (field === "origin") setOrigin(value);
    else setDestination(value);
    setSelecting(null);
    showEndpointMap();
  }
  function endpointInput(field: "origin" | "destination", value: Endpoint) {
    return (
      <div className="endpoint-field">
        <label htmlFor={field}>{field === "origin" ? "From" : "To"}</label>
        <div className="endpoint-control">
          <span
            className={"endpoint-dot " + (field === "destination" ? "end" : "")}
          />
          <select
            id={field}
            value={typeof value === "string" ? value : "custom"}
            onChange={(e) => chooseEndpoint(field, e.target.value)}
          >
            {typeof value !== "string" && (
              <option value="custom">
                Map location · {value.lat.toFixed(3)}, {value.lon.toFixed(3)}
              </option>
            )}
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={selecting === field ? "icon-btn active" : "icon-btn"}
            aria-label={`Choose ${field} on map`}
            title="Choose on map"
            onClick={() => setSelecting(selecting === field ? null : field)}
          >
            <LocateFixed size={16} />
          </button>
        </div>
      </div>
    );
  }
  // Why the plan skipped a station the rider named, said on that station's map
  // tag. A plan option that stops there gives the arrival time to check.
  const routeStops = plan ? [plan.primary, ...plan.backups] : [];
  const originStation =
    typeof routeOrigin === "string"
      ? stations.find((s) => s.id === routeOrigin)
      : undefined;
  const destStation =
    typeof routeDestination === "string"
      ? destinationStation(routeDestination, stations)
      : undefined;
  const startStop =
    routeStops.find((r) => r?.pickup?.id === originStation?.id)?.pickup ??
    mapRoute?.pickup;
  const endStop =
    routeStops.find((r) => r?.dropoff.id === destStation?.id)?.dropoff ??
    mapRoute?.dropoff;
  const notes = mapRoute
    ? {
        start:
          (mapRoute.pickup &&
            startStop &&
            skipNote(
              "start",
              originStation,
              mapRoute.pickup.id,
              startStop.horizon_minutes,
              clock(startStop.estimated_arrival_time),
            )) ||
          undefined,
        end:
          (endStop &&
            skipNote(
              "end",
              destStation,
              mapRoute.dropoff.id,
              endStop.horizon_minutes,
              clock(endStop.estimated_arrival_time),
            )) ||
          undefined,
      }
    : undefined;
  // The header names the data in two parts: a small tag, then the moment.
  const modeTag =
    mode === "live" ? "Live" : mode === "fixture" ? "Example" : "Replay";
  const modeTime =
    mode === "live"
      ? "Now in Chicago"
      : mode === "replay" && when
        ? replayDate.format(new Date(historical(when)))
        : "Sample data";
  const allRoutes = plan
    ? [plan.primary, ...plan.backups].filter((r): r is Route => !!r)
    : [];
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="BikeFlow home">
          BikeFlow<span className="ai-tag">AI</span>
        </a>
        <nav>
          <button className="nav-link" onClick={() => setGuide(true)}>
            <CircleHelp size={14} /> How it works
          </button>
          <a
            href="https://github.com/jasmine9-cmu-F26/BikeFlowAI"
            target="_blank"
            rel="noreferrer"
          >
            About
          </a>
        </nav>
        <div className="topbar-right">
          <div className="session" role="group" aria-label="Demo data">
            <button
              className="clock-chip"
              onClick={() => setSettings((s) => !s)}
              title="Change the replay time"
            >
              <span className={`mode-tag mode-${mode}`}>{modeTag}</span>
              {modeTime}
            </button>
            <button
              className="settings-btn"
              aria-expanded={settings}
              aria-controls="demo-settings"
              aria-label="Demo settings"
              title="Demo settings"
              onClick={() => setSettings((s) => !s)}
            >
              <Settings2 size={16} />
            </button>
          </div>
        </div>
        {settings && (
          <section
            id="demo-settings"
            className="settings-pop"
            aria-label="Demo settings"
          >
            <div className="settings-head">
              <strong>Demo settings</strong>
              <button
                className="icon-btn"
                aria-label="Close demo settings"
                onClick={() => setSettings(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="field-label">
              Data
              <div className="mode-switch" role="group" aria-label="Data">
                {(["replay", "live"] as Mode[]).map((m) => (
                  <button
                    key={m}
                    className={mode === m ? "selected" : ""}
                    aria-pressed={mode === m}
                    onClick={() => {
                      initialModeSelected.current = true;
                      setMode(m);
                    }}
                  >
                    {m === "live" ? "Live now" : "Summer 2021 replay"}
                  </button>
                ))}
              </div>
            </div>
            {mode === "replay" && health?.replay_data_ready && (
              <label className="field-label">
                Story
                <select
                  value={story}
                  onChange={(e) => applyStory(e.target.value)}
                >
                  <option value="">Choose a real moment…</option>
                  {STORIES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {mode !== "live" && (
              <label className="field-label">
                Replay time <span>Chicago</span>
                <input
                  type="datetime-local"
                  value={when}
                  min={
                    mode === "replay" &&
                    health?.data_source === "bundled_m3_tune"
                      ? "2021-07-12T01:00"
                      : "2021-05-03T00:00"
                  }
                  max="2021-07-25T23:59"
                  required
                  onChange={(e) => setWhen(e.target.value)}
                />
              </label>
            )}
            <label className="field-label">
              Planning method
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as Method)}
              >
                {Object.entries(methods).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <p className="settings-note">
              {mode === "live"
                ? "Live counts from Divvy, with a model trained on 2021 data."
                : "Real station counts from 2021, replayed minute by minute."}
            </p>
          </section>
        )}
      </header>
      <main className="workspace">
        <section className="map-panel" aria-label="Chicago station map">
          <RideMap
            layer={layer}
            ageLimit={mode === "live" ? 300 : 900}
            walkLimit={walk}
            stations={snap?.stations || []}
            endpointStations={phone ? registry : undefined}
            route={mapRoute}
            directions={
              mapRoute && directions?.status === "ready"
                ? directions.legs
                : undefined
            }
            frame={!editingOnMap && allRoutes.length ? allRoutes : undefined}
            origin={mapRoute ? routeOrigin : origin}
            destination={mapRoute ? routeDestination : destination}
            focusEndpoints={phone && !mapRoute}
            animateEndpointChange={phone && previewEndpoints}
            selecting={selecting}
            onPick={(p) => {
              if (selecting) chooseEndpoint(selecting, p);
            }}
            onStation={setSelected}
            selectedStation={selected}
            stationDetails={
              selected && (
                <div className="station-card">
                  <div className="station-card-title">
                    <h3>{selected.name}</h3>
                    <button
                      className="icon-btn"
                      aria-label="Close station details"
                      onClick={() => setSelected(null)}
                    >
                      <X size={16} />
                    </button>
                  </div>
                  <div className="counts">
                    <span>
                      <b>{selected.bikes}</b> bikes
                    </span>
                    <span>
                      <b>{selected.docks}</b> open docks
                    </span>
                  </div>
                  <table>
                    <thead>
                      <tr>
                        <th>In</th>
                        <th>Bike there</th>
                        <th>Room to dock</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[10, 20, 30, 40, 50, 60].map((h) => (
                        <tr key={h}>
                          <td>{h} min</td>
                          <td>{pct(selected.forecast[h]?.p_bike ?? null)}</td>
                          <td>{pct(selected.forecast[h]?.p_dock ?? null)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <small>
                    Chance of at least one bike or open dock at each future
                    time.
                  </small>
                  <div className="station-actions">
                    <button
                      onClick={() => {
                        chooseEndpoint("origin", selected.id);
                        setSelected(null);
                      }}
                    >
                      Use as start
                    </button>
                    <button
                      onClick={() => {
                        chooseEndpoint("destination", selected.id);
                        setSelected(null);
                      }}
                    >
                      Use as destination
                    </button>
                  </div>
                </div>
              )
            }
            onBackground={() => setSelected(null)}
            outcomes={editingOnMap ? undefined : (revealed ?? undefined)}
            notes={notes}
            warnings={
              mapRoute && plan
                ? Object.fromEntries(
                    stopWarnings(mapRoute, plan.primary).map((w) => [
                      w.end,
                      w.short,
                    ]),
                  )
                : undefined
            }
            inset={wide ? 404 : 0}
          />
          <div className="map-top">
            {/* With a trip shown, each end is already colored for what it needs. */}
            {!mapRoute && (
              <div className="layer-switch" role="group" aria-label="Map view">
                <button
                  className={layer === "bike" ? "selected" : ""}
                  aria-pressed={layer === "bike"}
                  onClick={() => setLayer("bike")}
                >
                  Find a bike
                </button>
                <button
                  className={layer === "dock" ? "selected" : ""}
                  aria-pressed={layer === "dock"}
                  onClick={() => setLayer("dock")}
                >
                  Find a dock
                </button>
              </div>
            )}
            <button
              className="map-refresh"
              aria-label="Refresh station data"
              title="Refresh station data"
              onClick={() => {
                setReload((r) => r + 1);
              }}
            >
              <RefreshCw size={15} className={loadingMap ? "spin" : ""} />
            </button>
          </div>
          {selecting && (
            <div className="select-toast">
              Click the map to set your {selecting}
              <button
                className="icon-btn"
                onClick={() => setSelecting(null)}
                aria-label="Cancel map selection"
              >
                <X size={16} />
              </button>
            </div>
          )}
        </section>
        <div
          className="trip-column"
          role={phone ? "region" : undefined}
          aria-label={phone ? "Trip planner" : undefined}
          tabIndex={phone ? 0 : undefined}
        >
          {!didPlan && <h1 className="trip-heading">Where are you riding?</h1>}
          <section className="search-card" aria-label="Your trip">
            {didPlan && (
              <button
                type="button"
                className="text-link start-over"
                onClick={startOver}
              >
                <ChevronLeft size={14} /> Start over
              </button>
            )}
            {!didPlan && (
              <p className="search-intro">
                We check what will be there when you arrive, not just what is
                there now.
              </p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <div className="endpoints">
                {endpointInput("origin", origin)}
                <button
                  className="swap"
                  type="button"
                  aria-label="Swap origin and destination"
                  onClick={() => {
                    setOrigin(destination);
                    setDestination(origin);
                    showEndpointMap();
                  }}
                >
                  <ArrowUpDown size={14} />
                </button>
                {endpointInput("destination", destination)}
              </div>
              <div className="trip-options">
                <select
                  className="chip-select"
                  aria-label="When to leave"
                  value={offset}
                  onChange={(e) => setOffset(+e.target.value)}
                >
                  <option value={0}>Leave now</option>
                  <option value={10}>Leave in 10 min</option>
                  <option value={20}>Leave in 20 min</option>
                  {mode !== "live" && (
                    <option value={-1}>Choose replay date & time…</option>
                  )}
                </select>
                <select
                  className="chip-select"
                  aria-label="Route preference"
                  value={preference}
                  onChange={(e) =>
                    setPreference(e.target.value as "balanced" | "least_walk")
                  }
                >
                  <option value="balanced">Recommended</option>
                  <option value="least_walk">Least walking</option>
                </select>
                <WalkChoice
                  walk={walk}
                  current={plan}
                  wider={loading || failed.length ? null : wider}
                  onChange={setWalk}
                />
              </div>
              {offset === -1 && mode !== "live" && (
                <div className="departure-field">
                  <label className="field-label" htmlFor="departure-time">
                    Departure time <span>Chicago time</span>
                  </label>
                  <input
                    id="departure-time"
                    aria-describedby="departure-hint"
                    type="datetime-local"
                    required
                    value={when}
                    min={
                      mode === "replay"
                        ? health?.replay_window?.start.slice(0, 16)
                        : "2021-05-03T00:00"
                    }
                    max={mode === "replay" ? "2021-07-25T23:59" : undefined}
                    onChange={(e) => setWhen(e.target.value)}
                  />
                  <p className="departure-hint" id="departure-hint">
                    Choose a time within the historical replay dates.
                  </p>
                </div>
              )}
              <p className="walk-explanation">
                Walking limit is per end. Times are approximate.
              </p>
              {!didPlan && (
                <button
                  className="primary-btn"
                  disabled={loading || loadingMap || !stations.length}
                  type="submit"
                >
                  {loading ? "Finding your way…" : "Find my ride"}
                </button>
              )}
            </form>
            {!didPlan && mode === "replay" && health?.replay_data_ready && (
              <div className="story-list">
                <span className="eyebrow">
                  Or try a real moment from summer 2021
                </span>
                {STORIES.map((s) => (
                  <button key={s.id} onClick={() => applyStory(s.id)}>
                    <span>
                      <strong>{s.name}</strong>
                      <small>{s.blurb}</small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
            )}
          </section>
          {visibleError && (
            <div className="error-box" role="alert">
              <TriangleAlert size={18} />
              <div>
                <strong>Let’s adjust that</strong>
                <p>{errorText(visibleError)}</p>
              </div>
            </div>
          )}
          {health && health.status !== "ready" && (
            <div className="error-box" role="status">
              <Info size={18} />
              <div>
                <strong>Forecasts are offline</strong>
                <p>Station counts still show; plans use current counts only.</p>
              </div>
            </div>
          )}
          {loading && !plan && (
            <section className="route-card loading-state" role="status">
              <RefreshCw size={18} className="spin" /> Finding your way…
            </section>
          )}
          {plan && (
            <section
              className={loading ? "route-card stale" : "route-card"}
              aria-label="Your ride"
              aria-busy={loading}
              aria-live="polite"
            >
              {change && (
                <div className="replan-notice" role="status">
                  <strong>{change.headline}</strong>
                  {change.rows.length > 0 && (
                    <ul>
                      {change.rows.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {plan.status === "no_plan" || !shownRoute ? (
                <div className="no-plan">
                  <h2 className="route-headline">
                    {noPlanText(plan.no_plan_reason, walk).title}
                  </h2>
                  <p>{noPlanText(plan.no_plan_reason, walk).hint}</p>
                </div>
              ) : (
                <>
                  <RouteChoices
                    choices={routeChoices(plan.primary, plan.backups, walk)}
                    selected={selectedAlternativeIndex}
                    onPick={(i) => {
                      if (i === selectedAlternativeIndex) return;
                      showRoute(i === null ? plan.primary : plan.backups[i], i);
                    }}
                  />
                  {/* After a reported failure, the replan notice says why instead.
                      A warning only on a route weaker than the recommended one;
                      a station the route avoids is a calm reason, not a warning. */}
                  {!failed.length &&
                    stopWarnings(shownRoute, plan.primary).map((w) => (
                      <p key={w.title} className="route-reason warn">
                        <TriangleAlert size={13} />
                        <span>
                          <strong>{w.title}</strong> {w.detail}
                        </span>
                      </p>
                    ))}
                  {!failed.length &&
                    routeReasons(
                      shownRoute,
                      plan,
                      destinationStation(routeOrigin, snap?.stations || []),
                      destinationStation(
                        routeDestination,
                        snap?.stations || [],
                      ),
                    ).map((r) => (
                      <p key={r.title} className="route-reason">
                        <RouteIcon size={13} />
                        <span>
                          <strong>{r.title}</strong> {r.detail}
                        </span>
                      </p>
                    ))}
                  <h2 className="route-headline">
                    {Math.round(shownRoute.total_minutes)}
                    <span> min</span>
                  </h2>
                  <p className="route-arrive">
                    {offset !== 0 && shownRoute.pickup
                      ? `Leave at ${clock(new Date(new Date(shownRoute.pickup.estimated_arrival_time).getTime() - (shownRoute.pickup.walk_minutes + shownRoute.wait_minutes) * 60000).toISOString())}${shownRoute.wait_minutes > 0 ? ` · wait ${shownRoute.wait_minutes} min` : ""}`
                      : goWord(shownRoute)}
                    , arrive {clock(arrivalTime(shownRoute))}
                  </p>
                  <p>
                    Total walking:{" "}
                    {(
                      (shownRoute.pickup?.walk_minutes ?? 0) +
                      shownRoute.dropoff.walk_minutes
                    ).toFixed(1)}{" "}
                    min · limit {walk} min per end
                  </p>
                  <Timeline route={shownRoute} />
                  <TripDirections
                    state={directions}
                    route={shownRoute}
                    loadingPlan={loading}
                    onOpen={() =>
                      openDirections(routeOrigin, routeDestination, shownRoute)
                    }
                    onClose={closeDirections}
                  />
                  {mode === "replay" && !revealed && (
                    <div className="check-answer">
                      <button
                        className="secondary-btn"
                        onClick={reveal}
                        disabled={revealing}
                      >
                        {revealing
                          ? "Checking the 2021 records…"
                          : "Did it work? Check the 2021 records"}
                      </button>
                      <small>
                        Replays use real 2021 days, so we can check.
                      </small>
                    </div>
                  )}
                  {check && (
                    <div className="what-happened" role="status">
                      <div className={`verdict ${check.tone}`}>
                        {check.tone === "worked" ? (
                          <CircleCheck size={16} />
                        ) : check.tone === "failed" ? (
                          <CircleX size={16} />
                        ) : (
                          <CircleHelp size={16} />
                        )}
                        <div>
                          <strong>{check.title}</strong>
                          {check.detail && <p>{check.detail}</p>}
                          {check.compare && (
                            <p className="verdict-compare">{check.compare}</p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  <details className="fold">
                    <summary>Something went wrong at a station?</summary>
                    <p>Tell us what happened and we’ll plan from there.</p>
                    <div className="fold-actions">
                      {shownRoute.pickup && (
                        <button
                          disabled={loading}
                          onClick={() => replan("pickup")}
                        >
                          No bike at pickup <ChevronRight size={14} />
                        </button>
                      )}
                      <button
                        disabled={loading}
                        onClick={() => replan("return")}
                      >
                        No dock at return <ChevronRight size={14} />
                      </button>
                    </div>
                  </details>
                </>
              )}
              <details className="fold">
                <summary>Why this route?</summary>
                <MethodNotice plan={plan} walk={walk} />
                {shownRoute && (
                  <DockInsight
                    route={shownRoute}
                    plan={plan}
                    destination={routeDestination}
                    stations={snap?.stations || []}
                    baseline={baseline}
                    comparing={comparing}
                    onCompare={
                      plan.requested_method !== "B1" && !failed.length
                        ? compareBaseline
                        : null
                    }
                  />
                )}
                <div className="warnings">
                  {[...plan.warnings, ...(revealed ? [revealed.warning] : [])]
                    .map(warningText)
                    .filter(Boolean)
                    .map((w, i) => (
                      <div key={i}>
                        <Info size={13} />
                        <span>{w}</span>
                      </div>
                    ))}
                </div>
                <details className="diagnostics">
                  <summary>Technical details</summary>
                  <dl>
                    <dt>Method</dt>
                    <dd>
                      {methods[plan.requested_method]} ·{" "}
                      {plan.requested_method === plan.actual_method
                        ? plan.actual_method
                        : `${plan.requested_method} → ${plan.actual_method}`}
                    </dd>
                    <dt>Decision time</dt>
                    <dd>{clock(plan.decision_time)} Chicago</dd>
                    <dt>Model</dt>
                    <dd>{plan.model_version || "No model loaded"}</dd>
                    <dt>Station data</dt>
                    <dd>
                      {plan.data_age_seconds == null
                        ? "—"
                        : `${plan.data_age_seconds} s old`}
                    </dd>
                    <dt>Request</dt>
                    <dd>
                      {plan.request_id} · {plan.latency_ms} ms
                    </dd>
                  </dl>
                </details>
              </details>
            </section>
          )}
        </div>
      </main>
      {guide && (
        <Onboarding
          replayReady={Boolean(health?.replay_data_ready)}
          onClose={closeGuide}
          onStartStory={() => {
            closeGuide();
            applyStory("dock-commute");
          }}
        />
      )}
      <footer className="site-footer">
        {/* Markers are labelled on the map; the legend only explains colors. */}
        <div className="map-legend" aria-label="Map colors">
          <span>
            <i style={{ background: COLORS.ok }} />
            {mapRoute
              ? "Likely there when you arrive"
              : `${layer === "bike" ? "Bikes" : "Open docks"} likely in ${RISK_HORIZON} min`}
          </span>
          <span>
            <i style={{ background: COLORS.risk }} />
            {mapRoute
              ? "Might run out by then"
              : `Might run out in ${RISK_HORIZON} min`}
          </span>
          <span>
            <i style={{ background: COLORS.empty }} />
            {mapRoute
              ? "Empty or full now"
              : layer === "bike"
                ? "Empty now"
                : "Full now"}
          </span>
          {mapRoute && (
            <span>
              <i className="legend-off" />
              Beyond your {walk}-min walk
            </span>
          )}
        </div>
        <div className="footer-meta">
          <span>Estimates, never a reservation</span>
          <details className="data-sources">
            <summary>Data sources</summary>
            <div className="data-pop">
              <p>
                City of Chicago historical station data · Official Divvy trips
                and GBFS · OpenStreetMap contributors. Probabilities are
                estimates from summer 2021 models. Availability is not
                guaranteed.
              </p>
              <p>
                This site provides applications using data that has been
                modified for use from its original source,
                www.cityofchicago.org, the official website of the City of
                Chicago. The City of Chicago makes no claims as to the content,
                accuracy, timeliness, or completeness of any of the data
                provided at this site. The data provided at this site is subject
                to change at any time. It is understood that the data provided
                at this site is being used at one’s own risk.
              </p>
            </div>
          </details>
        </div>
      </footer>
    </div>
  );
}
