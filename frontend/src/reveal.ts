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
 * One line on whether the trip on screen worked, then the stop that decided
 * it: the first stop that failed, else one with no record, else `focus` (the
 * stop that differs from the other route) or the return.
 */
export function verdict(
  outcomes: Outcome[],
  name: (id: string) => string,
  focus?: string,
): Verdict {
  const failed = outcomes.find((o) => o.status === "unavailable");
  const unknown = outcomes.find(missing);
  if (failed) {
    const n = name(failed.station_id);
    return {
      tone: "failed",
      title: "This plan would have failed",
      detail:
        failed.phase === "pickup"
          ? `No bike at ${n} when you'd get there.`
          : `${n} was full when you'd get there.`,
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
  return {
    tone: "worked",
    title: "This plan worked",
    detail: `${name(o.station_id)} had ${had(o)} when you'd get there.`,
  };
}

export type Against = "b1" | "recommended";
const OTHER: Record<Against, string> = {
  b1: "A counts-only app",
  recommended: "The recommended route",
};

/**
 * The other route as one plain fact: where it goes and what was there. It gets
 * no verdict or color of its own, so the answer keeps a single headline.
 */
export function compareNote(
  outcomes: Outcome[],
  name: (id: string) => string,
  who: Against,
  focus?: string,
) {
  const o =
    outcomes.find((x) => x.status === "unavailable") ??
    outcomes.find(missing) ??
    outcomes.find((x) => x.station_id === focus) ??
    outcomes[outcomes.length - 1];
  if (!o) return "";
  const pickup = o.phase === "pickup";
  const at = `${OTHER[who]} ${pickup ? "picks up" : "returns"} at ${name(o.station_id)}`;
  if (missing(o)) return `${at}, with no 2021 record for that time.`;
  if (o.status === "unavailable")
    return `${at}, which ${pickup ? "had no bike" : "was full"} by then.`;
  return `${at}, which had ${had(o)}.`;
}

export type Check = Verdict & { compare?: string };

/**
 * The answer to "Did it work?": a verdict on the route on screen, plus a note
 * on the route it is compared with (the counts-only app, or the recommended
 * route when the rider picked another one).
 */
export function checkResult(
  r: {
    b1Route: Route | null;
    compared: boolean;
    against: Against;
    ours: Outcome[];
    b1: Outcome[];
  },
  name: (id: string) => string,
  walk: number,
): Check {
  const theirIds = r.b1Route
    ? [r.b1Route.pickup?.id, r.b1Route.dropoff.id]
    : [];
  const focus = r.ours.find(
    (o) => !theirIds.includes(o.station_id),
  )?.station_id;
  const mine = verdict(r.ours, name, focus);
  if (!r.compared) return mine;
  const who = OTHER[r.against];
  if (!r.b1Route)
    return {
      ...mine,
      compare: `${who} finds no ride within a ${walk}-min walk.`,
    };
  if (!r.b1.length)
    return { ...mine, compare: `${who} picks the same stations.` };
  return {
    ...mine,
    compare: compareNote(
      b1Outcomes(r.b1Route, r.ours, r.b1),
      name,
      r.against,
      r.b1[0]?.station_id,
    ),
  };
}
