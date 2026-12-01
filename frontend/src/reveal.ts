import type { Route } from "./api";

// What /replay/reveal checks and returns: the recorded count at a station at
// the time the rider would have arrived there.
export type Phase = "pickup" | "return";
export type Attempt = {
  station_id: string;
  horizon_minutes: number;
  phase: Phase;
};
export type Outcome = Attempt & {
  observed: number | null;
  status: "available" | "unavailable" | "unobservable";
};

const attemptsFor = (r: Route): Attempt[] => [
  ...(r.pickup
    ? [
        {
          station_id: r.pickup.id,
          horizon_minutes: r.pickup.horizon_minutes,
          phase: "pickup" as const,
        },
      ]
    : []),
  {
    station_id: r.dropoff.id,
    horizon_minutes: r.dropoff.horizon_minutes,
    phase: "return",
  },
];

/**
 * Reveal attempts for our trip and for the stops where the current-count
 * baseline (B1) chose differently. Each list holds at most two attempts, the
 * most /replay/reveal accepts in one request.
 */
export function revealAttempts(ours: Route, b1: Route | null) {
  const mine = attemptsFor(ours);
  const key = (a: Attempt) => `${a.phase}|${a.station_id}|${a.horizon_minutes}`;
  const taken = new Set(mine.map(key));
  return {
    ours: mine,
    b1: b1 ? attemptsFor(b1).filter((a) => !taken.has(key(a))) : [],
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const had = (o: Outcome) =>
  plural(o.observed ?? 0, o.phase === "pickup" ? "bike" : "open dock");
const missing = (o: Outcome) =>
  o.status === "unobservable" || o.observed === null;

/** The short tag on a station pin after the check. */
export function outcomeNote(o: Outcome) {
  if (missing(o)) return "Not recorded";
  if (o.status === "available") return `Had ${had(o)}`;
  return o.phase === "pickup" ? "No bike by then" : "Full by then";
}

/**
 * The counts-only app's whole trip: its own stops, plus the ones it shares with
 * our plan, which were checked with our request.
 */
export function b1Outcomes(b1: Route, ours: Outcome[], theirs: Outcome[]) {
  const key = (a: Attempt) => `${a.phase}|${a.station_id}|${a.horizon_minutes}`;
  const checked = new Map([...ours, ...theirs].map((o) => [key(o), o]));
  return attemptsFor(b1).flatMap((a) => checked.get(key(a)) ?? []);
}

export type Verdict = {
  tone: "worked" | "failed" | "unknown";
  title: string;
  detail: string;
};

/**
 * One line on whether a trip worked, then the stop that decided it: the first
 * stop that failed, else one with no record, else `focus` (the stop that
 * differs between the two apps) or the return.
 */
export function verdict(
  outcomes: Outcome[],
  name: (id: string) => string,
  who: "plan" | "b1",
  focus?: string,
): Verdict {
  const failed = outcomes.find((o) => o.status === "unavailable");
  const unknown = outcomes.find(missing);
  const app = "A counts-only app";
  const does = (o: Outcome) =>
    `It ${o.phase === "pickup" ? "picks up" : "returns"} at ${name(o.station_id)}`;
  if (failed) {
    const n = name(failed.station_id);
    const pickup = failed.phase === "pickup";
    return {
      tone: "failed",
      title:
        who === "plan"
          ? "This plan would have failed"
          : `${app} would have failed`,
      detail:
        who === "plan"
          ? pickup
            ? `No bike at ${n} when you'd get there.`
            : `${n} was full when you'd get there.`
          : `${does(failed)}, which ${pickup ? "had no bike" : "was full"} by then.`,
    };
  }
  if (unknown || !outcomes.length)
    return {
      tone: "unknown",
      title: "Not recorded",
      detail: unknown
        ? `No 2021 record for ${name(unknown.station_id)} at that time.`
        : "",
    };
  const o =
    outcomes.find((x) => x.station_id === focus) ??
    outcomes[outcomes.length - 1];
  return who === "plan"
    ? {
        tone: "worked",
        title: "This plan worked",
        detail: `${name(o.station_id)} had ${had(o)} when you'd get there.`,
      }
    : {
        tone: "worked",
        title: `${app} would have worked too`,
        detail: `${does(o)}, which had ${had(o)}.`,
      };
}
