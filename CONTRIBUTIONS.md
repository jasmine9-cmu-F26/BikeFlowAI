# Team contributions

Five people built BikeFlow AI. This file records who owns which part of the system, the
decisions each person made, and where the repository proves it. Every claim below is
checkable with `git log --author` or by opening the listed path.

Individual AI-tool use is recorded per person here and in aggregate in `AI_USAGE.md`.

> **Before the session:** the "Decisions I made" and "AI tools" lines are written from the
> repository record. Each member must read their own section and correct it in their own
> words. The defence asks you to say these things yourself, and a contribution description
> that does not match what you say out loud costs more than an empty one.

## Summary

| Member | Commits on `main` | Files touched | Primary area |
|---|---:|---:|---|
| Feifan Yang | 37 | 54 | Reinforcement learning pipeline; frontend UI and interaction |
| Zhouheng Tao | 25 | 98 | Live-data providers, external evaluation (2026 validation, dock pressure), onboarding |
| Jasmine Zhang | 13 | 246 | Data audit, frozen protocol, feature/label pipeline, GBFS collectors |
| Liye Fu | 12 | 51 | Planning API, serving bundle, packaging and deployment |
| Xiaohan Zhou | 5 | 18 | Frozen final evaluation, replay verification fixes, container CI |

Commit counts are `git log --author=<name> --oneline | wc -l` on `main` at the demonstrated
version. File counts include data manifests, which is why the data owner has the largest
number for the fewest commits.

---

## Feifan Yang: reinforcement learning and the interface

**What I built**

- The causal replay environment (`scripts/rl/replay_env.py`): one simulated rider against
  audited outcomes, with a decision view and an outcome view kept physically apart.
- The three greedy baselines and their shared scoring rule (`scripts/rl/policies.py`), so
  B1, B2 and B3 differ only in where the failure probability comes from.
- PPO training (`scripts/rl/train_ppo.py`) on training-week forward-chained scores.
- Grid request generation from training demand, and the walking-penalty sweep
  (`scripts/rl/evaluate.py`, `sweep.py`).
- The whole rider-facing interface: the map-first trip sheet, the one-line route reason
  (`frontend/src/why.ts`), route switching (`RouteChoices.tsx`), backend-message mapping
  (`messages.ts`), the 2021 outcome reveal (`reveal.ts`), automatic replan
  (`autoReplan.ts`), and the stylesheet (`style.css`).

**Evidence**

- `feat(rl): add causal replay environment on the forecaster's outputs`
- `feat(rl): add greedy B1/B2/B3 policies and replay evaluator`
- `feat(rl): train MaskablePPO on the training-week replay`
- `feat(rl): draw replay requests from training demand by default`
- `feat(rl): sweep the walking penalty across PPO seeds`, `report(rl): lambda sweep on tune grid requests`
- `feat(ui): map-first trip sheet with a plain-language route card` and the UI commits merged as PR #3, #5, #6
- `feat(frontend): warn on weaker routes, not the recommended one`

**Decisions I made**

1. **Requests come from a demand grid, not from completed trips.** A completed-trip replay
   conditions on the trip having succeeded; on tune the origin is empty at the first
   horizon for 3.4% of those requests, against 18.3% of grid requests. The grid is the
   situation a rider actually faces.
2. **One greedy scoring rule, three probability sources.** It keeps B1/B2/B3 from
   differing in two ways at once, which is the only way the forecaster's contribution can
   be read off the comparison.
3. **The reason line states the failure probability, not the success probability.** "12%
   chance it's full" is a reason to move; "88% chance it's okay" is not. The decision is
   documented in `frontend/src/why.ts`.
4. **The recommended route never hides the direct one.** Oversight in this product is one
   tap: the rider sees the risk and can take the other route.

**What I would change**

The interface shows one number per stop. With the forecast we already produce, a small
band would be more honest about how sharp the estimate is.

**AI tools**

Used an AI coding assistant for scaffolding on the replay environment and the frontend
components, and for drafting report prose. Every number in a report was checked against the
CSV or JSON it comes from; the frontend logic that decides what a rider sees was written
against the tests in `frontend/tests/`.

---

## Zhouheng Tao: live data and external evaluation

**What I built**

- The live GBFS path (`backend/providers.py`): feed discovery, a 60-second in-memory
  cache with 75 minutes of look-back, station identity mapping with a 50 m geo check, and
  the health fields the demo reads.
- The 2026 live-data validation and its three refreshes (`reports/live_validation_2026/`),
  including the Live-only sigmoid recalibration (`scripts/model/recalibrate_live_2026.py`).
- The dock-pressure evaluation (`reports/dock_pressure/`): what happens at destinations
  with two or fewer free docks.
- The first-visit guide in the UI, and the dependency upgrade that cleared the npm audit
  advisories.

**Evidence**

- `feat(eval): score dock forecasts and full-dock arrivals under dock pressure`
- `chore(eval): refresh live validation with data through Nov 21 / 23 / 30`
- `feat(ui): first-visit guide that starts the dock story`
- `fix(deps): upgrade vitest to 5.1.0 to clear npm audit advisories`

**Decisions I made**

1. **Live mode gets its own calibrator, the trees stay frozen.** A five-year-old summer
   model under-predicts in the middle of the range in November; refitting two sigmoid
   parameters on 10 days fixed the calibration error from 1.63 to 0.65 percentage points
   with no retraining, checked on 21 held-out days.
2. **Recalibration is Live-only.** Replay keeps the 2021 calibrator, otherwise the
   reported 2021 numbers would describe a model that does not exist.
3. **The 2026 check is a transfer test, not a tuning set.** Nothing was trained or tuned on
   it, and the report says the year and the season moved together, so they cannot be
   separated.

**What I would change**

31 days in one demand regime is not a deployment-length validation. I would keep the
collector running through winter and score it monthly.

**AI tools**

Used an AI assistant for the report scaffolding and for the bootstrap plotting code; the
numbers in every table were regenerated from the script that produced them.

---

## Jasmine Zhang: data audit, protocol and collection

**What I built**

- The historical audit that turns 856,200 raw snapshots over 50 stations into a usable
  cohort, and the frozen app protocol (`data/manifests/chicago/app32/`).
- The causal feature and label builder (`scripts/data/build_audited_features.py`) and the
  training-only OD trip tables.
- The GBFS collectors: the Google Apps Script cloud collector, rolling health metrics, and
  the collector-handoff evidence.
- Most of the data-side tests in `tests/`.

**Evidence**

- `feat(data): add official Chicago audits and freeze app32 protocol`
- `feat(data): build causal app32 features and train-only OD tables`
- `feat(data): migrate live snapshots to free Google Apps Script collection`
- `feat(collector): add rolling health metrics and capture audit`
- `docs(data): publish final app32 audit and forecaster handoff`

**Decisions I made**

1. **The 32 stations are an identity intersection, not a performance filter.** The
   protocol records the rule verbatim: no label, test or model-performance filter. Choosing
   stations after seeing results would have invalidated every number downstream.
2. **Missing observations are dropped, never filled.** No zero-fill and no forward fill;
   a station that is not reporting is not a station that is empty.
3. **Features and labels live in separate Parquet families.** A leak then needs a
   deliberate join rather than an accidental column reference.
4. **60-minute purge between splits**, equal to the longest forecast horizon, so a
   training label never reaches into the next split.

**What I would change**

The publication latency of the historical feed was never measured, and the protocol says
so. A second source with known timestamps would let us turn that assumption into a
measurement.

**AI tools**

Used an AI assistant for audit query scaffolding and for report structure. Each audit
assertion was run against the real tables and the expected result is zero; the counts in
the reports come from those runs.

---

## Liye Fu: planning API, bundle and deployment

**What I built**

- The planning API (`backend/main.py`, `backend/core.py`): request validation, the
  candidate and pair search, the scoring rule, structured 422s, and the structured request
  log written in a `finally` block.
- The PPO bridge in its own process (`backend/policy.py`, `policy_worker.py`), because
  torch and LightGBM each bundle a copy of libomp.
- The 5.9 MB serving bundle and its checksum path (`artifacts/`, `backend/artifacts.py`).
- Packaging: Dockerfile, `compose.yaml`, the single-service Render image mounting the
  built frontend, and the start/stop scripts.
- Station card actions (use as start, use as destination) and the replay departure
  controls.

**Evidence**

- `Merge app demo frontend, planning API and deployment workflow`
- `Merge real M3 model bundle and portable replay demo`
- `feat(artifacts): bundle M3 models and tune replay data for portable demos`
- `feat(demo): start with real replay and document clone-and-run setup`
- `Add single-service Render deployment for replay demo`
- `test(app): record replay smoke checks and baseline safety guards`

**Decisions I made**

1. **Validation runs before any model call.** An invalid request costs a 422, not a
   forecast, and the error never echoes the raw coordinates back.
2. **One origin in production.** `backend/web.py` mounts the API under `/api` and the
   built UI at `/`, which removes CORS entirely.
3. **The model version is a code constant, not an environment variable.** Serving a new
   model then shows up in a commit diff.
4. **A stale station keeps its dot but cannot be planned through.** Showing an old count
   is acceptable; planning on it is not.

**What I would change**

`/plan` returns up to two alternatives computed at the current decision time. After a
failed attempt the rider needs actions from the failure state, and those come from a
separate `/replan` call. Making that one endpoint would remove a request and a class of
"the alternative was not valid any more" confusion.

**AI tools**

Used an AI assistant for the API scaffolding and the Docker/Render configuration. Every
fallback path has a test in `tests/test_app_providers.py` and `test_app_api.py`.

---

## Xiaohan Zhou: frozen evaluation and release checks

**What I built**

- The frozen final-evaluation path: `scripts/model/score_replay.py` (calibrator refit on
  the calibration split, test probabilities written once) and the `--freeze-from` /
  `--final` modes in `scripts/rl/evaluate.py`.
- The candidate-limit support in the replay environment and evaluator, and the PPO
  metadata check that refuses a checkpoint trained for a different slot count.
- Two replay-frontend fixes: verification when switching routes, and alternative-route
  detail navigation.
- Container startup retry and the CI smoke test for the Render image.

**Evidence**

- `Add frozen final evaluation for Replay planners` (PR #8)
- `Fix Replay verification when switching routes` (PR #7)
- `Retry health checks during container startup`
- `Smoke test the Render deployment image in CI`
- `Fix alternative route detail navigation`

**Decisions I made**

1. **Test is opened once, behind a frozen configuration.** The evaluator refuses to run if
   the configuration's split is not `test`, if any input hash changed, or if the PPO
   metadata does not match, so "look at test and then adjust" cannot happen by accident.
2. **A checkpoint knows its candidate count.** The observation size and the action space
   both change with the slot count, so a mismatch has to fail at load, not at inference.

**What I would change**

The frozen configuration is generated, not committed, so the first run after a clone is a
three-step sequence. I would commit a template with the hash fields empty and a one-command
wrapper.

**AI tools**

Used an AI assistant for the evaluator refactor and the CI workflow. The frozen path was
validated by deliberately breaking each precondition and confirming the refusal message.

---

## How the work divides

```
data + protocol      Jasmine      -> features/, labels/, splits, collectors
forecaster           shared       -> scripts/model/, calibrated LightGBM
replay + RL          Feifan       -> scripts/rl/, B1/B2/B3, PPO
serving              Liye         -> backend/, bundle, deployment
live data + eval     Zhouheng     -> providers, 2026 validation, dock pressure
release checks       Xiaohan      -> frozen final evaluation, CI, container
interface            Feifan       -> frontend/src/, rider-facing copy and layout
```

Two cross-cutting practices kept the parts separable: every component has a file-based
interface (Parquet, `manifest.json`, the API schema) rather than an import, and every
number in `reports/` is produced by a script in the repository rather than typed by hand.
