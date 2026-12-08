import { describe, expect, it } from "vitest";
import { labelSide } from "../src/labelSide";

// Scene 1: the ride comes up State St from the south, then a walk heads
// north-east to Michigan & Lake.
const stateRandolph = { lat: 41.8849, lon: -87.6276 };
const wabashCermak = { lat: 41.853, lon: -87.6262 };
const michiganLake = { lat: 41.8862, lon: -87.6243 };

describe("labelSide", () => {
  it("keeps the tag on the right when the legs leave it free", () => {
    expect(labelSide(wabashCermak, [stateRandolph])).toBe("right");
  });

  it("moves the tag left when a leg heads right", () => {
    expect(labelSide(stateRandolph, [wabashCermak, michiganLake])).toBe("left");
  });

  it("puts the tag on the side with less of the route", () => {
    const at = { lat: 41.88, lon: -87.63 };
    const eastAndUp = { lat: 41.8805, lon: -87.62 };
    const westAndDown = { lat: 41.87, lon: -87.632 };
    expect(labelSide(at, [eastAndUp, westAndDown])).toBe("left");
  });

  it("defaults to the right with no legs or a zero-length leg", () => {
    expect(labelSide(stateRandolph, [])).toBe("right");
    expect(labelSide(stateRandolph, [stateRandolph])).toBe("right");
  });
});
