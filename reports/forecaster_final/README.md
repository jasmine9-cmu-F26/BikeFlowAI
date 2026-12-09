# Forecaster on the held-out test split

`python scripts/model/evaluate_forecaster_final.py --data-root "$DATA_ROOT"` writes the three CSV files here. It reads the train, calibration, tune and test splits and changes no model file.

## Test split, August 9 to 29, 2021

The M3 trees are unchanged. Their sigmoid is refit on the calibration split, the same step `score_replay.py --split test` takes before the August Replay comparison. B1-cal is fit on train and B2 is the training-only rate table, as in the [M3 tune report](../forecaster_m3/README.md). 578,250 station × request × horizon rows over 21 service days; intervals are a paired day-block bootstrap (2,000 resamples, seed 668).

| Method | Bike Brier | Dock Brier | Bike ECE | Bike PR-AUC |
|---|---:|---:|---:|---:|
| B1 current count | 0.1210 | 0.0082 | 12.1 pp | 0.49 |
| B2 historical rate | 0.1416 | 0.0199 | 9.7 pp | 0.33 |
| B1-cal | 0.0900 | 0.0067 | 2.1 pp | 0.63 |
| LightGBM + sigmoid | **0.0816** | **0.0060** | **1.9 pp** | **0.72** |

Against B1-cal, LightGBM lowers Brier by 9.4% for bikes (95% CI 8.1% to 10.5%) and 10.2% for docks (7.7% to 13.0%). The interval is below zero at each of the six horizons for both targets ([test_bootstrap.csv](test_bootstrap.csv)). The tune split gave 9.5% and 10.3%, so choosing settings on tune did not inflate the gain.

## Alternative learner, tune split

A logistic regression gets the same 27 features, with station, horizon and hour one-hot encoded and the rest standardized, and is fit on the same training rows as the LightGBM. Only tune is used here, so this comparison does not touch test.

| Model | Bike Brier | Dock Brier | Bike PR-AUC |
|---|---:|---:|---:|
| Logistic regression | 0.0932 | 0.0119 | 0.57 |
| B1-cal (no learning) | 0.0864 | 0.0114 | 0.62 |
| LightGBM + sigmoid | **0.0781** | **0.0102** | **0.71** |

LightGBM's Brier is 16% lower than the logistic regression's for bikes (95% CI 14% to 19%) and 14% lower for docks (11% to 18%). The logistic regression also loses to B1-cal, a lookup table over the current count. The chance of an empty station does not change at a constant rate with the count. On tune at 30 minutes, the observed no-bike rate is 64% when the station has 0 bikes now, 26% with 1, 15% with 2, 8% with 3, 3% with 5 and 0.2% with 10 or more. A single linear coefficient on the count cannot follow that shape; a binned table and a tree can. The regression is untuned (C = 1, no splines), so this is evidence about a plain linear model, not about every linear model.
