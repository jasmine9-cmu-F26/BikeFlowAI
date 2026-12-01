export type LabelSide = "right" | "left";

type Point = { lat: number; lon: number };

/**
 * Which side of a map pin its tag goes on. Tags are wide and flat, so a leg of
 * the route that heads sideways out of the pin would run under the tag. Like a
 * navigation app, put the tag on the side the route leaves free: each leg
 * weighs in by how much it points left or right.
 */
export function labelSide(at: Point, legs: Point[]): LabelSide {
  // Degrees of longitude shrink with latitude; scale them to match latitude.
  const k = Math.cos((at.lat * Math.PI) / 180);
  let right = 0;
  let left = 0;
  for (const q of legs) {
    const dx = (q.lon - at.lon) * k;
    const len = Math.hypot(dx, q.lat - at.lat);
    if (len < 1e-9) continue;
    if (dx > 0) right += dx / len;
    else left -= dx / len;
  }
  return right > left ? "left" : "right";
}
