// Rider-facing wording for a planned trip: the route card says what to do and
// when, in plain words; the numbers behind it stay under "Why this route?".
import type { Route, Station } from "./api";
import { RISK_THRESHOLD } from "./risk";

type End = "bike" | "dock";

const WORDS: Record<End, [string, string, string, string]> = {
  bike: ["very likely there", "likely there", "might run out", "probably gone"],
  dock: ["very likely room", "likely room", "might fill up", "probably full"],
};

/** A probability in words, using the map's risk threshold for "might". */
export function chance(p: number, end: End) {
  const [great, good, risky, poor] = WORDS[end];
  if (p >= 0.9) return great;
  if (p >= RISK_THRESHOLD) return good;
  return p >= 0.5 ? risky : poor;
}

const minutes = (n: number) => `${Math.round(n * 10) / 10} min`;
const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export function headline(r: Route) {
  const go =
    r.wait_minutes > 0 ? `wait ${minutes(r.wait_minutes)}` : "leave now";
  return `${Math.round(r.total_minutes)} min · ${go}`;
}

/** When the rider reaches the destination: the return time plus the last walk. */
export function arrivalTime(r: Route) {
  const at = new Date(r.dropoff.estimated_arrival_time).getTime();
  return new Date(at + r.dropoff.walk_minutes * 60000).toISOString();
}

export type Step = {
  kind: "wait" | "walk" | "pickup" | "ride" | "return" | "arrive";
  title: string;
  detail?: string;
  time?: string;
  // The station's chance is below the map's risk threshold.
  low?: boolean;
};

export function timeline(r: Route): Step[] {
  const steps: Step[] = [];
  if (r.wait_minutes > 0)
    steps.push({ kind: "wait", title: `Wait ${minutes(r.wait_minutes)}` });
  if (r.pickup) {
    if (r.pickup.walk_minutes > 0)
      steps.push({
        kind: "walk",
        title: `Walk ${minutes(r.pickup.walk_minutes)}`,
        detail: `to ${r.pickup.name}`,
      });
    steps.push({
      kind: "pickup",
      time: r.pickup.estimated_arrival_time,
      title: `Pick up at ${r.pickup.name}`,
      detail: `${count(r.pickup.bikes, "bike", "bikes")} now · ${chance(r.pickup.probability, "bike")}`,
      low: r.pickup.probability < RISK_THRESHOLD,
    });
  }
  steps.push({ kind: "ride", title: `Ride about ${minutes(r.ride_minutes)}` });
  steps.push({
    kind: "return",
    time: r.dropoff.estimated_arrival_time,
    title: `Return at ${r.dropoff.name}`,
    detail: `${count(r.dropoff.docks, "open dock", "open docks")} now · ${chance(r.dropoff.probability, "dock")}`,
    low: r.dropoff.probability < RISK_THRESHOLD,
  });
  steps.push({
    kind: "arrive",
    time: arrivalTime(r),
    title:
      r.dropoff.walk_minutes > 0
        ? `Walk ${minutes(r.dropoff.walk_minutes)} to your destination`
        : "You're at your destination",
  });
  return steps;
}

/**
 * Short reason shown on the map next to a station the rider named but the plan
 * did not use: why the start was skipped for pickup, or the destination for
 * the return. Null when the plan uses it or it looks fine.
 */
export function skipNote(
  end: "start" | "end",
  s: Station | undefined,
  chosenId: string | undefined,
  horizon: number,
  at: string,
) {
  if (!s || s.id === chosenId) return null;
  const f = s.forecast?.[horizon];
  if (end === "start") {
    if (s.bikes === 0) return "no bikes now";
    const p = f?.p_bike;
    return p != null && p < RISK_THRESHOLD ? `likely empty by ${at}` : null;
  }
  if (s.docks === 0) return "full now";
  const p = f?.p_dock;
  return p != null && p < RISK_THRESHOLD ? `likely full by ${at}` : null;
}
