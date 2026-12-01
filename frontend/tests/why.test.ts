import { describe, expect, it } from "vitest";
import type { Plan, Route, Station } from "../src/api";
import { failChance, routeReasons } from "../src/why";

const stop = (id: string, horizon_minutes = 20) => ({
  id,
  name: id,
  lat: 41.88,
  lon: -87.63,
  walk_minutes: 4.5,
  probability: 0.99,
  bikes: 5,
  docks: 17,
  horizon_minutes,
  estimated_arrival_time: "2021-07-13T08:25:00-05:00",
  effective_prediction_time: "2021-07-13T08:26:00-05:00",
  data_age_seconds: 30,
});
const route = (pickup: string | null, dropoff: string): Route => ({
  pickup: pickup ? stop(pickup, 10) : null,
  dropoff: stop(dropoff),
  wait_minutes: 0,
  ride_minutes: 19,
  ride_method: "training_median",
  total_minutes: 24,
});
const plan = (primary: Route, backups: Route[] = []): Plan => ({
  status: "ok",
  requested_method: "B3",
  actual_method: "B3",
  mode: "replay",
  primary,
  backups,
  warnings: [],
  no_plan_reason: null,
  request_id: "r",
  decision_time: "2021-07-13T08:06:00-05:00",
  latency_ms: 1,
  model_version: "m",
  data_age_seconds: 30,
});
const station = (
  id: string,
  over: Partial<Station> = {},
  forecast: Station["forecast"] = {},
): Station => ({
  id,
  name: `${id} St`,
  lat: 41.88,
  lon: -87.63,
  bikes: 5,
  docks: 6,
  pickup: true,
  return: true,
  data_age_seconds: 30,
  forecast,
  ...over,
});

describe("failChance", () => {
  it("rounds to a whole percent and never to zero", () => {
    expect(failChance(0.883)).toBe("12%");
    expect(failChance(0.998)).toBe("under 1%");
    expect(failChance(1)).toBe("under 1%");
  });
});

describe("routeReasons", () => {
  const start = station("Wabash");
  it("says why the return moved, with the chance the destination is full", () => {
    const dest = station("Michigan", {}, { 20: { p_dock: 0.883, p_bike: 1 } });
    const r = route("Wabash", "State");
    expect(routeReasons(r, plan(r), start, dest)).toEqual([
      {
        title: "Michigan St may fill up.",
        detail: "12% chance it's full when you arrive.",
      },
    ]);
  });

  it("reads the destination at the horizon the planner used to reach it", () => {
    const dest = station(
      "Michigan",
      {},
      { 20: { p_dock: 0.95, p_bike: 1 }, 30: { p_dock: 0.6, p_bike: 1 } },
    );
    const r = route("Wabash", "State");
    const direct = {
      ...route("Wabash", "Michigan"),
      dropoff: stop("Michigan", 30),
    };
    expect(routeReasons(r, plan(r, [direct]), start, dest)[0].detail).toBe(
      "40% chance it's full when you arrive.",
    );
  });

  it("says plainly when the station is empty or full now", () => {
    const empty = station("Larrabee", { bikes: 0 });
    const full = station("Michigan", { docks: 0 });
    const r = route("North", "State");
    expect(routeReasons(r, plan(r), empty, full)).toEqual([
      { title: "No bikes at Larrabee St now." },
      { title: "Michigan St is full now." },
    ]);
  });

  it("explains a moved pickup with the chance it runs out", () => {
    const origin = station("Larrabee", {}, { 10: { p_bike: 0.7, p_dock: 1 } });
    const r = route("North", "Franklin");
    expect(routeReasons(r, plan(r), origin, station("Franklin"))[0]).toEqual({
      title: "Larrabee St may run out.",
      detail: "30% chance it's empty when you get there.",
    });
  });

  it("stays quiet when the plan uses your stations or has no reason to give", () => {
    const r = route("Wabash", "Michigan");
    expect(routeReasons(r, plan(r), start, station("Michigan"))).toEqual([]);
    const moved = route("Wabash", "State");
    const fine = station("Michigan", {}, { 20: { p_dock: 0.999, p_bike: 1 } });
    expect(routeReasons(moved, plan(moved), start, fine)).toEqual([]);
    expect(routeReasons(moved, plan(moved), undefined, undefined)).toEqual([]);
    const riding = route(null, "State");
    expect(routeReasons(riding, plan(riding), start, fine)).toEqual([]);
  });
});
