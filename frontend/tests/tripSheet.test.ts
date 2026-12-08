import { describe, expect, it } from "vitest";
import type { Route, Station } from "../src/api";
import {
  arrivalTime,
  chance,
  goWord,
  legNudge,
  routeChoices,
  skipNote,
  timeline,
} from "../src/tripSheet";

const stop = (
  id: string,
  probability: number,
  walk_minutes: number,
  at: string,
) => ({
  id,
  name: id,
  lat: 41.88,
  lon: -87.63,
  walk_minutes,
  probability,
  bikes: 12,
  docks: 18,
  horizon_minutes: 10,
  estimated_arrival_time: at,
  effective_prediction_time: at,
  data_age_seconds: 30,
});
const route = (over: Partial<Route> = {}): Route => ({
  pickup: stop("Franklin", 0.99, 0, "2021-07-13T07:46:00-05:00"),
  dropoff: stop("State", 0.97, 4.5, "2021-07-13T07:58:00-05:00"),
  wait_minutes: 0,
  ride_minutes: 12,
  ride_method: "training_median",
  total_minutes: 16.5,
  ...over,
});
const station = (over: Partial<Station>): Station => ({
  id: "Michigan",
  name: "Michigan Ave & Lake St",
  lat: 41.88,
  lon: -87.62,
  bikes: 5,
  docks: 8,
  pickup: true,
  return: true,
  data_age_seconds: 30,
  forecast: { 30: { p_bike: 0.95, p_dock: 0.76 } },
  ...over,
});

describe("chance", () => {
  it("puts a probability into words for each end of the trip", () => {
    expect(chance(0.99, "bike")).toBe("very likely there");
    expect(chance(0.85, "dock")).toBe("likely room");
    expect(chance(0.6, "bike")).toBe("might run out");
    expect(chance(0.3, "dock")).toBe("probably full");
  });

  it("talks about one showing up when the station is empty or full now", () => {
    expect(chance(0.3, "bike", 0)).toBe("probably none by then");
    expect(chance(0.6, "bike", 0)).toBe("might not get one");
    expect(chance(0.3, "dock", 0)).toBe("probably still full");
    expect(chance(0.95, "bike", 0)).toBe("very likely there");
  });
});

describe("goWord", () => {
  it("says what to do first, as a sentence start", () => {
    expect(goWord(route())).toBe("Leave now");
    expect(goWord(route({ wait_minutes: 10 }))).toBe("Wait 10 min");
    expect(goWord(route({ pickup: null }))).toBe("Keep riding");
  });
});

describe("arrivalTime", () => {
  it("adds the last walk to the return time", () => {
    expect(new Date(arrivalTime(route())).toISOString()).toBe(
      "2021-07-13T13:02:30.000Z",
    );
  });
});

describe("timeline", () => {
  it("lists the trip in order without a zero-minute walk", () => {
    const steps = timeline(route());
    expect(steps.map((s) => s.kind)).toEqual([
      "pickup",
      "ride",
      "return",
      "walk",
      "arrive",
    ]);
    expect(steps[0]).toMatchObject({
      title: "Pick up at Franklin",
      detail: "12 bikes now · very likely there",
      time: "2021-07-13T07:46:00-05:00",
    });
    expect(steps[1].title).toBe("Ride about 12 min");
    expect(steps[2].detail).toBe("18 open docks now · very likely room");
    expect(steps[3]).toMatchObject({
      title: "Walk 5 min",
      detail: "to your destination",
    });
    expect(steps[4]).toMatchObject({
      title: "Your destination",
      time: arrivalTime(route()),
    });
  });

  it("ends at the return dock when it is the destination", () => {
    const r = route();
    r.dropoff.walk_minutes = 0;
    const steps = timeline(r);
    expect(steps.map((s) => s.kind)).toEqual(["pickup", "ride", "return"]);
    expect(steps[2].title).toBe("Return at State");
  });

  it("starts with the wait and the walk to the pickup when there is one", () => {
    const r = route({ wait_minutes: 10 });
    r.pickup!.walk_minutes = 3;
    expect(timeline(r).slice(0, 2)).toMatchObject([
      { kind: "wait", title: "Wait 10 min" },
      { kind: "walk", title: "Walk 3 min", detail: "to Franklin" },
    ]);
  });

  it("flags a weak end and handles a return at the destination", () => {
    const r = route();
    r.dropoff.probability = 0.7;
    r.dropoff.walk_minutes = 0;
    r.pickup!.bikes = 1;
    const steps = timeline(r);
    expect(steps[0].detail).toBe("1 bike now · very likely there");
    expect(steps[2]).toMatchObject({
      low: true,
      detail: "18 open docks now · might fill up",
    });
    expect(steps).toHaveLength(3);
  });

  it("rounds an 'about' ride time to whole minutes", () => {
    const steps = timeline(route({ pickup: null, ride_minutes: 14.1 }));
    expect(steps[0].title).toBe("Ride about 14 min");
  });
});

describe("legNudge", () => {
  it("adds half the gap needed to center the label on its rail segment", () => {
    // Label sits 78px below the upper station mark and 41px above the lower.
    expect(legNudge(399, 477, 518)).toBe(19);
  });
  it("adds nothing when the label is already centered or sits high", () => {
    expect(legNudge(518, 577, 636)).toBe(0);
    expect(legNudge(100, 120, 200)).toBe(0);
  });
});

describe("skipNote", () => {
  it("says why the destination station was skipped", () => {
    expect(skipNote("end", station({}), "State", 30, "8:16 AM")).toBe(
      "might fill up by 8:16 AM",
    );
    expect(
      skipNote(
        "end",
        station({ forecast: { 30: { p_bike: 0.95, p_dock: 0.3 } } }),
        "State",
        30,
        "8:16 AM",
      ),
    ).toBe("likely full by 8:16 AM");
    expect(skipNote("end", station({ docks: 0 }), "State", 30, "8:16 AM")).toBe(
      "full now",
    );
  });

  it("says why the start station was skipped", () => {
    expect(
      skipNote("start", station({ bikes: 0 }), "Larrabee", 30, "5:46 PM"),
    ).toBe("no bikes now");
    expect(
      skipNote(
        "start",
        station({ forecast: { 30: { p_bike: 0.4, p_dock: 0.9 } } }),
        "Larrabee",
        30,
        "5:46 PM",
      ),
    ).toBe("likely empty by 5:46 PM");
    expect(
      skipNote(
        "start",
        station({ forecast: { 30: { p_bike: 0.6, p_dock: 0.9 } } }),
        "Larrabee",
        30,
        "5:46 PM",
      ),
    ).toBe("might run out by 5:46 PM");
  });

  it("uses the route card's rule, so a 12% risk is named on the map too", () => {
    expect(
      skipNote(
        "end",
        station({ forecast: { 30: { p_bike: 1, p_dock: 0.883 } } }),
        "State",
        30,
        "8:26 AM",
      ),
    ).toBe("might fill up by 8:26 AM");
  });

  it("stays quiet when the station is used or looks fine", () => {
    expect(skipNote("end", station({}), "Michigan", 30, "8:16 AM")).toBeNull();
    expect(
      skipNote(
        "end",
        station({ forecast: { 30: { p_bike: 1, p_dock: 0.996 } } }),
        "State",
        30,
        "x",
      ),
    ).toBeNull();
    expect(skipNote("end", undefined, "State", 30, "x")).toBeNull();
  });
});

describe("routeChoices", () => {
  const best = route();
  const at = "2021-07-13T07:50:00-05:00";

  it("lists the recommended route first, then each other route", () => {
    const other = route({
      dropoff: stop("Wells", 0.95, 3, at),
      total_minutes: 19.2,
    });
    expect(routeChoices(best, [other])).toEqual([
      { index: null, minutes: 17, note: "Recommended" },
      { index: 0, minutes: 19, note: "Dock at Wells" },
    ]);
  });

  it("names what differs from the recommended route", () => {
    const bike = route({ pickup: stop("Canal", 0.98, 4, at) });
    const both = route({
      pickup: stop("Canal", 0.98, 4, at),
      dropoff: stop("Wells", 0.95, 3, at),
    });
    const wait = route({ wait_minutes: 6.6 });
    expect(routeChoices(best, [bike, both, wait]).map((c) => c.note)).toEqual([
      "Recommended",
      "Bike at Canal",
      "Bike at Canal",
      "Wait 7 min",
    ]);
  });

  it("only compares docks once the rider already has a bike", () => {
    const riding = route({ pickup: null });
    const other = route({ pickup: null, dropoff: stop("Wells", 0.95, 3, at) });
    expect(routeChoices(riding, [other])[1].note).toBe("Dock at Wells");
  });

  it("calls a dock at the destination the destination", () => {
    const there = route({ dropoff: stop("Michigan", 0.4, 0, at) });
    expect(routeChoices(best, [there])[1].note).toBe(
      "Dock at your destination",
    );
  });

  it("doesn't call a risky route recommended, only the best within the walk", () => {
    const risky = route({ pickup: stop("Larrabee", 0.1, 0, at) });
    const other = route({ pickup: stop("Canal", 0.05, 4, at) });
    expect(routeChoices(risky, [other], 5)[0].note).toBe(
      "Best within a 5\u2011min walk", // non-breaking hyphen: keeps "5-min" together in the chip
    );
    expect(routeChoices(best, [other], 5)[0].note).toBe("Recommended");
  });

  it("flags only the weaker routes, never the recommended one", () => {
    const there = route({ dropoff: stop("Michigan", 0.883, 0, at) });
    const fine = route({ dropoff: stop("Wells", 0.95, 3, at) });
    const choices = routeChoices(best, [there, fine]);
    expect(choices.map((c) => c.warn)).toEqual([
      undefined,
      "may fill up",
      undefined,
    ]);
  });

  it("offers no choice when there is only one route", () => {
    expect(routeChoices(best, [])).toEqual([]);
    expect(routeChoices(null, [best])).toEqual([]);
  });
});
