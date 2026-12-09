// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { markOnboardingSeen } from "../src/Onboarding";
import type { Endpoint, Plan, Route, Snapshot, Station, Stop } from "../src/api";
import type { Attempt, Outcome } from "../src/reveal";

const { renderMap } = vi.hoisted(() => ({
  renderMap: vi.fn(
    (_props: {
      origin: Endpoint;
      destination: Endpoint;
      route: Route | null;
      focusEndpoints?: boolean;
    }) => null,
  ),
}));

vi.mock("../src/BaseMap", () => ({ default: () => null }));
vi.mock("../src/Map", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/Map")>()),
  default: renderMap,
}));

const decisionTime = "2021-07-20T08:06:00-05:00";
const station = (id: string, name: string): Station => ({
  id,
  name,
  lat: 41.88,
  lon: -87.63,
  bikes: 5,
  docks: 5,
  pickup: true,
  return: true,
  data_age_seconds: 30,
  forecast: {},
});
const pickup = station("chicago:14", "Pickup Station");
const recommendedDock = station("chicago:21", "Recommended Dock");
const alternativeDock = {
  ...station("chicago:29", "Alternative Dock"),
  lon: -87.62,
};
const stations = [pickup, recommendedDock, alternativeDock];
const stop = (s: Station, walk_minutes: number): Stop => ({
  ...s,
  walk_minutes,
  probability: 0.95,
  horizon_minutes: 10,
  estimated_arrival_time: "2021-07-20T08:16:00-05:00",
  effective_prediction_time: "2021-07-20T08:16:00-05:00",
});
const recommended: Route = {
  pickup: stop(pickup, 0),
  dropoff: stop(recommendedDock, 0),
  wait_minutes: 0,
  ride_minutes: 10,
  ride_method: "geometric_estimate",
  total_minutes: 10,
};
const plan: Plan = {
  status: "ok",
  requested_method: "B3",
  actual_method: "B3",
  mode: "replay",
  primary: recommended,
  backups: [
    { ...recommended, dropoff: stop(alternativeDock, 2), total_minutes: 12 },
  ],
  warnings: [],
  no_plan_reason: null,
  request_id: "replay-test",
  decision_time: decisionTime,
  latency_ms: 1,
  model_version: null,
  data_age_seconds: 30,
};
const snapshot: Snapshot = {
  mode: "replay",
  decision_time: decisionTime,
  stations,
  stale: false,
  active_method: "B3",
  model_version: null,
  warnings: [],
};

type PendingReveal = {
  attempts: Attempt[];
  resolve: (response: Response) => void;
};

function outcomeResponse({ attempts }: PendingReveal) {
  const outcomes = attempts.map((attempt): Outcome => {
    const full = attempt.station_id === recommendedDock.id;
    return {
      ...attempt,
      observed: full ? 0 : 3,
      status: full ? "unavailable" : "available",
    };
  });
  return Response.json({ outcomes, warning: "" });
}

describe("trip planner interactions", () => {
  let root: Root;
  let container: HTMLDivElement;
  let requests: PendingReveal[];
  let streetRequests: {
    body: unknown;
    signal: AbortSignal;
    resolve: (response: Response) => void;
  }[];

  beforeEach(() => {
    requests = [];
    streetRequests = [];
    renderMap.mockClear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      if (path === "/api/health")
        return Response.json({ status: "ready", replay_data_ready: true });
      if (path === "/api/registry") return Response.json({ stations });
      if (path.startsWith("/api/stations?")) return Response.json(snapshot);
      if (path === "/api/plan") {
        const { method } = JSON.parse(init?.body as string);
        return Response.json(
          method === "B1"
            ? {
                ...plan,
                requested_method: "B1",
                actual_method: "B1",
                backups: [],
              }
            : plan,
        );
      }
      if (path === "/api/replay/reveal") {
        const { attempts } = JSON.parse(init?.body as string);
        // Let these settle explicitly, even if the app cancels the request.
        return new Promise<Response>((resolve) =>
          requests.push({ attempts, resolve }),
        );
      }
      if (path === "/api/directions") {
        return new Promise<Response>((resolve) =>
          streetRequests.push({
            body: JSON.parse(init?.body as string),
            signal: init!.signal!,
            resolve,
          }),
        );
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    markOnboardingSeen();
    container = document.body.appendChild(document.createElement("div"));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  function button(label: string | RegExp) {
    return [...container.querySelectorAll("button")].find((el) =>
      typeof label === "string"
        ? el.textContent?.trim() === label || el.title === label
        : label.test(el.textContent ?? ""),
    );
  }

  const checkButton = () => button(/Check(?:ing)? the 2021 records/);
  const verdict = () => container.querySelector(".what-happened")?.textContent;
  const click = (el: HTMLButtonElement) => act(async () => el.click());
  async function openPlanner() {
    root = createRoot(container);
    await act(async () => root.render(<App />));
  }

  it("previews both current endpoints after each phone edit, before planning a ride", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(max-width: 580px)",
      addEventListener() {},
      removeEventListener() {},
    }));
    await openPlanner();

    const from = container.querySelector<HTMLSelectElement>("#origin")!;
    const to = container.querySelector<HTMLSelectElement>("#destination")!;
    const map = container.querySelector<HTMLElement>(".map-panel")!;
    map.scrollIntoView = vi.fn();
    const select = (field: HTMLSelectElement, id: string) =>
      act(async () => {
        field.value = id;
        field.dispatchEvent(new Event("change", { bubbles: true }));
      });
    const expectPreview = (origin: string, destination: string) => {
      expect(renderMap.mock.lastCall?.[0]).toMatchObject({
        origin,
        destination,
        route: null,
        focusEndpoints: true,
      });
    };

    expect(from.value).toBe(pickup.id);
    expect(to.value).toBe(recommendedDock.id);
    expect(button("Expand map")).toBeUndefined();
    expectPreview(pickup.id, recommendedDock.id);

    await select(from, alternativeDock.id);
    expectPreview(alternativeDock.id, recommendedDock.id);

    await select(to, pickup.id);
    expectPreview(alternativeDock.id, pickup.id);
    expect(map.scrollIntoView).not.toHaveBeenCalled();
  });

  async function openReplayPlan() {
    await openPlanner();
    await click(button("Find my ride")!);
  }

  const finish = (...pending: PendingReveal[]) =>
    act(async () => {
      for (const request of pending) request.resolve(outcomeResponse(request));
    });

  async function startRecommendedCheck() {
    await click(checkButton()!);
    expect(checkButton()?.disabled).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].attempts.map((a) => a.station_id)).toContain(
      recommendedDock.id,
    );
  }

  async function selectAlternative() {
    const choice = button("Dock at Alternative Dock")!;
    await click(choice);
    expect(choice.getAttribute("aria-pressed")).toBe("true");
  }

  async function startAlternativeCheck() {
    expect(checkButton()?.disabled).toBe(false);
    await click(checkButton()!);
    expect(requests).toHaveLength(3);
    expect(requests[1].attempts.map((a) => a.station_id)).toContain(
      alternativeDock.id,
    );
  }

  function expectAlternativeVerdict() {
    expect(verdict()).toContain("This plan worked");
    expect(verdict()).toContain("Alternative Dock had 3 open docks");
    expect(verdict()).toContain(
      "The recommended route returns at Recommended Dock, which was full by then.",
    );
  }

  it("ignores a delayed result after switching and can check the alternative independently", async () => {
    await openReplayPlan();
    await startRecommendedCheck();
    await selectAlternative();
    await finish(requests[0]);
    expect(verdict()).toBeUndefined();
    await startAlternativeCheck();
    await finish(requests[1], requests[2]);
    expectAlternativeVerdict();
  });

  it("can check the alternative immediately and keeps its result when the old result arrives last", async () => {
    await openReplayPlan();
    await startRecommendedCheck();
    await selectAlternative();
    await startAlternativeCheck();
    await finish(requests[1], requests[2]);
    expectAlternativeVerdict();
    await finish(requests[0]);
    expectAlternativeVerdict();
  });

  it("keeps the current check pending when the old request fails", async () => {
    await openReplayPlan();
    await startRecommendedCheck();
    await selectAlternative();
    await startAlternativeCheck();
    await act(async () => {
      requests[0].resolve(
        Response.json(
          { detail: { error: "Old route failed" } },
          { status: 500 },
        ),
      );
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(checkButton()?.disabled).toBe(true);
    await finish(requests[1], requests[2]);
    expectAlternativeVerdict();
  });

  it("shows the result and counts-only comparison when the rider stays on the recommended route", async () => {
    await openReplayPlan();
    await startRecommendedCheck();
    await click(button("Recommended")!);
    expect(checkButton()?.disabled).toBe(true);
    await finish(requests[0]);
    expect(verdict()).toContain("This plan would have failed");
    expect(verdict()).toContain("A counts-only app picks the same stations.");
  });

  it("requests street directions for the chosen dock and the original final destination", async () => {
    await openReplayPlan();
    await selectAlternative();
    expect(streetRequests).toHaveLength(0);
    await click(button("View directions")!);
    expect(streetRequests[0].body).toEqual({
      origin: pickup.id,
      destination: recommendedDock.id,
      pickup: { lat: pickup.lat, lon: pickup.lon },
      dropoff: { lat: alternativeDock.lat, lon: alternativeDock.lon },
    });
    await act(async () => {
      streetRequests[0].resolve(
        Response.json({
          legs: [
            { phase: "pickup_walk", meters: 0, shape: [], steps: [] },
            {
              phase: "ride",
              meters: 650,
              shape: [],
              steps: [
                { instruction: "Turn left onto the bike path.", meters: 30 },
              ],
            },
            {
              phase: "destination_walk",
              meters: 150,
              shape: [],
              steps: [{ instruction: "Walk to the destination.", meters: 150 }],
            },
          ],
        }),
      );
    });
    const legs = container.querySelector(".directions-legs")!;
    expect(
      [...legs.querySelectorAll("summary span")].map(
        (node) => node.textContent,
      ),
    ).toEqual([
      "Walk to Pickup Station",
      "Ride to Alternative Dock",
      "Walk to your destination",
    ]);
    expect(legs.textContent).toContain("Turn left onto the bike path.");
    expect(checkButton()?.disabled).toBe(false);
    await click(button("Hide directions")!);
    expect(container.querySelector(".directions-legs")).toBeNull();
  });

  it("clears pending directions when switching routes and supports retrying a failure", async () => {
    await openReplayPlan();
    await click(button("View directions")!);
    await selectAlternative();
    expect(streetRequests[0].signal.aborted).toBe(true);
    await act(async () =>
      streetRequests[0].resolve(Response.json({}, { status: 502 })),
    );
    expect(container.querySelector(".trip-directions [role=alert]")).toBeNull();
    await click(button("View directions")!);
    await act(async () =>
      streetRequests[1].resolve(Response.json({}, { status: 502 })),
    );
    expect(
      container.querySelector(".trip-directions [role=alert]")?.textContent,
    ).toContain("unavailable");
    await click(button("Try again")!);
    expect(streetRequests).toHaveLength(3);
  });
});
