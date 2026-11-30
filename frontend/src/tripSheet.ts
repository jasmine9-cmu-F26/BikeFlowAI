// Rider-facing wording for a planned trip: the route card says what to do and
// when, in plain words; the numbers behind it stay under "Why this route?".
import type { Route, Station } from "./api";
import { RISK_THRESHOLD } from "./risk";

type End = "bike" | "dock";

const WORDS: Record<End, [string, string, string, string]> = {
  bike: ["very likely there", "likely there", "might run out", "probably gone"],
  dock: ["very likely room", "likely room", "might fill up", "probably full"],
};
// Empty (or full) now: nothing can run out yet, the question is whether one turns up.
const WORDS_FROM_ZERO: Record<End, [string, string]> = {
  bike: ["might not get one", "probably none by then"],
  dock: ["might stay full", "probably still full"],
};

/**
 * A probability in words, using the map's risk threshold for "might". `now` is
 * the current count at the station, when known.
 */
export function chance(p: number, end: End, now?: number) {
  const [great, good, risky, poor] = WORDS[end];
  if (p >= 0.9) return great;
  if (p >= RISK_THRESHOLD) return good;
  const [zeroRisky, zeroPoor] = WORDS_FROM_ZERO[end];
  if (now === 0) return p >= 0.5 ? zeroRisky : zeroPoor;
  return p >= 0.5 ? risky : poor;
}

const minutes = (n: number) => `${Math.round(n * 10) / 10} min`;
const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** The first thing to do. No pickup means the rider is already on a bike. */
export function goWord(r: Route) {
  if (!r.pickup) return "Keep riding";
  return r.wait_minutes > 0 ? `Wait ${minutes(r.wait_minutes)}` : "Leave now";
}

/** One-line summary, used for the other routes. */
export function headline(r: Route) {
  return `${Math.round(r.total_minutes)} min · ${goWord(r).toLowerCase()}`;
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
      detail: `${count(r.pickup.bikes, "bike", "bikes")} now · ${chance(r.pickup.probability, "bike", r.pickup.bikes)}`,
      low: r.pickup.probability < RISK_THRESHOLD,
    });
  }
  steps.push({
    kind: "ride",
    title: `Ride about ${Math.round(r.ride_minutes)} min`,
  });
  steps.push({
    kind: "return",
    time: r.dropoff.estimated_arrival_time,
    title: `Return at ${r.dropoff.name}`,
    detail: `${count(r.dropoff.docks, "open dock", "open docks")} now · ${chance(r.dropoff.probability, "dock", r.dropoff.docks)}`,
    low: r.dropoff.probability < RISK_THRESHOLD,
  });
  // A walk after the return is its own leg; with no walk the route ends at
  // the dock, so nothing follows it on the rail.
  if (r.dropoff.walk_minutes > 0) {
    steps.push({
      kind: "walk",
      title: `Walk ${minutes(r.dropoff.walk_minutes)}`,
      detail: "to your destination",
    });
    steps.push({
      kind: "arrive",
      time: arrivalTime(r),
      title: "Your destination",
    });
  }
  return steps;
}

/**
 * Short reason shown on the map next to a station the rider named but the plan
 * did not use: why the start was skipped for pickup, or the destination for
 * the return. Null when the plan uses it or it looks fine.
 */
// Extra space under a leg row so its label sits closer to the middle of the
// rail between the two station marks. A tall station block above (a long
// name, a detail line) pushes the label low; we add back half the difference
// rather than all of it, so the card does not open a big gap.
export function legNudge(top: number, label: number, bottom: number) {
  return Math.max(0, Math.round((label - top - (bottom - label)) / 2));
}

export function skipNote(
  end: "start" | "end",
  s: Station | undefined,
  chosenId: string | undefined,
  horizon: number,
  at: string,
) {
  if (!s || s.id === chosenId) return null;
  const f = s.forecast?.[horizon];
  // Same bands as chance(): below one in two is "likely", up to the risk line "might".
  const word = (p: number | null | undefined, likely: string, might: string) =>
    p == null || p >= RISK_THRESHOLD
      ? null
      : `${p < 0.5 ? likely : might} by ${at}`;
  if (end === "start")
    return s.bikes === 0
      ? "no bikes now"
      : word(f?.p_bike, "likely empty", "might run out");
  return s.docks === 0
    ? "full now"
    : word(f?.p_dock, "likely full", "might fill up");
}
