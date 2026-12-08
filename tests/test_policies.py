"""Greedy B1/B2/B3 policies and the replay evaluator."""

from pathlib import Path
from types import SimpleNamespace
import json
import sys, tempfile, unittest
import numpy as np

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / "scripts/rl"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_replay_env import A, B, G0, make_replay
from replay_env import B2_BIKE, P_BIKE, Replay, ReplayEnv, Request
from policies import greedy
from evaluate import (
    apply_frozen_settings,
    candidate_study,
    compare,
    evaluate,
    freeze_evaluation,
    sha256,
    summarize,
)

K2 = 2  # grid index of the first decision


def first_action(replay, source):
    env = ReplayEnv(replay, lam=0.02, mu=0.01, c=0.5)
    obs, _ = env.reset(options={"request": 0})
    return greedy(source, lam=0.02, mu=0.01, c=0.5)(env, obs)


class GreedyTests(unittest.TestCase):
    def test_forecast_greedy_walks_away_from_a_likely_empty_station(self):
        replay = make_replay()
        replay.decision[A, K2, 0, P_BIKE] = 0.9
        replay.decision[B, K2, 0, P_BIKE] = 0.05
        self.assertEqual(first_action(replay, "B3"), 1)
        self.assertEqual(first_action(replay, "B1"), 0)

    def test_forecast_greedy_waits_when_the_next_slot_is_clearly_better(self):
        replay = make_replay()
        replay.decision[:, K2, :, P_BIKE] = 0.9
        replay.decision[A, K2, 1, P_BIKE] = 0.05  # arriving 10 minutes later
        self.assertEqual(first_action(replay, "B3"), 3)
        self.assertEqual(first_action(replay, "B1"), 0)

    def test_failed_attempt_penalty_makes_greedy_avoid_risk_sooner(self):
        # A: no walk, 30% empty. B: a 5-minute walk (-0.1 at lam .02), 23.5% empty.
        # Without f, A wins by 1.5 * .065 < .1; with f = .1, B wins by 1.6 * .065 > .1.
        replay = make_replay()
        replay.decision[A, K2, :, P_BIKE] = 0.3
        replay.decision[B, K2, :, P_BIKE] = 0.235
        env = ReplayEnv(replay, lam=0.02, mu=0.01, c=0.5)
        obs, _ = env.reset(options={"request": 0})
        self.assertEqual(greedy("B3", 0.02, 0.01, 0.5)(env, obs), 0)
        self.assertEqual(greedy("B3", 0.02, 0.01, 0.5, f=0.1)(env, obs), 1)

    def test_historical_greedy_reads_b2(self):
        replay = make_replay()
        replay.decision[A, K2, 0, B2_BIKE] = 0.95
        self.assertEqual(first_action(replay, "B2"), 1)

    def test_greedy_policies_never_choose_a_masked_action(self):
        rng = np.random.default_rng(0)
        requests = [Request(A, 2, G0 + 600 * k + 100, 0, "v") for k in range(2, 20)]
        for trial in range(5):
            replay = make_replay(requests=requests)
            replay.decision[..., P_BIKE:] = rng.uniform(
                size=replay.decision[..., P_BIKE:].shape
            )
            replay.decision[..., 0] = rng.integers(0, 3, replay.decision.shape[:3])
            replay.outcome[:] = rng.uniform(size=replay.outcome.shape) < 0.4
            rows = evaluate(
                replay,
                {s: greedy(s, 0.02, 0.01, 0.5) for s in ("B1", "B2", "B3")},
                0.02,
                0.01,
                0.5,
            )
            self.assertNotIn("invalid", {r["outcome"] for r in rows})


class EvaluatorTests(unittest.TestCase):
    def setUp(self):
        self.replay = make_replay(
            requests=[
                Request(A, 2, G0 + 3 * 600 + 100, 1, "v"),
                Request(A, 2, G0 + 9 * 600 + 100, 2, "v"),
            ]
        )
        self.replay.decision[A, :, 0, P_BIKE] = 0.9
        self.replay.outcome[A, :, 0, 0] = 1
        self.policies = {s: greedy(s, 0.02, 0.01, 0.5) for s in ("B1", "B3")}

    def test_every_policy_runs_every_request(self):
        rows = evaluate(self.replay, self.policies, 0.02, 0.01, 0.5)
        self.assertEqual(len(rows), 4)
        self.assertEqual(
            {(r["policy"], r["request"]) for r in rows},
            {(p, i) for p in ("B1", "B3") for i in (0, 1)},
        )

    def test_summary_counts_failed_attempts_and_success(self):
        summary = {
            r["policy"]: r
            for r in summarize(evaluate(self.replay, self.policies, 0.02, 0.01, 0.5))
        }
        self.assertEqual(summary["B1"]["success_rate"], 1.0)
        self.assertEqual(summary["B1"]["failed_attempts_mean"], 1.0)
        self.assertEqual(summary["B3"]["failed_attempts_mean"], 0.0)
        self.assertEqual(summary["B3"]["unobservable"], 0)

    def test_paired_comparison_uses_requests_observable_under_both(self):
        self.replay.outcome[B, 9, 0, 0] = np.nan
        rows = evaluate(self.replay, self.policies, 0.02, 0.01, 0.5)
        result = compare(rows, "B3", "B1", "reward", n=50, seed=0)
        self.assertEqual(result["paired_requests"], 1)
        self.assertEqual(result["days"], 1)
        self.assertAlmostEqual(result["difference"], 0.0, places=6)

    def test_candidate_study_can_select_five_on_paired_requests(self):
        replay = Replay(
            list("ABCDE"),
            np.array([[41.88, -87.63 + 0.001 * i] for i in range(5)]),
            G0,
            np.repeat(self.replay.decision[:1], 5, axis=0),
            np.zeros((5, 30, 6, 2), np.float32),
            {"v": np.full((5, 5), 600)},
            self.replay.requests,
        )
        replay.decision[:3, :, :, P_BIKE] = 1
        replay.decision[3:, :, :, P_BIKE] = 0
        replay.outcome[:3, :, :, 0] = 1

        five = ReplayEnv(replay, candidate_limit=5)
        obs, _ = five.reset(options={"request": 0})
        self.assertEqual(obs.shape, (49,))
        self.assertEqual(five.action_space.n, 6)
        self.assertEqual(five.wait_action, 5)
        five.step(3)
        self.assertEqual(five.phase, "return")
        self.assertEqual(len(five.candidates), 5)
        self.assertFalse(five.action_masks()[five.wait_action])

        args = SimpleNamespace(
            lam=0.02, mu=0.01, c=0.5, f=0, walk_limit=10, bootstrap=20, seed=0
        )
        manifest = {"split": "tune", "test_opened": False}
        with tempfile.TemporaryDirectory() as tmp:
            rows, results = candidate_study(replay, args, Path(tmp), manifest)
            self.assertTrue((Path(tmp) / "expanded_comparisons.csv").is_file())
        self.assertEqual(manifest["selected_candidate_limit"], 5)
        self.assertEqual(manifest["expanded_request_count"], 2)
        self.assertEqual(results[0]["paired_requests"], 2)
        self.assertEqual(results[0]["difference"], 1)
        self.assertEqual(
            [r["outcome"] for r in rows], ["failure", "failure", "success", "success"]
        )

    def test_freeze_rejects_wrong_candidate_count_and_final_rejects_changed_inputs(
        self,
    ):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            contract = root / "data/manifests/chicago/final_pipeline_contract.json"
            contract.parent.mkdir(parents=True)
            contract.write_text("{}")
            forecaster = root / "models/forecaster_v0_m3/manifest.json"
            forecaster.parent.mkdir(parents=True)
            forecaster.write_text("{}")
            ppo = root / "ppo.zip"
            ppo.write_bytes(b"checkpoint for hash validation")
            model_meta = dict(lam=0.02, mu=0.01, c=0.5, walk_limit_minutes=10)
            ppo.with_suffix(".json").write_text(json.dumps(model_meta))
            study = root / "july.json"
            study.write_text(
                json.dumps(
                    dict(
                        model_meta,
                        split="tune",
                        test_opened=False,
                        experiment="candidate_limit",
                        selected_candidate_limit=5,
                        requests="grid",
                        demand_scale=5,
                        request_seed=42,
                        bootstrap=20,
                        seed=0,
                        f=0,
                    )
                )
            )
            config_path = root / "frozen.json"
            args = SimpleNamespace(
                data_root=root, project_root=root, freeze_from=study, rl_model=[ppo]
            )
            with self.assertRaisesRegex(ValueError, "5-station"):
                freeze_evaluation(args, config_path)
            ppo.with_suffix(".json").write_text(
                json.dumps(dict(model_meta, candidate_limit=5))
            )
            freeze_evaluation(args, config_path)

            scores = root / "test.parquet"
            scores.write_bytes(b"scores for hash validation")
            scores.with_suffix(".json").write_text(
                json.dumps(
                    dict(
                        split="test",
                        scores_sha256=sha256(scores),
                        frozen_config_sha256=sha256(config_path),
                    )
                )
            )
            args.scores = scores
            apply_frozen_settings(args, config_path)
            self.assertEqual(
                (args.candidate_limit, args.request_seed, args.rl_model),
                (5, 42, [ppo.resolve()]),
            )
            scores.write_bytes(b"changed predictions")
            with self.assertRaisesRegex(ValueError, "scores do not match"):
                apply_frozen_settings(args, config_path)


if __name__ == "__main__":
    unittest.main()
