# Does the 2021 forecaster still work in 2026? (live-data validation)

Peers asked how a model trained on summer 2021 can predict 2026 conditions. This replays **31 days of our own full-GBFS collector data (2026-10-31 00:15 CDT to 2026-11-30 15:30 CST)** for the 32 app stations and scores the bundled forecaster (`forecaster_v0_m3`, unchanged) against B1 persistence and B2 (2021 weekday × hour rates). Nothing is trained or tuned on this data.

- **Features** come from the app's own Live builder (`backend.providers.Providers.live_features`) on a 10-minute grid, so this measures what Live mode serves. Base observations older than 15 minutes are dropped, as in training.
- **Labels** follow the training rule: the nearest observation after the decision within ±5 minutes of decision + horizon (median offset 34 s). Bike (dock) unavailable = 0 bikes (docks) or not installed + renting (returning).
- **Time** is absolute in the collector (epoch). Hour, weekday, B2 keys and service days use America/Chicago via IANA zoneinfo. As in the historical pipeline, rows whose decision or target local time falls in the repeated 01:00–02:00 of the DST change on **2026-11-01** are excluded (2,883 rows, 0.4%).
- **Data:** 22,061 polls, median interval 120 s, one gap over 15 minutes. **All 32 stations are still in the feed after five years.** 814,743 rows (4,388 decision times × stations × 6 horizons) over 31 service days. (Earlier runs: 19 days on Nov 18, 22 on Nov 21, 24 on Nov 23; same conclusions.)

![Brier 2026 vs 2021](brier_2026_vs_2021.png)

## All horizons

| | Base rate | Brier B1 / B2 / **LGBM** | PR-AUC B1 / B2 / **LGBM** | ECE **LGBM** |
|---|---|---|---|---|
| Bike, 2026 live | 6.9% | 0.042 / 0.069 / **0.033** | 0.50 / 0.11 / **0.72** | 1.5 pp |
| Bike, 2021 tune | 16.3% | 0.118 / 0.131 / **0.078** | 0.47 / 0.33 / **0.71** | 1.4 pp |
| Dock, 2026 live | 3.0% | 0.014 / 0.035 / **0.011** | 0.59 / 0.06 / **0.81** | 0.4 pp |
| Dock, 2021 tune | 2.3% | 0.015 / 0.028 / **0.010** | 0.47 / 0.05 / **0.74** | 0.1 pp |

LGBM vs the better baseline (B1 in 2026), paired 31-day block bootstrap:

| | All horizons | 10 min | 30 min | 60 min |
|---|---|---|---|---|
| Bike Brier change | **−22%** (−25 to −19) | −13% (−15 to −9) | −20% (−23 to −17) | −27% (−29 to −24) |
| Dock Brier change | **−22%** (−25 to −17) | −14% (−17 to −11) | −21% (−24 to −16) | −25% (−29 to −21) |

## Findings

- **The forecaster transfers.** Five years and a season later it still cuts Brier by about 22% against the best baseline for both bikes and docks, with every interval excluding zero. Its ranking quality is unchanged for bikes (PR-AUC 0.72 vs 0.71) and higher for docks (0.81 vs 0.74). In 2021 the gain over the better baseline was 34% / 30%; the smaller 2026 margin comes with a much easier B1 (half the bike base rate in November).
- **Memorized calendar patterns do not transfer; current-state signals do.** B2's 2021 weekday × hour rates collapse in 2026 (bike PR-AUC 0.33 → 0.11) while the forecaster, which mainly reads current counts and recent changes, holds up. This is the answer to "new buildings and construction since 2021": the model reacts to what the station is doing now.
- **Calibration is still good overall** (ECE 1.5 pp bike, 0.4 pp dock) but **under-predicts in the middle range** at 30 minutes: forecasts of 45–55% become 62–66% observed for bikes and 64–68% for docks. Recalibrating on recent data (no retraining) fixes most of it: see [recalibration](recalibration/README.md) (held-out ECE 1.63 → 0.65 pp for bikes, 0.51 → 0.25 pp for docks), now used by Live mode.
- **Docks stay predictable in winter** (base rate 3.0%), supporting the dock-side features of the app.

## Limits

- Year and season shift together (summer 2021 → November 2026); this cannot separate them.
- Only the 32 stations that already existed in 2021. Stations opened since then are outside the model's station categories and would be served by fallbacks.
- 31 days; one demand regime (late autumn). Live labels use GBFS installed/renting/returning flags; 2021 labels used the historical "In Service" status.
- Observation times use the station's `last_reported` (median 104 s before the poll), as Live mode does.

Reproduce (about 5 minutes the first time; parsed polls are cached under `.local/live_validation/`):

```bash
.venv/bin/python scripts/model/validate_live_2026.py --live-root <collector>/divvy/current_validation
```
