"""Run policies on identical replay requests and compare them.

Development use reads the tune replay; --final reads test once, with settings
frozen beforehand. Outputs go to reports/rl_eval/<split>/.
"""

import argparse
import csv
import hashlib
from itertools import combinations
import json
import sys
from pathlib import Path

import numpy as np

from policies import SOURCES, greedy
from replay_data import (
    add_request_args,
    default_scores,
    load_replay,
    request_provenance,
)
from replay_env import CANDIDATE_LIMITS, SLOTS, ReplayEnv

OBSERVED = ("success", "failure")
METRICS = ("success", "reward", "walk_minutes", "wait_minutes")


def rollout(env, policy, request):
    obs, _ = env.reset(options={"request": request})
    while True:
        obs, _, done, _, info = env.step(policy(env, obs))
        if done:
            return info


def day_bootstrap(loss_a, loss_b, day, n=1000, seed=0):
    """Mean of loss_a - loss_b with a 95% percentile interval over resampled days."""
    diff = np.asarray(loss_a, float) - np.asarray(loss_b, float)
    days, inverse = np.unique(day, return_inverse=True)
    sums = np.bincount(inverse, diff, len(days))
    counts = np.bincount(inverse, minlength=len(days)).astype(float)
    draws = np.random.default_rng(seed).integers(0, len(days), (n, len(days)))
    stats = sums[draws].sum(1) / counts[draws].sum(1)
    return (
        float(diff.mean()),
        float(np.percentile(stats, 2.5)),
        float(np.percentile(stats, 97.5)),
    )


def evaluate(
    replay,
    policies,
    lam,
    mu,
    c,
    walk_limit=10,
    conditioned=(),
    f=0.0,
    candidate_limit=SLOTS,
):
    """One row per (policy, request). A masked action is a policy bug, not a result.

    Policies named in `conditioned` see (lam, walk_limit) appended to their
    observation; every policy is scored with the same fixed lam and walk limit.
    """
    rows = []
    for name, policy in policies.items():
        env = ReplayEnv(
            replay,
            lam=lam,
            mu=mu,
            c=c,
            walk_limit=walk_limit,
            conditioned=name in conditioned,
            f=f,
            candidate_limit=candidate_limit,
        )
        for i, request in enumerate(replay.requests):
            info = rollout(env, policy, i)
            if info["outcome"] == "invalid":
                raise RuntimeError(
                    f"policy {name} chose a masked action on request {i}"
                )
            rows.append(
                dict(
                    policy=name,
                    request=i,
                    day=request.day,
                    origin=replay.stations[request.origin],
                    dest=replay.stations[request.dest],
                    checkout=request.time,
                    **info,
                )
            )
    return rows


def summarize(rows):
    out = []
    for name in dict.fromkeys(r["policy"] for r in rows):
        mine = [r for r in rows if r["policy"] == name]
        seen = [r for r in mine if r["outcome"] in OBSERVED]
        walk = (
            np.array([r["walk_minutes"] for r in seen]) if seen else np.array([np.nan])
        )

        def rate(pred, seen=seen):
            return float(np.mean([pred(r) for r in seen])) if seen else float("nan")

        out.append(
            dict(
                policy=name,
                requests=len(mine),
                observed=len(seen),
                unobservable=len(mine) - len(seen),
                success_rate=rate(lambda r: r["outcome"] == "success"),
                pickup_failure_rate=rate(
                    lambda r: r["outcome"] == "failure" and r["phase"] == "pickup"
                ),
                return_failure_rate=rate(
                    lambda r: r["outcome"] == "failure" and r["phase"] == "return"
                ),
                failed_attempts_mean=rate(lambda r: r["failures"]),
                full_dock_arrivals_mean=rate(lambda r: r.get("return_failures", 0)),
                walk_minutes_mean=float(walk.mean()),
                walk_minutes_median=float(np.median(walk)),
                walk_minutes_p90=float(np.percentile(walk, 90)),
                wait_minutes_mean=rate(lambda r: r["wait_minutes"]),
                reward_mean=rate(lambda r: r["reward"]),
            )
        )
    return out


def compare(rows, a, b, metric, n=1000, seed=0):
    """a - b on requests observed under both policies, with a Chicago-day bootstrap interval."""
    by = {(r["policy"], r["request"]): r for r in rows}
    paired = sorted(
        i
        for p, i in by
        if p == a
        and (b, i) in by
        and by[a, i]["outcome"] in OBSERVED
        and by[b, i]["outcome"] in OBSERVED
    )
    value = (
        (lambda r: float(r["outcome"] == "success"))
        if metric == "success"
        else (lambda r: float(r[metric]))
    )
    if not paired:
        return dict(
            policy_a=a,
            policy_b=b,
            metric=metric,
            paired_requests=0,
            days=0,
            difference=float("nan"),
            lo=float("nan"),
            hi=float("nan"),
        )
    diff, lo, hi = day_bootstrap(
        [value(by[a, i]) for i in paired],
        [value(by[b, i]) for i in paired],
        [by[a, i]["day"] for i in paired],
        n=n,
        seed=seed,
    )
    return dict(
        policy_a=a,
        policy_b=b,
        metric=metric,
        paired_requests=len(paired),
        days=len(
            {by[a, i]["day"] for i in paired}
        ),  # interval is degenerate with one day
        difference=diff,
        lo=lo,
        hi=hi,
    )


def write_csv(path, rows):
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def report(rows, out, manifest, pairs, n, seed):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    write_csv(out / "episodes.csv", rows)
    write_csv(out / "summary.csv", summarize(rows))
    comparisons = [compare(rows, a, b, m, n, seed) for a, b in pairs for m in METRICS]
    write_csv(out / "comparisons.csv", comparisons)
    (out / "run_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    return comparisons


def rl_names(paths):
    """RL for one model; RL_seed<k> per model when several are compared."""
    if len(paths) <= 1:
        return {"RL": p for p in paths}
    names = {}
    for p in paths:
        seed = json.loads(Path(p).with_suffix(".json").read_text())["seed"]
        if f"RL_seed{seed}" in names:
            raise ValueError(f"two RL models were trained with seed {seed}")
        names[f"RL_seed{seed}"] = p
    return names


def candidate_study(replay, args, out, manifest):
    """Compare the candidate caps on exactly the same tune requests and B3 scores."""
    small, large = CANDIDATE_LIMITS
    names = [f"B3_k{k}" for k in CANDIDATE_LIMITS]
    policy = greedy("B3", args.lam, args.mu, args.c, args.f)
    rows = []
    for limit, name in zip(CANDIDATE_LIMITS, names):
        rows.extend(
            evaluate(
                replay,
                {name: policy},
                args.lam,
                args.mu,
                args.c,
                args.walk_limit,
                f=args.f,
                candidate_limit=limit,
            )
        )

    baseline, better = names
    success = compare(rows, better, baseline, "success", args.bootstrap, args.seed)
    reward = compare(rows, better, baseline, "reward", args.bootstrap, args.seed)
    choose_large = (
        success["days"] >= 2 and success["lo"] > 0 and reward["difference"] >= 0
    )
    expanded_stations = {
        i
        for i in range(len(replay.stations))
        if len(replay.nearby(i, args.walk_limit, large)) > small
    }
    expanded_requests = {
        i
        for i, req in enumerate(replay.requests)
        if req.origin in expanded_stations or req.dest in expanded_stations
    }
    expanded_rows = [row for row in rows if row["request"] in expanded_requests]
    selected = None
    if success["paired_requests"]:
        selected = large if choose_large else small
    manifest.update(
        experiment="candidate_limit",
        candidate_limits=list(CANDIDATE_LIMITS),
        selected_candidate_limit=selected,
        selection_rule="Choose 5 if paired success has a positive 95% lower bound across at least two days and paired mean reward is no worse; otherwise choose 3 when paired outcomes exist.",
        expanded_request_count=len(expanded_requests),
    )
    comparisons = report(
        rows, out, manifest, [(better, baseline)], args.bootstrap, args.seed
    )
    write_csv(
        out / "expanded_comparisons.csv",
        [
            compare(expanded_rows, better, baseline, metric, args.bootstrap, args.seed)
            for metric in METRICS
        ],
    )
    return rows, comparisons


def sha256(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def ppo_metadata(path, candidate_limit):
    meta = json.loads(path.with_suffix(".json").read_text())
    if meta.get("candidate_limit", SLOTS) != candidate_limit:
        raise ValueError(
            f"{path} does not match the {candidate_limit}-station candidate limit"
        )
    return meta


def freeze_evaluation(args, config_path):
    study_path = args.freeze_from
    study = json.loads(study_path.read_text())
    selected = study.get("selected_candidate_limit")
    if (
        study.get("experiment") != "candidate_limit"
        or study.get("split") != "tune"
        or study.get("test_opened") is not False
        or selected not in CANDIDATE_LIMITS
    ):
        raise ValueError(
            "freeze requires a July candidate-study manifest with a selected limit"
        )
    if len(args.rl_model) != 1:
        raise ValueError(
            "freeze requires exactly one --rl-model trained for the selected limit"
        )
    ppo = args.rl_model[0].resolve()
    meta = ppo_metadata(ppo, selected)
    settings = {
        key: study[key]
        for key in ("lam", "mu", "c", "f", "requests", "bootstrap", "seed")
    }
    settings.update(candidate_limit=selected, walk_limit=study["walk_limit_minutes"])
    if settings["requests"] == "grid":
        settings.update(
            demand_scale=study["demand_scale"], request_seed=study["request_seed"]
        )
    for key in ("mu", "c", "f"):
        if meta.get(key, 0.0) != settings[key]:
            raise ValueError(
                f"PPO metadata mismatch for {key}; use a checkpoint trained with the frozen settings"
            )
    if meta.get("conditioned"):
        if settings["walk_limit"] not in meta["walk_choices"] or not min(
            meta["lam_choices"]
        ) <= settings["lam"] <= max(meta["lam_choices"]):
            raise ValueError(
                "the frozen walk limit or lambda is outside the conditioned PPO training range"
            )
    elif (
        meta.get("walk_limit_minutes") != settings["walk_limit"]
        or meta.get("lam") != settings["lam"]
    ):
        raise ValueError(
            "fixed PPO walk limit and lambda must match the frozen settings"
        )

    forecaster = args.data_root.resolve() / "models/forecaster_v0_m3/manifest.json"
    config = dict(
        split="test",
        settings=settings,
        tune_manifest_sha256=sha256(study_path),
        data_protocol_sha256=sha256(
            args.project_root / "data/manifests/chicago/final_pipeline_contract.json"
        ),
        forecaster_manifest=str(forecaster),
        forecaster_manifest_sha256=sha256(forecaster),
        rl_model=str(ppo),
        rl_model_sha256=sha256(ppo),
        rl_metadata_sha256=sha256(ppo.with_suffix(".json")),
    )
    config_path.parent.mkdir(parents=True, exist_ok=True)
    with config_path.open("x", encoding="utf-8") as stream:
        json.dump(config, stream, indent=2)
        stream.write("\n")
    return config


def apply_frozen_settings(args, config_path):
    config = json.loads(config_path.read_text())
    if config.get("split") != "test":
        raise ValueError("configuration must freeze evaluation on the test split")
    ppo = Path(config["rl_model"])
    inputs = (
        ("rl_model_sha256", ppo),
        ("rl_metadata_sha256", ppo.with_suffix(".json")),
        (
            "data_protocol_sha256",
            args.project_root / "data/manifests/chicago/final_pipeline_contract.json",
        ),
    )
    for key, path in inputs:
        if sha256(path) != config[key]:
            raise ValueError(f"frozen input changed: {path}")

    args.scores = args.scores or default_scores(args.data_root, "test")
    provenance = json.loads(args.scores.with_suffix(".json").read_text())
    if (
        provenance.get("split") != "test"
        or provenance.get("frozen_config_sha256") != sha256(config_path)
        or provenance.get("scores_sha256") != sha256(args.scores)
    ):
        raise ValueError(
            "test scores do not match the frozen configuration; run score_replay.py --split test"
        )
    vars(args).update(config["settings"])
    args.rl_model = [ppo]


def main():
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    p.add_argument("--data-root", type=Path, required=True)
    p.add_argument("--project-root", type=Path, default=Path.cwd())
    mode = p.add_mutually_exclusive_group()
    mode.add_argument(
        "--final",
        action="store_true",
        help="evaluate all four methods with frozen settings",
    )
    mode.add_argument(
        "--compare-candidates",
        action="store_true",
        help="compare 3 vs. 5 with B3 on July tune requests",
    )
    mode.add_argument(
        "--freeze-from",
        type=Path,
        help="freeze settings from a July candidate-study run_manifest.json",
    )
    p.add_argument(
        "--frozen-config",
        type=Path,
        help="freeze output or final input (default: models/forecaster_final/evaluation_config.json)",
    )
    p.add_argument(
        "--scores",
        type=Path,
        help="forecaster probabilities for the split (default: models/forecaster_*)",
    )
    p.add_argument(
        "--rl-model",
        type=Path,
        action="append",
        default=[],
        help="MaskablePPO .zip to evaluate next to the greedy baselines; repeat for "
        "several seeds, which are then named RL_seed<k> from the model's .json",
    )
    p.add_argument("--lam", type=float, default=0.02)
    p.add_argument("--mu", type=float, default=0.01)
    p.add_argument("--c", type=float, default=0.5)
    p.add_argument("--walk-limit", type=float, default=10)
    p.add_argument(
        "--candidate-limit", type=int, choices=CANDIDATE_LIMITS, default=SLOTS
    )
    p.add_argument(
        "--f",
        type=float,
        default=0.0,
        help="penalty per failed attempt (0 = M3 reward)",
    )
    p.add_argument("--bootstrap", type=int, default=1000)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--reports", type=Path)
    add_request_args(p)
    settings_names = (
        "candidate_limit",
        "lam",
        "mu",
        "c",
        "f",
        "walk_limit",
        "bootstrap",
        "seed",
        "requests",
        "demand_scale",
        "request_seed",
    )
    defaults = {name: p.get_default(name) for name in settings_names}
    p.set_defaults(**dict.fromkeys(settings_names))
    a = p.parse_args()
    overrides = {name for name in settings_names if getattr(a, name) is not None}
    if (a.freeze_from or a.final) and overrides:
        p.error(
            "set experiment parameters in the July study before freezing: "
            + ", ".join(sorted(overrides))
        )
    for name in defaults.keys() - overrides:
        setattr(a, name, defaults[name])
    if a.bootstrap < 1:
        p.error("--bootstrap must be positive")
    config_path = (
        a.frozen_config
        or a.data_root / "models/forecaster_final/evaluation_config.json"
    )
    if a.freeze_from:
        config = freeze_evaluation(a, config_path)
        print(json.dumps(dict(out=str(config_path), **config), indent=2))
        return
    if a.compare_candidates and a.rl_model:
        p.error(
            "the candidate study compares B3; run individual --candidate-limit evaluations for PPO"
        )
    split = "test" if a.final else "tune"
    report_name = "candidate_limits" if a.compare_candidates else split
    out = a.reports or a.project_root / f"reports/rl_eval/{report_name}"
    if a.final:
        if a.rl_model:
            p.error("the final PPO checkpoint comes from the frozen configuration")
        if out.exists() and any(out.iterdir()):
            p.error(f"final report directory already contains results: {out}")
        apply_frozen_settings(a, config_path)
    replay = load_replay(
        a.data_root,
        a.project_root,
        split,
        a.scores,
        a.requests,
        a.demand_scale,
        a.request_seed,
    )
    if not replay.requests:
        raise ValueError(f"no replay requests were generated for the {split} split")
    manifest = dict(
        split=split,
        **request_provenance(a),
        n_requests=len(replay.requests),
        lam=a.lam,
        mu=a.mu,
        c=a.c,
        f=a.f,
        walk_limit_minutes=a.walk_limit,
        bootstrap=a.bootstrap,
        seed=a.seed,
        test_opened=a.final,
    )
    if a.compare_candidates:
        manifest["scores_sha256"] = sha256(
            a.scores or default_scores(a.data_root, "tune")
        )
        rows, comparisons = candidate_study(replay, a, out, manifest)
        print(
            json.dumps(
                dict(
                    out=str(out),
                    **manifest,
                    summary=summarize(rows),
                    comparisons=comparisons,
                ),
                indent=2,
            )
        )
        return
    policies = {s: greedy(s, a.lam, a.mu, a.c, a.f) for s in SOURCES}
    pairs = [("B3", "B1"), ("B3", "B2")]
    rl = rl_names(a.rl_model)
    conditioned = set()
    if rl:
        from train_ppo import load_policy

        for name, path in rl.items():
            meta = ppo_metadata(path, a.candidate_limit)
            if abs(meta.get("f", 0.0) - a.f) > 1e-12:
                print(
                    f"note: {name} was trained with f={meta.get('f', 0.0)}, "
                    f"evaluated with f={a.f}",
                    file=sys.stderr,
                )
            if meta.get("conditioned"):
                conditioned.add(name)
                if a.walk_limit not in meta["walk_choices"] or not (
                    min(meta["lam_choices"]) <= a.lam <= max(meta["lam_choices"])
                ):
                    raise ValueError(
                        f"{name} was trained for walking limits {meta['walk_choices']} "
                        f"and lambda in [{min(meta['lam_choices'])}, "
                        f"{max(meta['lam_choices'])}]"
                    )
            policies[name] = load_policy(path)
        pairs = [(n, b) for n in rl for b in ("B3", "B1")] + pairs
    rows = evaluate(
        replay,
        policies,
        a.lam,
        a.mu,
        a.c,
        a.walk_limit,
        conditioned,
        a.f,
        a.candidate_limit,
    )
    manifest.update(
        candidate_limit=a.candidate_limit,
        rl_models={n: str(p) for n, p in rl.items()},
        rl_conditioned=sorted(conditioned),
    )
    if a.final:
        manifest.update(
            frozen_config_sha256=sha256(config_path), scores_sha256=sha256(a.scores)
        )
        pairs = list(combinations(reversed(policies), 2))
    comparisons = report(rows, out, manifest, pairs, a.bootstrap, a.seed)
    print(
        json.dumps(
            dict(out=str(out), summary=summarize(rows), comparisons=comparisons),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
