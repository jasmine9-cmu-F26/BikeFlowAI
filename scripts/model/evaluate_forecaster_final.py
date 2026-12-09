"""Final forecaster evaluation: held-out TEST Brier, and a linear-model check on TUNE.

1. Test (August 9-29, 2021). The M3 trees are unchanged. Their sigmoid is refit on
   the calibration split, as `score_replay.py --split test` does for the Replay
   evaluation. B1, B1-cal (fit on train) and B2 (training rates) are the baselines.
   Paired day-block bootstrap per horizon, as in train_forecaster.py.
2. Alternative learner (tune only, so test is not used to choose a model). An
   L2 logistic regression on the same 27 features, with station, horizon and
   hour one-hot encoded, fit on the same rows as the LightGBM.

Writes reports/forecaster_final/{test_metrics,test_bootstrap,alternative_learner_tune}.csv.
"""

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bikeflow_model import LABEL_COLUMN, TARGETS, baselines, metrics  # noqa: E402
from bikeflow_model.data import (
    PROJECT,
    feature_columns,
    load_split,
    pipeline_root,
    to_matrix,
)  # noqa: E402
from bikeflow_model.forecaster import ForecasterService, Sigmoid, predict_target  # noqa: E402

INNER_DAYS = 14  # same fit / inner cut as train_forecaster.py


def train_cutoff():
    protocol = json.loads(
        (PROJECT / "data/manifests/chicago/app32/data_protocol.json").read_text(
            encoding="utf-8"
        )
    )
    s = next(s for s in protocol["chronological_splits"] if s["split"] == "train")
    return int(pd.Timestamp(s["end_utc_exclusive"]).timestamp()) - INNER_DAYS * 86400


def horizon_groups(df):
    return [("all", np.ones(len(df), bool))] + [
        (int(h), (df["horizon_minutes"] == h).to_numpy())
        for h in sorted(df["horizon_minutes"].unique())
    ]


def test_split(data_root, train, service, rates):
    cal = load_split(data_root, ["calibration"])
    test = load_split(data_root, ["test"])
    rows, boots = [], []
    for target in TARGETS:
        label = LABEL_COLUMN[target]
        model = service.models[target]
        labeled = cal.dropna(subset=[label])
        raw = predict_target(
            model, labeled, service.columns, service.categories, calibrated=False
        )
        model.calibrator = Sigmoid.fit(raw, labeled[label])
        t = test.dropna(subset=[label])
        y = t[label].to_numpy()
        preds = {
            "B1": baselines.b1_persistence(t, target),
            "B1cal": baselines.b1_calibrated(
                t, baselines.fit_b1_calibrated(train, target), target
            ),
            "B2": baselines.b2_historical(t, rates, target),
            "LGBM": predict_target(model, t, service.columns, service.categories),
        }
        for h, m in horizon_groups(t):
            rows += [
                dict(target=target, horizon=h, method=k, **metrics.summary(p[m], y[m]))
                for k, p in preds.items()
            ]
            for ref in ("B1", "B1cal", "B2"):
                b = metrics.day_block_bootstrap(
                    preds["LGBM"][m],
                    preds[ref][m],
                    y[m],
                    t["service_day"].to_numpy()[m],
                )
                boots.append(dict(target=target, horizon=h, reference=ref, **b))
        print(
            f"test {target}: {len(t):,} rows, {t['service_day'].nunique()} days",
            flush=True,
        )
    return pd.DataFrame(rows), pd.DataFrame(boots)


def alternative_learner(data_root, train, service):
    tune = load_split(data_root, ["tune"])
    fit_df = train[train["target_time"] < train_cutoff()]
    columns = feature_columns()
    categories = sorted(train["station_id"].unique())

    def design(df):
        m = to_matrix(df, columns, categories)
        onehot = [
            pd.get_dummies(m.pop("station_id"), prefix="st", dtype=float),
            pd.get_dummies(df["horizon_minutes"].astype(int), prefix="h", dtype=float),
            pd.get_dummies(df["hour"].astype(int), prefix="hr", dtype=float),
        ]
        return pd.concat([m.fillna(0.0), *onehot], axis=1)

    x_fit = design(fit_df)
    x_tune = design(tune).reindex(columns=x_fit.columns, fill_value=0.0)
    scaler = StandardScaler().fit(x_fit)
    x_fit, x_tune = scaler.transform(x_fit), scaler.transform(x_tune)
    rows = []
    for target in TARGETS:
        label = LABEL_COLUMN[target]
        y = tune[label].to_numpy()
        lr = LogisticRegression(C=1.0, max_iter=300).fit(
            x_fit, fit_df[label].to_numpy().astype(int)
        )
        p_lr = lr.predict_proba(x_tune)[:, 1]
        p_gb = predict_target(
            service.models[target], tune, service.columns, service.categories
        )
        b = metrics.day_block_bootstrap(p_gb, p_lr, y, tune["service_day"].to_numpy())
        for name, p in (("logistic_regression", p_lr), ("LGBM", p_gb)):
            rows.append(dict(target=target, method=name, **metrics.summary(p, y)))
        rows[-1].update(
            relative_change_vs_lr=b["relative_change"],
            relative_change_vs_lr_ci95=b["relative_change_ci95"],
        )
        print(
            f"tune {target}: LR {rows[-2]['brier']:.4f} vs LightGBM {rows[-1]['brier']:.4f}",
            flush=True,
        )
    return pd.DataFrame(rows)


def main():
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    p.add_argument("--data-root", type=Path, required=True)
    p.add_argument("--reports", type=Path, default=PROJECT / "reports/forecaster_final")
    args = p.parse_args()
    train = load_split(args.data_root, ["train"])
    rates = pd.read_parquet(
        pipeline_root(args.data_root) / "B2/heldout_training_fit_rates.parquet"
    )
    # Separate service objects: the test run refits the calibrators in place.
    test_rows, test_boots = test_split(
        args.data_root,
        train,
        ForecasterService(args.data_root / "models/forecaster_v0_m3", None),
        rates,
    )
    alt = alternative_learner(
        args.data_root,
        train,
        ForecasterService(args.data_root / "models/forecaster_v0_m3", None),
    )
    args.reports.mkdir(parents=True, exist_ok=True)
    test_rows.to_csv(args.reports / "test_metrics.csv", index=False)
    test_boots.to_csv(args.reports / "test_bootstrap.csv", index=False)
    alt.to_csv(args.reports / "alternative_learner_tune.csv", index=False)


if __name__ == "__main__":
    main()
