// Why the route skips the station you'd use by default, in one line on the
// route card. The numbers behind it stay under "Why this route?".
import type { Plan, Route, Station } from "./api";

/**
 * The chance a station lets you down, which reads truer than the chance it
 * works: 88% sounds safe, 12% full sounds like a reason to move. Never zero.
 */
export function failChance(p: number) {
  const pct = Math.round((1 - p) * 100);
  return pct < 1 ? "under 1%" : `${pct}%`;
}

export type Reason = { title: string; detail?: string };

// The planner reaches a station at a 10-minute forecast step; read it at the
// step the planner used for any route through it.
function horizon(
  plan: Plan,
  id: string,
  end: "pickup" | "dropoff",
  fallback: number,
) {
  return (
    [plan.primary, ...plan.backups].find((r) => r?.[end]?.id === id)?.[end]
      ?.horizon_minutes ?? fallback
  );
}

/**
 * One reason per end the route moved away from: the station nearest your start
 * (for the bike) and your destination (for the dock). Nothing when the route
 * uses them, or when the station looked fine (under 1% risk).
 */
export function routeReasons(
  route: Route,
  plan: Plan,
  origin: Station | undefined,
  destination: Station | undefined,
): Reason[] {
  const reasons: Reason[] = [];
  if (route.pickup && origin && route.pickup.id !== origin.id) {
    if (origin.bikes === 0)
      reasons.push({ title: `No bikes at ${origin.name} now.` });
    else {
      const h = horizon(
        plan,
        origin.id,
        "pickup",
        route.pickup.horizon_minutes,
      );
      const p = origin.forecast[h]?.p_bike;
      if (p != null && failChance(p) !== "under 1%")
        reasons.push({
          title: `${origin.name} may run out.`,
          detail: `${failChance(p)} chance it's empty when you get there.`,
        });
    }
  }
  if (destination && route.dropoff.id !== destination.id) {
    if (destination.docks === 0)
      reasons.push({ title: `${destination.name} is full now.` });
    else {
      const h = horizon(
        plan,
        destination.id,
        "dropoff",
        route.dropoff.horizon_minutes,
      );
      const p = destination.forecast[h]?.p_dock;
      if (p != null && failChance(p) !== "under 1%")
        reasons.push({
          title: `${destination.name} may fill up.`,
          detail: `${failChance(p)} chance it's full when you arrive.`,
        });
    }
  }
  return reasons;
}
