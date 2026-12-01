import type { Plan, Route } from "./api";

/**
 * After "No bike at pickup" / "No dock at return": what happened, then only
 * what moved, so the rider is not left to spot a different station name on
 * their own. The route under the notice already shows the wait, the times and
 * how likely each station is, so none of that is repeated here.
 */
export function replanChange(
  previous: Route,
  phase: "pickup" | "return",
  next: Plan,
) {
  const failed = (phase === "pickup" ? previous.pickup : previous.dropoff)!;
  const headline = `${phase === "pickup" ? "No bike" : "No dock"} at ${failed.name}`;
  const route = next.status === "ok" ? next.primary : null;
  // The no-ride message under the notice says why; do not say it twice.
  if (!route) return { headline, rows: [] };
  const rows: string[] = [];
  if (phase === "pickup")
    rows.push(
      route.pickup
        ? `Pick up at ${route.pickup.name} instead, a ${Math.round(route.pickup.walk_minutes)}\u2011min walk`
        : "Keep going without a bike",
    );
  if (route.dropoff.id !== previous.dropoff.id) {
    // A return's walk is on to the destination; 0 means the dock is the destination.
    const walk = Math.round(route.dropoff.walk_minutes);
    rows.push(
      phase === "pickup"
        ? `Return at ${route.dropoff.name} instead`
        : `Return at ${route.dropoff.name} instead, ${walk === 0 ? "right at your destination" : `a ${walk}\u2011min walk to your destination`}`,
    );
  }
  return { headline, rows };
}
