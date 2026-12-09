# Five-candidate conditioned PPO (served in the app)

The frozen August evaluation chose five candidate stations per end ([July study](../../../README.md#final-offline-replay-evaluation)), so the app now ranks five. The PPO served before this one was trained on three and could not read five slots. This run retrains it with the same settings as [conditioned_f0.1](../conditioned_f0.1/README.md) and only the candidate limit changed: preference-conditioned, f = 0.1, 1.5M steps, seeds 0/1/2, λ and walking limit sampled per episode.

```sh
python scripts/rl/train_ppo.py --data-root "$DATA_ROOT" --conditioned --f 0.1 --steps 1500000 \
  --seed $S --candidate-limit 5 --out "$DATA_ROOT/models/rl_conditioned_k5/seed$S/ppo.zip"
python scripts/rl/evaluate.py --data-root "$DATA_ROOT" --candidate-limit 5 --lam 0.02 --f 0.1 \
  --walk-limit $W --rl-model .../seed0/ppo.zip --rl-model .../seed1/ppo.zip --rl-model .../seed2/ppo.zip \
  --reports reports/rl_eval/conditioned_k5/walk_$W
```

Each `walk_W/` folder compares B1, B2, B3 (all with five candidates) and the three seeds on the same 20,071 tune grid requests at λ = 0.02, the app's value. Training took about 6 minutes per seed with the three running in parallel.

## Results at λ = 0.02

| Walk limit | B3 success | Seed 1 success | Seed 1 − B3 walk | Seed 1 − B3 reward |
|---|---:|---:|---:|---:|
| 5 min | 92.23% | 92.31% | −0.33 min | +0.001 (−0.002 to +0.004) |
| 10 min | 96.66% | 96.72% | −0.77 min | +0.013 (+0.010 to +0.015) |
| 15 min | 98.25% | 98.32% | −1.15 min | +0.020 (+0.016 to +0.023) |

Seed 1 has the highest mean tune reward over the three limits (0.8869, against 0.8866 for seed 0 and 0.8862 for seed 2), the same rule that picked the previous served seed, so it is the one in `artifacts/m3-demo-v4.zip`. Its paired success difference from B3 is between −0.1 and +0.25 points at every limit, so the two are tied on success. It walks less at every limit; at 5 minutes it waits 0.54 minutes more instead.

These are tune numbers. The August test comparison in the README used a separately trained five-candidate PPO; this policy has not been run on the test split.
