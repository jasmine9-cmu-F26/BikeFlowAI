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

const EMPTY_SOON = "chance it's empty when you get there.";
const FULL_SOON = "chance it's full when you arrive.";

/**
 * One calm line per end the route moved away from: the station nearest your
 * start (for the bike) and your destination (for the dock). Avoiding it is the
 * good news, so it reads as a reason, not a warning. Nothing when the route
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
      reasons.push({
        title: `Avoids ${origin.name}.`,
        detail: "No bikes there now.",
      });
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
          title: `Avoids ${origin.name}.`,
          detail: `${failChance(p)} ${EMPTY_SOON}`,
        });
    }
  }
  if (destination && route.dropoff.id !== destination.id) {
    if (destination.docks === 0)
      reasons.push({
        title: `Avoids ${destination.name}.`,
        detail: "It's full now.",
      });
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
          title: `Avoids ${destination.name}.`,
          detail: `${failChance(p)} ${FULL_SOON}`,
        });
    }
  }
  return reasons;
}

// Below this a stop is worth a warning: a 1 in 10 chance of a wasted trip.
// It is where the timeline stops saying "very likely".
const WARN_BELOW = 0.9;

export type StopWarning = Reason & {
  end: "pickup" | "return";
  // A few words for the route switcher and the map pin.
  short: string;
};

/**
 * Warnings for a route that is weaker than the recommended one: a stop it does
 * not share with that route, empty or full now, or at least 10% likely to let
 * you down and riskier than the recommended stop. The recommended route itself
 * never gets one.
 */
export function stopWarnings(
  route: Route,
  primary: Route | null,
): StopWarning[] {
  const warnings: StopWarning[] = [];
  const { pickup, dropoff } = route;
  if (pickup && pickup.id !== primary?.pickup?.id) {
    if (pickup.bikes === 0)
      warnings.push({
        end: "pickup",
        short: "no bikes now",
        title: `No bikes at ${pickup.name} now.`,
      });
    else if (
      pickup.probability < WARN_BELOW &&
      pickup.probability < (primary?.pickup?.probability ?? 1)
    )
      warnings.push({
        end: "pickup",
        short: "may run out",
        title: `${pickup.name} may run out.`,
        detail: `${failChance(pickup.probability)} ${EMPTY_SOON}`,
      });
  }
  if (dropoff.id !== primary?.dropoff.id) {
    if (dropoff.docks === 0)
      warnings.push({
        end: "return",
        short: "full now",
        title: `${dropoff.name} is full now.`,
      });
    else if (
      dropoff.probability < WARN_BELOW &&
      dropoff.probability < (primary?.dropoff.probability ?? 1)
    )
      warnings.push({
        end: "return",
        short: "may fill up",
        title: `${dropoff.name} may fill up.`,
        detail: `${failChance(dropoff.probability)} ${FULL_SOON}`,
      });
  }
  return warnings;
}
