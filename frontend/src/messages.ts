// Backend reasons and errors in a rider's words. Matched on a stable phrase of
// the backend text; anything not listed here is shown as the backend wrote it,
// so new backend messages still reach the rider.

const DATA_PROBLEMS: [string, string][] = [
  ["Status is stale", "Station data is out of date."],
  ["No forecast artifacts", "Forecasts aren't available."],
  ["60-minute forecast window", "The trip runs past our 60-min forecast."],
  ["No fresh return predictions", "Dock forecasts are out of date."],
];

/** Title and one line for "no ride": what is wrong, then what to try. */
export function noPlanText(reason: string | null, walk: number) {
  const data = DATA_PROBLEMS.find(([key]) => reason?.includes(key));
  if (data) return { title: "Can't plan this trip right now", hint: data[1] };
  if (reason?.includes("No untried return station"))
    return {
      title: `No other dock within a ${walk}-min walk`,
      hint: "Try a longer walk.",
    };
  const known = !reason || reason.includes("No operational candidates");
  return {
    title: `No ride within a ${walk}-min walk`,
    hint: known ? "Try a longer walk or another station." : reason,
  };
}

const ERRORS: [string, string][] = [
  [
    "origin and destination must differ",
    "Start and destination are the same station.",
  ],
  ["service area", "That spot is outside the area we cover."],
  ["before July 26", "Pick a replay date before July 26, 2021."],
  [
    "Outcome reveal is limited",
    "Outcomes can only be shown for July 12–25, 2021.",
  ],
  ["No causal station history", "No station data for that time."],
];

export function errorText(message: string) {
  // Validation errors arrive as "field: message".
  const bare = message.replace(/^\w+: /, "");
  return ERRORS.find(([key]) => bare.includes(key))?.[1] ?? bare;
}

// Notes shown under "Why this route?". An empty string hides a note that the
// RL notice above it already gives.
const WARNINGS: [string, string][] = [
  [
    "Historical replay of summer 2021",
    "A replay of summer 2021. Times and counts are estimates.",
  ],
  [
    "quantized prediction horizon",
    "Checked against the 10-minute record nearest your arrival. Your own bike isn't counted.",
  ],
  [
    "Stations older than five minutes",
    "Stations not updated in 5 min are left out of plans.",
  ],
  ["RL recommends waiting", "Check the plan again after the wait."],
  [
    "PPO selects the current pickup",
    "The return may change. Check again before you return.",
  ],
  ["RL unavailable", ""],
  [
    "Forecaster unavailable",
    "Forecasts are offline, so this plan uses usual patterns.",
  ],
];

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const day = (m: string, d: string) => `${MONTHS[Number(m) - 1]} ${Number(d)}`;

export function warningText(note: string) {
  // The live check's numbers change as it is rerun, so they are read, not fixed.
  const live = note.match(/On (\d+) days of (\S+ \d{4}) data .*?about (\d+)%/);
  if (live)
    return `Trained on summer 2021. Tested on ${live[1]} days of ${live[2]}, its error was still about ${live[3]}% lower than using current counts.`;
  const refit = note.match(
    /refit on \d{4}-(\d\d)-(\d\d) to (\d{4})-(\d\d)-(\d\d)/,
  );
  if (refit)
    return `Chances re-tuned on live data from ${day(refit[1], refit[2])} to ${day(refit[4], refit[5])}, ${refit[3]}.`;
  return WARNINGS.find(([key]) => note.includes(key))?.[1] ?? note;
}

const RL_REASONS: [string, string][] = [
  [
    "requires a station origin",
    "It only plans from a station, at times ending in 6.",
  ],
  ["Failure-state slot history", "It doesn't replan after a failed stop yet."],
  [
    "PPO bridge",
    "It needs a station start, a 5, 10 or 15-min walk, and a time ending in 6.",
  ],
  ["requires real model artifacts", "It isn't loaded right now."],
  ["calibrated forecaster", "It isn't loaded right now."],
];

/** Why the AI policy handed the plan to another method, from its warning. */
export function rlFallbackText(warning: string | undefined) {
  if (!warning) return "";
  const reason = warning.replace(/^RL unavailable; using \w+: /, "");
  return RL_REASONS.find(([key]) => reason.includes(key))?.[1] ?? reason;
}
