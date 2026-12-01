import { describe, expect, it } from "vitest";
import {
  errorText,
  noPlanText,
  rlFallbackText,
  warningText,
} from "../src/messages";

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

describe("warningText", () => {
  it("puts the backend's notes in a few plain words", () => {
    expect(
      warningText(
        "Historical replay of summer 2021; travel times and availability are estimates.",
      ),
    ).toBe("A replay of summer 2021. Times and counts are estimates.");
    expect(
      warningText(
        "Observed at the quantized prediction horizon (±5 min); not exact stock at the estimated arrival. This does not simulate inventory changes caused by the rider.",
      ),
    ).toBe(
      "Checked against the 10-minute record nearest your arrival. Your own bike isn't counted.",
    );
    expect(
      warningText(
        "Stations older than five minutes are excluded from planning; last-known counts remain visible.",
      ),
    ).toBe("Stations not updated in 5 min are left out of plans.");
  });

  it("keeps the numbers of the live check, without the file path", () => {
    expect(
      warningText(
        "Live predictions use a model trained on summer 2021. On 31 days of Oct–Nov 2026 data it still beat current-count baselines by about 22% (reports/live_validation_2026); conditions keep changing.",
      ),
    ).toBe(
      "Trained on summer 2021. Tested on 31 days of Oct–Nov 2026, its error was still about 22% lower than using current counts.",
    );
    expect(
      warningText(
        "Live probabilities use calibrators refit on 2026-10-31 to 2026-11-09 live data.",
      ),
    ).toBe("Chances re-tuned on live data from Oct 31 to Nov 9, 2026.");
  });

  it("drops the AI policy's notes the RL notice already gives, and shortens the rest", () => {
    expect(
      warningText(
        "RL recommends waiting 10 minutes. The station itinerary is provisional B3; refresh the plan after waiting.",
      ),
    ).toBe("Check the plan again after the wait.");
    expect(
      warningText(
        "PPO selects the current pickup action. Future return choices are provisional B3; replan at return time for a current-state policy decision.",
      ),
    ).toBe("The return may change. Check again before you return.");
    expect(
      warningText(
        "RL unavailable; using B3: RL requires calibrated forecaster probabilities.",
      ),
    ).toBe("");
    expect(
      warningText(
        "Forecaster unavailable; using training-only historical rates (B2).",
      ),
    ).toBe("Forecasts are offline, so this plan uses usual patterns.");
  });

  it("keeps a note it does not know", () => {
    expect(warningText("Something new.")).toBe("Something new.");
  });
});

describe("rlFallbackText", () => {
  it("says why the AI policy didn't plan, without codes", () => {
    const why = (reason: string) =>
      rlFallbackText(`RL unavailable; using B3: ${reason}.`);
    expect(
      why(
        "RL current-action serving requires a station origin and departure at the decision grid time",
      ),
    ).toBe("It only plans from a station, at times ending in 6.");
    expect(
      why(
        "Failure-state slot history is not available in this request; using greedy replanning",
      ),
    ).toBe("It doesn't replan after a failed stop yet.");
    expect(why("RL requires calibrated forecaster probabilities")).toBe(
      "It isn't loaded right now.",
    );
    expect(rlFallbackText(undefined)).toBe("");
  });
});
