# nabzgah: Reliable, Private, Scalable Alerting for Wearable Health Data

Advanced Database Systems project report (draft content — edit and add your
screenshots/screenshots links, numbers from your machine and your own words).

## 1. Introduction and problem statement

nabzgah is a database-centred backend for remote patient monitoring. A
simulator streams smartwatch vitals (heart rate, SpO2, temperature, steps)
into an event log and then PostgreSQL. The system stays correct, fast and
private when input is messy (duplicates, late data, offline bursts), when many
devices stream at once, when transactions compete, and when the database
server fails.

Pitch line for the viva: a multi-tenant health time-series database that stays
correct and private under duplicates, concurrency and failures, with measured
evidence.

Related work: Rasal et al. (2026) [1] propose a remote patient monitoring
framework with wearable sensors and ML anomaly detection. nabzgah studies
the data layer instead: idempotent ingestion, partitioning, indexing,
concurrency control, database-enforced privacy and recovery.

## 2. Requirements

Functional requirements FR1–FR19 and non-functional targets are in the project
document (Sections 5 and 6). Summary of where each is implemented:

| Area | Implementation |
|---|---|
| FR1–FR5 ingestion | `server/routes/ingest.js`, `server/consumers/dbWriter.js`, event log keyed by `device_id` |
| FR6–FR12 alerting | `server/consumers/alertEngine.js`, state machine trigger, partial unique index, escalation timer |
| FR13 routing | PostGIS KNN query with GiST index, capacity check |
| FR14–FR16 dashboards | `client/` (HospitalView, OrgView, ConsentView, AdminView), WebSocket hub |
| FR17–FR19 privacy | RLS policies, break-glass grants, hash-chained audit log |

Non-functional targets: 200 devices at 1 Hz sustained (stretch 1,000), alert
latency p50 < 1 s / p99 < 3 s, zero loss when Postgres is down for 60 s, no
duplicate rows, no double-claimed alerts, tenant isolation enforced in the
database, metrics for ingest rate and latency.

## 3. Architecture and technology choices

```
Simulator --HTTP POST /vitals--> Ingestion API --validate + rate limit-->
    event log vitals.raw (key = device_id)
      |-- DB Writer consumer --> vitals (UNNEST + ON CONFLICT DO NOTHING)
      |-- Alert Engine ------> alerts + outbox (one transaction)
                                   |
                                   +--> Gemini API (async, flagged alerts only) --> alerts.ai_report

Outbox Relay --> Redis pub/sub --> WebSocket hub --> React dashboards
```

- **Event log** decouples ingestion from storage. If Postgres is down, events
  wait in Redpanda (fallback: Redis Streams, same pattern, `EVENT_LOG=redis`).
- **Keyed by device_id** preserves per-device order (same idea as a shard key).
- **Outbox relay** guarantees an alert committed in the DB is eventually
  published (at-least-once; clients dedupe by alert id).
- **Redis** holds pub/sub for WebSocket rooms; PostgreSQL holds all durable
  state (polyglot persistence with clear ownership).
- **LLM summary** runs only after commit, never in the detection path, with a
  template fallback so the demo never breaks.

Technology choices match Section 8 of the spec: Node.js 20, Express 4, ws,
kafkajs (Redpanda), PostgreSQL 16 + PostGIS, Redis 7, React + Vite + Recharts
+ Leaflet, JWT, Docker Compose.

## 4. Database design

Schema files: `db/001_schema.sql` (tables), `db/002_partitions.sql`
(partitions, indexes, materialized view), `db/003_triggers.sql` (state machine,
audit chain, functions), `db/004_rls.sql` (roles, grants, RLS),
`db/005_seed.sql` (3 orgs, 5 hospitals, 100 employees/devices, consents,
users), `db/006_signup.sql` (user status, unique usernames, `authenticate()`
with status), `db/007_signup_review.sql` (`signup_meta`, RLS on users).

ER diagram: `docs/er-diagram.png` (image) and `docs/er-diagram.md` (Mermaid
source and legend).

### Normalization story (to BCNF)

Start from one wide table:
`reading(device, person_name, org_name, org_address, hospital_name, hr, spo2, ts)`.

1. **1NF**: readings become one row per device and timestamp; repeating
   groups removed → primary key `(device_id, ts)`.
2. **2NF**: `org_address` depends on `org_name`, not on the full reading key →
   split `organizations`.
3. **3NF**: `employee → org → address` is transitive → split `employees` and
   `organizations`.
4. **BCNF check**: `device_id` determines `employee_id` (one active
   assignment), so `devices` is its own table; `hospital_id` in `alerts` is a
   separate entity with its own attributes.

### Deliberate denormalization

- **Redis latest state / WS payloads**: fast live reads, but can be stale
  after a crash; PostgreSQL remains the source of truth.
- **`mv_vitals_hourly` materialized view**: hourly per-device aggregates.
  Faster reports at the cost of refresh lag and update anomalies (must be
  refreshed; CONCURRENTLY needs the unique index).
- **`alerts.hospital_id`** is stored even though it comes from routing; it
  records assignment and is updated on escalation.

### Privacy design

- `employees.full_name_enc` is encrypted with pgcrypto; vitals only reference
  `device_id` (pseudonymization). Decryption stays inside the database:
  `reveal_employee_name(employee_id)` (SECURITY DEFINER) checks the caller
  role (admin, own employee, or org_admin with active individual consent),
  decrypts with pgp_sym_decrypt, and writes a `decrypt_name` audit row. The app
  never holds the encryption key. Passwords use pgcrypto `crypt()`/bcrypt in
  `authenticate()`, and the audit chain hash uses pgcrypto `digest()` inside
  the insert trigger — hashing and encryption are done by PostgreSQL.
- `consents` carry scope, validity period and revocation.
- Every request sets transaction-local `app.role`, `app.org_id`,
  `app.hospital_id`, `app.employee_id` (`set_config(..., true)`).
- The app connects as `app_user` (non-superuser, not the table owner), with
  `FORCE ROW LEVEL SECURITY` on all sensitive tables. The app role has no
  grants on partitions or on `audit_head`. On `users` it has SELECT, INSERT,
  UPDATE (signup and approval), limited by RLS: `service` all,
  `platform_admin` reads all, `org_admin` reads users of its own organization.
  RLS on `users` is enabled without `FORCE` so the `SECURITY DEFINER`
  `authenticate()` function can read the login row before `app.role` is set.
- **Break-glass**: claiming an alert inserts a 60-minute grant and audit rows;
  closing the alert sets `expires_at = now()`.
- **Audit log**: hash chain with a one-row `audit_head` lock; writes are
  serialized so the chain cannot fork; UPDATE/DELETE are blocked by a trigger;
  `verify_audit_chain()` recomputes and reports the first broken row.

### Account onboarding (added feature)

- Only hospitals and organizations can sign up. `POST /auth/signup` inserts
  one `users` row with `status='pending'`, role `hospital` or `org_admin`, and
  the requested details in `signup_meta JSONB`. No live hospital or
  organization row is created before approval, so pending or rejected
  requests never appear in live lists.
- Login returns 403 for `pending` and `rejected` accounts. Only `approved`
  accounts get a JWT.
- A platform admin approves or rejects through `POST
  /admin/approvals/:id/:action` in one transaction. A conditional `UPDATE
  users SET status=... WHERE id=$1 AND status='pending' RETURNING ...` claims
  the request under a row lock, so two admins or a double-click cannot
  approve twice (the loser gets 404). Approval inserts the hospital (with
  PostGIS point and capacity) or organization and links `users.hospital_id`
  or `users.org_id`; rejection sets `rejected` only. Both write an audit row.
- Usernames are globally unique, case-insensitively, through
  `uq_users_username_lower` on `users (lower(username))`. Login accepts only
  a username, so global uniqueness keeps login unambiguous and makes
  usernames unique within any organization as well. The API checks first for
  a friendly 409 message; the unique index is the final authority under a
  race. Rejected usernames remain taken.
- An organization admin adds an employee with `POST /org/employees`. The
  route requires role `org_admin`; `org_id` comes from the JWT, not the body,
  and the new user's role is fixed to `employee`. One transaction inserts the
  employee (name encrypted with pgp_sym_encrypt), an active device, an
  approved employee login, and a `create_employee` audit row. Duplicate
  usernames return 409 with a different message when the name belongs to the
  same organization.

## 5. Advanced concepts implemented

| Concept | Where | Evidence |
|---|---|---|
| Normalization to BCNF / denormalization | schema, MV | this report |
| Composite, partial, BRIN, GIN, GiST indexes | `db/001`, `db/002`, `loadtest/explain.sql` | EXPLAIN plans |
| Range partitioning and pruning | `vitals`, `db/002_partitions.sql` | EXPLAIN shows one partition |
| Sharding and shard key | `server/router.js`, `docs/replication-and-sharding.md` | distribution table |
| Transactions, isolation, MVCC | claim, outbox, audit | two-tab claim race |
| Isolation anomalies | write skew demo | `docs/demos.sql` |
| Row-Level Security | `db/004_rls.sql` | org A cannot read org B |
| Idempotency, at-least-once | DB writer, offsets after insert | replay adds zero rows |
| Event log / keyed ordering | Redpanda topic keyed by device_id | consumer lag, metrics |
| Spatial indexing | PostGIS KNN routing | GiST plan |
| Triggers and constraints | state machine, audit chain | illegal transition rejected |
| Materialized views, retention | `mv_vitals_hourly`, partition drop | refresh/query timing |
| Streaming replication | `docs/replication-and-sharding.md` | lag, stale read |
| CAP, CQRS, polyglot persistence | consistency model below | report |

### Ingestion and idempotency

`POST /vitals` validates the device key, checks the reading shape and a
per-device rate limit, and publishes each reading to `vitals.raw` keyed by
`device_id`. Returns 202. The database trigger `trg_vitals_quality` is the
authority for quality: HR = 0/out of range, SpO2 outside 50–100, temp outside
30–43 → `quality = 'invalid'` (stored, excluded from alerting). The alert
engine also checks the same rule locally so it can skip bad readings without a
DB round trip.

The DB writer consumes the log, batches rows and runs one multi-row insert:

```sql
INSERT INTO vitals (...)
SELECT * FROM UNNEST(...)
ON CONFLICT (device_id, ts) DO NOTHING;
```

Offsets are committed only after the insert succeeds; if Postgres is down,
the consumer retries and events wait in the log. Replays add zero rows. Poison
messages go to `vitals.dlq`.

### Alerting

The alert engine keeps per-device state in memory (EWMA baseline of HR, SpO2,
temperature over ~10 minutes, step windows), persists snapshots to `baselines`
every 30 s and reloads them at start. It evaluates:

- **tachycardia**: z > 3 and low steps, sustained 20 s (personal baseline, so
  exercise with high steps does not alert).
- **hypoxia**: SpO2 < 90 sustained 15 s, or falling by 6+ points in 2 minutes.
- **fever**: temperature > 38.5 sustained 60 s.
- **composite critical**: tachycardia + hypoxia, or a fall (was moving, then no
  movement with HR spike for 20 s).

Dedup uses the partial unique index `uq_active_alert` with `ON CONFLICT DO
NOTHING`. Alert + outbox row are inserted in one transaction. Escalation runs
every 5 s: open alerts older than 120 s move to `escalated` (trigger validates
the transition and logs `alert_events`) and route to the next nearest hospital
with capacity.

### Atomic claim, outbox and WebSocket

Claim transaction: conditional `UPDATE alerts ... WHERE status IN ('open',
'acknowledged','escalated') RETURNING device_id` (0 rows → rollback, 409),
capacity `UPDATE hospitals ... WHERE in_use < capacity` (0 rows → rollback),
break-glass insert, two audit rows, outbox event, COMMIT. Resolving or marking
false alarm decrements `in_use` and expires the grant in the same transaction.

Outbox relay polls `published_at IS NULL` with `FOR UPDATE SKIP LOCKED`,
publishes to Redis `room:<room>`, marks published. WebSocket hub subscribes to
`room:*` and forwards to sockets in `hospital:<id>`, `org:<id>` or `admin`.

### AI integration

Called only after an alert commits. Input: last 5 minutes of vitals, baseline
summary, birth year, condition. Prompt asks for JSON only
(`possible_conditions`, `severity`, `recommended_action`,
`confidence_note`). Stored in `alerts.ai_report`; pushed over WebSocket
(`ai_update`). Provider selection: Gemini (`gemini-3.5-flash-lite` by default)
when `GEMINI_API_KEY` is set, else xAI Grok (`grok-3-mini`), else Groq
(`llama-3.3-70b-versatile`), else template. Fallback template on any error.
The given Gemini key works and produces real summaries (source `gemini`); the
xAI key authenticates but the team has no credits, so xAI calls return HTTP 403
and the system falls back to the template (source `template`). The UI always
shows "AI-assisted risk indication, not a diagnosis."

## 6. Consistency model (CAP, CQRS, polyglot)

- **Alerts, claims, consent, audit**: strongly consistent (CP) on the Postgres
  primary — correctness matters more than availability for a moment.
- **Live vitals on dashboards**: eventual (AP) — WebSocket updates can be
  slightly delayed, stale or duplicated; clients dedupe on alert id and chart
  data is append-only.
- **Ingestion**: durable in the event log (at-least-once); idempotent DB
  insert turns it into effectively-once storage.
- **Reads**: dashboards read from Postgres; reports can use the replica or
  `mv_vitals_hourly` (stale reads acceptable). Command/query separation: writes
  go through the API/consumers; read models are the materialized view and
  WebSocket snapshots.

## 7. Evaluation

Measured on one laptop (all services in Docker Compose):

- **Throughput (full stack, target 200 rps, 20 s, open-loop):** 4000 sent,
  4000 accepted, 0 failed, 198.9 accepted readings/s; write p50 3.5 ms, p95
  20.2 ms; read p50 24.7 ms, p95 53.5 ms.
- **Stretch (target 1000 rps, 10 s, one HTTP request per reading):** 7632 sent,
  7632 accepted, 0 failed, 719.8 accepted/s (2368 slots skipped at the 600
  in-flight cap); write p50 135.9 ms, p95 4650.3 ms; read p50 408.0 ms,
  p95 2941.2 ms. The single Node process and per-reading HTTP are the limit;
  batching would raise it.
- **Alert latency:** detection (trigger reading to alert row) p95 0.106 s;
  delivery (alert row to WebSocket publish) p95 0.219 s; end-to-end p95 0.265 s
  (4 alerts). Tachycardia debounce fires 22.4 s after symptom start on an
  at-rest device (20 s debounce + detection); ~90 s if the device was walking
  in the previous 60 s (step-counter reset guard). Hypoxia 33 s, fever 103 s,
  fall/composite 91 s.
- **Recovery:** Postgres stopped 60 s under simulator load; API kept returning
  202; 5,995 readings from the outage window landed after restart; 0 duplicate
  `(device_id, ts)` rows; server stayed up (pg pool error handler).
- **RLS check as app_user:** org_admin 1 sees 1,460 of 35,933 vitals rows (only
  consented devices) and 34 devices; hospital 1 without a claim sees 0 vitals
  and 0 employees.
- **Write skew:** under REPEATABLE READ both duty transactions commit and leave
  0 operators on duty; under SERIALIZABLE one fails with 40001 and 1 operator
  remains.
- **Audit chain:** valid before tamper; after editing one row's actor as
  superuser `verify_audit_chain()` returns `is_valid=false, broken_id=2`;
  restoring the row makes it valid again. Direct UPDATE is blocked by the
  append-only trigger.
- **EXPLAIN:** partition pruning scans only `vitals_2026_12`; index scan vs seq
  scan on the 10-minute device query (1.06–5.5 ms vs 3.1–3.3 ms at ~50k rows,
  gap grows with data); BRIN index 24 kB vs 2.5 MB B-tree on the same
  partition; GiST KNN for 10,000 synthetic hospitals uses
  `idx_hospitals_loc` with `Order By: (location <-> $1)` in ~9 ms (rolled-back
  transaction, see `loadtest/explain.sql` and `docs/report.md`).
- Full numbers: `loadtest/results.md`.

## 8. Limitations and future work

- Simulated devices and simulated notifications only; no real emergency calls.
- AI output is an indication, not a diagnosis; ML anomaly detection (as in [1])
  is future work.
- Not production deployment; no HL7 FHIR (single Observation endpoint is a
  stretch item); no mobile app.
- Sharding demo shows the mechanism on one machine, not a speedup.
- Streaming replication is documented as a setup sketch (stretch).
- Demo login rules: minimum password length 6 and bcrypt cost 8; no email
  verification, signup rate limit, password reset, or login lockout yet.
- `signup_meta` is JSONB validated by the API, not by per-field table
  constraints; a production schema could use separate request tables or CHECK
  constraints.
- The pgcrypto name key is a literal in the SQL scripts; production would use
  a secret manager/KMS and per-row keys.
- Future: Debezium CDC instead of polling outbox, TimescaleDB, cold storage
  in Parquet, multi-region, crypto-shredding with per-employee keys.

## 9. References

[1] P. R. Rasal, A. R. Sane, P. P. Patil, S. C. Maindargi and H. N. Renushe,
"Artificial Intelligence and IoT Integration for Remote Patient Monitoring
Systems: A Framework for Real-Time Health Analytics and Early Anomaly
Detection," Genetics and Molecular Research, vol. 25, no. 7s, 2026.
doi: 10.4238/5fgqeb81

## 10. Likely viva questions (short answers)

1. **Why a log between API and database?** Durability, decoupling, replay,
   per-device ordering.
2. **Crash after inserting the alert?** The outbox row is in the same
   transaction, so the relay publishes it after restart.
3. **Two hospitals claiming one alert?** Conditional UPDATE under row locking:
   the second gets 0 rows and rolls back.
4. **Why this shard key and its cost?** `hash(device_id)` gives even writes and
   local per-patient reads; org-wide queries become scatter-gather.
5. **Duplicates and late data?** PK `(device_id, ts)`, `ON CONFLICT DO
   NOTHING`, event time vs ingestion time; late readings are stored but do
   not re-trigger real-time alerts.
6. **Write skew under REPEATABLE READ?** Each transaction reads a snapshot and
   updates a different row, so no write conflict is detected. SERIALIZABLE
   aborts one.
7. **Privacy if a query forgets its filter?** RLS applies it, with a
   non-superuser role. It does not protect against a compromised app that sets
   a false role context.
8. **Partitioning vs sharding?** One server vs many servers.
9. **Exactly once or at least once?** At least once + idempotent consumers =
   effectively once.
10. **Why would 150 bpm not alert?** Personal baseline and activity context:
    steps are high (running), so the tachycardia rule (z > 3 and low steps)
    does not fire.
11. **Why not create the hospital or organization at signup?** Pending and
    rejected requests must not appear in live lists. The request stays in
    `users.signup_meta`; approval creates the normalized row and links it.
12. **How is double approval prevented?** A conditional `UPDATE ... WHERE
    status='pending' RETURNING ...` in a transaction claims the row under a
    row lock; the second request updates 0 rows and gets 404.
13. **Why are usernames unique across the whole platform?** Login takes only
    a username. A case-insensitive unique index on `lower(username)` keeps
    login unambiguous and also prevents two employees of one organization
    from sharing a username.
14. **Why is RLS on `users` not forced?** `authenticate()` is SECURITY DEFINER
    owned by `postgres`; with FORCE it would be subject to RLS before
    `app.role` is set and login would find no row. Normal `app_user` queries
    are still filtered by the `users` policies.
