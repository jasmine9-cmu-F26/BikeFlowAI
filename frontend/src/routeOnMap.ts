import type { Plan, Route } from "./api";

// The map keeps showing a trip for as long as a plan is on screen: the route
// the rider picked, else the recommended one.
export function routeOnMap(
  plan: Plan | null,
  open: Route | null,
): Route | null {
  if (open) return open;
  return plan?.primary ?? null;
}
