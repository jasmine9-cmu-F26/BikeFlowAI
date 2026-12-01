import { describe, expect, it } from "vitest";
import type { Route } from "../src/api";
import {
  b1Outcomes,
  checkResult,
  compareNote,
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
      ),
    ).toEqual({
      tone: "failed",
      title: "This plan would have failed",
      detail: "No bike at a St when you'd get there.",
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
      ),
    ).toEqual({
      tone: "unknown",
      title: "Not recorded",
      detail: "No 2021 record for b St at that time.",
    });
  });

  it("states the other route's result as one plain fact, with no verdict of its own", () => {
    expect(
      compareNote([out("c", "return", "unavailable", 0)], name, "b1"),
    ).toBe("A counts-only app returns at c St, which was full by then.");
    expect(
      compareNote([out("c", "pickup", "unavailable", 0)], name, "b1"),
    ).toBe("A counts-only app picks up at c St, which had no bike by then.");
    expect(
      compareNote([out("c", "return", "available", 3)], name, "recommended"),
    ).toBe("The recommended route returns at c St, which had 3 open docks.");
    expect(
      compareNote([out("c", "return", "unobservable", null)], name, "b1"),
    ).toBe("A counts-only app returns at c St, with no 2021 record for that time.");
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
    expect(compareNote(b1, name, "b1")).toBe(
      "A counts-only app picks up at a St, which had no bike by then.",
    );
  });
});

describe("checkResult", () => {
  const out = (
    station_id: string,
    phase: "pickup" | "return",
    status: Outcome["status"],
    observed: number | null,
    horizon_minutes = 10,
  ): Outcome => ({ station_id, horizon_minutes, phase, observed, status });
  const name = (id: string) => `${id} St`;
  const ours = [
    out("a", "pickup", "available", 5),
    out("b", "return", "available", 14, 20),
  ];

  it("gives one verdict for the route on screen, the other app as a note", () => {
    expect(
      checkResult(
        {
          b1Route: route("a", "m"),
          compared: true,
          against: "b1",
          ours,
          b1: [out("m", "return", "unavailable", 0, 20)],
        },
        name,
        5,
      ),
    ).toEqual({
      tone: "worked",
      title: "This plan worked",
      detail: "b St had 14 open docks when you'd get there.",
      compare: "A counts-only app returns at m St, which was full by then.",
    });
  });

  it("says when the other app picks the same stations or finds no ride", () => {
    const base = { compared: true, against: "b1" as const, ours, b1: [] };
    expect(
      checkResult({ ...base, b1Route: route("a", "b") }, name, 5).compare,
    ).toBe("A counts-only app picks the same stations.");
    expect(checkResult({ ...base, b1Route: null }, name, 5).compare).toBe(
      "A counts-only app finds no ride within a 5-min walk.",
    );
  });

  it("compares a picked alternative with the recommended route", () => {
    const mine = [
      out("a", "pickup", "available", 5),
      out("m", "return", "unavailable", 0, 20),
    ];
    expect(
      checkResult(
        {
          b1Route: route("a", "b"),
          compared: true,
          against: "recommended",
          ours: mine,
          b1: [out("b", "return", "available", 14, 20)],
        },
        name,
        5,
      ),
    ).toEqual({
      tone: "failed",
      title: "This plan would have failed",
      detail: "m St was full when you'd get there.",
      compare:
        "The recommended route returns at b St, which had 14 open docks.",
    });
  });

  it("adds no note when there is nothing to compare", () => {
    expect(
      checkResult(
        { b1Route: null, compared: false, against: "b1", ours, b1: [] },
        name,
        5,
      ).compare,
    ).toBeUndefined();
  });
});
