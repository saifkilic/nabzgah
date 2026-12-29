# Load test results

Measured on this machine (Docker Desktop, PostGIS + Redis + Redpanda + Node
API + simulator all on the same laptop). Simulator baseline load is ~100
readings/s during all tests. Load runs use the open-loop pacer in
`loadtest/run.js` (requests launched on a fixed schedule in the background;
a `--max-inflight` cap protects the client).

## Measured runs

| Configuration | Inserts per second | p95 write ms | p95 read ms | Alert latency |
|---|---:|---:|---:|---|
| Full stack, target 200 rps, 20 s (open-loop) | 198.9 accepted/s (4000 sent, 4000 ok, 0 failed, 0 skipped) | 20.2 | 53.5 | detection p95 0.106 s, delivery p95 0.219 s, end-to-end p95 0.265 s |
| Stretch: target 1000 rps, 10 s (no scenario) | 719.8 accepted/s (7632 sent, 7632 ok, 0 failed, 2368 slots skipped at the 600 in-flight cap) | 4650.3 | 2941.2 | not measured |
| Alert latency from trigger to alert row (tachycardia, at-rest device) | — | — | — | 89.7 s from scenario trigger; 0.1 s from trigger reading to alert row (detection); 20 s debounce + step-counter reset window |

Notes:

- The load script is now open-loop: it launches each reading at its ideal
  time in the background and never awaits it per tick. A `--max-inflight`
  cap (default 600) drops slots when the client is saturated; the summary
  reports `launched/sent/ok/failed/skipped_over_cap`.
- At 200 rps target the achieved rate is 198.9/s (write p50 3.5 ms, p95
  20.2 ms; read p50 24.7 ms, p95 53.5 ms). At the 1000 rps target the
  single Node process and per-reading HTTP saturate at ~720/s; 2368 slots
  were skipped because the 600 in-flight cap was reached. Batching would
  raise this.
- `inserts per second` is HTTP-accepted readings. The DB writer inserts in
  batches; duplicate batches are dropped by `ON CONFLICT DO NOTHING` (checked:
  `duplicate_device_ts = 0` after all runs).
- Alert latency is now measured in two parts:
  - `trigger_ts -> created_at` (detection) = ingest + debounce + alert row.
  - `created_at -> published_at` (delivery) = outbox relay (polls every 300 ms)
    + WebSocket publish.
  - `trigger_ts -> published_at` (end-to-end) = hospital screen receives it.
  Admin `/metrics` returns `detection_avg_s/p95/p99`, `delivery_avg_s/p95`,
  `end_to_end_avg_s/p95/p99`. Latest measured (4 alerts): detection p95 0.106 s,
  delivery p95 0.219 s, end-to-end p95 0.265 s.
- Debounce detection times measured in the demo: tachycardia 22.4 s on an
  at-rest device (longer, ~90 s, if the device was walking in the previous
  60 s because of the step-counter reset guard); hypoxia 33 s; fever 103 s;
  fall (composite critical) 91 s.

## Soak / fault findings

- 60 s Postgres outage under simulator load: API returned 202 the whole time,
  server stayed up, ~5,995 readings from the outage window landed after
  restart, 0 duplicate `(device_id, ts)` rows. Consumer retried 11 batches.
- Garbage readings (HR = 0 etc.) are stored with `quality = 'invalid'` by the
  database trigger `trg_vitals_quality` and skipped by the alert engine.

## Other configurations (optional experiments)

The rows below need extra runs (drop indexes / unpartitioned table variants)
on a scratch database:

| Configuration | Inserts per second | p95 read ms | Alert latency p99 |
|---|---:|---:|---:|
| No index, no partition |  |  |  |
| Composite index `(device_id, ts DESC)` |  |  |  |
| Plus range partitioning |  |  |  |
| Plus batching and the log | see measured table above |  |  |

## Recovery test (record numbers)

- Stop Postgres for 60 s under simulator load: `docker compose stop db`
- Restart: `docker compose start db`
- Check zero loss and zero duplicates:
  - `SELECT count(*) FROM vitals;`
  - Replay a batch twice: second POST returns 202, `count(*)` unchanged.
  - `SELECT count(*) FROM (SELECT device_id, ts FROM vitals GROUP BY 1,2 HAVING count(*) > 1) d;` -> 0
" 