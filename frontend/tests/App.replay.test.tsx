// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { markOnboardingSeen } from "../src/Onboarding";
import type { Plan, Route, Snapshot, Station, Stop } from "../src/api";
import type { Attempt, Outcome } from "../src/reveal";

vi.mock("../src/BaseMap", () => ({ default: () => null }));
vi.mock("../src/Map", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/Map")>()),
  default: () => null,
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
const alternativeDock = station("chicago:29", "Alternative Dock");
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

describe("checking Replay routes", () => {
  let root: Root;
  let container: HTMLDivElement;
  let requests: PendingReveal[];

  beforeEach(async () => {
    requests = [];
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
      throw new Error(`Unexpected request: ${path}`);
    });
    markOnboardingSeen();
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root.render(<App />));
    await click(button("Find my ride")!);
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
    await startRecommendedCheck();
    await selectAlternative();
    await finish(requests[0]);
    expect(verdict()).toBeUndefined();
    await startAlternativeCheck();
    await finish(requests[1], requests[2]);
    expectAlternativeVerdict();
  });

  it("can check the alternative immediately and keeps its result when the old result arrives last", async () => {
    await startRecommendedCheck();
    await selectAlternative();
    await startAlternativeCheck();
    await finish(requests[1], requests[2]);
    expectAlternativeVerdict();
    await finish(requests[0]);
    expectAlternativeVerdict();
  });

  it("keeps the current check pending when the old request fails", async () => {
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
    await startRecommendedCheck();
    await click(button("Recommended")!);
    expect(checkButton()?.disabled).toBe(true);
    await finish(requests[0]);
    expect(verdict()).toContain("This plan would have failed");
    expect(verdict()).toContain("A counts-only app picks the same stations.");
  });
});
