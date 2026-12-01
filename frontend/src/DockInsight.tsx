import { ArrowRight, Layers, RefreshCw, TriangleAlert } from "lucide-react";
import {
  clock,
  type Endpoint,
  type Plan,
  type Route,
  type Station,
} from "./api";
import { RISK_THRESHOLD } from "./Map";
import { failChance } from "./why";

const HORIZONS = [10, 20, 30, 40, 50, 60];
// Never show a probability as a certainty.
const pct = (p: number) => Math.min(Math.round(p * 100), 99) + "%";

function pDock(s: Station | undefined, h: number) {
  const v = s?.forecast?.[h]?.p_dock;
  return v === undefined ? null : v;
}

/** Station a rider would naturally return at: the destination station, or the nearest one. */
export function destinationStation(destination: Endpoint, stations: Station[]) {
  if (typeof destination === "string")
    return stations.find((s) => s.id === destination);
  let best: Station | undefined;
  let bestD = Infinity;
  for (const s of stations) {
    const dy = s.lat - destination.lat;
    const dx = (s.lon - destination.lon) * Math.cos((s.lat * Math.PI) / 180);
    const d = dx * dx + dy * dy;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

/**
 * Makes the dock side of the forecaster visible: the destination's open-dock
 * forecast over the next hour, whether the plan rerouted the return, and what a
 * current-count planner (B1) would have chosen instead.
 */
export default function DockInsight({
  route,
  plan,
  destination,
  stations,
  baseline,
  comparing,
  onCompare,
}: {
  route: Route;
  plan: Plan;
  destination: Endpoint;
  stations: Station[];
  baseline: Plan | null;
  comparing: boolean;
  onCompare: (() => void) | null;
}) {
  const dest = destinationStation(destination, stations);
  if (!dest) return null;
  // Horizon at which the rider reaches the return area (same quantization as the planner).
  const sameStop = [plan.primary, ...plan.backups].find(
    (r) => r?.dropoff.id === dest.id,
  )?.dropoff;
  const h = sameStop?.horizon_minutes ?? route.dropoff.horizon_minutes;
  const pDest = pDock(dest, h);
  if (pDest === null) return null;
  const chosen = stations.find((s) => s.id === route.dropoff.id);
  const pChosen = pDock(chosen, route.dropoff.horizon_minutes);
  const rerouted = route.dropoff.id !== dest.id;
  const risky = pDest < RISK_THRESHOLD;
  const b1 = baseline?.primary?.dropoff;
  const docks = `${dest.docks} open dock${dest.docks === 1 ? "" : "s"}`;
  const walk = Math.max(1, Math.round(route.dropoff.walk_minutes));
  // Bars carry the clock time ("8:16"), so nobody has to add "+10" to the hour.
  const barTime = (hh: number) =>
    clock(
      new Date(Date.parse(plan.decision_time) + hh * 60000).toISOString(),
    ).replace(/\s?[AP]M$/, "");
  return (
    <section
      className={
        "dock-insight " + (rerouted ? "rerouted" : risky ? "risk" : "ok")
      }
      aria-label="Return dock forecast"
    >
      <span className="eyebrow">
        <Layers size={12} /> DOCK FORECAST
      </span>
      {rerouted ? (
        <>
          <strong>Return moved to {route.dropoff.name}</strong>
          <p>
            {dest.name} has <b>{docks}</b> now, but a <b>{failChance(pDest)}</b>{" "}
            chance it's full when you arrive.
            {pChosen !== null && (
              <>
                {" "}
                {route.dropoff.name} is a {walk}-min walk away:{" "}
                <b>{failChance(pChosen)}</b>.
              </>
            )}
          </p>
        </>
      ) : (
        <>
          <strong>
            {risky ? "This dock may fill up" : "Open dock expected"}
          </strong>
          <p>
            {dest.name}: <b>{docks}</b> now, <b>{failChance(pDest)}</b> chance
            it's full when you arrive.
            {risky && " Keep a backup in reach."}
          </p>
        </>
      )}
      <div
        className="dock-trend"
        aria-label={`Chance of an open dock at ${dest.name}`}
      >
        {HORIZONS.map((hh) => {
          const p = pDock(dest, hh);
          // The axis starts at 50%: chances that matter sit between 80 and 100,
          // where bars drawn from zero all look the same height.
          const height = Math.max(3, Math.max(0, (p ?? 0) - 0.5) * 2 * 38);
          return (
            <span
              key={hh}
              className={
                (p !== null && p < RISK_THRESHOLD ? "low " : "") +
                (hh === h ? "arrival" : "")
              }
            >
              <i style={{ height: `${height}px` }} />
              <b>{p === null ? "—" : pct(p)}</b>
              <small>{barTime(hh)}</small>
            </span>
          );
        })}
      </div>
      <small className="dock-trend-caption">
        {/* The planner reads the first forecast step at or after arrival, so
            the boxed bar can be the one after the arrival clock time. */}
        Chance of an open dock at {dest.name}. Boxed: the first forecast after
        you arrive.
      </small>
      {onCompare && !b1 && (
        <button
          className="compare-btn"
          disabled={comparing}
          onClick={onCompare}
        >
          {comparing ? (
            <RefreshCw size={13} className="spin" />
          ) : (
            <TriangleAlert size={13} />
          )}
          What would a counts-only app do?
          <ArrowRight size={13} />
        </button>
      )}
      {b1 && (
        <div className="baseline-line">
          {b1.id === route.dropoff.id ? (
            <>A counts-only app picks the same dock.</>
          ) : (
            <>
              A counts-only app returns at <b>{b1.name}</b>: it sees {b1.docks}{" "}
              open dock{b1.docks === 1 ? "" : "s"} and doesn't look ahead.
            </>
          )}
        </div>
      )}
    </section>
  );
}
