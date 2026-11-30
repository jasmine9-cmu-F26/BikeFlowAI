# Live-mode recalibration on 2026 data

[The 2026 validation](../README.md) found the 2021 forecaster still ranks risk well but under-predicts in the middle range. This refits **only the sigmoid calibrator** (two numbers per target, as in training) on raw LightGBM output from recent live data. The LightGBM trees are unchanged, and Replay keeps the 2021 calibration.

- **Fit:** service days 2026-10-31 to 11-09 (265,680 rows). Fit rows whose 60-minute horizon would reach the held-out period are dropped.
- **Held out:** 2026-11-10 to 11-30 (548,133 rows, 21 days; earlier runs held out 9 days on Nov 18, 12 on Nov 21 and 14 on Nov 23). The decision to serve it was made on these days only: it had to beat the 2021 calibration on both Brier and ECE for both targets.

| Held-out, all horizons | Brier B1 / 2021 cal / **2026 cal** | ECE 2021 cal / **2026 cal** | PR-AUC (unchanged) |
|---|---|---|---|
| Bike | 0.038 / 0.0304 / **0.0298** | 1.63 / **0.65** pp | 0.73 |
| Dock | 0.014 / 0.0110 / **0.0107** | 0.51 / **0.25** pp | 0.81 |

Brier change from recalibration (paired 21-day bootstrap): bike −2.0% (−3.0 to −1.2); dock −2.1% (−3.5 to −0.8). With three more weeks held out, **the dock Brier gain is now significant** overall and at every horizon (on Nov 23 its overall interval still included zero). The calibration gain remains the larger effect. Mid-range reliability at 30 minutes: bike forecasts near 45% were observed 65% of the time before and 56% after; dock forecasts near 45% went from 68% to 62% observed.

| Target | 2021 sigmoid (a, b) | 2026 sigmoid (a, b) |
|---|---|---|
| Bike | 0.959, 0.204 | 1.199, 0.472 |
| Dock | 0.985, −0.080 | 1.122, 0.090 |

The parameters are in [artifacts/live_calibration.json](../../../artifacts/live_calibration.json). The app's Live mode applies them when the model version matches and says so in its warnings; `/health` reports `live_calibration`. Refitting on the same ten days with the longer data reproduces the served parameters (bike within 0.001 in each parameter, at most 0.02 pp in probability; dock identical), so the served file was not changed. Twenty-one held-out late-autumn days support this; refit as collection continues.

Reproduce: `.venv/bin/python scripts/model/recalibrate_live_2026.py --live-root <collector>/divvy/current_validation --write-artifact artifacts/live_calibration.json`
