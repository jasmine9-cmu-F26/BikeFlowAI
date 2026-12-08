# System architecture

BikeFlow AI plans a two-dock bike trip: it picks the station where the rider takes a
bike and the station where the rider leaves it, predicts whether each will still have
bikes or free docks when the rider arrives, and shows the rider the probability behind
every stop. The system runs entirely on a laptop with no GPU and no paid service.

The one-line difference from the official Divvy app: the official app shows the count
*now*, BikeFlow shows the probability *at arrival*.

This document describes what the components are, how data moves between them, and where
each piece lives in the repository. It does not repeat the evaluation results; those are
in `reports/` and summarised in `README.md`.

## Three data paths

The same planning code serves three deliberately separate data sources. Mixing them up
is the most common way to misread a result.

| Path | Data | Model | Used for |
|---|---|---|---|
| Offline | `train`, `tune`, `calibration`, `test` Parquet splits under the external data root | Trains LightGBM and PPO | Every number in `reports/` |
| Replay (demo default) | The two `tune` weeks bundled in `artifacts/m3-demo-v3.zip` | `forecaster_v0_m3`, PPO optional | The story buttons; outcomes can be checked against 2021 records |
| Live | Official Divvy GBFS, cached in memory | The same LightGBM trees, with the sigmoid refit on 2026 data | "Right now" |

Replay is pinned to 2021-07-12 through 2021-07-25. `backend/providers.py:106` reports that
window in `/health`, and a request outside it is refused rather than silently served from
another period.

## Components

| Component | Responsibility | Interface | Code |
|---|---|---|---|
| Data pipeline | Download, audit, and turn raw snapshots into causal feature/label tables | Parquet under `<data-root>/processed/final_pipeline_v1/` | `scripts/data/` |
| Forecaster | Fit and calibrate two LightGBM models, one per target | `manifest.json` + `.txt` boosters | `scripts/model/` |
| Replay environment | Simulate one rider against audited outcomes | Gymnasium `Env` | `scripts/rl/replay_env.py` |
| Policies | B1 / B2 / B3 greedy rules and the PPO agent | `act(env) -> action` | `scripts/rl/policies.py`, `train_ppo.py` |
| Evaluator | Score four methods on identical requests with a day-block bootstrap | CSV + JSON in `reports/rl_eval/` | `scripts/rl/evaluate.py` |
| Serving bundle | A 5.9 MB zip of weights, B2 rates and tune features | SHA-256 checked on startup | `artifacts/`, `backend/artifacts.py` |
| API | Validation, data-source selection, planning, logging | `POST /plan`, `GET /stations`, `GET /health` | `backend/` |
| Frontend | Route card, timeline, "why this route", outcome reveal | React + Leaflet + MapLibre | `frontend/src/` |
| Deployment | One container serving the built UI and the API on one origin | `render.yaml`, `deploy/render/Dockerfile` | `backend/web.py` |

## Request path

Every hop below is a real function in the repository.

```
browser  POST /plan  {origin, destination, departure_time, walk_limit_minutes,
                      preference, mode, method}
      |
backend/main.py:119  validate()
      departure must not precede the decision clock (live allows 30 s of transport delay)
      departure must not be more than 60 minutes ahead
      both endpoints must be station ids or points within 3 km of the 32-station cohort
      origin and destination must differ
      failure returns a structured 422 {field, error} before any model call
      |
backend/providers.py:188  snapshot(mode, q, scenario)
      fixture   synthetic counts, labelled "SYNTHETIC EXAMPLE" in every response
      replay    read the feature Parquet, take the snapshot at or before q, forecast
      live      a 60-second in-memory cache with up to 75 minutes of look-back
      |
backend/main.py:141  execute()
      stations older than 300 s (live) or 900 s (replay) get pickup=return=False;
      their counts stay on the map, but they cannot be planned through
      a replan request also marks every station in failed_station_ids unusable
      |
backend/core.py:80  Planner.plan()
      candidates() ranks the nearest three stations per end within the walking limit
      pickup 3 x dropoff 3 x wait {0, 10, 20} minutes, scored one pair at a time
      drop a pair whose ride is slower than walking straight there
      drop a pair that does not fit the 60-minute forecast window
      sort, then return a primary plan and up to two alternatives
      |
backend/main.py:181  logger.info(...)  written in a finally block, so failures are logged too
      |
response  ->  frontend/src/tripSheet.ts  timeline and route cards
          ->  frontend/src/why.ts        the one-line reason above the timeline
```

Two scoring constants decide what "best" means, and they are the same constants the
offline evaluator uses:

```python
# backend/core.py:14
APP_LAM, APP_MU, APP_C, APP_F = .02, .01, .5, .1
RISK = 1 + APP_C + APP_F          # 1.6

# backend/core.py:153
score = (1 - RISK*(1-pb) - APP_LAM*walk_pickup
       + 1 - RISK*(1-pd) - APP_LAM*walk_dropoff - APP_MU*wait)
```

`pb` and `pd` are probabilities of *availability*, so `1 - pb` is the failure
probability. A slot is worth `1 - 1.6 * p_fail` minus the walking and waiting penalties.
The code adds the two ends' expected values as a ranking heuristic; it does not assume the
two ends are independent (`backend/core.py:152`).

## Model integration

### Loading and versioning

`backend/providers.py:73` constructs a `ForecasterService` over
`models/forecaster_v0_m3/`. The constructor performs four checks before serving:

1. `manifest.json` must parse.
2. Its `feature_columns` must equal the committed schema
   (`reports/final_pipeline_audit/features/feature_schema.json`) element by element.
   This catches a feature-order change that was not followed by a retrain.
3. Every booster file's SHA-256 must match the manifest.
4. The station category list comes from the manifest, not from whatever is in the feed
   today, so a new station is a fallback case rather than a silent unknown.

Any failure leaves `models = {}` and appends to `errors`; the service stays up and
degrades (see the fallback chain). It never trains and never raises at import time.

The demo bundle is verified separately: `backend/artifacts.py` compares the zip's SHA-256
against `artifacts/m3-demo-v3.json`, extracts into `.local/data/`, and refuses to reuse an
incomplete cache.

The version string is `manifest.json`'s `version` field. It travels to
`ForecasterService.version`, then to `providers.health()['model_version']`, then into every
`/plan` response body and every log line. Changing the served model means changing one
path constant in `providers.py`. It is deliberately not an environment variable, so the served
version is always visible in a commit.

### Preprocessing and postprocessing

Features are `base snapshot + three lag windows + calendar + freshness`, 27 columns, all
of them things a live service could know at decision time. Missing lags stay NaN with an
explicit missing flag; they are never filled with zero or forward-filled.

The boosters predict the probability that a station is **unavailable** (no bikes, no
docks, or out of service). The service converts once, at the edge:

```python
out[f'p_{target}_available'] = 1.0 - p
```

The inverted target exists so the model and the baselines share one definition: B1
persistence outputs a hard 0/1 unavailability probability, and only a common definition
makes the two Brier scores comparable.

### Errors at inference time

`ForecasterService.predict` has three outcomes per row, recorded in a `method` column:
`lightgbm_sigmoid`, `B2_historical` when the models are missing, and
`suppressed_stale_input` when the base observation is older than 900 seconds. A stale row
gets NaN, not a guess.

## Fallback chain

Four layers, in the order the code reaches them.

| Condition | Behaviour |
|---|---|
| Status stale or unavailable | no plan; `Status is stale or unavailable; predictions are suppressed.` |
| Models and B2 both missing | no plan; `No forecast artifacts or historical rates are available.` |
| Models missing, B2 present | B2 plan plus the warning `Forecaster unavailable; using training-only historical rates (B2).` |
| No station inside the walking limit | no plan; the frontend turns it into `No ride within a 5-min walk` |
| A requested RL action cannot be served | B3 plan plus the specific reason (no artifact, non-station origin, departure off the decision grid, a failure-state request, or the least-walk preference) |
| Trip does not fit the 60-minute window | no plan; `No plan fits the 60-minute forecast window` |

The frontend maps backend reasons onto rider language in `frontend/src/messages.ts`,
matched on a stable phrase. An unknown reason is shown as the backend wrote it, so a new
backend message still reaches the user instead of being swallowed.

Two behaviours are worth calling out because they are product decisions rather than
error handling. A stale station keeps its dot on the map with the old count, but cannot be
planned through. Showing stale data is fine; planning with it is not. And when nothing
fits, the system says so; it does not return the least-bad plan silently.

## Data flow: two views, one boundary

The offline pipeline writes two Parquet families under one directory:

- `features/`: only what was knowable at the request time, plus lineage timestamps.
- `labels/`: only future outcomes, keyed by `row_id`.

They are separate files, so a leak would require deliberately joining the label table
into the feature matrix. The column allow-list in the schema (`model_feature_columns`,
with `never_model_inputs` listing the forbidden columns) is the second guard, and the
audit SQL in `scripts/data/build_audited_features.py` is the third: it asserts, and
expects zero, that no base snapshot, lag snapshot, or feature timestamp is later than the
request time, and that no label crosses a split boundary.

The replay environment reuses that split instead of re-deriving it:

- `decision[station, grid_step, horizon]`: current counts, capacity, service state,
  calibrated forecast probabilities, B2 rates. Policies and observations read only this.
- `outcome[station, grid_step, horizon]`: bike and dock unavailability at arrival. Read
  only after an action is fixed, to decide success or failure.

`ReplayEnv.slots()` is documented as never reading outcomes, and `step()` reads
`self.replay.outcome[...]` only after the action is known. That boundary is the difference
between a simulator and a lookup table.

## Tests

138 Python tests and 13 frontend test files, run by `make test` and two GitHub Actions
workflows.

What they protect:

| Area | Files | What breaks without them |
|---|---|---|
| Data protocol | `test_chicago_data.py`, `test_final_pipeline.py` | Split dates, purge gaps, label tolerance, feature/label row alignment |
| Bundled artifacts | `test_bundled_artifacts.py` | A bundle whose SHA-256 or required-file list no longer matches |
| API contract | `test_app_api.py`, `test_app_protocol.py` | Structured 422s, request validation order, response fields |
| Fallbacks | `test_app_providers.py` | Stale, model-missing and fixture paths returning a plan they should not |
| Offline/online agreement | `test_forecaster.py` | Schema drift between the manifest and the committed schema |
| Replay rules | `test_replay_env.py`, `test_policies.py` | Masking, wait limits, reward terms, the f penalty |
| RL pipeline | `test_rl_pipeline.py` | Forward-chained scores, PPO metadata, candidate-limit mismatch |
| Frontend logic | `frontend/tests/` | Route choice selection, reveal wording, message mapping, label side |

What they do not protect, stated plainly because a defence question will find it:

- **Forecast quality.** No test asserts a Brier score. A feature change that degrades the
  model from 0.078 to 0.12 passes CI.
- **Live network behaviour.** GBFS is stubbed. Real timeouts, missing fields and clock
  skew are only exercised by the 2026 collection run.
- **Browser end to end.** The frontend tests render to static markup and test pure
  functions; nothing drives a real page.

## Deployment

`backend/web.py` mounts the API under `/api` and the built frontend at `/` in one FastAPI
app, so the browser talks to a single origin and there is no CORS surface. `render.yaml`
builds `deploy/render/Dockerfile`; a CI job smoke-tests that image, including a health
check retry loop for slow container starts. Local development keeps the two processes
separate (`make demo`), which is what the demo uses.

## Architectural limits

- **CPU only, by design.** No GPU, no paid service, no accounts. Training the forecaster
  takes minutes; PPO training runs three seeds in parallel on CPU.
- **32 stations, all of them present in 2021.** A station opened later is outside the
  model's categories and is served by the fallback path.
- **Ten-minute observations.** The system cannot see a dock empty and refill inside one
  sampling interval, so sudden changes are only observable after the fact.
- **One rider at a time.** The replay environment models the agent's own bike and nothing
  else; it does not simulate a crowd following the same recommendation.
- **Sequential RL serving is partial.** `/plan` lets PPO choose the pickup action and
  replans the return side with B3, because a full sequential policy would need feature
  rows for imagined future states. The warning string says so on every RL response.
