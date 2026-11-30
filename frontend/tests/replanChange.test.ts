import { describe, expect, it } from "vitest";
import type { Plan, Route } from "../src/api";
import { replanChange } from "../src/replanChange";

const stop = (id: string, probability = 0.9, walk_minutes = 3) => ({
  id,
  name: id,
  lat: 41.88,
  lon: -87.63,
  walk_minutes,
  probability,
  bikes: 3,
  docks: 3,
  horizon_minutes: 10,
  estimated_arrival_time: "2021-07-20T08:10:00-05:00",
  effective_prediction_time: "2021-07-20T08:10:00-05:00",
  data_age_seconds: 30,
});
const route = (pickup: string | null, dropoff: string): Route => ({
  pickup: pickup ? stop(pickup) : null,
  dropoff: stop(dropoff, 0.95, 2),
  wait_minutes: 0,
  ride_minutes: 10,
  ride_method: "training_median",
  total_minutes: 14,
});
const plan = (primary: Route | null): Plan => ({
  status: primary ? "ok" : "no_plan",
  requested_method: "B3",
  actual_method: "B3",
  mode: "replay",
  primary,
  backups: [],
  warnings: [],
  no_plan_reason: primary ? null : "none",
  request_id: "r",
  decision_time: "2021-07-20T08:10:00-05:00",
  latency_ms: 1,
  model_version: "m",
  data_age_seconds: 30,
});

describe("saying what a replan after a failed attempt changed", () => {
  it("names the new pickup and keeps the return when it did not move", () => {
    expect(
      replanChange(route("a", "b"), "pickup", plan(route("c", "b"))),
    ).toEqual({
      headline: "No bike at a, so pick up at c instead",
      rows: [
        "Pickup: a → c · 3 min walk away · 90% bike",
        "Return: still b",
        "Planned from 8:10 AM, when you reached a",
      ],
    });
  });

  it("only moves the return when the dock was full, since you have the bike", () => {
    expect(
      replanChange(route("a", "b"), "return", plan(route(null, "d"))),
    ).toEqual({
      headline: "No dock at b, so return at d instead",
      rows: [
        "Return: b → d · 2 min walk to your destination · 95% dock",
        "Planned from 8:10 AM, when you reached b",
      ],
    });
  });

  it("does not call a return at the destination a 0 min walk", () => {
    const atDestination = route(null, "dest");
    atDestination.dropoff.walk_minutes = 0;
    expect(
      replanChange(route("a", "b"), "return", plan(atDestination)).rows[0],
    ).toBe("Return: b → dest · at your destination · 95% dock");
  });

  it("says plainly when nothing else is in reach", () => {
    expect(replanChange(route("a", "b"), "pickup", plan(null)).headline).toBe(
      "No bike at a, and no other station fits your walking limit",
    );
  });
});
