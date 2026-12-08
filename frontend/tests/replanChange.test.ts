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

// The notice says what happened and what moved; the route below it already
// shows the wait, the times and how likely each station is.
describe("saying what a replan after a failed attempt changed", () => {
  it("names the new pickup and leaves an unchanged return out", () => {
    expect(
      replanChange(route("a", "b"), "pickup", plan(route("c", "b"))),
    ).toEqual({
      headline: "No bike at a",
      rows: ["Pick up at c instead, a 3\u2011min walk"],
    });
  });

  it("adds the return when it moved too", () => {
    expect(
      replanChange(route("a", "b"), "pickup", plan(route("c", "d"))).rows,
    ).toEqual([
      "Pick up at c instead, a 3\u2011min walk",
      "Return at d instead",
    ]);
  });

  it("only moves the return when the dock was full, since you have the bike", () => {
    expect(
      replanChange(route("a", "b"), "return", plan(route(null, "d"))),
    ).toEqual({
      headline: "No dock at b",
      rows: ["Return at d instead, a 2\u2011min walk to your destination"],
    });
  });

  it("does not call a return at the destination a 0 min walk", () => {
    const atDestination = route(null, "dest");
    atDestination.dropoff.walk_minutes = 0;
    expect(
      replanChange(route("a", "b"), "return", plan(atDestination)).rows,
    ).toEqual(["Return at dest instead, right at your destination"]);
  });

  it("leaves the reason to the no-ride message when nothing else is in reach", () => {
    expect(replanChange(route("a", "b"), "pickup", plan(null))).toEqual({
      headline: "No bike at a",
      rows: [],
    });
  });
});
