# nabzgah project audit

Date: 2026-12-17. Scope: whole repository `D:\proj\adb-project`.

## 1. File map (roles)

- `db/001_schema.sql` — tables, types, partitions, indexes, `authenticate()`, `audit_chain()`, `reveal_employee_name()`, `mv_vitals_hourly`.
- `db/002_partitions.sql` — partition helpers.
- `db/003_triggers.sql` — `trg_vitals_quality`, `trg_alerts_state`.
- `db/004_rls.sql` — RLS policies + grants for app_user.
- `db/005_seed.sql` — hospitals, devices, orgs, employees, consents, demo users.
- `server/index.js` — Express app, WS server, consumer startup, shutdown.
- `server/config.js` — env config, AI provider resolution (xAI/Groq/template).
- `server/db.js` — pg pool (app_user, withContext/withService, RLS).
- `server/auth.js` — JWT issue/verify, bcrypt via DB `authenticate()`.
- `server/quality.js` — reading normalization + trigger quality flag.
- `server/log.js` — Kafka/Redpanda event log + Redis Streams fallback, batch consumers.
- `server/router.js` — alert routing (nearest hospital by GiST KNN).
- `server/outboxRelay.js` — outbox poller → Redis publish → WS.
- `server/ws.js` — WebSocket hub.
- `server/ai.js` — LLM summary with provider selection + template fallback.
- `server/consumers/dbWriter.js` — batch insert with ON CONFLICT DO NOTHING.
- `server/consumers/alertEngine.js` — EWMA baseline, debounce, alert creation, AI trigger.
- `server/routes/*.js` — ingest, alerts, vitals, org, consents, admin.
- `simulator/*.js` — device simulator + scenarios + faults.
- `client/src/*` — React + Vite + Recharts + Leaflet views.
- `loadtest/run.js`, `loadtest/results.md`, `loadtest/explain.sql` — load test + EXPLAIN.
- `docs/*` — report, ER diagram, demos, replication/sharding.
- `README.md`, `docker-compose.yml`, `.env.example`.

## 2. Verified in this session

- Schema, partitions, indexes, RLS, triggers, audit chain, consent flow, claim race, write skew, break-glass, illegal transitions, outage recovery, EXPLAIN plans (BRIN vs btree, GiST KNN, partition pruning).
- Alert engine: tachycardia, hypoxia, fever, fall, benign exercise (0 alerts).
- AI: xAI key wired; real call attempted; fails HTTP 403 (no credits); template fallback used with source `template`; server logs `[ai] xai failed, using template: ...`.
- Alert latency metric now true end-to-end: detection (trigger_ts → created_at), delivery (created_at → published_at), end-to-end (trigger_ts → published_at). Admin UI shows Detection/Delivery/End-to-end p95 and p99 plus explanation.
- Load test rewritten as open-loop. Results: 200 rps → 198.9/s, 0 failed, write p95 20.2 ms, read p95 53.5 ms. 1000 rps → 719.8/s, 0 failed, write p95 4650 ms, read p95 2941 ms (2368 skipped at 600 in-flight cap). Alert latency: detection p95 0.106 s, delivery p95 0.219 s, end-to-end p95 0.265 s (4 alerts).
- Browser check: login page, AdminView (metrics cards + audit chain valid 1276 rows), HospitalView (live alert feed) render with no console errors.
- Duplicate (device_id, ts) rows = 0 after all runs.

## 3. Gaps vs the project document

- No real Postgres replica or streaming replication; `docs/replication-and-sharding.md` is a plan only. Reports read from the primary.
- No real sharding; `docs/replication-and-sharding.md` describes hash sharding by device_id as a future step.
- Alert delivery latency in older docs said "at most ~0.3 s"; true measured delivery is 0.137 s avg, 0.219 s p95.
- AI: Gemini key works and produces real summaries (source `gemini`). The xAI key authenticates but the team has no credits (HTTP 403), so xAI calls fall back to the template. Groq is the third option.
- `db/001_schema.sql` had no `trigger_ts` column until this session; added and migrated live DB. Older alerts have NULL trigger_ts and fall back to latest vitals ts.
- Consumer offsets were never committed (kafkajs `commitOffsetsIfNecessary()` with no args does nothing when autoCommit is false). Fixed this session by committing the next offset explicitly. Older restarts replayed the whole topic.
- `loadtest/run.js` was closed-loop and understated throughput; rewritten as open-loop this session.

## 4. Security findings

- App connects as non-superuser `app_user`, so RLS applies. Good.
- `reveal_employee_name()` is SECURITY DEFINER with role/consent check and writes an audit row. Good.
- `trg_alerts_state` is SECURITY DEFINER so state transitions succeed under RLS. Good.
- Secrets in `.env`: `JWT_SECRET` defaults to `change-me-in-prod`, `INGEST_KEY` defaults to `pulsegrid-device-key`, DB password `pass`/`apppass`. These are demo values; do not use in production.
- Symmetric encryption key for employee names is hardcoded as `'pulsegrid-demo-key'` in `db/003_triggers.sql` and `reveal_employee_name()`. Move to a secret manager and pass via session/config.
- Gemini and xAI keys are stored in `.env` (gitignored) and were pasted in chat; rotate them if shared.
- CORS is not configured in `server/index.js`; the Vite dev proxy hides this. Add CORS for production.
- No rate limiting on `/auth/login` or `/vitals`. Add throttling.
- JWT has no refresh or revocation; 24 h expiry only.

## 5. Performance findings

- 200 rps target is met with headroom (198.9/s, write p95 20 ms). 1000 rps target exceeds single-process capacity (719.8/s, write p95 4.6 s). Batching or horizontal scaling would raise it.
- Alert engine processes each reading with several SQL queries; under 1000 rps ingest it can lag by thousands and takes minutes to catch up. Consider batching alert evaluation or a separate worker.
- `mv_vitals_hourly` refresh is not scheduled; call `REFRESH MATERIALIZED VIEW CONCURRENTLY` on a timer.
- DB has 700k+ vitals rows from test runs; demo data only. Consider a clean seed for grading.
- BRIN index `idx_vitals_ts_brin` keeps time-range scans small (24 kB vs ~2.5 MB btree).

## 6. Quality and bugs found/fixed

- pg pool crash on DB stop: added `pool.on('error')`, Redis error handlers, alertEngine rethrows DB errors to retry.
- Transition same-status guard added in `server/routes/alerts.js`.
- `trg_alerts_state` made SECURITY DEFINER.
- Kafka consumer offsets never committed (kafkajs `commitOffsetsIfNecessary()` no-op under autoCommit:false). Fixed by committing next offset explicitly.
- `loadtest/run.js` pacing: closed-loop → open-loop; added `--max-inflight`, abort timeout, hard stop, skipped counter.
- `alerts.trigger_ts` added for true detection latency; admin `/metrics` rewritten.
- xAI provider resolution added (`config.js`, `ai.js`, compose env, `.env.example`, AdminView).

## 7. Suggested file-by-file review order (next phase)

1. `db/001_schema.sql` (tables, indexes, functions)
2. `db/003_triggers.sql` and `db/004_rls.sql`
3. `server/db.js` and `server/auth.js`
4. `server/consumers/alertEngine.js`
5. `server/consumers/dbWriter.js`
6. `server/log.js`
7. `server/routes/alerts.js` and `server/routes/ingest.js`
8. `server/router.js` and `server/outboxRelay.js`
9. `server/ai.js` and `server/config.js`
10. `simulator/sim.js`, `simulator/scenarios.js`, `simulator/faults.js`
11. `client/src/App.jsx` and views
12. `loadtest/run.js` and `loadtest/explain.sql`
13. `docs/report.md`, `docs/demos.sql`

Do not start line-by-line review until the user asks.
" 