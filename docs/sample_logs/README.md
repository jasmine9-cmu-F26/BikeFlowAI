# Sample logs from the running system

These lines are the real output of a demo session on 2026-12-08, captured while exercising
the four planning methods and the two failure scenarios. Nothing is edited except the
request ids, which are the ones the server generated.

## Where the log goes

The structured request log is written by `backend/main.py:181` through a
`logging.StreamHandler`, whose default stream is **stderr**, not stdout. Started with
`scripts/start_demo.sh`, the file is:

```
tail -f .local/api.err.log
```

`.local/api.out.log` also exists and stays empty, because the launcher redirects stdout
there and the handler writes to stderr. Tailing the wrong file during the demo shows
nothing. (The `--no-access-log` flag is deliberate: Uvicorn's access log would record the
request URL and client address, and the structured log is enough.)

## The lines

`docs/sample_logs/requests.jsonl`, in the order they were produced:

| # | Request | What it shows |
|---|---|---|
| 1 | B3, dock story | The main path. Pickup `chicago:42` (Wabash & Cermak), dropoff `chicago:44` (State & Randolph), not the destination |
| 2 | B1, same trip | The official-app rule sends the rider to `chicago:52` (Michigan & Lake), the station that fills up |
| 3 | B2, same trip | Historical rates agree with B1 here; the calendar does not know today's trend |
| 4 | RL, same trip | `actual_method` is `RL_pickup+B3_return`, not `RL`: the policy chose the pickup, the return side was replanned with B3 |
| 5 | B3, no bikes at the start | A different story; the pickup is `chicago:28` after a walk, and `data_age_seconds` is 30 rather than 10 |
| 6 | B3, fixture `stale` scenario | `status: no_plan`, `data_age_seconds: 1800`, no actions. Stale data suppresses the plan instead of guessing |
| 7 | B3, fixture `model-missing` | `requested_method: B3`, `actual_method: B2`, `status: ok`. The fallback is visible in one field |
| 8 | B3, invalid origin | `status: error`, `actual_method: unavailable`, `model_version: null`. Validation failed before any model call |

## Fields

| Field | Meaning | Why it is in the log |
|---|---|---|
| `request_id` | UUID per request | Joins the response body to the log line when a rider reports a bad plan |
| `mode` | `replay`, `live` or `fixture` | Separates a demo artefact from a real answer |
| `requested_method` | What the client asked for | Compared against `actual_method` it exposes every fallback |
| `actual_method` | What ran | `B3`, `B2`, `B1`, `RL_pickup+B3_return`, `RL_wait+B3_provisional` or `unavailable` |
| `status` | `ok`, `no_plan` or `error` | `no_plan` is a product answer, not a crash |
| `planner_version` | `decision-pair-v1` | Changes if the candidate or scoring logic changes |
| `actions` | The stations actually chosen, by phase | Enough to reconstruct the plan without storing the request |
| `model_version` | `forecaster_v0_m3` or null | Tells you which weights produced the number |
| `latency_ms` | Wall time for the request | See the note below |
| `data_age_seconds` | Age of the oldest station input used | The first thing to check when a plan looks wrong |

## Latency, as measured

From this session, on the demo machine, replay mode:

| Method | Latency |
|---|---|
| B1 | 1.0 ms |
| B2 | 1.2 ms |
| B3 | 0.9 to 135 ms (the first request after startup pays the model load) |
| RL | 1548 ms |

RL is three orders of magnitude slower than the greedy rules, because
`backend/policy_worker.py` starts a fresh Python process and loads PyTorch plus the PPO
checkpoint for every request. That is the cost of keeping torch and LightGBM in separate
processes. It also means the project's own p95 target of "under 1 s" holds for B1/B2/B3
and **does not hold for RL**; the demo and the report say so rather than rounding it away.

## What is deliberately not logged

Raw coordinates, request bodies and predicted probabilities. The station ids in `actions`
identify a public dock; the coordinate pair would identify a person's home. Probabilities
are omitted because aggregated over station and hour they can be inverted into demand
figures, which is the operator's commercial information rather than ours.
