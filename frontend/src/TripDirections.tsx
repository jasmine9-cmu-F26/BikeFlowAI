import { useCallback, useEffect, useRef, useState } from "react";
import { Route as RouteIcon } from "lucide-react";
import { api, type Endpoint, type Point, type Route } from "./api";

export type DirectionLeg = {
  phase: "pickup_walk" | "ride" | "destination_walk";
  shape: [number, number][];
  meters: number;
  steps: { instruction: string; meters: number }[];
};

type DirectionsState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; legs: DirectionLeg[] }
  | null;

const location = ({ lat, lon }: Point) => ({ lat, lon });

export function useTripDirections() {
  const [state, setState] = useState<DirectionsState>(null);
  const pending = useRef<AbortController | null>(null);
  const close = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    setState(null);
  }, []);
  useEffect(() => () => pending.current?.abort(), []);

  async function open(origin: Endpoint, destination: Endpoint, route: Route) {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setState({ status: "loading" });
    try {
      const { legs } = await api<{ legs: DirectionLeg[] }>(
        "/directions",
        {
          origin,
          destination,
          pickup: route.pickup && location(route.pickup),
          dropoff: location(route.dropoff),
        },
        request.signal,
      );
      if (!request.signal.aborted) setState({ status: "ready", legs });
    } catch {
      if (!request.signal.aborted) setState({ status: "error" });
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }

  return { state, open, close };
}

function distanceText(meters: number) {
  const miles = meters / 1609.344;
  return miles < 0.1
    ? `${Math.round(meters / 0.3048)} ft`
    : `${miles.toFixed(1)} mi`;
}

export default function TripDirections({
  state,
  route,
  loadingPlan,
  onOpen,
  onClose,
}: {
  state: DirectionsState;
  route: Route;
  loadingPlan: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const titles = {
    pickup_walk: `Walk to ${route.pickup?.name ?? "pickup"}`,
    ride: `Ride to ${route.dropoff.name}`,
    destination_walk: "Walk to your destination",
  };
  const alreadyThere = {
    pickup_walk: "You start at your pickup station.",
    ride: "You are already at the return station.",
    destination_walk: "Your return station is your destination.",
  };
  const firstLegWithSteps =
    state?.status === "ready" && state.legs.find((leg) => leg.steps.length);
  return (
    <div className="trip-directions">
      <button
        type="button"
        className="secondary-btn"
        aria-expanded={state !== null}
        onClick={state ? onClose : onOpen}
        disabled={!state && loadingPlan}
      >
        <RouteIcon size={16} aria-hidden="true" />
        {state ? "Hide directions" : "View directions"}
      </button>
      {state?.status === "loading" && (
        <p role="status">Loading street directions…</p>
      )}
      {state?.status === "error" && (
        <div>
          <p role="alert">Street directions are unavailable.</p>
          <button
            type="button"
            className="text-link"
            onClick={onOpen}
            disabled={loadingPlan}
          >
            Try again
          </button>
        </div>
      )}
      {state?.status === "ready" && (
        <>
          <div
            className="directions-legs"
            aria-label="Street directions"
            role="group"
          >
            {state.legs.map((leg) => (
              <details
                key={leg.phase}
                open={leg === firstLegWithSteps || !leg.steps.length}
              >
                <summary>
                  <span>{titles[leg.phase]}</span>
                  {leg.meters > 0 && <small>{distanceText(leg.meters)}</small>}
                </summary>
                {leg.steps.length ? (
                  <ol>
                    {leg.steps.map((step, i) => (
                      <li key={i}>
                        <span>{step.instruction}</span>
                        {step.meters > 0 && (
                          <small>{distanceText(step.meters)}</small>
                        )}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p>{alreadyThere[leg.phase]}</p>
                )}
              </details>
            ))}
          </div>
          <small className="directions-credit">
            Street directions by Valhalla ·{" "}
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
            >
              © OpenStreetMap contributors
            </a>
          </small>
        </>
      )}
    </div>
  );
}
