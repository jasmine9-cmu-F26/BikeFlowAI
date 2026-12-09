# BikeFlow application demo

The application is local-first: React / TypeScript / Vite / Leaflet, with a FastAPI planning service. There are three deliberately separate data modes:

| Mode | Data | Needs model files? |
| --- | --- | --- |
| Example | Deterministic invented counts and probabilities, visibly labeled | No |
| Replay | Audited causal feature Parquet, development forecaster or B2 | Yes, or B2 rates for degraded serving |
| Live | Official GBFS, an independent 60-second in-memory cache and up to 75 minutes of look-back | Counts work without models; predictions require model/B2 files |

The repository includes a **5.9 MB serving bundle** (`artifacts/m3-demo-v4.zip`) under `artifacts/`: real calibrated model weights, PPO weights, B2 rates and tune-only features/labels for all 32 stations. A fresh clone needs **no private download or machine-specific data path**. Startup verifies its checksum and extracts an ignored `.local/data/` cache. When the model and replay data are ready, the page automatically selects **Replay** at **2021-07-20 08:06 Chicago time**. Example remains available as a separate, visibly synthetic mode. Explicit Replay requests never silently switch to examples.

## Start on Windows

From the repository root (Node 22+, Python 3.14 for the existing pinned pipeline; application checks also exercised Python 3.12):

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements-demo.txt
Push-Location frontend
npm.cmd ci
Pop-Location
.\scripts\start_demo.ps1
```

Open <http://127.0.0.1:3000>. Interactive API documentation is at <http://127.0.0.1:8000/docs>. The launcher starts hidden processes, checks both ports and writes local-only logs under `.local/`. Stop only those managed processes with:

```powershell
.\scripts\stop_demo.ps1
```

The full requirements include PyTorch and the CPU PPO bridge. To run only the forecast/greedy demo with a smaller installation, use `backend/requirements.txt` instead; PPO requests will be explicitly downgraded until its optional dependencies are installed. Model files are included either way. For an existing installation, install the full requirements once and restart the API to pick up this bundle.

If this machine blocks `.ps1` files, use a process-scoped invocation (it does not change the saved execution policy), or use the two-terminal commands below:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/start_demo.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/stop_demo.ps1
```

For no outbound GBFS polling, start with `-NoLive`. Alternatively run each process in its own terminal:

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --no-access-log
# In another terminal, from frontend/:
npm.cmd run dev
```

`--no-access-log` is intentional: the application's JSON logs exclude raw inputs and exact coordinates. Keep this flag if changing the launch command.

## Deploy Replay demo on Render

The repository-root `render.yaml` creates one Docker web service. It builds the
React frontend and serves it alongside `/api/*` through `backend.web:app` on
Render's `PORT`. The existing local launchers and Docker Compose remain available.

1. Connect this GitHub repository to Render, then choose **New > Blueprint** and
   select the `main` branch and root `render.yaml`.
2. Review the service name (`bikeflow-demo`) and **Free** instance type, then deploy.
3. Wait for `/api/health` to respond with `status: ready` and
   `replay_data_ready: true`. Open the service's assigned HTTPS URL.
4. Verify all four stories, the current-count comparison and historical reveal.

The default uses the bundled Replay data and disables outbound Live polling
(`BIKEFLOW_LIVE=0`). No database, API key or external dataset is required. The four
stories use B3/LightGBM and work without the optional PPO runtime. To enable PPO,
set the Docker build argument `INSTALL_PPO=true` via Render's environment variables
and rebuild; check memory requirements before choosing a compute plan. PPO is
explicitly downgraded when its runtime is absent, just as in the local light setup.

Render Free services spin down after inactivity; open the app before the live
presentation and keep the local demo and recorded backup ready. The deployment
does not require a persistent disk: the verified bundle cache is recreated on
startup.

Local production check (Docker):

```powershell
docker build -f deploy/render/Dockerfile -t bikeflow-render:demo .
docker run --rm -p 127.0.0.1:10000:10000 bikeflow-render:demo
# Open http://127.0.0.1:10000 and /api/health
```

## Start on macOS / Linux (local)

From the repository root (Python 3.12+ and Node 22+ on PATH):

```bash
make demo-setup     # once: .venv + backend/requirements-demo.txt (incl. PPO) + npm ci
make demo           # or ./scripts/start_demo.sh [--no-live] [--python PATH]
make demo-stop      # or ./scripts/stop_demo.sh
```

Verified from a fresh clone on 2026-11-21 (macOS, Homebrew Python 3.15.2, Node 26, no pip/npm cache, no activated virtualenv): `make demo-setup`, `make demo`, 133 backend and 10 frontend tests, the build, the first-visit guide and all demo stories passed. One install message is expected and harmless: npm 11 may say esbuild's install script was blocked (Vite still runs). The earlier `npm audit` advisories in the dev-only test runner were fixed by upgrading vitest 3.2.4 → 5.1.0 (Vite unchanged at 6.4); `npm ci` now reports 0 vulnerabilities. Run `deactivate` first if another virtualenv is active, so `make demo-setup` uses a system Python.

The shell launcher mirrors the Windows one: it refuses to start if ports 8000/3000 are busy or a previous run was not stopped, writes logs under `.local/`, waits for `/health` and the web server, and prints the active forecast method and PPO readiness. `stop_demo.sh` stops only the two processes it recorded (PID and command line must both match).

## First-visit guide

On a browser's first visit a short "How BikeFlow works" dialog explains the difference from current-count apps in three steps (pick a demo story, read the bike/dock forecast, reveal what happened) and offers **Start with the "dock fills up" story**. It is remembered per browser (`localStorage`, failing safe if storage is blocked) and reopens from **How it works** in the header or the empty results panel.

## Guided demo stories (Replay)

### Departure time and walking preferences

The demo uses historical Replay. The trip form offers Leave now (the selected replay clock), +10/+20 minutes and Choose replay date & time. Custom inputs select a historical decision/departure time within the available replay window, in Chicago time. Planning continues to use the existing 60-minute forecast boundary from that replay clock. There is no future-trip preview or Live-data shortcut in the departure field.

Recommended retains the existing forecast-aware ranking. Least walking ranks evaluated routes by combined pickup/return walking first, with forecast score as a tiebreaker; it does not promise availability. PPO falls back to the greedy planner for this preference or unsupported walking limits.

The walking limit is per end, with 5/10/15/20-minute choices; results also show combined walking. Sparse, risky or missing forecast plans are checked against successive larger limits, stopping at the first useful improvement. Applying the offered limit requires the rider to select it; no limit is silently relaxed. Walking estimates use straight-line distance at 1.3 m/s, rather than a street-routing service.

In Replay mode, the **Demo story** selector fills in a real tune-split request and plans it immediately:

| Story | Request | What it shows |
| --- | --- | --- |
| Dock fills up · Loop commute | 2021-07-13 07:46, Franklin St & Jackson Blvd → Michigan Ave & Lake St, 5 min walk, B3 | The destination has 8 open docks now, but the dock forecast falls 92% → 76% (+30 min) → 55% (+60 min). B3 moves the return to State St & Randolph St (4.5 min walk). **What would a current-count app do?** shows B1 choosing Michigan & Lake; **Reveal historical outcomes** then shows it was full (0 docks) while State & Randolph had 17. |
| Empty station · walk a bit more | 2021-07-21 17:36, Larrabee St & Menomonee St → Franklin St & Chicago Ave, 5 min walk, B3 | Within 5 minutes only the origin is reachable: 25% bike chance now, so B3 waits 20 minutes for 38%. The **Walk a little more?** card shows that 10 minutes reaches Larrabee St & North Ave (~100%); **Use 10 min** replans. Reveal: the origin was empty, North Ave had 6 bikes. |
| Weekday ride · Pilsen → West Loop | 2021-07-20 08:06, Morgan St & 18th St → Aberdeen St & Jackson Blvd, 10 min walk | The default replay trip with more alternative stations. |

The map's **Pickup · bikes / Return · docks** switch colors stations by the calibrated +30 min forecast (yellow when below 80%, orange when empty/full now). Each plan shows a **Return check** card with the destination's open-dock forecast for every horizon. Stories were chosen from tune-split labels only; calibration and final-test data are never used for demo selection.

## Included artifacts and optional external overrides

No environment variable is needed for the Git-tracked bundle. It contains 72 serving files and covers **July 12–25, 2021 (tune only)**. Training/calibration/final-test tables, raw data and forward-training predictions remain outside Git. See [bundle provenance and contents](../artifacts/README.md).

To use a different complete external package, set this environment variable **before** starting the API:

```powershell
$env:BIKEFLOW_DATA_ROOT='D:/data/chicago_historical_2021_sample'
```

An external override uses the existing pipeline's layout:

```text
<data-root>/
  models/forecaster_v0_m3/
    manifest.json
    bike_lgbm.txt
    dock_lgbm.txt
  models/rl_dev/
    ppo.zip
    ppo.json
  processed/final_pipeline_v1/
    features/*.parquet
    labels/*.parquet
    B2/heldout_training_fit_rates.parquet
```

The LightGBM manifest embeds sigmoid calibration, feature order, station categories, hashes and library versions. `/health` exposes readiness. Model loading happens once at startup; supplying new files requires a restart. Raw data preparation and training never run on application startup. Labels are needed only for the separate outcome reveal action, never `/plan` or `/stations`.

Use a prepared **tune** timestamp such as `2021-07-20T08:06:00-05:00`, subject to the actual available feature rows. The feature grid has a six-minute phase: an 08:00 clock can legitimately use 07:56 features. Responses show the effective decision and prediction times. No more than 10 minutes is bridged to a prior feature-grid row, and source features retain the pipeline's 15-minute maximum observation age.

The app currently loads the development forecaster. Calibration and final-test dates (July 26 onward) are blocked from replay in this app; final evaluation stays in the existing evaluation pipeline. Outcome reveal is restricted to tune. Never use demo exploration to tune on the final test set.

## Planning behavior and current boundaries

- Coordinates or one of the 32 stable station IDs can be entered. Map clicks set coordinates; dropdowns select stations. The bounded service area is within 3 km of this cohort.
- Product default: **5 minutes walking at each endpoint**. Try 10 minutes for a richer alternative-station demo. The bundled PPO is preference-conditioned and serves 5, 10 and 15 minutes; when a short limit leaves no alternatives or a risky plan, the UI quietly checks the next limit and offers it with its probabilities.
- Up to five operational candidates per endpoint (the frozen August evaluation chose five; PPO reads as many as its manifest's `candidate_limit`); at most two 10-minute waits; total decision-to-destination window at most 60 minutes. Effective horizons round up to 10/20/30/40/50/60 minutes.
- The plan estimates walking at straight-line distance / 1.3 m/s. Riding uses the committed training-only OD median when supported, otherwise 1.3 × straight-line distance / 4 m/s. Select a route and choose **View directions** to see street paths and turn-by-turn steps for walking to pickup, riding to the return dock, and walking to the destination. These directions use the current street map while Replay availability uses historic station records. The demo uses Valhalla's public service on demand. Deployments can set `BIKEFLOW_DIRECTIONS_URL` to the `/route` endpoint of their own Valhalla service. [Valhalla demo service](https://valhalla.github.io/valhalla/start/introduction/#public-demo-server)
- B1 ranks current availability; B2 uses training-only historical rates; B3 uses calibrated forecasts. The app's `decision-pair-v1` adapter scores **initial pickup/return pairs** with the greedy reward terms (λ=.02, μ=.01, c=.5, and f=.1 per failed attempt, shared with the PPO bridge in `backend/core.py`). It is not the sequential evaluation policy in `scripts/rl/policies.py`; do not attach the evaluator's success rates to this adapter.
- Alternatives are feasible **initial plans**, not predictions that the primary will fail. `/replan` accepts the rider's current location/time, failed stations and pickup/return phase, excludes tried stations and recomputes a plan. The UI's failure buttons explicitly simulate a failed attempt and advance the replay clock. They do not claim to reveal an actual observed failure.
- PPO runs in an isolated CPU subprocess to avoid mixing torch and LightGBM OpenMP runtimes. Install `scripts/rl/requirements-ppo.txt` in the API environment to enable it. The bridge prefers `models/rl_conditioned/` (33 features: the 31 training features plus λ and walking limit; walking limits 5/10/15) and falls back to the fixed 10-minute `models/rl_dev/` policy. It checks the observation layout, walking limit and reward settings against `ppo.json`, and validates the action mask. It serves current station-anchored decisions at the decision-grid time. A current pickup action can be RL while the future return itinerary stays provisional B3; `actual_method` explicitly reports `RL_pickup+B3_return` or `RL_wait+B3_provisional`. A return-only current-state request can use `RL_return`. Arbitrary-location, offset-departure, missing/incompatible artifact and failure-history requests explicitly fall back to B3, then B2. There is no end-to-end online PPO performance claim.
- PPO worker cold-start can take seconds (15-second timeout). The proposal's cached p95 target should be measured separately for greedy serving; this process bridge is not a low-latency PPO deployment.
- With the supplied policy, use **2021-07-20 08:06**, a station origin, departure **At replay clock**, and **5, 10 or 15 min max** walking. 0/20-minute or offset-departure requests still work through the documented B3 fallback. The real serialized PPO artifact is exercised by integration tests when the optional runtime is installed.
- Live polling discovers official feed URLs, validates station identities within 50 m, reads current capacity and installed/renting/returning flags, and applies two-second timeouts with one retry per feed. Requests read memory and never block on network. Poll frequency is 60 seconds; observation freshness must be ≤5 minutes. Stale counts remain visible but are excluded from planning and from **all** predictive methods.
- Live probabilities use the 2021 trees with sigmoid calibrators refit on 2026 live data (`artifacts/live_calibration.json`, see [recalibration](../reports/live_validation_2026/recalibration/README.md)); replay keeps the 2021 calibration. Live features use report timestamps for lag matching and keep missing history as missing. Restarting the app starts a cold history buffer. The external Google collector is independent and is never read by the app.
- `/replay/reveal` is an explicit post-plan operation: it reads future labels for the selected quantized horizons. Missing outcomes remain unobservable. Counts are approximate (±5 minutes), not exact arrival-time stock or a simulated rider's effect on stock.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | Artifact and replay readiness, live-cache state, active forecast method |
| `GET /registry` | Cohort metadata even when data/models are missing |
| `GET /stations?mode=...&historical_timestamp=...` | Mode-specific counts and six-horizon forecasts |
| `POST /plan` | Validated trip → primary, alternatives, times, probabilities, diagnostics |
| `POST /directions` | Street paths and turn instructions for the selected pickup, return dock and trip endpoints |
| `POST /replan` | Fresh request after a failed pickup/return; excludes failed stations |
| `POST /replay/reveal` | Tune-only outcome lookup, separate from decisions |

Example request:

```json
{
  "mode": "replay",
  "origin": "chicago:14",
  "destination": "chicago:21",
  "historical_timestamp": "2021-07-20T08:06:00-05:00",
  "departure_time": "2021-07-20T08:06:00-05:00",
  "walk_limit_minutes": 10,
  "method": "B3"
}
```

Endpoints can also be `{"lat":41.858086,"lon":-87.651073}`. Live requests use an absolute departure time near the current clock and omit `historical_timestamp`. Naive API times are interpreted in America/Chicago; prefer explicit offsets. UI replay inputs are summer 2021 Chicago wall time; live departures use absolute UTC instants.

No-plan is a successful response with `status: "no_plan"` and an explanation. Malformed/unsupported inputs return field-specific 422 errors. `/health` can return HTTP 200 and `status: unavailable`: this means the API and examples work but forecast artifacts are absent.

## Docker Compose

```powershell
# Optional: copy .env.example to .env and set the data path.
docker compose up --build
```

Open <http://127.0.0.1:3000>. The image includes the same real M3 bundle; the default empty `demo-data/` mount does not override it. An external data directory is mounted **read-only** when configured. To include PPO dependencies in the image, set `BIKEFLOW_INSTALL_PPO=true` in `.env` before building; the default lighter image serves real B1/B2/B3 forecasts and clearly downgrades RL requests. Only loopback ports are published. `docker compose down` stops the containers. Docker Desktop must be running. Image builds require internet; map tiles and live GBFS also need internet. Replay inference can run offline, but map tiles will be unavailable without a cache.

## Verification and demo rehearsal

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -p 'test_app*.py' -v
.\.venv\Scripts\python.exe -m unittest discover -s tests -p 'test_bundled_artifacts.py' -v
Push-Location frontend
npm.cmd run build
Pop-Location
```

The repository's existing Python CI includes these app tests; a separate app workflow builds the frontend. Provider tests generate temporary Parquet and a tiny actual LightGBM bundle. They verify the serving plumbing, not the team's model quality. The tests corrupt outcome data and still require planning to succeed, and separately check reveal permissions, causal live lags, missing/stale data, field validation and PPO action masks.

For a reproducible synthetic cached-replay smoke benchmark, run `python scripts/benchmark_app.py` after installing the test/model dependencies. It records aggregate results in `reports/app_demo/synthetic_smoke.json`. See [recorded checks and remaining verification limits](../reports/app_demo/README.md).

Rehearse (macOS/Linux: `make demo`): Replay → Demo story "Dock fills up" → compare with B1 → reveal → switch the map to Return · docks. Then Example normal → 10-minute walking limit → recommended plan → alternatives → failure replan → missing-model scenario → stale-data scenario. After installing real data: Replay tune date → plan → explicit historical reveal. Live: wait for cache → inspect real flags/counts → plan → check model/freshness warnings. The footer includes the City of Chicago disclaimer and map attribution.
