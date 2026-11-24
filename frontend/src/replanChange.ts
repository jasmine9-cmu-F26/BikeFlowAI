import { clock, type Plan, type Route } from "./api";

type Stop = NonNullable<Route["pickup"]>;
const pct = (p: number) =>
  Math.min(Math.round(p * 100), p < 1 ? 99 : 100) + "%";
// A pickup's walk is from where the rider stands; a return's is on to the
// destination, so 0 there means the dock is the destination itself.
const walkText = (what: "Pickup" | "Return", minutes: number) => {
  const m = Math.round(minutes);
  if (what === "Pickup") return `${m} min walk away`;
  return m === 0 ? "at your destination" : `${m} min walk to your destination`;
};
const move = (what: "Pickup" | "Return", from: Stop, to: Stop, noun: string) =>
  `${what}: ${from.name} → ${to.name} · ${walkText(what, to.walk_minutes)} · ${pct(to.probability)} ${noun}`;

/**
 * After "No bike at pickup" / "No dock at return": what the new plan changed,
 * so the rider is not left to spot a different station name on their own.
 */
export function replanChange(
  previous: Route,
  phase: "pickup" | "return",
  next: Plan,
) {
  const failed = (phase === "pickup" ? previous.pickup : previous.dropoff)!;
  const missing = phase === "pickup" ? "No bike" : "No dock";
  const reached = `Planned from ${clock(failed.estimated_arrival_time)}, when you reached ${failed.name}`;
  const route = next.status === "ok" ? next.primary : null;
  if (!route)
    return {
      headline: `${missing} at ${failed.name}, and no other station fits your walking limit`,
      rows: [reached],
    };
  const rows: string[] = [];
  if (phase === "pickup" && route.pickup) {
    rows.push(move("Pickup", failed, route.pickup, "bike"));
    if (route.wait_minutes > 0)
      rows.push(`Wait ${Math.round(route.wait_minutes)} min there first`);
  }
  // A full dock leaves the rider on the bike: only the return can move.
  rows.push(
    phase === "pickup" && route.dropoff.id === previous.dropoff.id
      ? `Return: still ${route.dropoff.name}`
      : move("Return", previous.dropoff, route.dropoff, "dock"),
  );
  rows.push(reached);
  const instead =
    phase === "pickup"
      ? route.pickup
        ? `pick up at ${route.pickup.name} instead`
        : "keep going without a bike"
      : `return at ${route.dropoff.name} instead`;
  return { headline: `${missing} at ${failed.name}, so ${instead}`, rows };
}
