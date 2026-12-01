import { describe, expect, it } from "vitest";
import type { Route } from "../src/api";
import {
  b1Outcomes,
  outcomeNote,
  revealAttempts,
  verdict,
  type Outcome,
} from "../src/reveal";

const stop = (id: string, horizon_minutes = 10) => ({
  id,
  name: id,
  lat: 41.88,
  lon: -87.63,
  walk_minutes: 2,
  probability: 0.9,
  bikes: 3,
  docks: 3,
  horizon_minutes,
  estimated_arrival_time: "2021-07-20T08:10:00-05:00",
  effective_prediction_time: "2021-07-20T08:10:00-05:00",
  data_age_seconds: 30,
});
const route = (pickup: string | null, dropoff: string, ride = 20): Route => ({
  pickup: pickup ? stop(pickup) : null,
  dropoff: stop(dropoff, ride),
  wait_minutes: 0,
  ride_minutes: 10,
  ride_method: "training_median",
  total_minutes: 14,
});

describe("revealing what happened", () => {
  it("checks both ends of our trip, pickup first", () => {
    const { ours, b1 } = revealAttempts(route("a", "b"), null);
    expect(ours).toEqual([
      { station_id: "a", horizon_minutes: 10, phase: "pickup" },
      { station_id: "b", horizon_minutes: 20, phase: "return" },
    ]);
    expect(b1).toEqual([]);
    expect(revealAttempts(route(null, "b"), null).ours).toHaveLength(1);
  });

  it("adds only the stops where the current-count app chose differently", () => {
    // The reveal endpoint takes at most two attempts, so the baseline's go in
    // a request of their own.
    expect(revealAttempts(route("a", "b"), route("a", "c")).b1).toEqual([
      { station_id: "c", horizon_minutes: 20, phase: "return" },
    ]);
    expect(revealAttempts(route("a", "b"), route("a", "b")).b1).toEqual([]);
  });

  it("says what was there at arrival in plain words", () => {
    const o = (
      phase: "pickup" | "return",
      status: Outcome["status"],
      observed: number | null,
    ): Outcome => ({
      station_id: "a",
      horizon_minutes: 10,
      phase,
      observed,
      status,
    });
    expect(outcomeNote(o("pickup", "available", 7))).toBe("Had 7 bikes");
    expect(outcomeNote(o("pickup", "unavailable", 0))).toBe("No bike by then");
    expect(outcomeNote(o("return", "available", 1))).toBe("Had 1 open dock");
    expect(outcomeNote(o("return", "unavailable", 0))).toBe("Full by then");
    expect(outcomeNote(o("return", "unobservable", null))).toBe("Not recorded");
  });

  const out = (
    station_id: string,
    phase: "pickup" | "return",
    status: Outcome["status"],
    observed: number | null,
  ): Outcome => ({ station_id, horizon_minutes: 10, phase, observed, status });
  const name = (id: string) => `${id} St`;

  it("leads with whether the plan worked, naming the stop that mattered", () => {
    expect(
      verdict(
        [
          out("a", "pickup", "available", 5),
          out("b", "return", "available", 14),
        ],
        name,
        "plan",
      ),
    ).toEqual({
      tone: "worked",
      title: "This plan worked",
      detail: "b St had 14 open docks when you'd get there.",
    });
    expect(
      verdict(
        [
          out("a", "pickup", "available", 6),
          out("b", "return", "available", 14),
        ],
        name,
        "plan",
        "a",
      ).detail,
    ).toBe("a St had 6 bikes when you'd get there.");
  });

  it("names the stop that failed", () => {
    expect(
      verdict(
        [
          out("a", "pickup", "unavailable", 0),
          out("b", "return", "available", 22),
        ],
        name,
        "plan",
      ),
    ).toEqual({
      tone: "failed",
      title: "This plan would have failed",
      detail: "No bike at a St when you'd get there.",
    });
    expect(verdict([out("c", "return", "unavailable", 0)], name, "b1")).toEqual(
      {
        tone: "failed",
        title: "A counts-only app would have failed",
        detail: "It returns at c St, which was full by then.",
      },
    );
    expect(
      verdict([out("c", "pickup", "unavailable", 0)], name, "b1").detail,
    ).toBe("It picks up at c St, which had no bike by then.");
    expect(verdict([out("c", "return", "available", 3)], name, "b1")).toEqual({
      tone: "worked",
      title: "A counts-only app would have worked too",
      detail: "It returns at c St, which had 3 open docks.",
    });
  });

  it("draws no conclusion from a missing record", () => {
    expect(
      verdict(
        [
          out("a", "pickup", "available", 5),
          out("b", "return", "unobservable", null),
        ],
        name,
        "plan",
      ),
    ).toEqual({
      tone: "unknown",
      title: "Not recorded",
      detail: "No 2021 record for b St at that time.",
    });
  });

  it("judges the counts-only app on all of its stops, shared ones included", () => {
    const ours = [
      out("a", "pickup", "unavailable", 0),
      out("b", "return", "available", 9),
    ];
    const theirs = [
      { ...out("c", "return", "available", 4), horizon_minutes: 20 },
    ];
    const b1 = b1Outcomes(route("a", "c"), ours, theirs);
    expect(b1.map((o) => o.station_id)).toEqual(["a", "c"]);
    expect(verdict(b1, name, "b1").tone).toBe("failed");
  });
});
