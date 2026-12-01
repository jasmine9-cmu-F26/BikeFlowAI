import { describe, expect, it } from "vitest";
import { errorText, noPlanText } from "../src/messages";

describe("noPlanText", () => {
  it("says the walk is too short once, with one thing to try", () => {
    expect(
      noPlanText(
        "No operational candidates within the walking limit. Move an endpoint or increase the limit.",
        10,
      ),
    ).toEqual({
      title: "No ride within a 10-min walk",
      hint: "Try a longer walk or another station.",
    });
  });

  it("tells a rider with a bike that no other dock is in reach", () => {
    expect(
      noPlanText("No untried return station fits the constraints.", 5),
    ).toEqual({
      title: "No other dock within a 5-min walk",
      hint: "Try a longer walk.",
    });
  });

  it("puts data problems in a few plain words", () => {
    const hint = (reason: string) => noPlanText(reason, 10).hint;
    expect(
      hint("Status is stale or unavailable; predictions are suppressed."),
    ).toBe("Station data is out of date.");
    expect(
      hint("No forecast artifacts or historical rates are available."),
    ).toBe("Forecasts aren't available.");
    expect(
      hint(
        "No plan fits the 60-minute forecast window with available predictions.",
      ),
    ).toBe("The trip runs past our 60-min forecast.");
    expect(hint("No fresh return predictions available.")).toBe(
      "Dock forecasts are out of date.",
    );
    expect(noPlanText("No fresh return predictions available.", 10).title).toBe(
      "Can't plan this trip right now",
    );
  });

  it("keeps a reason it does not know", () => {
    expect(noPlanText("Something new.", 10)).toEqual({
      title: "No ride within a 10-min walk",
      hint: "Something new.",
    });
    expect(noPlanText(null, 10).hint).toBe(
      "Try a longer walk or another station.",
    );
  });
});

describe("errorText", () => {
  it("shortens the errors a rider can cause", () => {
    expect(errorText("origin and destination must differ")).toBe(
      "Start and destination are the same station.",
    );
    expect(
      errorText("location must be within 3 km of the 32-station service area"),
    ).toBe("That spot is outside the area we cover.");
    expect(
      errorText(
        "The app uses the development model. Calibration and final-test dates are reserved; choose a train/tune date before July 26.",
      ),
    ).toBe("Pick a replay date before July 26, 2021.");
    expect(
      errorText(
        "Outcome reveal is limited to the tune split. Calibration and final-test outcomes are reserved.",
      ),
    ).toBe("Outcomes can only be shown for July 12–25, 2021.");
    expect(errorText("No causal station history at the selected time.")).toBe(
      "No station data for that time.",
    );
  });

  it("drops a field prefix and keeps anything else as it is", () => {
    expect(errorText("origin: origin and destination must differ")).toBe(
      "Start and destination are the same station.",
    );
    expect(errorText("Replay data not prepared.")).toBe(
      "Replay data not prepared.",
    );
  });
});
