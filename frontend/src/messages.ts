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
