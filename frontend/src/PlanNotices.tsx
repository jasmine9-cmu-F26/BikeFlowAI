import { BrainCircuit, Footprints, Info } from "lucide-react";
import type { Plan, Route } from "./api";
import { rlFallbackText } from "./messages";

const METHOD_NAMES: Record<string, string> = {
  B1: "current counts",
  B2: "usual patterns",
  B3: "our forecast",
};
export const WALK_CHOICES = [5, 10, 15, 20];
const RISKY = 0.8;
const pct = (p: number) => Math.min(Math.round(p * 100), 99) + "%";
const weakest = (r: Route) =>
  Math.min(r.pickup?.probability ?? 1, r.dropoff.probability);

/** The plan is worth re-checking with a longer walk: nothing found, nothing to fall back on, or a risky end. */
export function needsWiderWalk(plan: Plan) {
  if (plan.status === "no_plan" || !plan.primary) return true;
  return plan.backups.length === 0 || weakest(plan.primary) < RISKY;
}

/** Only offer the longer walk when it clearly helps the rider. */
export function widerIsBetter(current: Plan, wider: Plan) {
  if (wider.status !== "ok" || !wider.primary) return false;
  if (current.status !== "ok" || !current.primary) return true;
  return (
    weakest(wider.primary) - weakest(current.primary) >= 0.05 ||
    wider.primary.total_minutes <= current.primary.total_minutes - 3 ||
    (current.backups.length === 0 && wider.backups.length > 0)
  );
}

export function nextWalk(walk: number) {
  return WALK_CHOICES.find((w) => w > walk) ?? null;
}

/** What walking further buys, in one word for the walking switch. */
export function widerReason(current: Plan, wider: Plan) {
  const a = current.status === "ok" ? current.primary : null;
  if (!a) return "possible" as const;
  const b = wider.primary!;
  // Keep the upstream explanation of which end improves, plus the local time-saving option.
  if (weakest(a) < RISKY && weakest(b) >= RISKY)
    return (a.pickup?.probability ?? 1) <= a.dropoff.probability
      ? ("bike" as const)
      : ("dock" as const);
  if (b.total_minutes <= a.total_minutes - 3) return "faster" as const;
  return weakest(b) - weakest(a) >= 0.05
    ? ("safer" as const)
    : ("backup" as const);
}

/** The concrete trade-off of the longer walk against the current plan. */
export function widerRows(current: Plan, wider: Plan) {
  const a = current.status === "ok" ? current.primary : null;
  const b = wider.primary!;
  const extra = (r: Route) =>
    (r.pickup?.walk_minutes ?? 0) + r.dropoff.walk_minutes;
  const rows: string[] = [];
  if (b.pickup && (!a?.pickup || a.pickup.id !== b.pickup.id))
    rows.push(
      `Pick up at ${b.pickup.name} · ${pct(b.pickup.probability)} bike` +
        (a?.pickup ? ` (now ${pct(a.pickup.probability)})` : ""),
    );
  if (!a || a.dropoff.id !== b.dropoff.id)
    rows.push(
      `Return at ${b.dropoff.name} · ${pct(b.dropoff.probability)} dock` +
        (a ? ` (now ${pct(a.dropoff.probability)})` : ""),
    );
  if (wider.backups.length > (a ? current.backups.length : 0))
    rows.push(
      `${wider.backups.length} alternative${wider.backups.length > 1 ? "s" : ""} instead of ${a ? current.backups.length : 0}`,
    );
  rows.push(
    `${Math.round(extra(b))} min total walking` +
      (a ? ` (now ${Math.round(extra(a))})` : ""),
  );
  return rows;
}

const REASON_TEXT = {
  possible: "makes this trip possible",
  bike: "gets you a bike",
  dock: "gets you a dock",
  safer: "is a safer bet",
  backup: "adds a backup option",
  faster: "saves at least 3 minutes overall",
};

/**
 * The walking limit as a compact switch: each choice replans in place, and a
 * longer walk that clearly helps is offered in one line the rider can tap.
 */
export function WalkChoice({
  walk,
  current,
  wider,
  onChange,
}: {
  walk: number;
  current: Plan | null;
  wider: { walk: number; plan: Plan } | null;
  onChange: (walk: number) => void;
}) {
  const reason = wider && current ? widerReason(current, wider.plan) : null;
  return (
    <div className="walk-choice">
      <div className="walk-segments" role="radiogroup" aria-label="Walk up to">
        <span className="walk-choice-label" aria-hidden>
          <Footprints size={13} /> Walk ≤
        </span>
        {WALK_CHOICES.map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={n === walk}
            aria-label={`${n} minutes`}
            className={
              (n === walk ? "selected" : "") +
              (wider?.walk === n ? " suggested" : "")
            }
            onClick={() => onChange(n)}
          >
            {n}
          </button>
        ))}
        <span className="walk-choice-unit" aria-hidden>
          min
        </span>
      </div>
      {wider && current && reason && (
        <div className="walk-comparison">
          <button
            type="button"
            className="walk-choice-hint"
            onClick={() => onChange(wider.walk)}
          >
            Allow {wider.walk} min per end: {REASON_TEXT[reason]}
          </button>
          <ul>
            {widerRows(current, wider.plan).map((row) => (
              <li key={row}>{row}</li>
            ))}
          </ul>
          <p>
            {wider.plan.primary?.total_minutes} min trip · pickup walk{" "}
            {wider.plan.primary?.pickup?.walk_minutes ?? 0} min · return walk{" "}
            {wider.plan.primary?.dropoff.walk_minutes} min
          </p>
        </div>
      )}
    </div>
  );
}

/** Says plainly whether the RL policy made this decision, and why not if it did not. */
export function MethodNotice({ plan, walk }: { plan: Plan; walk: number }) {
  if (plan.requested_method !== "RL" || plan.status !== "ok") return null;
  if (plan.actual_method.startsWith("RL")) {
    return (
      <div className="method-notice rl">
        <BrainCircuit size={14} />
        <span>
          The AI policy chose the{" "}
          {plan.actual_method === "RL_wait+B3_provisional" ? "wait" : "pickup"}{" "}
          for a {walk}-min walk.
        </span>
      </div>
    );
  }
  const reason = plan.warnings.find((w) => w.startsWith("RL unavailable"));
  return (
    <div className="method-notice fallback">
      <Info size={14} />
      <span>
        Planned with {METHOD_NAMES[plan.actual_method] ?? plan.actual_method}{" "}
        instead of the AI policy.
        {reason ? " " + rlFallbackText(reason) : ""}
      </span>
    </div>
  );
}
