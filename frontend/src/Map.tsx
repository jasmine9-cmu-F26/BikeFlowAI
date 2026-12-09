import { useEffect, useMemo, type ReactNode } from "react";
import {
  MapContainer,
  CircleMarker,
  Marker,
  Polyline,
  Popup,
  useMap,
  useMapEvents,
} from "react-leaflet";
import { Browser, divIcon } from "leaflet";
import { labelSide, type LabelSide } from "./labelSide";
import type {
  FitBoundsOptions,
  LatLngBoundsExpression,
  Map as LeafletMap,
} from "leaflet";
import type { Endpoint, Route, Station, Point } from "./api";
import type { DirectionLeg } from "./TripDirections";
import { outcomeNote, type Against, type Outcome } from "./reveal";
export type MapLayer = "bike" | "dock";
import { RISK_HORIZON, RISK_THRESHOLD } from "./risk";
import BaseMap from "./BaseMap";
export { RISK_HORIZON, RISK_THRESHOLD };
export const COLORS = {
  ok: "#538b78",
  risk: "#d9b14e",
  // Red, not orange: orange marks the destination everywhere in the app.
  empty: "#c4513f",
  off: "#aaa",
  chosen: "#174e40",
  origin: "#174e40",
  destination: "#cb8253",
};
// Same walking model as backend/core.py `candidates`: straight line at 1.3 m/s.
export const WALK_SPEED = 1.3;
export function walkMinutes(a: Point, b: Point) {
  const r = Math.PI / 180,
    lat1 = a.lat * r,
    lat2 = b.lat * r;
  const v =
    Math.sin((lat2 - lat1) / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return (6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, v)))) / WALK_SPEED / 60;
}
// The forecaster publishes +10 … +60 min; an arrival in between reads the nearest.
function forecastAt(s: Station, horizon: number) {
  const f = s.forecast ?? {};
  if (f[horizon]) return f[horizon];
  const keys = Object.keys(f).map(Number);
  if (!keys.length) return undefined;
  const near = keys.reduce((x, y) =>
    Math.abs(y - horizon) < Math.abs(x - horizon) ? y : x,
  );
  return f[near];
}
export function stationRisk(
  s: Station,
  layer: MapLayer,
  ageLimit: number,
  horizon = RISK_HORIZON,
) {
  const usable = layer === "bike" ? s.pickup : s.return;
  if (!usable || s.data_age_seconds > ageLimit) return "off";
  if ((layer === "bike" ? s.bikes : s.docks) === 0) return "empty";
  const f = forecastAt(s, horizon);
  const p = f ? (layer === "bike" ? f.p_bike : f.p_dock) : null;
  return p !== null && p !== undefined && p < RISK_THRESHOLD ? "risk" : "ok";
}
// Recommended stations: a plain dot (pickup) or square (return), as in the
// form, with a text tag that says what to do there and what is there now.
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export function pinLabel(
  kind: "pickup" | "return",
  s: Station,
  atEnd: boolean,
  waitMinutes = 0,
) {
  if (kind === "return")
    return `Return${atEnd ? " at destination" : ""} · ${plural(s.docks, "dock")}`;
  // A plan that waits at an empty dock must not read like "pick up · 0 bikes".
  const wait = Math.round(waitMinutes);
  return wait > 0
    ? `Wait ${wait} min, then pick up${atEnd ? " at start" : ""} · ${plural(s.bikes, "bike")} now`
    : `Pick up${atEnd ? " at start" : ""} · ${plural(s.bikes, "bike")}`;
}
// The fill follows the legend like every other station (bikes at pickup, docks
// at return, at arrival time); shape, size and the tag mark it as the pick.
const pinIcon = (
  kind: "pickup" | "return",
  label: string,
  status: keyof typeof COLORS,
  outcome?: Outcome,
  extraClass = "",
  warn?: string,
  side: LabelSide = "right",
) =>
  divIcon({
    className: `trip-pin pin-${kind} status-${status}${extraClass}${warn ? " has-warn" : ""} label-${side}`,
    html:
      `<span class="pin-label">${label}` +
      (warn ? `<span class="pin-warn"> · ${warn}</span>` : "") +
      (outcome
        ? `<small class="pin-outcome outcome-${outcome.status}">${outcomeNote(outcome)}</small>`
        : "") +
      `</span>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });
// After a reveal: where the route it is compared with would have gone instead
// (the counts-only app, or the recommended route when the rider picked
// another), colored by what was really there.
const OUTCOME_STATUS = {
  available: "ok",
  unavailable: "empty",
  unobservable: "off",
} as const;
function BaselinePin({
  s,
  outcome,
  at,
  who,
  side,
}: {
  s: Station;
  outcome: Outcome;
  at?: "Start" | "Destination";
  who: Against;
  side: LabelSide;
}) {
  const icon = useMemo(() => {
    const name = who === "recommended" ? "recommended route's" : "counts-only app's";
    const label = at ? `${at} · ${name}` : name[0].toUpperCase() + name.slice(1);
    return pinIcon(
      outcome.phase,
      `${label} ${outcome.phase === "pickup" ? "bike" : "dock"}`,
      OUTCOME_STATUS[outcome.status],
      outcome,
      " b1-pin",
      undefined,
      side,
    );
  }, [s.id, outcome, at, who, side]);
  return (
    <Marker
      position={[s.lat, s.lon]}
      icon={icon}
      interactive={false}
      zIndexOffset={800}
    />
  );
}
// Your start / destination: a text tag. On a station the tag sits on that
// station's own dot, so it keeps showing its availability color; a free map
// point also gets a small hollow mark.
const endpointIcon = (
  kind: "start" | "end",
  onStation: boolean,
  note?: string,
  side: LabelSide = "right",
) =>
  divIcon({
    className: `trip-endpoint endpoint-${kind}${onStation ? " on-station" : ""}${note ? " has-note" : ""} label-${side}`,
    // The note is about a station the route stays away from: only it takes the
    // warning color, the name stays quiet.
    html: `<span class="pin-label endpoint-label">${kind === "start" ? "Start" : "Destination"}${note ? `<span class="endpoint-note"> · ${note}</span>` : ""}</span>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });
// Built once: react-leaflet calls setIcon whenever the icon object changes.
const ICONS = {
  start: endpointIcon("start", false),
  startOnStation: endpointIcon("start", true),
  end: endpointIcon("end", false),
  endOnStation: endpointIcon("end", true),
};
function EndpointMarker({
  kind,
  p,
  onStation,
  note,
  side,
}: {
  kind: "start" | "end";
  p: Point;
  onStation: boolean;
  note?: string;
  side: LabelSide;
}) {
  const icon = useMemo(() => {
    if (note || side !== "right") return endpointIcon(kind, onStation, note, side);
    if (kind === "start") return onStation ? ICONS.startOnStation : ICONS.start;
    return onStation ? ICONS.endOnStation : ICONS.end;
  }, [kind, onStation, note, side]);
  return (
    <Marker
      interactive={false}
      position={[p.lat, p.lon]}
      zIndexOffset={500}
      icon={icon}
    />
  );
}
const samePlace = (a: Point, b: Point) =>
  Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
function TripPin({
  kind,
  s,
  atEnd,
  waitMinutes,
  status,
  outcome,
  warn,
  side,
  onClick,
}: {
  kind: "pickup" | "return";
  s: Station;
  atEnd: boolean;
  waitMinutes?: number;
  status: keyof typeof COLORS;
  outcome?: Outcome;
  // Only on a route weaker than the recommended one.
  warn?: string;
  side: LabelSide;
  onClick: () => void;
}) {
  const label = pinLabel(kind, s, atEnd, waitMinutes);
  // After the check the pin says what really happened; the warning is moot.
  const shownWarn = outcome ? undefined : warn;
  const icon = useMemo(
    () => pinIcon(kind, label, status, outcome, "", shownWarn, side),
    [kind, label, status, outcome, shownWarn, side],
  );
  return (
    <Marker
      position={[s.lat, s.lon]}
      icon={icon}
      zIndexOffset={1000}
      bubblingMouseEvents={false}
      eventHandlers={{ click: onClick }}
    />
  );
}
// Every station of the given routes plus the trip's endpoints, once each.
export function tripBounds(routes: Route[], ends: (Point | undefined)[]) {
  const seen = new Map<string, [number, number]>();
  for (const p of [...routes.flatMap((r) => [r.pickup, r.dropoff]), ...ends])
    if (p) seen.set(`${p.lat},${p.lon}`, [p.lat, p.lon]);
  return [...seen.values()];
}
// What the view must show: the routes, the endpoints, and every station within
// walking reach of either end (the pickup end only when a route picks up), so
// no station the trip colors ends up off screen or under the legend.
export function framePoints(
  routes: Route[],
  [start, end]: (Point | undefined)[],
  stations: Station[],
  reach?: number,
) {
  const pickup = routes.some((r) => r.pickup);
  const near = (p: Point | undefined, s: Station) =>
    !!p && reach !== undefined && walkMinutes(p, s) <= reach;
  const nearby = stations.filter(
    (s) => (pickup && near(start, s)) || near(end, s),
  );
  return tripBounds(routes, [start, end, ...nearby]);
}
// A route can arrive during an endpoint flight. Wait until the camera settles
// to frame it. A new endpoint edit can replace the flight from its current view.
const pendingFit = new WeakMap<LeafletMap, { next?: () => void }>();
function fitAfterMove(map: LeafletMap) {
  const waiting = pendingFit.get(map);
  if (waiting) return waiting;
  const pending: { next?: () => void } = {};
  pendingFit.set(map, pending);
  map.once("moveend", () => {
    pendingFit.delete(map);
    pending.next?.();
  });
  return pending;
}

export function fitWhenIdle(
  map: LeafletMap,
  points: LatLngBoundsExpression,
  options: FitBoundsOptions,
  fly = false,
) {
  const animate = fly && Browser.any3d;
  const fit = () => {
    if (!animate) {
      map.fitBounds(points, options);
      return;
    }
    map.flyToBounds(points, { ...options, animate: true, duration: 0.65 });
    fitAfterMove(map).next = undefined;
  };
  // Leaflet ignores a new view during its own zoom transition. Wait for it
  // to finish, or defer a route fit until the current endpoint flight ends.
  const zooming = (map as unknown as { _animatingZoom?: boolean })._animatingZoom;
  if (zooming || (pendingFit.has(map) && !animate)) {
    fitAfterMove(map).next = fit;
  } else {
    fit();
  }
}
type Props = {
  layer?: MapLayer;
  ageLimit: number;
  // The walking limit the shown plan used; stations beyond it are greyed.
  walkLimit?: number;
  stations: Station[];
  endpointStations?: Pick<Station, "id" | "lat" | "lon">[];
  route: Route | null;
  directions?: DirectionLeg[];
  // Routes the view should frame; defaults to the shown route. Framing all of
  // a plan's options keeps the map still while one of them is previewed.
  frame?: Route[];
  origin: Endpoint;
  destination: Endpoint;
  focusEndpoints?: boolean;
  animateEndpointChange?: boolean;
  selecting: "origin" | "destination" | null;
  onPick: (p: Point) => void;
  onStation: (s: Station) => void;
  selectedStation?: Station | null;
  stationDetails?: ReactNode;
  // A click on the map itself (not a station, not while picking): closes details.
  onBackground?: () => void;
  // Revealed outcomes of the shown route, and of the B1 baseline's stops where
  // it chose differently.
  // `against` names that other route; the counts-only app unless given.
  outcomes?: { ours: Outcome[]; b1: Outcome[]; against?: Against };
  // Why a station the rider named was skipped, shown on its endpoint tag.
  notes?: { start?: string; end?: string };
  // Set only when the route on screen is weaker than the recommended one.
  warnings?: { pickup?: string; return?: string };
  // Width in px of a panel floating over the map's left edge; fits keep clear of it.
  inset?: number;
};

function locateEndpoint(
  value: Endpoint,
  stations: Props["stations"],
  fallback: Props["endpointStations"],
) {
  return typeof value === "string"
    ? stations.find((s) => s.id === value) ?? fallback?.find((s) => s.id === value)
    : value;
}

function Interaction({
  stations,
  endpointStations,
  route,
  origin,
  destination,
  focusEndpoints,
  animateEndpointChange,
  frame,
  directions,
  walkLimit,
  selecting,
  onPick,
  onBackground,
  inset = 0,
}: Props) {
  const map = useMap();
  useMapEvents({
    click: (e) => {
      if (selecting) onPick({ lat: e.latlng.lat, lon: e.latlng.lng });
      else onBackground?.();
    },
  });
  // Frame the current inputs while editing, or the trip once it is planned.
  // Key the fit on the points so changing alternatives can keep the same view.
  const ends = [origin, destination].map((v) =>
    locateEndpoint(v, stations, endpointStations),
  );
  const routes = frame?.length ? frame : route ? [route] : [];
  const frameEndpoints = focusEndpoints && ends.every(Boolean);
  const points =
    frameEndpoints
      ? tripBounds([], ends)
      : routes.length
        ? [
            ...framePoints(routes, ends, stations, walkLimit),
            ...(directions ?? []).flatMap((leg) => leg.shape),
          ]
        : [];
  const key = JSON.stringify(points);
  // A station refresh should not restart a flight to the same endpoints.
  const stationCount = frameEndpoints ? 0 : stations.length;
  useEffect(() => {
    if (!focusEndpoints) return;
    const { zoomSnap } = map.options;
    map.options.zoomSnap = 0.25;
    return () => {
      map.options.zoomSnap = zoomSnap;
    };
  }, [map, focusEndpoints]);
  useEffect(() => {
    const fly =
      frameEndpoints &&
      animateEndpointChange &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fit = (animate = false) => {
      if (points.length)
        fitWhenIdle(
          map,
          points as LatLngBoundsExpression,
          {
            paddingTopLeft: focusEndpoints ? [26, 64] : [inset + 60, 80],
            paddingBottomRight: focusEndpoints ? [90, 28] : [70, 50],
            maxZoom: focusEndpoints ? 18 : 15,
            animate: focusEndpoints ? false : undefined,
          },
          animate,
        );
      else if (stations.length)
        fitWhenIdle(
          map,
          stations.map((s) => [s.lat, s.lon]) as LatLngBoundsExpression,
          {
            paddingTopLeft: [inset + 35, 60],
            paddingBottomRight: [35, 35],
            maxZoom: 13,
          },
        );
    };
    fit(fly);
    if (!focusEndpoints) return;
    const refit = () => fit();
    map.on("resize", refit);
    return () => {
      map.off("resize", refit);
    };
  }, [key, stationCount, map, inset, focusEndpoints, animateEndpointChange, frameEndpoints]);
  return null;
}
export default function RideMap(props: Props) {
  const { stations, route, origin, destination, selecting, onStation } = props;
  const layer = props.layer ?? "bike";
  const a = locateEndpoint(origin, stations, props.endpointStations);
  const b = locateEndpoint(destination, stations, props.endpointStations);
  const click = (s: Station) => () => {
    if (selecting) props.onPick({ lat: s.lat, lon: s.lon });
    else onStation(s);
  };
  const pickupId = route?.pickup?.id,
    returnId = route?.dropoff.id;
  const pickupStation = stations.find((s) => s.id === pickupId),
    returnStation = stations.find((s) => s.id === returnId);
  const startAtPickup = !!(a && pickupStation && samePlace(a, pickupStation)),
    endAtReturn = !!(b && returnStation && samePlace(b, returnStation));
  const isStation = (p: Point) => stations.some((s) => samePlace(s, p));
  // Where B1 went instead. A stop it shares with ours is skipped (our pin
  // already says what was there); one on your start or destination takes over
  // that endpoint's tag so the two labels do not stack.
  const b1Shown = (props.outcomes?.b1 ?? []).flatMap((o) => {
    if (o.station_id === pickupId || o.station_id === returnId) return [];
    const s = stations.find((x) => x.id === o.station_id);
    return s ? [{ o, s }] : [];
  });
  const b1At = (p: Point) => b1Shown.some(({ s }) => samePlace(s, p));
  // Each tag sits on the side its own route legs leave free.
  const legEnds = (p: Point): Point[] => {
    if (!route) return [];
    const from = route.pickup ?? a;
    const ends: (Point | undefined)[] = [];
    if (route.pickup && samePlace(p, route.pickup)) ends.push(a, route.dropoff);
    if (samePlace(p, route.dropoff)) ends.push(from, b);
    if (a && samePlace(p, a)) ends.push(route.pickup ?? route.dropoff);
    if (b && samePlace(p, b)) ends.push(route.dropoff);
    return ends.filter((q): q is Point => !!q);
  };
  const sideAt = (p: Point) => labelSide(p, legEnds(p));
  // With a plan on screen, color each station for the end of the trip it can
  // serve, at the time the rider would get there: bikes within walking reach of
  // the start, open docks within reach of the destination. The rest are greyed.
  const reach = props.walkLimit;
  const tripRisk = (s: Station) => {
    if (!route || reach === undefined)
      return stationRisk(s, layer, props.ageLimit);
    if (route.pickup && a && walkMinutes(a, s) <= reach)
      return stationRisk(s, "bike", props.ageLimit, route.pickup.horizon_minutes);
    if (b && walkMinutes(b, s) <= reach)
      return stationRisk(s, "dock", props.ageLimit, route.dropoff.horizon_minutes);
    return null;
  };
  // Transit-map style: the ride is one solid line, walking is round dots.
  const RIDE_LINE = { color: "#174e40", weight: 5, lineCap: "round" as const };
  const WALK_LINE = {
    color: "#4f6153",
    weight: 3.5,
    dashArray: "0.1 8",
    lineCap: "round" as const,
  };
  return (
    <MapContainer
      center={[41.89, -87.65]}
      zoom={12}
      className={selecting ? "ride-map picking" : "ride-map"}
      scrollWheelZoom
    >
      {/* A quiet grey basemap, so the stations and the route carry the color. */}
      <BaseMap />
      <Interaction {...props} />
      {stations
        .filter((s) => s.id !== pickupId && s.id !== returnId)
        .map((s) => {
          const risk = tripRisk(s);
          return (
            <CircleMarker
              key={s.id}
              center={[s.lat, s.lon]}
              radius={risk ? 8 : 7}
              bubblingMouseEvents={false}
              pathOptions={{
                // Stop dots, like a transit map: the color carries the status,
                // a thin white edge lifts it off the grey streets (CSS adds a
                // hairline shadow through .station-dot).
                className: "station-dot",
                stroke: true,
                color: "#fff",
                weight: 1.5,
                fillColor: COLORS[risk ?? "off"],
                fillOpacity: risk ? 1 : 0.6,
              }}
              eventHandlers={{ click: click(s) }}
            />
          );
        })}
      {props.directions
        ?.filter((leg) => leg.shape.length > 1)
        .map((leg) => (
          <Polyline
            key={leg.phase}
            interactive={false}
            positions={leg.shape}
            pathOptions={leg.phase === "ride" ? RIDE_LINE : WALK_LINE}
          />
        ))}
      {route && !props.directions && (
        <>
          {route.pickup && a && (
            <Polyline
              interactive={false}
              positions={[
                [a.lat, a.lon],
                [route.pickup.lat, route.pickup.lon],
              ]}
              pathOptions={WALK_LINE}
            />
          )}
          {route.pickup && (
            <Polyline
              interactive={false}
              positions={[
                [route.pickup.lat, route.pickup.lon],
                [route.dropoff.lat, route.dropoff.lon],
              ]}
              pathOptions={RIDE_LINE}
            />
          )}
          {!route.pickup && a && (
            <Polyline
              interactive={false}
              positions={[
                [a.lat, a.lon],
                [route.dropoff.lat, route.dropoff.lon],
              ]}
              pathOptions={RIDE_LINE}
            />
          )}
          {b && (
            <Polyline
              interactive={false}
              positions={[
                [route.dropoff.lat, route.dropoff.lon],
                [b.lat, b.lon],
              ]}
              pathOptions={WALK_LINE}
            />
          )}
        </>
      )}
      {a && !startAtPickup && !b1At(a) && (
        <EndpointMarker
          kind="start"
          p={a}
          onStation={isStation(a)}
          note={props.notes?.start}
          side={props.focusEndpoints && b && samePlace(a, b) ? "left" : sideAt(a)}
        />
      )}
      {b && !endAtReturn && !b1At(b) && (
        <EndpointMarker
          kind="end"
          p={b}
          onStation={isStation(b)}
          note={props.notes?.end}
          side={sideAt(b)}
        />
      )}
      {pickupStation && (
        <TripPin
          kind="pickup"
          s={pickupStation}
          atEnd={startAtPickup}
          waitMinutes={route?.wait_minutes}
          status={stationRisk(
            pickupStation,
            "bike",
            props.ageLimit,
            route?.pickup?.horizon_minutes,
          )}
          outcome={props.outcomes?.ours.find((o) => o.phase === "pickup")}
          warn={props.warnings?.pickup}
          side={sideAt(pickupStation)}
          onClick={click(pickupStation)}
        />
      )}
      {returnStation && (
        <TripPin
          kind="return"
          s={returnStation}
          atEnd={endAtReturn}
          status={stationRisk(
            returnStation,
            "dock",
            props.ageLimit,
            route?.dropoff.horizon_minutes,
          )}
          outcome={props.outcomes?.ours.find((o) => o.phase === "return")}
          warn={props.warnings?.return}
          side={sideAt(returnStation)}
          onClick={click(returnStation)}
        />
      )}
      {b1Shown.map(({ o, s }) => (
        <BaselinePin
          key={o.phase + s.id}
          s={s}
          outcome={o}
          who={props.outcomes?.against ?? "b1"}
          side={sideAt(s)}
          at={b && samePlace(s, b) ? "Destination" : a && samePlace(s, a) ? "Start" : undefined}
        />
      ))}
      {props.selectedStation && props.stationDetails && (
        <Popup
          key={props.selectedStation.id}
          position={[props.selectedStation.lat, props.selectedStation.lon]}
          closeButton={false}
          closeOnClick={false}
          autoClose={false}
          minWidth={260}
          maxWidth={320}
          className="station-popup"
        >
          {props.stationDetails}
        </Popup>
      )}
    </MapContainer>
  );
}
