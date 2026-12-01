import { TriangleAlert } from "lucide-react";
import type { RouteChoice } from "./tripSheet";

// Switch between the recommended route and the others. It sits above the route
// because picking one changes everything below it, and the recommended route
// stays in the row so the rider can always pick it again.
export default function RouteChoices({
  choices,
  selected,
  onPick,
}: {
  choices: RouteChoice[];
  selected: number | null;
  onPick: (index: number | null) => void;
}) {
  if (!choices.length) return null;
  return (
    <div className="route-choices" role="group" aria-label="Routes">
      {choices.map((c) => {
        const on = c.index === selected;
        return (
          <button
            key={c.index ?? "best"}
            type="button"
            className={on ? "route-choice on" : "route-choice"}
            aria-pressed={on}
            title={c.warn ? `${c.note} · ${c.warn}` : c.note}
            onClick={() => onPick(c.index)}
          >
            <strong>{c.minutes} min</strong>
            {/* A weaker route keeps its name; a small mark says it is riskier. */}
            <small>
              {c.warn && (
                <TriangleAlert
                  className="choice-warn"
                  size={11}
                  aria-label={c.warn}
                />
              )}
              {c.note}
            </small>
          </button>
        );
      })}
    </div>
  );
}
