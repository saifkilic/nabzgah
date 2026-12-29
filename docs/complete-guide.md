# nabzgah — Complete A to Z Guide (Viva Edition)

This guide explains the whole nabzgah project for the viva. It covers the
short defense answers, every file, every database table and field, every SQL
query, how data moves, how to run the project, how to show tables in pgAdmin
4, and the ER diagram.

Updated: 20 December 2026. This version includes the hospital/organization
signup, platform-admin approval, and organization employee features.

**Guide map**

| Need | Go to |
|---|---|
| Short viva pitch, demo order, likely questions | Section 0 |
| What the system does and how data moves | Sections 1–3 |
| Files, signup/approval/employee feature, ER diagram | Section 4 (4.6, 4.7) |
| Every table, field, function, and policy | Sections 5–7 |
| SQL queries explained | Section 8 |
| How to run the project (start, check, reset, stop) | Section 10 |
| How to show tables in pgAdmin 4 | Section 11 |
| Simulator scenarios, API, concepts, alternatives, fixes | Sections 12–16 |

`docs/er-diagram.png` is the ER diagram image. `docs/er-diagram.md` has the
Mermaid source. `docs/how-to-run.md` is a separate step-by-step demo guide.

---

## 0. Viva quick defense

### 0.1 The 30-second pitch

nabzgah is a remote patient monitoring platform for wearable health data.
One hundred simulated watches send heart rate, oxygen, temperature, and steps.
An event log (Redpanda with the Kafka API, Redis Streams as fallback) keeps
the readings if the database is down. Two consumers store the readings and
create alerts. PostgreSQL 16 with PostGIS is the source of truth: it removes
duplicates, enforces legal alert states, applies row-level security, records
a tamper-evident audit chain, and stores time-series readings in monthly
partitions. The browser shows live hospital, organization, employee, and
platform-admin dashboards over WebSocket.

### 0.2 Where the database work is

| Challenge | Database mechanism | Where to show it |
|---|---|---|
| Duplicate readings | PK `(device_id, ts)` + `ON CONFLICT DO NOTHING` | `vitals`, `server/consumers/dbWriter.js` |
| Two hospitals claim one alert | One transaction + conditional `UPDATE ... WHERE status IN (...) RETURNING`; row lock; 0 rows → rollback | Two hospital tabs, `server/routes/alerts.js` |
| Illegal alert state jumps | `alert_transitions` lookup + `BEFORE UPDATE` trigger | `UPDATE alerts SET status='resolved' ...` fails |
| Duplicate active alerts | Partial unique index `uq_active_alert` + `ON CONFLICT DO NOTHING` | `alerts` |
| Tenant privacy | RLS on every sensitive table; `app_user` is not the owner; `FORCE RLS`; transaction-local `app.role/org_id/hospital_id/employee_id` | `db/004_rls.sql`, `docs/demos.sql` Demo 3 |
| Consent and break-glass | `consents` with scope, validity, revocation; `break_glass_grants` with expiry; RLS checks both | Org consent flow; hospital claim flow |
| Tamper-evident audit | SHA-256 hash chain in trigger; one-row `audit_head` lock; append-only trigger; `verify_audit_chain()` | Admin **Metrics** tab; `docs/demos.sql` Demo 5 |
| No lost alerts after crash | Transactional `outbox` + relay; at-least-once; clients dedupe by alert id | Stop DB; outbox pending count |
| Fast time-series queries | Monthly `RANGE` partitions; BRIN on `ts`; B-tree `(device_id, ts DESC)` | `loadtest/explain.sql` |
| Nearest hospital with a free bed | PostGIS `geography`, GiST index, KNN `<->`, capacity filter | `server/consumers/alertEngine.js`, EXPLAIN |
| Hourly reporting | Materialized view `mv_vitals_hourly`, unique index for `REFRESH ... CONCURRENTLY` | `docs/demos.sql` Demo 6 |
| Signup, approval, employees | `users.status`, `signup_meta`, case-insensitive unique username index, RLS on `users`, admin approval flow | Section 4.6; admin **Approvals** tab |

### 0.3 Eight-minute demo order

1. Open http://localhost:5173. Create a hospital or organization signup. Try
   to log in: it is blocked until the platform admin approves it.
2. Log in as `admin` → **Approvals**. Show the request details from
   `users.signup_meta`; approve it. Rejecting creates no hospital or
   organization row. Log out.
3. Log in as the new organization admin (or `orgadmin1`). Show aggregates,
   then **Employees and consent** → add an employee with a unique username.
   Log in as that employee once to prove the account works.
4. Back as `admin` → **Simulation**. Show 100 watches sending. Trigger
   **Tachycardia** on Auto. Wait 20–90 s; show the alert and AI summary.
   Trigger **Exercise (running)**: no alert.
5. Log in as `hosp1`. Claim the alert; show the vitals chart, map, and
   break-glass access. Try to claim the same alert as `hosp2`: rejected.
   Dispatch and resolve.
6. In pgAdmin (section 11), show live tables: the new organization/hospital
   exists only after approval; employee + device + user rows; `vitals`,
   `alerts`, `alert_events`, `outbox`, `break_glass_grants`, `audit_log`.
   Run `SELECT * FROM verify_audit_chain();`.
7. Optional SQL demos: illegal transition, RLS counts as `app_user`, audit
   tamper then restore, write skew, EXPLAIN partition pruning.
8. Finish on the **Metrics** tab: ingest rate, alert latency, outbox pending,
   audit chain valid. Quote measured numbers from `loadtest/results.md` or
   `docs/report.md` section 7.

### 0.4 Short answers for likely questions

1. **Why put an event log between API and database?** Durability and
   decoupling. The API returns `202` even when PostgreSQL is down. Readings
   wait in the log, can be replayed, and stay in order per device because the
   message key is `device_id`. Database writes and alert rules run as separate
   consumer groups.
2. **What if the server crashes after it inserts an alert?** The outbox row
   is inserted in the same transaction as the alert. The relay finds pending
   rows after restart and publishes them. No committed alert is lost.
3. **Two hospitals claim the same alert?** The claim is one transaction. A
   conditional `UPDATE ... WHERE status IN ('open','acknowledged','escalated')
   RETURNING ...` locks the alert row. The second request updates 0 rows,
   rolls back, and returns 409. A conditional update on `hospitals.in_use <
   capacity` also stops overbooking.
4. **How do you stop duplicate readings?** The primary key is `(device_id,
   ts)` and the writer uses `INSERT ... ON CONFLICT DO NOTHING`. Kafka offsets
   are committed only after a successful insert, so replays add zero rows.
5. **What happens to late or out-of-order data?** `ts` is event time from the
   watch; `ingested_at` is server time. Both are stored. The primary key
   blocks duplicate event times. Readings more than 2 s behind the last event
   time for a device are stored but do not drive real-time alerts. Keying by
   `device_id` keeps one device's readings in one partition and in order.
6. **Why does HR 150 while running not create a tachycardia alert?** The rule
   uses a personal EWMA baseline and a low-steps condition (steps < 10 in the
   last 60 s). Running has high steps, so `benign_exercise` stays quiet.
7. **Partitioning or sharding?** Partitioning splits one table into child
   tables inside one PostgreSQL server (here: one month per partition). It
   gives partition pruning and fast retention by dropping a month. Sharding
   splits data across separate database servers by `hash(device_id)` (demo in
   `server/router.js`).
8. **What if an API query forgets `WHERE org_id = ...`?** RLS still filters
   rows. The app connects as `app_user`, which is not the table owner, and
   sensitive tables use `FORCE ROW LEVEL SECURITY`. The server sets
   transaction-local `app.role` and ids from the verified JWT. Limit: a fully
   compromised server could set another role. RLS protects against query bugs
   and cross-tenant leaks, not a compromised server.
9. **At-least-once or exactly-once?** At-least-once delivery with idempotent
   effects. The relay can publish twice if it crashes after publishing and
   before marking the outbox row; clients dedupe by alert id. Database writes
   are idempotent by primary key, so the stored result is effectively once.
10. **Is the audit log impossible to change?** No. It is tamper-evident. A
    superuser can disable the guard trigger and edit a row, but
    `verify_audit_chain()` recomputes every hash and returns `is_valid =
    false` with the first broken row. `audit_head` is locked `FOR UPDATE` so
    two writers cannot fork the chain. Production would also copy hashes to
    an external store.
11. **How does signup and approval work?** `POST /auth/signup` accepts only
    `hospital` or `organization`. It validates the fields and inserts one
    `users` row with `status='pending'`, the login role, and the requested
    details in `signup_meta JSONB`. No hospital or organization row exists
    yet. Login returns 403 while pending or rejected. A platform admin
    approves or rejects in one transaction. Approval claims the pending row
    with a conditional `UPDATE ... RETURNING`, inserts the hospital or
    organization, links `users.org_id` or `users.hospital_id`, and writes an
    audit row. Rejection only sets `status='rejected'`. A second decision
    returns 404.
12. **Why store signup details in `users.signup_meta`?** Pending and rejected
    requests must not appear in live hospital or organization lists. One
    JSONB column keeps the request with the user and holds different fields
    for the two account types (hospital: name, capacity, latitude, longitude;
    organization: name, address). The cost is weaker validation than separate
    columns; the API validates every field, and approval creates the
    normalized row.
13. **Why must usernames be globally unique?** Login takes only a username,
    with no organization selector. A global case-insensitive unique index on
    `lower(username)` keeps login unambiguous and automatically makes
    usernames unique inside one organization. The API checks first for a
    friendly 409 message; the unique index is the final authority under a
    race. Rejected usernames stay taken to prevent impersonation.
14. **Can an organization admin create an admin or a user in another
    organization?** No. `POST /org/employees` requires the `org_admin` role.
    `org_id` comes from the JWT, not the request body. The new user's role is
    hard-coded to `employee`. Employee, device, user, and audit rows are
    created in one transaction. RLS blocks cross-organization reads.
15. **Why is RLS enabled on `users` but not forced?** `authenticate()` is a
    `SECURITY DEFINER` function owned by `postgres`. With `FORCE`, the owner
    would also be subject to RLS, and at login time `app.role` is not set, so
    login would find no row. Without `FORCE`, the function can read `users`;
    the normal `app_user` role is still subject to the policies: `service`
    all, `platform_admin` reads all, `org_admin` reads users of its own
    organization. There is no DELETE grant. Direct UPDATE is limited to
    `app.role = 'service'`.
16. **How are passwords stored?** As bcrypt hashes made inside PostgreSQL
    with `crypt(password, gen_salt('bf', 8))`. Login compares the password in
    `authenticate()`. The API never returns `password_hash`. Limit: a minimum
    of 6 characters and cost 8 are demo choices; production needs a longer
    minimum, a higher cost, rate limiting, and lockout.
17. **How is an employee name protected?** The name is stored encrypted with
    `pgp_sym_encrypt`. Lists show an alias such as `Employee #12`. Decryption
    is only through `reveal_employee_name()`, which checks the role or active
    individual consent and writes a `decrypt_name` audit row. Limit: the demo
    key is a literal in SQL; production would keep it in a secret manager or
    KMS and use per-row keys.
18. **Why does an organization sometimes see no aggregate numbers?**
    `org_summary()` returns no rows when the organization has fewer than 5
    active devices. This is a minimum group size (k-anonymity) rule, so small
    groups cannot be used to infer one employee's health.
19. **What are the main limitations?** Simulated devices and notifications;
    AI output is an indication, not a diagnosis; one PostgreSQL primary;
    sharding is a single-machine demo; RLS trusts the server-set role
    context; demo secrets and password cost; no email verification, rate
    limiting, or password reset; no HL7 FHIR or real emergency dispatch.

---

## 1. What nabzgah is

nabzgah is a remote patient monitoring system. It has these parts:

- A **simulator** acts like 100 smartwatches. Each watch sends heart rate (HR), oxygen (SpO2), temperature, and steps.
- The **server** accepts readings over HTTP, writes them to an event log (Redpanda, with Redis Streams as fallback), and returns `202` at once.
- Two **consumers** read the event log:
  - The DB writer stores readings in PostgreSQL. Duplicate readings are ignored.
  - The alert engine checks the readings for health problems and creates alerts.
- The **outbox relay** sends new alerts and vitals to the browser over Redis pub/sub and WebSocket.
- An **AI helper** writes a short summary for each alert. Gemini is first, then xAI, then Groq, then a fixed template.
- A **React client** has a landing page, login and signup pages, and four dashboards: hospital, organization, employee, and platform admin. The platform admin also has an **Approvals** tab, and an organization admin can add employees from the consent tab.

The main idea: PostgreSQL is the source of truth. It also enforces privacy, alert state rules, data quality, and a tamper-evident audit log by itself.

---

## 2. Services and ports

| Service | Port | What it does |
|---|---|---|
| `client` (Vite) | 5173 | Browser UI. Proxies `/api` and `/ws` to the server. |
| `server` | 4000 | REST API + WebSocket hub + consumers + outbox relay |
| `simulator` | 4001 | Simulator control API (`/state`, `/scenario`) |
| `db` (PostgreSQL 16 + PostGIS) | 5432 | Durable database |
| `redis` | 6379 | Pub/sub for WebSocket rooms, fallback event log |
| `redpanda` | 9092 | Event log with Kafka API |

`docker compose up --build -d` starts all six. The SQL files in `db/` run one time, on the first database start, in name order: `001` to `007`. Files `006_signup.sql` and `007_signup_review.sql` add signup status, unique usernames, `signup_meta`, and RLS on `users`.

---

## 3. End-to-end data flow

```
Simulator (100 watches, 1 reading/s each)
   |
   | POST /vitals  (header x-ingest-key, JSON batch)
   v
Ingest route (server/routes/ingest.js)
   | check key, check shape, per-device rate limit (30 batches/s)
   | bad JSON shape -> topic vitals.dlq
   v
Event log topic vitals.raw, key = device_id (3 partitions)
   |                                        |
   | group db-writer                        | group alert-engine
   v                                        v
DB Writer                               Alert Engine
 | INSERT ... ON CONFLICT DO NOTHING      | keep per-device state in memory
 | dedupe on (device_id, ts)              | check rules with debounce
 v                                        | insert alert + outbox row in one tx
vitals table (partitioned)                | find nearest hospital with free bed (PostGIS)
                                          | call AI after commit -> alerts.ai_report
                                          v
                                     alerts table
                                          |
Outbox relay (polls outbox every 300 ms)  |
   | publish to Redis channel room:<room> |
   v
WebSocket hub (server/ws.js)
   | room hospital:<id>, org:<id>, admin
   v
React dashboards
```

Account and onboarding flow (added feature):

```
Visitor (hospital or organization)
   | Sign up form
   v
POST /auth/signup
   | validate fields + username; check lower(username) duplicate
   | INSERT users (status='pending', role='hospital' or 'org_admin', signup_meta={...})
   | audit: signup_request
   v
users row only (no hospitals or organizations row yet)
   | login attempt -> 403 "waiting for approval" / "rejected"
   v
Platform admin -> Approvals tab -> GET /admin/approvals
   | approve: POST /admin/approvals/:id/approve
   |   one service transaction:
   |   UPDATE users SET status='approved' WHERE id=$1 AND status='pending' RETURNING ...
   |   INSERT hospitals or organizations from signup_meta
   |   UPDATE users SET hospital_id/org_id; audit: approve_signup
   | reject: POST /admin/approvals/:id/reject
   |   UPDATE users SET status='rejected'; audit: reject_signup
   v
Organization admin -> Employees and consent -> Add an employee
   | POST /org/employees (org_admin only, org_id from JWT)
   | one service transaction:
   |   check lower(username) duplicate; INSERT employees (name encrypted)
   |   INSERT devices; INSERT users (role='employee', status='approved')
   |   audit: create_employee
   v
Employee logs in with the username and password chosen by the org admin
```

---

## 4. Every file in the project

### 4.1 Root

| File | Purpose |
|---|---|
| `docker-compose.yml` | Starts db, redis, redpanda, server, simulator, client. Has an optional `shards` profile with `shard0` (5433) and `shard1` (5434). |
| `.env.example` | Template for settings. Copy it to `.env`. |
| `.env` | Your local settings and API keys. Not shared. |
| `README.md` | Short project overview and quick start. |
| `docs/complete-guide.md` | This guide in Markdown (viva edition). |
| `docs/nabzgah_Complete_Guide.docx` | This guide in Word format. |
| `docs/how-to-run.md` | Step-by-step demo guide. |
| `docs/report.md` | Report draft with results and viva questions. |
| `docs/er-diagram.md` | ER diagram Mermaid source and line legend. |
| `docs/er-diagram.png` | ER diagram image for the viva and report. |
| `docs/demos.sql` | SQL demos: write skew, claim race, RLS, illegal move, audit tamper, MV refresh, replay. |
| `docs/audit.md` | Old project audit notes. |
| `docs/replication-and-sharding.md` | Notes for sharding demo and replication sketch. |
| `loadtest/run.js` | Open-loop load test script. |
| `loadtest/explain.sql` | EXPLAIN queries for indexes, partitioning, PostGIS. |
| `loadtest/results.md` | Measured load test numbers. |
| `nabzgah_ADB_Project_Document.docx` | Original project specification. |
| `hailuo-...mp4` | Original login background video. A copy is in `client/public/login-bg.mp4`. |

### 4.2 `db/` — database files (run in order on first start)

| File | Purpose |
|---|---|
| `001_schema.sql` | Extensions, all base tables, indexes, constraints, `alert_transitions` data, one row in `audit_head`. |
| `002_partitions.sql` | Monthly partitions for `vitals`, BRIN/B-tree indexes, `mv_vitals_hourly` materialized view. |
| `003_triggers.sql` | Alert state machine, `alert_events` logger, vitals quality trigger, audit hash chain, `verify_audit_chain()`, `reveal_employee_name()`, `authenticate()`, `org_summary()`. |
| `004_rls.sql` | Creates role `app_user`, grants table rights, enables and forces RLS, creates all policies. |
| `005_seed.sql` | Seed data: 3 organizations, 5 hospitals, 100 employees, 100 devices, consents, one vitals row per device, login users. |
| `006_signup.sql` | Adds `users.status` and `created_at`, status check, case-insensitive unique username index, grants, and replaces `authenticate()` so it also returns `status`. |
| `007_signup_review.sql` | Adds `users.signup_meta`, drops the redundant per-org unique index, enables RLS on `users` with `users_service`, `users_admin`, and `users_org` policies, and keeps the `users` grants for `app_user`. |

### 4.3 `server/`

| File | Purpose |
|---|---|
| `index.js` | Express app, request log, `/auth/login` (blocks non-approved users), `/auth/signup` (creates a pending request), `/me`, `/health`, router mount, optional static client, WebSocket init, starts outbox relay, DB writer, alert engine, graceful shutdown. |
| `config.js` | Reads `.env`, chooses AI provider (Gemini > xAI > Groq > none) and model, sets ports, DB URL, Redis URL, Kafka brokers, escalation time, break-glass minutes. |
| `db.js` | `pg` pool with `app_user`, `withContext(ctx, fn)` (one transaction + sets `app.role`, `app.org_id`, `app.hospital_id`, `app.employee_id`, `app.user` with `set_config(..., true)`), `withService(fn)` for consumers. Has pool error handler so a DB stop does not crash Node. |
| `auth.js` | Signs and verifies JWT (12 h). `requireAuth(...roles)` Express middleware. Exports shared `USERNAME_RE` and `USERNAME_RULE` for signup and add-employee validation. `authRoutes()` is an older unused helper. |
| `log.js` | Event log singleton. Kafka/Redpanda producer and `createBatchConsumer` (manual offset commit after success, retry on failure). Redis Streams fallback uses `XADD` and `XREADGROUP` with `XACK`. |
| `quality.js` | `qualityOf(r)` and `normalizeReading(r)`. Same quality ranges as DB trigger, used by API and alert engine to skip bad rows without a DB query. Bad shape returns `{error}` for DLQ. |
| `ai.js` | `summarizeAlert()` sends last 30 readings (5 min) and condition to the AI provider with JSON-only prompt, 8 s timeout. On any error uses `templateSummary()`. Always adds the disclaimer. |
| `outboxRelay.js` | Polls `outbox WHERE published_at IS NULL` with `FOR UPDATE SKIP LOCKED`, publishes to Redis `room:<room>`, then sets `published_at`. At-least-once. |
| `ws.js` | WebSocket at `/ws?token=JWT`. Puts the socket into `hospital:<id>`, `org:<id>`, or `admin`. Subscribes to Redis `room:*` and forwards messages. Heartbeat ping every 30 s. |
| `router.js` | Sharding demo script (`npm run shard-demo`): hash(device_id) over two Postgres nodes, distribution table, scatter-gather query, local query. |
| `consumers/dbWriter.js` | Consumes `vitals.raw` as group `db-writer`. Dedupes inside the batch, then one `INSERT ... SELECT FROM UNNEST(...) ON CONFLICT DO NOTHING`. Bad JSON goes to `vitals.dlq`. |
| `consumers/alertEngine.js` | Consumes `vitals.raw` as group `alert-engine`. EWMA baseline, quality skip, debounce timers, alert creation, AI summary call, vitals_update outbox events, baseline snapshots, escalation every 5 s. |
| `routes/ingest.js` | `POST /vitals`. Checks `x-ingest-key`, batch size (max 5000), rate limit, normalizes, publishes each reading to `vitals.raw` with key `device_id`. |
| `routes/alerts.js` | `GET /alerts`, `POST /alerts/:id/claim`, `POST /alerts/:id/transition`. |
| `routes/vitals.js` | `GET /devices/:id/vitals?from=&to=` with audit row on each read. |
| `routes/org.js` | `GET /org/summary` (calls `org_summary()`), `GET /org/employees` (org name, usernames, consent status, latest vitals only for consented devices), `POST /org/employees` (add an employee with device and login). |
| `routes/consents.js` | `GET /consents`, `POST /consents`, `POST /consents/:id/revoke`. Each writes an audit row. |
| `routes/admin.js` | `GET /audit/verify`, `GET /audit`, `GET /metrics`, `GET /sim/state`, `GET /sim/alerts`, `POST /sim/scenario`, `GET /hospitals`, `GET /admin/approvals`, `POST /admin/approvals/:id/:action`. |

### 4.4 `simulator/`

| File | Purpose |
|---|---|
| `sim.js` | Builds 100 virtual devices, sends one batch per device per second to `POST /vitals`, runs control server on 4001 (`/state`, `/scenario`), injects faults, supports CLI `--scenario`, `--device`, `--duration`. |
| `scenarios.js` | `SCENARIOS` list (10 scenarios with label and duration) and `nextReading(dev, nowMs)` which computes HR, SpO2, temp, steps for one device. |
| `faults.js` | Fault probabilities from env: duplicate 5%, out-of-order 5%, garbage 1%, late 0.015%, clock drift 3% of devices. Helpers `chance`, `randInt`, `shuffle`. |

### 4.5 `client/`

| File | Purpose |
|---|---|
| `index.html` | Page shell, loads Inter and DM Sans fonts. |
| `vite.config.js` | Dev server on 127.0.0.1:5173, proxies `/api` to server (removes `/api` prefix) and `/ws` with WebSocket. |
| `public/login-bg.mp4` | Login background video (from the base folder file). |
| `public/login-bg.jpg` | Poster image for the video and fallback background. |
| `src/main.jsx` | React entry. |
| `src/App.jsx` | Landing, login (video background and demo account chips), real signup form (Hospital/Organization toggle and fields), and four role shells: hospital sidebar, org top bar, employee top bar, admin left rail with Simulation, Approvals, and Metrics tabs. |
| `src/api.js` | `fetch` wrapper for `/api`, adds Bearer token, stores token and user in `localStorage` (`pg_token`, `pg_user`), logs out on 401. |
| `src/ws.js` | `useSocket(onMessage)` hook. Opens WebSocket with token, reconnects every 2 s after close. |
| `src/components/Landing.jsx` | Public landing page with Sign in and Sign up actions. |
| `src/landing.css` | Landing page styles. |
| `src/styles.css` | All app styles. Shared tokens in `:root`, theme overrides for org, employee, admin, login video, signup form, approvals, and add-employee styles. |
| `src/components/HospitalView.jsx` | Triage strip, alert feed with filters, detail panel, claim/acknowledge/dispatch/resolve/false alarm, AI box, Recharts vitals chart, Leaflet map centered on Islamabad/Rawalpindi. |
| `src/components/OrgView.jsx` | Organization dashboard: normal % score, team snapshot, team averages, organization name in the header, tab to Employees & consent, and the **Add an employee** card (full name, birth year, username, password). |
| `src/components/ConsentView.jsx` | Employee table with `@username`, consent status, vitals (only if consented), grant/revoke buttons. |
| `src/components/EmployeeView.jsx` | Employee consent page: grant individual/aggregate, history table, revoke. |
| `src/components/AdminView.jsx` | Metrics cards, latency note, audit chain verify badge, latest audit rows; also exports `ApprovalsView` (pending/rejected signup requests with name, address or capacity/coordinates, Approve and Reject buttons). |
| `src/components/SimulationView.jsx` | Simulator status, 10 scenario buttons in two groups, live watch monitor with chart, latest alerts + AI summary. |
| `src/components/icons.jsx` | Inline SVG icon set. |

### 4.6 Signup, approval, and employee accounts (updated feature)

This is the newest part of the project and a likely viva question.

**The rules**

- Only a **hospital** or an **organization** can sign up. Platform admin and
  employee accounts cannot be self-created.
- A new signup cannot log in until a platform admin approves it.
- An approved **organization admin** can add employees for its own
  organization. The admin chooses each employee's username and password.
- Usernames are unique across the platform, case-insensitively. Since login
  uses only a username, this also makes them unique inside each organization.
- Username rule: 3–40 characters, lowercase letters, numbers, dots, dashes,
  or underscores, starting with a letter or number. Stored lowercase.
- Password rule (demo): 6–100 characters. The browser also asks for
  confirmation.

**Step 1 — Signup** (`POST /auth/signup`)

- Input: `account_type` (`hospital` or `organization`), `name`, `username`,
  `password`. Hospital also sends `capacity`, `lat`, `lon`; organization sends
  optional `address`.
- Server validation: account type; name length 2–120; username regex;
  password length; hospital capacity integer 1–100000; latitude −90..90;
  longitude −180..180; address trimmed to 200 characters.
- One service transaction:
  1. Check `SELECT 1 FROM users WHERE lower(username) = lower($1)` → 409 if
     taken.
  2. Insert into `users` with the lowercased username, bcrypt hash, role
     `hospital` or `org_admin`, `status='pending'`, and
     `signup_meta` = `{name, capacity, lat, lon}` for a hospital or
     `{name, address}` for an organization.
  3. Insert an audit row: actor = username, action = `signup_request`,
     target = `user:<id>`.
- **No `hospitals` or `organizations` row is created at signup.** Pending and
  rejected requests never appear in live hospital or organization lists.
- Response: `201` with `pending: true` and the approval message. A duplicate
  username returns `409` with a clear message. A unique violation race also
  maps to `409`.

**Step 2 — Login gate** (`POST /auth/login`)

- Calls `authenticate(username, password)` (case-insensitive username, bcrypt
  compare inside the database). Wrong credentials → `401`.
- The function also returns `users.status`. `pending` → `403` "waiting for
  platform admin approval"; `rejected` → `403` "signup request was rejected".
- Only `status='approved'` gets a JWT and user object.

**Step 3 — Platform admin approval**

- **Approvals** tab in the admin UI calls `GET /admin/approvals`.
- It lists users with role `hospital` or `org_admin` and status not
  `approved`; pending rows come first, newest first. Details are read from
  `signup_meta` (name, address, capacity, lat, lon).
- `POST /admin/approvals/:id/:action` where action is `approve` or `reject`.
  Bad action or id → `400`; non-admin → `403`.
- One service transaction:
  1. `UPDATE users SET status = $1 WHERE id = $2 AND status = 'pending' AND
     role IN ('hospital', 'org_admin') RETURNING id, username, role,
     signup_meta`. If no row comes back, the request is not pending (already
     decided, wrong id, or wrong role) → `404`.
  2. On **approve**: insert the hospital (name, PostGIS point built from
     `lat`/`lon`, capacity, `in_use=0`) or organization (name, address), then
     update `users.hospital_id` or `users.org_id` to link the user. Target for
     audit is `hospital:<id>` or `organization:<id>`.
  3. On **reject**: only the status update. No hospital or organization is
     created.
  4. Insert audit row: `approve_signup` or `reject_signup` with actor =
     admin username.
- Why the conditional update: it claims the pending row with a row lock, so
  a double-click or two admins at the same time cannot approve twice or
  create two organizations/hospitals. The loser gets `404`.

**Step 4 — Organization admin adds an employee** (`POST /org/employees`)

- UI: organization dashboard → **Employees and consent** → **Add an
  employee** card. Fields: full name, birth year (optional), username,
  password. The card shows the organization slug as a hint for a prefix.
- API requires `org_admin`. Rejects non-admins with `403`. `org_id` always
  comes from the JWT (`req.user.org_id`), never from the body.
- Validation: full name 2–120; birth year 1900..current year if given;
  username regex; password length (same rules as signup).
- One service transaction:
  1. Look up `lower(username)` in `users`. If taken, return `409`: a
     different message when the existing user is in the same organization
     ("already used in your organization") and a general message otherwise.
  2. Insert into `employees` with `org_id` and
     `pgp_sym_encrypt(full_name, 'pulsegrid-demo-key')`.
  3. Insert one active device for the employee (`devices.org_id` is copied
     for faster RLS checks). New devices start with `last_location = NULL`
     until the simulator or another process updates it.
  4. Insert into `users`: username, bcrypt password hash, role `employee`,
     `org_id`, `employee_id`, `status='approved'`. The employee can log in at
     once; no platform approval is needed for employees.
  5. Insert audit row: actor = org admin username, action = `create_employee`,
     target = `employee:<id>`.
- Unique violation `23505` (race) also returns `409`.
- The org employee list (`GET /org/employees`) now returns `org_name`,
  each employee's `username`, consent status, and latest vitals only for
  consented devices. Names stay aliases (`Employee #<id>`) in the list.

**Why these design choices**

| Choice | Reason |
|---|---|
| Store pending request in `users.signup_meta` | No unapproved row in live tables; one request table for two account shapes; approval creates the normalized row. |
| Conditional `UPDATE ... WHERE status='pending' RETURNING` | Atomic claim under concurrency; no double approval; no separate lock table. |
| Global unique index on `lower(username)` | Login has no organization selector; global uniqueness is simpler and also guarantees per-org uniqueness. The per-org index was dropped as redundant in `007`. |
| RLS on `users` without `FORCE` | `authenticate()` is `SECURITY DEFINER` owned by `postgres` and must read `users` before any app role is set. App access is still filtered by policies. |
| `app_user` keeps SELECT/INSERT/UPDATE on `users` | Approval needs to read pending rows, insert signup users, and lock/update pending rows. RLS limits direct UPDATE to `app.role='service'`. There is no DELETE grant. |
| Role and org id fixed on the server | An org admin cannot create an admin or add users to another organization; body fields are ignored for role and org. |
| Audit rows for signup, approval, rejection, employee creation | Every account change is visible in the same hash-chained audit log as alert actions. |

**Test in two minutes**

1. Sign up as an organization with username `demo.org` (or a hospital). A
   success message says the request is waiting.
2. Try to log in with `demo.org` → 403 "waiting for approval".
3. Log in as `admin/admin123` → **Approvals**. The request shows the name and
   address (for a hospital: capacity, latitude, longitude). Click **Approve**.
4. Log out and log in as `demo.org` → organization dashboard shows the
   organization name. Open **Employees and consent** → add `demo.emp1` with a
   password. Try `demo.emp1` again → 409 duplicate message. Log in as
   `demo.emp1` → employee consent page opens.
5. Check in pgAdmin: `users` shows the new admin (`approved`, with `org_id`)
   and employee (`employee`, with `org_id` and `employee_id`);
   `organizations` has the new row; `audit_log` has `signup_request`,
   `approve_signup`, `create_employee`.

### 4.7 ER diagram

![nabzgah ER diagram](er-diagram.png)

Files: `docs/er-diagram.png` (image), `docs/er-diagram.md` (Mermaid source and
legend). You can also generate a live diagram from the running database in
pgAdmin 4 (section 11.4).

**How to read it**

- **Solid line** = foreign key enforced by PostgreSQL with `REFERENCES`.
- **Dotted line** = logical relationship without a foreign key constraint.
  This is used for high-write or partitioned data (`vitals`, `alerts`,
  `baselines`, `break_glass_grants`) and for lookup/derived links
  (`alert_transitions`, `audit_head`, `mv_vitals_hourly`). The application
  keeps these links correct, and RLS checks them through joins.
- **Main chain:** organizations → employees → devices → vitals; devices raise
  alerts; hospitals receive alerts and break-glass grants; alerts produce
  alert events; alerts and grants unlock vitals for a hospital.
- **Accounts:** `users` belongs to at most one organization, hospital, or
  employee, depending on role. `signup_meta` lives on `users` until approval.
- **Audit:** `audit_log` stores the hash chain; `audit_head` stores the last
  hash in its single row. `outbox` is an independent queue and has no foreign
  key.
- **Derived data:** `mv_vitals_hourly` is a materialized view grouped from
  `vitals`.
- Why no FK on `vitals.device_id` or `alerts.device_id`? These are the
  highest-write paths and `vitals` is partitioned; FK checks would add write
  cost and make ingestion more fragile. This is a deliberate trade-off for a
  monitoring pipeline. A stricter design could add FKs on `alerts.device_id`
  and `baselines.device_id` if ingestion does not dominate. Mention this if
  asked about referential integrity.

---

## 5. Database tables and fields

All tables are in schema `public`. Tables with RLS are marked (RLS).

### 5.1 `organizations` (RLS: no)

| Field | Type | Meaning |
|---|---|---|
| `id` | SERIAL PK | Organization id. |
| `name` | TEXT NOT NULL | Company name. |
| `address` | TEXT | Office address. |

Seed: Northwind Manufacturing (I-9 Industrial Area, Islamabad), Helios Logistics (Saddar, Rawalpindi), Vertex Software (Blue Area, Jinnah Avenue, Islamabad).

### 5.2 `hospitals` (RLS)

| Field | Type | Meaning |
|---|---|---|
| `id` | SERIAL PK | Hospital id. |
| `name` | TEXT NOT NULL | Hospital name. |
| `location` | GEOGRAPHY(Point, 4326) NOT NULL | Hospital position. Longitude first, latitude second. |
| `capacity` | INT NOT NULL CHECK > 0 | Number of beds. |
| `in_use` | INT DEFAULT 0 CHECK 0..capacity | Beds taken by claimed alerts. |

Index: `idx_hospitals_loc` GiST on `location` for nearest-hospital search.

Seed hospitals (Islamabad and Rawalpindi):

| # | Name | Coordinates (lon, lat) | Capacity |
|---|---|---|---|
| 1 | PIMS Hospital, Islamabad | 73.0455, 33.6938 | 20 |
| 2 | Polyclinic Hospital, Islamabad | 73.0653, 33.7008 | 15 |
| 3 | Benazir Bhutto Hospital, Rawalpindi | 73.0660, 33.5831 | 10 |
| 4 | Holy Family Hospital, Rawalpindi | 73.0630, 33.5936 | 12 |
| 5 | DHQ Hospital, Rawalpindi | 73.0524, 33.5905 | 8 |

### 5.3 `employees` (RLS)

| Field | Type | Meaning |
|---|---|---|
| `id` | SERIAL PK | Employee id. |
| `org_id` | INT FK organizations | Employer. |
| `patient_token` | UUID DEFAULT gen_random_uuid() | Random pseudonym token. |
| `full_name_enc` | BYTEA | Name encrypted with `pgp_sym_encrypt(..., 'pulsegrid-demo-key')`. |
| `birth_year` | INT | Year of birth (used in AI prompt). |

Seed: 100 employees, `org_id` cycles 1, 2, 3. Name is `Employee N` encrypted.

### 5.4 `devices` (RLS)

| Field | Type | Meaning |
|---|---|---|
| `id` | SERIAL PK | Device id 1..100. Matches simulator device ids. |
| `employee_id` | INT FK employees | Owner. |
| `org_id` | INT FK organizations | Copied org for faster RLS checks. |
| `active` | BOOLEAN DEFAULT true | Active flag. |
| `last_location` | GEOGRAPHY(Point, 4326) | Last known place. |

Indexes: `idx_devices_org`, `idx_devices_employee`, GiST `idx_devices_loc`.

Seed: one device per employee. Random points in lon 72.98..73.12, lat 33.52..33.72, which covers Rawalpindi and Islamabad.

### 5.5 `consents` (RLS)

| Field | Type | Meaning |
|---|---|---|
| `id` | SERIAL PK | Consent id. |
| `employee_id` | INT FK employees | Who gives consent. |
| `org_id` | INT FK organizations | Who receives consent. |
| `scope` | TEXT CHECK `aggregate` or `individual` | `individual` allows the org to see this employee's vitals. `aggregate` is for group numbers only. |
| `valid_from` | TIMESTAMPTZ DEFAULT now() | Start time. |
| `valid_until` | TIMESTAMPTZ | End time. Can be NULL. |
| `revoked_at` | TIMESTAMPTZ | Set when revoked. Active consent = `revoked_at IS NULL AND valid_from <= now() AND (valid_until IS NULL OR valid_until > now())`. |

Seed: employees 1..12 have active individual consent. Employees 13 and 14 have revoked consent.

### 5.6 `vitals` (RLS) — partitioned time-series table

Partitioned by `RANGE (ts)`. Parent has no primary key of its own; the key is `(device_id, ts)` on each partition.

| Field | Type | Meaning |
|---|---|---|
| `device_id` | INT NOT NULL | Device that sent the reading. |
| `ts` | TIMESTAMPTZ NOT NULL | Event time from the watch. Part of PK. |
| `ingested_at` | TIMESTAMPTZ DEFAULT now() | Server receive time. |
| `hr` | SMALLINT | Heart rate bpm. |
| `spo2` | SMALLINT | Oxygen percent. |
| `temp` | REAL | Temperature Celsius. |
| `steps` | INT | Cumulative step counter. |
| `quality` | TEXT DEFAULT `ok` CHECK `ok`,`suspect`,`invalid` | Set by trigger. |

PK `(device_id, ts)` makes duplicate delivery idempotent. Partitions are `vitals_2026_09` to `vitals_2027_08` (one per month) plus `vitals_default` (catches any date outside the range, such as simulator clock drift).

Indexes:
- `idx_vitals_ts_brin` BRIN on `ts` (tiny, good for wide time ranges).
- `idx_vitals_device_ts` B-tree on `(device_id, ts DESC)` (chart and baseline queries).
- `idx_vitals_ingested` B-tree on `ingested_at` (ingest rate metric).

### 5.7 `mv_vitals_hourly` — materialized view

| Column | Meaning |
|---|---|
| `hour` | `date_trunc('hour', ts)` |
| `device_id` | Device |
| `readings` | Count of ok readings in that hour |
| `avg_hr`, `avg_spo2`, `avg_temp` | Rounded averages |
| `max_steps` | Maximum step value in the hour |

Only `quality = 'ok'` rows are included. Unique index `mv_vitals_hourly_pk (hour, device_id)` allows `REFRESH MATERIALIZED VIEW CONCURRENTLY`.

### 5.8 `alerts` (RLS)

| Field | Type | Meaning |
|---|---|---|
| `id` | BIGSERIAL PK | Alert id. |
| `device_id` | INT NOT NULL | Device that triggered it. |
| `condition` | TEXT NOT NULL | `tachycardia`, `hypoxia`, `fever`, `composite_critical`. |
| `severity` | TEXT NOT NULL | `warning` or `critical`. |
| `status` | TEXT DEFAULT `open` CHECK 7 values | `open`, `acknowledged`, `escalated`, `claimed`, `dispatched`, `resolved`, `false_alarm`. |
| `hospital_id` | INT FK hospitals | Assigned hospital. Can be NULL. Changes on escalation. |
| `ai_report` | JSONB | `possible_conditions`, `severity`, `recommended_action`, `confidence_note`, `source`. |
| `trigger_ts` | TIMESTAMPTZ | Event time of the reading that caused the alert. |
| `created_at` | TIMESTAMPTZ DEFAULT now() | Alert row time. |
| `claimed_at` | TIMESTAMPTZ | Time a hospital claimed it. |

Indexes:
- `uq_active_alert` UNIQUE partial on `(device_id, condition) WHERE status IN ('open','escalated','acknowledged','claimed','dispatched')`. This blocks duplicate active alerts for the same device and condition.
- `idx_alerts_open` partial on `created_at WHERE status = 'open'`.
- `idx_alerts_ai` GIN on `ai_report`.
- `idx_alerts_device` on `device_id`.
- `idx_alerts_hospital` partial on `hospital_id WHERE hospital_id IS NOT NULL`.

### 5.9 `alert_events`

| Field | Meaning |
|---|---|
| `id` BIGSERIAL PK | Event id |
| `alert_id` BIGINT FK alerts | Alert |
| `from_status` | Old status (NULL on insert) |
| `to_status` | New status |
| `actor` | `app.user` setting or `engine` |
| `at` | Time |

Written by trigger `alerts_log_event` on insert and on every status change.

### 5.10 `alert_transitions`

| Field | Meaning |
|---|---|
| `from_status` | Allowed start status |
| `to_status` | Allowed end status |

Primary key `(from_status, to_status)`. Rows: open→acknowledged, open→claimed, open→escalated, escalated→claimed, acknowledged→claimed, claimed→dispatched, dispatched→resolved, claimed→false_alarm, claimed→resolved. Any other change fails in trigger `alerts_state_check`.

### 5.11 `outbox`

| Field | Meaning |
|---|---|
| `id` BIGSERIAL PK | Row id |
| `event_type` | `alert_new`, `alert_claimed`, `alert_escalated`, `alert_transition`, `ai_update`, `vitals_update` |
| `payload` JSONB | `{rooms: [...], data: {...}}` |
| `created_at` | Insert time |
| `published_at` | Set by relay after Redis publish |

Partial index `idx_outbox_pending (id) WHERE published_at IS NULL`.

### 5.12 `break_glass_grants` (RLS)

| Field | Meaning |
|---|---|
| `id` | Grant id |
| `alert_id` | FK alerts (which alert unlocked access) |
| `hospital_id` | FK hospitals |
| `device_id` | Device whose vitals the hospital may read |
| `granted_at` | Start time |
| `expires_at` | End time (default 60 minutes from claim; set to `now()` when alert resolves or is a false alarm) |

Index `idx_bgg_lookup (hospital_id, device_id, expires_at)`.

### 5.13 `baselines` (RLS)

| Field | Meaning |
|---|---|
| `device_id` | Device |
| `ts` | Snapshot time (default now()) |
| `hr_mean`, `hr_std` | HR mean and standard deviation |
| `spo2_mean`, `spo2_std` | SpO2 mean and standard deviation |
| `temp_mean` | Temperature mean |
| `samples` | Number of readings learned |

PK `(device_id, ts)`. Alert engine writes one snapshot per device about every 30 s and loads the latest at startup.

### 5.14 `audit_log` (RLS) and `audit_head`

`audit_log`:

| Field | Meaning |
|---|---|
| `id` | Row id (set by trigger) |
| `at` | Time |
| `actor` | Username or system |
| `action` | `claim_alert`, `break_glass_grant`, `resolve_alert`, `false_alarm_alert`, `read_vitals`, `consent_grant`, `consent_revoke`, `decrypt_name`, `signup_request`, `approve_signup`, `reject_signup`, `create_employee` |
| `target` | Text like `alert:12 device:5` |
| `prev_hash` | Hash of previous row |
| `hash` | SHA-256 of `prev_hash|at|actor|action|target` |

`audit_head` has one row: `only_row` (true) and `last_hash`. The trigger locks this row `FOR UPDATE`, so two writers cannot fork the chain. `trg_audit_noupdate` blocks UPDATE and DELETE on `audit_log`.

### 5.15 `users` (RLS: yes, enabled without FORCE)

| Field | Type | Meaning |
|---|---|---|
| `id` | SERIAL PK | User id. |
| `username` | TEXT UNIQUE NOT NULL | Login name. Stored lowercase. Unique index `uq_users_username_lower` on `lower(username)` makes it case-insensitively unique across the platform. |
| `password_hash` | TEXT NOT NULL | bcrypt hash from `crypt(password, gen_salt('bf', 8))`. Never returned by the API. |
| `role` | TEXT NOT NULL CHECK | `platform_admin`, `org_admin`, `hospital`, `employee`. |
| `status` | TEXT NOT NULL DEFAULT `approved` CHECK | `pending`, `approved`, `rejected`. Added in `006`. Login is allowed only for `approved`. |
| `org_id` | INT FK organizations | Organization for `org_admin` and `employee`; NULL otherwise. |
| `hospital_id` | INT FK hospitals | Hospital for `hospital`; filled at approval. |
| `employee_id` | INT FK employees | Employee record for `employee`. |
| `signup_meta` | JSONB | Signup request details until approval: `{name, address}` for an organization or `{name, capacity, lat, lon}` for a hospital. Added in `007`. |
| `created_at` | TIMESTAMPTZ DEFAULT now() | Request/account creation time. Added in `006`. |

Indexes and constraints: unique `lower(username)`; status check; role check;
PK; three FKs. The older per-org index `uq_users_org_username_lower` was
dropped in `007` because the global index already covers it.

Seed users (all `approved`): `admin/admin123`, `orgadmin1..3/org123`,
`hosp1..5/hosp123`, `emp1..3/emp123`. Pending and rejected rows appear only
after a signup or a test.

RLS policies (`007`): `users_service` ALL for `app.role='service'`,
`users_admin` SELECT for `platform_admin`, `users_org` SELECT for
`org_admin` where `org_id = app.org_id`. `app_user` has SELECT, INSERT,
UPDATE; no DELETE. RLS is enabled without `FORCE` so the
`SECURITY DEFINER` `authenticate()` function (owned by `postgres`) can read
the row at login before `app.role` is set. See section 4.6 and section 7.

---

## 6. Database functions and triggers (db/003_triggers.sql; authenticate() updated in db/006_signup.sql)

| Function | Type | What it does |
|---|---|---|
| `alerts_state_check()` | BEFORE UPDATE trigger on `alerts` | If status changes, checks `(old, new)` exists in `alert_transitions`. Else raises `illegal alert transition`. |
| `alerts_log_event()` | AFTER INSERT OR UPDATE trigger on `alerts` | Inserts a row in `alert_events` for every insert and every status change. Actor from `app.user`, default `engine`. |
| `vitals_quality()` | BEFORE INSERT OR UPDATE trigger on `vitals` | Sets `quality = 'invalid'` if HR is null, `<= 0`, `> 300`; SpO2 is null, `< 50`, `> 100`; temp is null, `< 30`, `> 43`. Else sets it to `ok`. |
| `audit_chain()` | BEFORE INSERT trigger on `audit_log` | Locks `audit_head`, sets `id`, `prev_hash`, `hash`, then updates `last_hash`. |
| `audit_block()` | BEFORE UPDATE OR DELETE trigger on `audit_log` | Raises `audit_log is append-only`. |
| `verify_audit_chain()` | Function | Reads all rows by id, recomputes each hash, returns `(is_valid, broken_id, checked_rows)`. |
| `reveal_employee_name(emp_id)` | SECURITY DEFINER function | Allows platform admin, the employee themself, or an org admin with an active individual consent for that employee. Decrypts with `pgp_sym_decrypt(..., 'pulsegrid-demo-key')` and writes `decrypt_name` to `audit_log`. Else raises `42501`. |
| `authenticate(username, password)` | SECURITY DEFINER function | Compares `lower(username)` and `password_hash = crypt(password, password_hash)` and returns the user row including `status`. Replaced by `006_signup.sql`; login rejects non-approved status in `server/index.js`. |
| `org_summary()` | SECURITY DEFINER function | Returns aggregate counts and averages for the org in `app.org_id`. Returns no rows if active devices < 5. Uses latest ok reading per device in last 15 minutes. Counts normal (HR 60..100, SpO2 >= 95, temp <= 37.5), warning, critical (HR > 130, SpO2 < 90, temp > 38.5), open alerts. |

---

## 7. Row-Level Security and grants (db/004_rls.sql; users policies in db/007_signup_review.sql)

The server connects as `app_user` (password `apppass`), not as `postgres`. `app_user` is not a superuser and does not own tables. Sensitive tables have `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. The exception is `users` (from `007`), which has RLS **enabled without FORCE**: the `SECURITY DEFINER` function `authenticate()` (owned by `postgres`) must read `users` at login before any `app.role` is set. Normal `app_user` queries on `users` are still filtered by the policies below. Policies read session settings:

- `app.role` — `hospital`, `org_admin`, `employee`, `platform_admin`, or `service`
- `app.org_id`, `app.hospital_id`, `app.employee_id`
- `app.user` — username for audit rows

`withContext()` in `server/db.js` sets these with `set_config(name, value, true)` (transaction-local) at the start of every transaction.

Policy summary:

| Table | Who can do what |
|---|---|
| `hospitals` | All roles read. `service` writes. `hospital` updates only its own row. |
| `employees` | `service` all. `org_admin` sees own org. `employee` sees self. `platform_admin` sees all. |
| `devices` | `service` all. `hospital` reads all (pseudonymous location). `org_admin` own org. `employee` own device. `platform_admin` all. |
| `consents` | `service` all. `org_admin` own org. `employee` own. `platform_admin` read. |
| `vitals` | `service` all. `org_admin` only devices whose employee has active `individual` consent in same org. `hospital` only devices with unexpired break-glass grant for that hospital. `employee` own device. `platform_admin` all. |
| `alerts` | `service` all. `hospital` reads open/escalated or alerts assigned to it; updates open/escalated/acknowledged or its own. `org_admin` only consented devices. `platform_admin` read. |
| `alert_events` | `service` all. `hospital` reads events of alerts it can see. `platform_admin` all. |
| `outbox` | `service` all. `hospital` and `org_admin` insert (so claim/transition can write events in the same transaction). |
| `baselines` | `service` all only. |
| `break_glass_grants` | `service` all. `hospital` select/insert/update own rows. |
| `audit_log` | All app roles insert (append only). Only `platform_admin` selects. |
| `users` | `service` all (signup insert, approval read/update). `platform_admin` selects all (approvals list). `org_admin` selects users of its own organization (employee usernames). No DELETE grant; direct UPDATE only for `service`. |

Extra: `app_user` has no rights on `audit_head` or individual partitions; it uses the parent `vitals` table. On `users` it has SELECT, INSERT, UPDATE (added in `006`/`007`), limited by RLS; updates outside `app.role='service'` affect 0 rows. `006` also adds `INSERT` on `organizations` and `hospitals` so approval can create the live row as `service`. `organizations` itself has no RLS; reads use the table grant.

---

## 8. Every SQL query, explained

### 8.1 `db/001_schema.sql`

- `CREATE EXTENSION IF NOT EXISTS postgis;` — adds geography type, `ST_Distance`, `ST_MakePoint`, GiST operators.
- `CREATE EXTENSION IF NOT EXISTS pgcrypto;` — adds `gen_random_uuid()`, `crypt()`, `gen_salt()`, `pgp_sym_encrypt/decrypt`, `digest()`.
- `CREATE TABLE ...` — creates tables and constraints shown in section 5.
- `CREATE INDEX ... USING GIST (location)` — spatial index for nearest-neighbor order `ORDER BY location <-> point`.
- `INSERT INTO alert_transitions ...` — fills the allowed status moves.
- `INSERT INTO audit_head DEFAULT VALUES;` — creates the single lock row for the audit chain.

### 8.2 `db/002_partitions.sql`

- `DO $$ ... FOR m IN SELECT generate_series('2026-09-01', '2027-08-01', interval '1 month') ... EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF vitals FOR VALUES FROM (%L) TO (%L)', ...)` — creates 12 monthly child tables `vitals_2026_09` ... `vitals_2027_08`, each holding `[month start, next month start)`.
- `CREATE TABLE vitals_default PARTITION OF vitals DEFAULT;` — catches dates outside those months.
- `CREATE INDEX idx_vitals_ts_brin ON vitals USING BRIN (ts) WITH (pages_per_range = 32);` — block-range index on time. Very small, scans time slices.
- `CREATE INDEX idx_vitals_device_ts ON vitals (device_id, ts DESC);` — supports "this device, last N minutes, newest first".
- `CREATE INDEX idx_vitals_ingested ON vitals (ingested_at);` — supports ingest-rate counts.
- `CREATE MATERIALIZED VIEW mv_vitals_hourly AS SELECT date_trunc('hour', ts), device_id, count(*), round(avg(...)), max(steps) FROM vitals WHERE quality = 'ok' GROUP BY 1,2;` — stores hourly aggregates.
- `CREATE UNIQUE INDEX mv_vitals_hourly_pk ...` — needed for concurrent refresh.

### 8.3 `db/003_triggers.sql`

- `SELECT 1 FROM alert_transitions WHERE from_status = OLD.status AND to_status = NEW.status` — checks if a status move is legal.
- `INSERT INTO alert_events (...) VALUES (NEW.id, NULL, NEW.status, v_actor)` — logs alert creation.
- `SELECT last_hash INTO p FROM audit_head FOR UPDATE;` — locks the head row and reads previous hash.
- `SELECT nextval(pg_get_serial_sequence('audit_log', 'id'))` — gets id before insert.
- `digest(concat_ws('|', prev_hash, epoch(at), actor, action, target), 'sha256')` — computes chain hash.
- `FOR r IN SELECT * FROM audit_log ORDER BY id LOOP ...` in `verify_audit_chain()` — recomputes every row's hash and compares with stored `prev_hash` and `hash`.
- `SELECT pgp_sym_decrypt(full_name_enc, 'pulsegrid-demo-key') ... FROM employees WHERE id = p_employee_id` — decrypts a name after the permission check.
- `INSERT INTO audit_log (actor, action, target) VALUES (v_actor, 'decrypt_name', ...)` — records the decryption.
- In the original `authenticate()` (`003`): `SELECT ... FROM users u WHERE u.username = p_username AND u.password_hash = crypt(p_password, u.password_hash)` — password check inside the DB (bcrypt compare). `006_signup.sql` replaces this function with a case-insensitive `lower(u.username)` match and adds `status` to the returned columns (section 8.7).
- In `org_summary()`:
  - `SELECT count(*) FROM devices WHERE org_id = v_org AND active` — if `< 5`, return no rows (privacy minimum).
  - `SELECT DISTINCT ON (v.device_id) ... FROM vitals v JOIN devices d ... WHERE d.org_id = v_org AND v.quality = 'ok' AND v.ts > now() - interval '15 minutes' ORDER BY v.device_id, v.ts DESC` — latest ok reading per org device in the 15-minute window.
  - `count(*) FILTER (WHERE hr BETWEEN 60 AND 100 AND spo2 >= 95 AND temp <= 37.5)` — normal count.
  - `count(*) FILTER (WHERE NOT normal AND NOT (hr > 130 OR spo2 < 90 OR temp > 38.5))` — warning count.
  - `count(*) FILTER (WHERE hr > 130 OR spo2 < 90 OR temp > 38.5)` — critical count.
  - Subquery `SELECT count(*) FROM alerts a JOIN devices d2 ... WHERE d2.org_id = v_org AND a.status IN (...)` — open alerts for the org.

### 8.4 `db/005_seed.sql`

- `ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography` — creates a point. PostGIS takes longitude first, latitude second.
- `pgp_sym_encrypt('Employee ' || i, 'pulsegrid-demo-key')` — encrypts the seeded employee name.
- `generate_series(1, 100)` — makes 100 employees and 100 devices.
- `ST_MakePoint(72.98 + random() * 0.14, 33.52 + random() * 0.20)` — random device location between Rawalpindi and Islamabad.
- `crypt('admin123', gen_salt('bf', 8))` — bcrypt hash for each seeded login.

### 8.5 Ingest and consumers

- `POST /vitals` → `log.publish('vitals.raw', device_id, reading)` — publishes one message per reading. Keyed by `device_id` so all readings of one device go to the same partition and stay in order.
- DB writer:
  ```sql
  INSERT INTO vitals (device_id, ts, hr, spo2, temp, steps, quality)
  SELECT * FROM UNNEST($1::int[], $2::timestamptz[], $3::smallint[],
    $4::smallint[], $5::real[], $6::int[], $7::text[])
  ON CONFLICT (device_id, ts) DO NOTHING
  ```
  One round trip for the whole batch. `UNNEST` turns arrays into rows. `ON CONFLICT DO NOTHING` drops duplicate `(device_id, ts)`.
- Alert engine nearest hospital:
  ```sql
  SELECT h.id, h.name,
         ST_Distance(h.location, (SELECT last_location FROM devices WHERE id = $1)) AS meters
    FROM hospitals h
   WHERE h.in_use < h.capacity
     AND (SELECT last_location FROM devices WHERE id = $1) IS NOT NULL
   ORDER BY h.location <-> (SELECT last_location FROM devices WHERE id = $1)
   LIMIT 1
  ```
  The `<->` operator is KNN distance and can use the GiST index. The scalar subquery keeps the planner from joining and sorting every hospital.
- Create alert:
  ```sql
  INSERT INTO alerts (device_id, condition, severity, status, hospital_id, trigger_ts)
  VALUES ($1, $2, $3, 'open', $4, $5)
  ON CONFLICT (device_id, condition)
    WHERE status IN ('open', 'escalated', 'acknowledged', 'claimed', 'dispatched')
  DO NOTHING
  RETURNING *
  ```
  Uses the partial unique index `uq_active_alert` to deduplicate active alerts. If no row returns, an active alert exists and no new one is made. The outbox insert for `alert_new` happens in the same transaction.
- Escalation: selects `status = 'open' AND created_at < now() - make_interval(secs => $1)`; updates status to `escalated` with `WHERE id = $1 AND status = 'open'`; then finds the next nearest hospital with free capacity, excluding the current one; updates `hospital_id`; adds outbox `alert_escalated`.
- AI summary: `SELECT ts, hr, spo2, temp, steps FROM vitals WHERE device_id = $1 AND ts > now() - interval '5 minutes' ORDER BY ts`; then `SELECT d.org_id, e.birth_year FROM devices d JOIN employees e ON e.id = d.employee_id WHERE d.id = $1`; then `UPDATE alerts SET ai_report = $1 WHERE id = $2` and an outbox `ai_update` row.
- Baseline persist: `INSERT INTO baselines (...) VALUES (...) ON CONFLICT (device_id, ts) DO NOTHING`.
- Live maps refresh: `SELECT id, device_id, hospital_id FROM alerts WHERE status = 'claimed'` and consented device list join of `devices` and `consents`.

### 8.6 Outbox relay and WebSocket

- Relay: `SELECT id, event_type, payload FROM outbox WHERE published_at IS NULL ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED`. `SKIP LOCKED` lets several relays run at once without taking the same row. Then for each room: `pub.publish('room:' + room, msg)`. Then `UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])`.
- WebSocket hub subscribes with `psubscribe('room:*')` and sends each message to sockets in that room.

### 8.7 `POST /auth/login`

- `SELECT * FROM authenticate($1, $2)` — compares `lower(username)` and the bcrypt hash, and returns one row (including `status`) or none.
- No row → `401 invalid username or password`. Row with `status = 'pending'` → `403` waiting-for-approval message. Row with `status = 'rejected'` → `403` rejected message. This check is in `server/index.js`, because the five-argument SQL function only checks the password.
- Approved row → signs a 12 h JWT with user id, username, role, org_id, hospital_id, employee_id, and returns the user object without `password_hash`.
- `server/db.js` sets context for every request:
  ```sql
  SELECT set_config('app.role', $1, true),
         set_config('app.org_id', $2, true),
         set_config('app.hospital_id', $3, true),
         set_config('app.employee_id', $4, true),
         set_config('app.user', $5, true)
  ```

### 8.8 `GET /alerts` (hospital)

```sql
SELECT a.id, a.device_id, a.condition, a.severity, a.status, a.hospital_id,
       a.ai_report, a.trigger_ts, a.created_at, a.claimed_at,
       d.org_id,
       ST_Y(d.last_location::geometry) AS lat,
       ST_X(d.last_location::geometry) AS lon,
       CASE WHEN h.id IS NULL THEN NULL
            ELSE round(ST_Distance(h.location, d.last_location))::int END AS distance_m
  FROM alerts a
  JOIN devices d ON d.id = a.device_id
  LEFT JOIN hospitals h ON h.id = $2
 WHERE ($1::text IS NULL OR a.status = $1)
 ORDER BY a.created_at DESC
 LIMIT 200
```

- Shows alerts the RLS policy allows. Optional `status` filter. `$2` is the caller's hospital id. `ST_Distance` gives meters from the device to that hospital. `ST_Y`/`ST_X` convert geography to geometry to read latitude and longitude.

### 8.9 `POST /alerts/:id/claim` (hospital)

One transaction:

1. `UPDATE alerts SET status = 'claimed', hospital_id = $2, claimed_at = now() WHERE id = $1 AND status IN ('open','acknowledged','escalated') RETURNING id, device_id, condition, severity`. The row lock makes the update atomic. Zero rows means someone else won, so the request returns 409 and rolls back.
2. `UPDATE hospitals SET in_use = in_use + 1 WHERE id = $1 AND in_use < capacity RETURNING id, in_use, capacity`. Zero rows means full, rollback with 409.
3. `INSERT INTO break_glass_grants (alert_id, hospital_id, device_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))`.
4. Two `INSERT INTO audit_log` rows: `break_glass_grant` and `claim_alert`. The audit trigger fills hash fields.
5. `INSERT INTO outbox` with `alert_claimed` payload for room `hospital:<id>`.
6. COMMIT.

The alert state trigger checks `open/acknowledged/escalated -> claimed`, which is allowed.

### 8.10 `POST /alerts/:id/transition` (hospital)

- Reads current alert: `SELECT id, status, hospital_id, device_id, condition, severity FROM alerts WHERE id = $1`.
- Rejects same status, closed alerts, and RLS-hidden alerts.
- `UPDATE alerts SET status = $2 WHERE id = $1` — trigger rejects illegal moves (`illegal alert transition ...`).
- On `resolved` or `false_alarm`: `UPDATE hospitals SET in_use = GREATEST(in_use - 1, 0) WHERE id = $1`, `UPDATE break_glass_grants SET expires_at = now() WHERE alert_id = $1`, and an audit row (`resolve_alert` or `false_alarm_alert`).
- Adds outbox `alert_transition` for the assigned hospital room.

### 8.11 `GET /devices/:id/vitals?from=&to=`

```sql
SELECT ts, hr, spo2, temp, steps, quality
  FROM vitals
 WHERE device_id = $1
   AND ts >= COALESCE($2::timestamptz, now() - interval '10 minutes')
   AND ts <= COALESCE($3::timestamptz, now())
 ORDER BY ts
```

Then `INSERT INTO audit_log (actor, action, target) VALUES ($1, 'read_vitals', $2)` with `device:<id> rows:<n>`. RLS decides if any rows are visible: hospital needs an unexpired grant, org admin needs active individual consent, employee sees own device, admin sees all.

### 8.12 Organization queries

`GET /org/summary` runs `SELECT * FROM org_summary()`. If no row, API returns `{suppressed: true, reason: ...}`.

`GET /org/employees` (the route now also returns `org_name` and usernames; see section 8.15 for the current query):

```sql
SELECT e.id AS employee_id,
       'Employee #' || e.id AS alias,
       e.birth_year,
       d.id AS device_id,
       c.id AS consent_id,
       c.valid_from,
       c.valid_until,
       (c.id IS NOT NULL) AS consented
  FROM employees e
  JOIN devices d ON d.employee_id = e.id
  LEFT JOIN LATERAL (
    SELECT cc.id, cc.valid_from, cc.valid_until
      FROM consents cc
     WHERE cc.employee_id = e.id
       AND cc.scope = 'individual'
       AND cc.revoked_at IS NULL
       AND (cc.valid_until IS NULL OR cc.valid_until > now())
       AND cc.valid_from <= now()
     ORDER BY cc.id DESC
     LIMIT 1
  ) c ON true
 WHERE e.org_id = $1
 ORDER BY e.id
```

`LEFT JOIN LATERAL` finds the latest active consent for each employee. `consented` is true when one exists. No employee name is returned; the alias is `Employee #<id>`.

Then, only for consented devices:

```sql
SELECT DISTINCT ON (device_id) device_id, ts, hr, spo2, temp, steps
  FROM vitals
 WHERE device_id = ANY($1::int[]) AND quality = 'ok'
 ORDER BY device_id, ts DESC
```

This gets the latest ok reading per consented device. Even if this query asked for more, RLS on `vitals` would still filter it.

### 8.13 Consent queries

- `GET /consents`:
  ```sql
  SELECT id, employee_id, org_id, scope, valid_from, valid_until, revoked_at,
         (revoked_at IS NULL AND (valid_until IS NULL OR valid_until > now())
          AND valid_from <= now()) AS active
    FROM consents
   ORDER BY id DESC
   LIMIT 200
  ```
  RLS limits rows to the caller.
- `POST /consents`: org admin first checks `SELECT 1 FROM employees WHERE id = $1` (RLS means the employee must be in their org). Then:
  ```sql
  INSERT INTO consents (employee_id, org_id, scope, valid_from, valid_until)
  VALUES ($1, $2, $3, now(), now() + make_interval(days => $4))
  RETURNING ...
  ```
  and an audit row `consent_grant`. An employee can only create consent for themself; employee_id is forced from the token.
- `POST /consents/:id/revoke`:
  ```sql
  UPDATE consents SET revoked_at = now()
   WHERE id = $1 AND revoked_at IS NULL
  RETURNING id, employee_id, revoked_at
  ```
  and an audit row `consent_revoke`.

### 8.14 Admin queries

- `GET /audit/verify`: `SELECT * FROM verify_audit_chain()`.
- `GET /audit`: latest 100 rows, `encode(prev_hash, 'hex')`, `encode(hash, 'hex')`.
- `GET /metrics` (service context) has four main queries:
  1. Ingest:
     ```sql
     SELECT round(count(*) FILTER (WHERE ingested_at > now() - interval '10 seconds') / 10.0, 1) AS rows_per_sec,
            count(*) AS total_rows,
            count(*) FILTER (WHERE quality = 'invalid') AS invalid_rows,
            count(*) FILTER (WHERE ingested_at > now() - interval '60 seconds') AS rows_last_minute,
            max(ts) AS latest_event_time,
            max(ingested_at) AS latest_ingest_time
       FROM vitals
     ```
  2. Alert counts: `SELECT status, count(*)::int AS n FROM alerts GROUP BY status ORDER BY status`.
  3. Latency (last 30 minutes):
     ```sql
     WITH a AS (
       SELECT al.id, al.created_at,
              COALESCE(al.trigger_ts, (
                SELECT max(v.ts) FROM vitals v
                 WHERE v.device_id = al.device_id AND v.ts <= al.created_at
              )) AS trigger_ts
         FROM alerts al
        WHERE al.created_at > now() - interval '30 minutes'
     ), j AS (
       SELECT a.id,
              extract(epoch FROM (a.created_at - a.trigger_ts)) AS detection_s,
              extract(epoch FROM (o.published_at - a.created_at)) AS delivery_s,
              extract(epoch FROM (o.published_at - a.trigger_ts)) AS end_to_end_s,
              (o.published_at IS NOT NULL) AS delivered,
              a.trigger_ts
         FROM a
         LEFT JOIN outbox o ON o.event_type = 'alert_new'
           AND (o.payload->'data'->>'alert_id')::bigint = a.id
     )
     SELECT count(*) FILTER (...) AS n,
            avg(detection_s) ..., percentile_cont(0.95) WITHIN GROUP (ORDER BY detection_s) ...,
            ... delivery and end-to-end average, p95, p99
       FROM j
     ```
     - `detection_s` = alert row time minus trigger reading time (ingest + debounce + insert).
     - `delivery_s` = outbox publish time minus alert row time (relay + Redis).
     - `end_to_end_s` = outbox publish time minus trigger reading time.
     - `percentile_cont(0.95) WITHIN GROUP` gives the 95th percentile.
     - The join finds the `alert_new` outbox row by reading JSON path `payload->'data'->>'alert_id'`.
  4. Outbox: `SELECT count(*) FILTER (WHERE published_at IS NULL)::int AS pending, count(*) FILTER (WHERE published_at IS NOT NULL)::int AS published FROM outbox`.
  - Uptime comes from Node `process.uptime()`.
- `GET /sim/state`: calls simulator `GET http://simulator:4001/state`.
- `GET /sim/alerts`: latest 50 alerts joined with devices and hospitals (admin RLS allows all).
- `POST /sim/scenario`: forwards body to simulator `POST /scenario`.
- `GET /hospitals`: `SELECT id, name, capacity, in_use, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lon FROM hospitals ORDER BY id`.

### 8.15 Signup, approval, and employee queries

All of these run inside `withService` (one transaction with `app.role='service'`) except the reads by the admin, which use the admin JWT context.

- Signup: duplicate check and insert:
  ```sql
  SELECT 1 FROM users WHERE lower(username) = lower($1);

  INSERT INTO users (username, password_hash, role, status, signup_meta)
  VALUES ($1, crypt($2, gen_salt('bf', 8)), $3, 'pending', $4)
  RETURNING id;

  INSERT INTO audit_log (actor, action, target)
  VALUES ($1, 'signup_request', 'user:' || $2);
  ```
  `$3` is `hospital` or `org_admin`; `$4` is the `signup_meta` JSON object.

- Approval list (`platform_admin` context; RLS `users_admin` allows all rows):
  ```sql
  SELECT id, username, role, status, created_at,
         signup_meta->>'name' AS name,
         signup_meta->>'address' AS address,
         (signup_meta->>'capacity')::int AS capacity,
         (signup_meta->>'lat')::float AS lat,
         (signup_meta->>'lon')::float AS lon
    FROM users
   WHERE role IN ('hospital', 'org_admin')
     AND status <> 'approved'
   ORDER BY (status = 'pending') DESC, created_at DESC;
  ```

- Approval/rejection claim:
  ```sql
  UPDATE users SET status = $1
   WHERE id = $2 AND status = 'pending' AND role IN ('hospital', 'org_admin')
   RETURNING id, username, role, signup_meta;
  ```
  `$1` is `approved` or `rejected`. Zero rows → 404. On approval only:
  ```sql
  INSERT INTO hospitals (name, location, capacity, in_use)
  VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, 0)
  RETURNING id;                         -- $2 = lon, $3 = lat
  UPDATE users SET hospital_id = $1 WHERE id = $2;

  -- or for an organization:
  INSERT INTO organizations (name, address) VALUES ($1, $2) RETURNING id;
  UPDATE users SET org_id = $1 WHERE id = $2;

  INSERT INTO audit_log (actor, action, target)
  VALUES ($actor, $action, $target);    -- approve_signup / reject_signup
  ```

- Organization employee list with usernames (`server/routes/org.js`):
  ```sql
  SELECT e.id AS employee_id,
         'Employee #' || e.id AS alias,
         u.username,
         e.birth_year,
         d.id AS device_id,
         c.id AS consent_id,
         c.valid_from,
         c.valid_until,
         (c.id IS NOT NULL) AS consented
    FROM employees e
    JOIN devices d ON d.employee_id = e.id
    LEFT JOIN users u ON u.employee_id = e.id AND u.role = 'employee'
    LEFT JOIN LATERAL (
      SELECT cc.id, cc.valid_from, cc.valid_until
        FROM consents cc
       WHERE cc.employee_id = e.id
         AND cc.scope = 'individual'
         AND cc.revoked_at IS NULL
         AND (cc.valid_until IS NULL OR cc.valid_until > now())
         AND cc.valid_from <= now()
       ORDER BY cc.id DESC
       LIMIT 1
    ) c ON true
   WHERE e.org_id = $1
   ORDER BY e.id;
  ```
  The route also selects `organizations.name` for the header. Usernames come
  from `users`; names remain aliases.

- Add employee (one transaction):
  ```sql
  SELECT org_id FROM users WHERE lower(username) = lower($1) LIMIT 1;

  INSERT INTO employees (org_id, full_name_enc, birth_year)
  VALUES ($1, pgp_sym_encrypt($2, 'pulsegrid-demo-key'), $3)
  RETURNING id;

  INSERT INTO devices (employee_id, org_id, active)
  VALUES ($1, $2, true) RETURNING id;

  INSERT INTO users (username, password_hash, role, org_id, employee_id, status)
  VALUES ($1, crypt($2, gen_salt('bf', 8)), 'employee', $3, $4, 'approved')
  RETURNING id, username;

  INSERT INTO audit_log (actor, action, target)
  VALUES ($1, 'create_employee', 'employee:' || $2);
  ```
  A unique violation (`23505`) returns 409. The duplicate check handles the
  normal case with a clearer message: same organization vs another
  organization.

---

## 9. Where data is stored

| Place | Data | Durable? |
|---|---|---|
| PostgreSQL `vitals` | All readings (partitioned by month) | Yes |
| PostgreSQL `alerts`, `alert_events`, `outbox`, `break_glass_grants`, `consents` | Alerts, history, pending pushes, access grants, consent | Yes |
| PostgreSQL `audit_log`, `audit_head` | Hash-chained audit trail | Yes |
| PostgreSQL `baselines`, `mv_vitals_hourly` | Baseline snapshots, derived hourly reports | Yes (derived data can be rebuilt) |
| Redpanda topic `vitals.raw` | Readings waiting for consumers | In container volume until container is removed |
| Redpanda topic `vitals.dlq` | Bad messages | Same |
| Redis | Live pub/sub messages (`room:*`), optional stream fallback | No (messages delivered once, not kept for history) |
| Server memory | Alert engine per-device baseline state, debounce timers, cooldowns, claimed/consented maps | No (reloaded from `baselines` and tables at start) |
| PostgreSQL `users.signup_meta` | Pending hospital/organization details until approval; then kept as signup history | Yes |
| Browser `localStorage` | `pg_token` and `pg_user` | Until logout or clear |
| Browser memory | Loaded alerts, vitals chart rows | No |

PostgreSQL is the source of truth. Redpanda gives durability between the API and the database. Redis only pushes live events to open browsers. The outbox table makes sure no committed alert is pushed forever only in memory: if the relay or Redis stops, rows stay pending and are sent later.

---

## 10. How to run this project

### 10.1 What you need

- Docker Desktop, installed and running.
- Git Bash on Windows (or any POSIX shell). On this machine the project folder
  is `/d/proj/adb-project`.
- Free ports: 5173 (client), 4000 (server), 4001 (simulator control), 5432
  (PostgreSQL), 6379 (Redis), 9092 (Redpanda).
- Node 20 is optional. It is needed only for `loadtest/run.js` and the
  `node -pe` token helper in section 12/13. Server, simulator, and client run
  inside Docker.

If `docker` is not on your PATH, use `/d/Docker/resources/bin/docker` instead
of `docker` in the commands below.

### 10.2 First start (fresh machine)

```bash
cd /d/proj/adb-project
cp .env.example .env            # optional copy; add GEMINI_API_KEY only for real AI summaries
docker compose up --build -d
```

The first build and start take about 1 to 3 minutes. On the **first
database start only**, PostgreSQL runs the files in `db/` in name order:
`001_schema.sql`, `002_partitions.sql`, `003_triggers.sql`, `004_rls.sql`,
`005_seed.sql`, `006_signup.sql`, `007_signup_review.sql`. You do not need to
run them by hand on a fresh machine.

Check that the stack is up:

```bash
docker compose ps
curl http://localhost:4000/health
```

Expected health output: `{"ok":true}`. In `docker compose ps`, `db` should be
healthy and the client, server, simulator, redis, and redpanda containers
should be running.

Open the app: **http://localhost:5173**

If the page does not load at once, the client container may still be running
`npm install`. Check `docker compose logs -f client`. Wait about 8–9 seconds
after a client restart.

### 10.3 Daily start, logs, rebuild, stop

Start existing containers and keep data:

```bash
docker compose up -d
```

Watch logs (press Ctrl+C to stop watching; containers keep running):

```bash
docker compose logs -f server
docker compose logs -f client
```

After a code change:

- **Server** is built into its image, so rebuild it:
  ```bash
  docker compose up -d --build server
  ```
- **Client** uses a bind mount with Vite. It normally hot-reloads; if it does
  not, restart it: `docker restart adb-project-client-1`.
- **Database migration** on the live database (keeps data):
  ```bash
  docker exec -i adb-project-db-1 psql -U postgres -d pulsegrid -v ON_ERROR_STOP=1 < db/007_signup_review.sql
  ```
  Apply `006_signup.sql` first on an older database that lacks `status`.
  `007` assumes `006` and the original schema are present.

Stop and keep data:

```bash
docker compose down
```

Delete all data and rerun the SQL init files from scratch (this erases
alerts, vitals, users, and the new signup/employee test rows):

```bash
docker compose down -v
docker compose up --build -d
```

After a reset, run the health check and open http://localhost:5173 again.

### 10.4 Login accounts

| Role | Username | Password | What you see |
|---|---|---|---|
| Hospital operator | `hosp1` ... `hosp5` | `hosp123` | Alert feed, claim, vitals chart, map, AI summary |
| Organization admin | `orgadmin1` ... `orgadmin3` | `org123` | Aggregates, consent, employees, add an employee |
| Employee | `emp1` ... `emp3` | `emp123` | Own consent screen |
| Platform admin | `admin` | `admin123` | Simulation, Approvals, Metrics and audit |

Other accounts: `hosp2`–`hosp5` use `hosp123`; `orgadmin2`–`orgadmin3` use
`org123`; `emp2`–`emp3` use `emp123`. Seed accounts are already approved.
New hospital/organization signups stay `pending` until `admin` approves them.
Employees added by an organization admin are approved at once.

### 10.5 Show the new signup, approval, and employee flow

1. Open http://localhost:5173 → **Sign up**. Choose **Organization** (or
   **Hospital**), fill the fields, choose a unique username such as
   `demo.org`, enter a password of at least 6 characters twice, and click
   **Request account**.
2. Click **Go to sign in** and try the new username. Login is blocked with a
   message that the account is waiting for platform admin approval.
3. Log in as `admin` / `admin123` → **Approvals**. The request shows the name
   and address (or capacity, latitude, longitude for a hospital). Click
   **Approve**.
4. Log out and log in as `demo.org`. The organization dashboard shows the
   organization name. Open **Employees and consent** → **Add an employee**.
   Use username `demo.emp1`, a full name, and a password. Try adding the same
   username again: the API returns 409 and the form shows the duplicate
   message.
5. Log out and log in as `demo.emp1`. The employee consent screen opens.
6. Back as `admin` → **Metrics** to show the audit rows. In pgAdmin (section
   11) run:
   ```sql
   SELECT id, username, role, status, org_id, hospital_id, employee_id, signup_meta
     FROM users ORDER BY id DESC LIMIT 10;
   SELECT id, name, address FROM organizations ORDER BY id DESC LIMIT 5;
   SELECT id, name, capacity, in_use FROM hospitals ORDER BY id DESC LIMIT 5;
   SELECT actor, action, target, at FROM audit_log ORDER BY id DESC LIMIT 10;
   ```
   Point out: the new organization/hospital exists only after approval; the
   employee has a device and an approved `employee` user; audit rows record
   `signup_request`, `approve_signup`, and `create_employee`.

To test **reject** instead: sign up with another username, reject it in
**Approvals**, then check that no new organization/hospital row exists and
that login returns the rejected message.

### 10.6 Quick checks

```bash
curl http://localhost:4000/health          # {"ok":true}
curl http://localhost:4001/state           # simulator status JSON
docker compose ps                          # service state
```

To rebuild the client production bundle (optional check):

```bash
cd /d/proj/adb-project/client
npm run build
```

If port 5173 is already in use, stop the other program, or change the
published port in `docker-compose.yml`. For more problems, see section 16.

---

## 11. How to show tables in pgAdmin 4 (step by step)

pgAdmin 4 is the graphical tool for looking at the PostgreSQL database during
the viva. The application itself connects as `app_user`, but pgAdmin should
connect as `postgres` / `pass` so you can see every row (superuser bypasses
RLS). This is safe for viewing. Do not edit rows during the viva.

### 11.1 Register the project database

1. Start the project first: `docker compose up -d`. Wait until
   `docker compose ps` shows `db` as healthy.
2. Open **pgAdmin 4**. In the left **Object Explorer**, right-click
   **Servers** → **Register** → **Server...**.
3. **General** tab: Name = `nabzgah Local`.
4. **Connection** tab:
   - Host name/address: `localhost`
   - Port: `5432`
   - Maintenance database: `pulsegrid`
   - Username: `postgres`
   - Password: `pass`
   - Tick **Save password** if you do not want to type it again.
   - SSL mode: leave the default (`prefer`).
5. Click **Save**. If pgAdmin asks for the password again, enter `pass`.
6. Expand in the left tree:
   `Servers` → `nabzgah Local` → `Databases` → `pulsegrid` → `Schemas` →
   `public`.
7. Right-click `public` → **Refresh** if the tables do not appear at once.

If pgAdmin itself runs in Docker (not as a desktop app), then Host is `db`
(the Compose service name), not `localhost`; port inside the network is
`5432`. Password and database are the same.

### 11.2 Find the tables and show their rows

1. Expand `Schemas` → `public` → `Tables`. You should see 15 tables:
   `alert_events`, `alert_transitions`, `alerts`, `audit_head`, `audit_log`,
   `baselines`, `break_glass_grants`, `consents`, `devices`, `employees`,
   `hospitals`, `organizations`, `outbox`, `users`, `vitals`.
2. To see rows: right-click a table → **View/Edit Data** → choose:
   - **All Rows** — good for small/config tables: `organizations`,
     `hospitals`, `users`, `alert_transitions`, `audit_head`.
   - **First 100 Rows** — good for big tables: `vitals`, `alerts`,
     `alert_events`, `outbox`, `audit_log`, `break_glass_grants`,
     `baselines`, `consents`.
   - **Filtered Rows...** — type a condition such as
     `status = 'pending'` or `role = 'org_admin'`.
3. The result opens in a **Data Output** grid. Click a cell to see its full
   value in the detail pane below the grid.
4. Do not change values in the grid during the viva. pgAdmin stages edits
   until you press **Save Data Changes** (F6). If you change something by
   mistake, click the **Discard changes** / undo button or close the tab
   without saving.
5. Right-click `vitals` → expand **Partitions** to show
   `vitals_2026_09` ... `vitals_2027_08` and `vitals_default`. Each partition
   holds one month.
6. Expand **Materialized Views** → right-click `mv_vitals_hourly` →
   **View/Edit Data** → **First 100 Rows** to show the hourly summary.
7. To show structure: right-click a table → **Properties** → **Columns**,
   **Constraints**, **Indexes**, **Triggers**. The **SQL** tab shows the
   `CREATE TABLE` statement.
8. To show the fast plan for one month: open **Tools** → **Query Tool**,
   select `pulsegrid`, and run:
   ```sql
   EXPLAIN (ANALYZE, BUFFERS)
   SELECT * FROM vitals
    WHERE device_id = 5 AND ts > now() - interval '10 minutes'
    ORDER BY ts DESC;
   ```
   Point at the scan line: it names one `vitals_2026_12` partition, not all
   partitions.

Important: pgAdmin is connected as `postgres`, so it shows every organization
and every vitals row. That is what you want for table demos. To prove RLS, use
a second connection as `app_user` (section 11.4).

### 11.3 Run SQL in Query Tool

1. In the left tree select the database `pulsegrid`.
2. Click **Tools** → **Query Tool** (or the Query Tool icon on the top bar).
3. Paste SQL and press **F5** (or the **Execute/Refresh** play button). The
   result appears in **Data Output**; notices and errors appear in
   **Messages**.
4. To open the project demos: in Query Tool click the **Open File** folder
   icon → choose `docs/demos.sql`. Select one demo at a time and run it; read
   the comments first. Demo 5 edits the audit log on purpose; restore the row
   afterwards as the demo says.

Useful queries to show the live state:

```sql
-- New accounts and approval status
SELECT id, username, role, status, org_id, hospital_id, employee_id, signup_meta, created_at
  FROM users ORDER BY id;

SELECT id, name, address FROM organizations ORDER BY id;
SELECT id, name, capacity, in_use,
       ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lon
  FROM hospitals ORDER BY id;

-- People and devices
SELECT id, org_id, birth_year FROM employees ORDER BY id LIMIT 10;
SELECT id, employee_id, org_id, active,
       ST_Y(last_location::geometry) AS lat, ST_X(last_location::geometry) AS lon
  FROM devices ORDER BY id LIMIT 10;
SELECT * FROM consents ORDER BY id DESC LIMIT 20;

-- Time-series and alerts
SELECT * FROM vitals ORDER BY ts DESC LIMIT 20;
SELECT id, device_id, condition, severity, status, hospital_id, created_at
  FROM alerts ORDER BY id DESC LIMIT 20;
SELECT * FROM alert_events ORDER BY id DESC LIMIT 20;
SELECT * FROM alert_transitions ORDER BY from_status, to_status;
SELECT * FROM break_glass_grants ORDER BY id DESC LIMIT 20;
SELECT * FROM baselines ORDER BY ts DESC LIMIT 10;

-- Delivery, audit, and reporting
SELECT id, event_type, published_at FROM outbox ORDER BY id DESC LIMIT 20;
SELECT id, actor, action, target, at FROM audit_log ORDER BY id DESC LIMIT 20;
SELECT * FROM audit_head;
SELECT * FROM verify_audit_chain();
SELECT * FROM mv_vitals_hourly ORDER BY hour DESC LIMIT 10;
```

What to point out:

- `users.status` controls login: `pending` and `rejected` are blocked by the
  API; `approved` gets a JWT. `signup_meta` is the signup request data.
- `organizations` and `hospitals` gain a row only when an approval succeeds.
- `verify_audit_chain()` returns `is_valid = true`, `broken_id = null`, and
  the count of checked rows.
- `outbox.published_at` should be filled for old rows; pending should stay
  near zero.
- `mv_vitals_hourly` changes only after `REFRESH MATERIALIZED VIEW
  CONCURRENTLY mv_vitals_hourly;`.

### 11.4 Prove RLS from pgAdmin (second connection)

Add a second server registration in pgAdmin:

- Name: `nabzgah app_user`
- Host: `localhost`, Port: `5432`, Database: `pulsegrid`
- Username: `app_user`, Password: `apppass`

Open Query Tool on that `pulsegrid` (app_user) connection and run:

```sql
BEGIN;
SELECT set_config('app.role', 'org_admin', true),
       set_config('app.org_id', '1', true),
       set_config('app.user', 'orgadmin1', true);
SELECT count(*) AS devices FROM devices;
SELECT count(*) AS vitals FROM vitals;
SELECT count(*) AS consents FROM consents;
ROLLBACK;

BEGIN;
SELECT set_config('app.role', 'hospital', true),
       set_config('app.hospital_id', '1', true),
       set_config('app.user', 'hosp1', true);
SELECT count(*) AS vitals FROM vitals;
ROLLBACK;
```

- As `org_admin` for organization 1, `devices` returns only organization 1
  devices (34 seed devices). `vitals` returns readings only for the 4
  organization-1 devices whose employees have active individual consent
  (employees 1, 4, 7, 10), not for all 34 devices.
- As `hospital` 1 with no break-glass grant, `vitals` returns 0.
- `app.role = 'service'` is used by consumers and approval and is not limited
  by tenant filters.
- Without `BEGIN` / `set_config`, `app_user` sees 0 rows from RLS tables. That
  is expected: RLS needs the transaction-local context.

### 11.5 Generate an ER diagram from the live database (optional)

1. In the left tree, right-click `pulsegrid` → **ERD For Database**. pgAdmin
   opens the ERD tool with all tables and declared foreign key links.
2. Click **Auto Align** / **Zoom to Fit** in the ERD toolbar to tidy the view.
3. To focus on one table, right-click a table → **ERD For Table**. pgAdmin
   then follows linked tables; the depth is set in **File → Preferences →
   ERD Tool → Options → Table Relation Depth**.
4. **Tools → ERD Tool** opens a blank design canvas. You can save the diagram
   from the ERD toolbar.
5. Important limit: pgAdmin draws declared foreign keys only. It does not draw
   the dotted logical links (`vitals.device_id`, `alerts.device_id`, etc.).
   Use `docs/er-diagram.png` for the full model, including signup columns and
   logical links.

### 11.6 Fast alternative: psql inside the Docker container

```bash
docker compose exec db psql -U postgres -d pulsegrid
```

Inside `psql`:

```sql
\dt        -- list tables
\d+ vitals -- fields, partitions, indexes
\d+ alerts
\dm        -- materialized views
\df        -- functions
\du        -- roles
\di        -- indexes
\q         -- quit
```

List RLS policies and triggers:

```sql
SELECT schemaname, tablename, policyname, roles, cmd
  FROM pg_policies ORDER BY tablename, policyname;

SELECT event_object_table, trigger_name, event_manipulation, action_timing
  FROM information_schema.triggers ORDER BY 1, 2;
```

Run one query without entering the shell:

```bash
docker compose exec db psql -U postgres -d pulsegrid -c "SELECT count(*) FROM vitals;"
```

DBeaver Community works the same way: new PostgreSQL connection, host
`localhost`, port `5432`, database `pulsegrid`, user `postgres`, password
`pass`.

### 11.7 If tables are missing

The SQL files run only on the first database start. If the volume is old
(for example, it was created before `006`/`007`), either apply the missing
migration to the live database or reset:

```bash
docker compose down -v
docker compose up --build -d
```

This deletes old data and reruns `001` through `007`. On an existing database
that only needs the new signup feature, run `006_signup.sql` first, then
`007_signup_review.sql` (section 10.3).

If pgAdmin cannot connect: check `docker compose ps` (db healthy), check that
port 5432 is not used by another PostgreSQL, and re-enter password `pass`.
If no tables show, right-click `Tables` → **Refresh**.

---

## 12. Simulator scenarios and expected database result

| Scenario | Duration | What the watch sends | Expected alert |
|---|---|---|---|
| `normal_rest` | 60 s | HR/SpO2/temp near baseline, no steps | None |
| `normal_walk` | 60 s | HR +25 bpm, steps rise | None |
| `sleep` | 60 s | HR a little lower, no steps | None |
| `benign_exercise` | 120 s | HR 150, steps rise fast (running) | None (tachycardia rule needs low steps) |
| `garbage` | 90 s | HR or SpO2 forced to 0 | None; row stored with `quality = 'invalid'` |
| `tachycardia` | 150 s | HR 150-175 at rest, steps 0 | `tachycardia`, warning, after 20 s sustained |
| `hypoxia` | 150 s | SpO2 97 to 86 over 60 s | `hypoxia`, critical, after 15 s below 90 or 6-point drop |
| `fever` | 210 s | Temp climbs to 39.5 C | `fever`, warning, after 60 s over 38.5 |
| `fall` | 180 s | Walk 10 s, then steps stop, HR spike | `composite_critical`, critical, after 20 s |
| `combined_critical` | 150 s | Tachycardia + hypoxia | `composite_critical`, critical |

Alert rules in `server/consumers/alertEngine.js`:

- Baseline: EWMA mean and variance per device (time constant 10 minutes), updated with Huber-style clamp (+-2 sigma) so an anomaly does not hide itself. State reloads from `baselines` at start.
- Tachycardia: z-score `(hr - mean) / max(std, 5) > 3` and steps in last 60 s `< 10`, held for 20 s.
- Hypoxia: SpO2 `< 90` held for 15 s, or a fall of 6+ points from the max of the last 2 minutes.
- Fever: temp `> 38.5` held for 60 s.
- Fall: z > 3, last 60 s steps `< 5`, last 180 s steps `> 15`, held for 20 s.
- Composite: tachycardia and hypoxia at the same time.
- Late readings (`now < lastTs - 2 s`) are stored but do not drive alerts.
- Cooldown: 15 s per device+condition between attempts. DB partial unique index also blocks duplicate active alerts.
- Escalation: open alert older than `ESCALATE_AFTER_S` (120 s) moves to `escalated` and goes to next nearest hospital with free capacity.

---

## 13. API and WebSocket summary

| Method and path | Role | Purpose |
|---|---|---|
| `POST /auth/login` | public | Returns JWT and user info; 403 for pending/rejected accounts |
| `POST /auth/signup` | public | Create pending hospital or organization request in `users` with `signup_meta`; 409 duplicate username |
| `GET /admin/approvals` | admin | List pending and rejected hospital/organization signup requests |
| `POST /admin/approvals/:id/:action` | admin | `approve` or `reject` a pending request in one transaction; 404 if not pending |
| `GET /me` | any logged-in | Returns token user |
| `GET /health` | public | `{ok:true}` when DB answers |
| `POST /vitals` | device key | Accept reading batch, return 202 |
| `GET /alerts?status=` | hospital | List visible alerts with distance |
| `POST /alerts/:id/claim` | hospital | Atomic claim, capacity, break-glass, audit, outbox |
| `POST /alerts/:id/transition` | hospital | Move alert state (`{to: ...}`) |
| `GET /devices/:id/vitals?from=&to=` | hospital, org, employee, admin | Vitals history under RLS, audit logged |
| `GET /org/summary` | org admin | Group aggregates, minimum 5 devices |
| `GET /org/employees` | org admin | Org name, employees, usernames, consent, latest vitals for consented |
| `POST /org/employees` | org admin | Add employee + device + approved employee user; unique username check; 409 on duplicate |
| `GET /consents` | org admin, employee | Visible consents |
| `POST /consents` | org admin, employee | Grant consent |
| `POST /consents/:id/revoke` | org admin, employee | Revoke consent |
| `GET /audit/verify` | admin | Check hash chain |
| `GET /audit` | admin | Latest audit rows |
| `GET /metrics` | admin | Ingest, alerts, latency, outbox |
| `GET /sim/state`, `GET /sim/alerts`, `POST /sim/scenario` | admin | Simulator control and alerts |
| `GET /hospitals` | hospital, org admin, admin | Hospital list with coordinates |

WebSocket: `ws://localhost:4000/ws?token=<JWT>`. Rooms: `hospital:<id>`, `org:<id>`, `admin`. Message types: `hello`, `alert_new`, `alert_claimed`, `alert_escalated`, `alert_transition`, `ai_update`, `vitals_update`, `pong`.

Vite dev proxy: browser calls `/api/...` → `http://localhost:4000/...`, and `/ws` → `ws://localhost:4000/ws`.

---

## 14. Database concepts used in this project (quick map)

| Concept | Where to see it |
|---|---|
| Normalization (1NF to BCNF) | Tables split into organizations, employees, devices, consents, vitals. See `docs/report.md` section 4. |
| Primary keys, foreign keys, CHECK constraints | `db/001_schema.sql` |
| Partial unique index for dedup | `uq_active_alert` on alerts |
| Partial indexes | `idx_alerts_open`, `idx_outbox_pending`, `idx_alerts_hospital` |
| B-tree composite index | `idx_vitals_device_ts (device_id, ts DESC)` |
| BRIN index | `idx_vitals_ts_brin` |
| GIN index on JSONB | `idx_alerts_ai` |
| GiST spatial index and KNN `<->` | `idx_hospitals_loc`, `idx_devices_loc` |
| Range partitioning and partition pruning | `vitals` and `db/002_partitions.sql` |
| Materialized view and concurrent refresh | `mv_vitals_hourly` |
| Triggers and PL/pgSQL | `db/003_triggers.sql` |
| SECURITY DEFINER functions | `authenticate`, `org_summary`, `verify_audit_chain`, `reveal_employee_name`, audit trigger |
| Row-Level Security and roles/grants | `db/004_rls.sql`, `db/007_signup_review.sql` |
| Case-insensitive unique username | `uq_users_username_lower` on `users`, `db/006_signup.sql` |
| Transaction isolation / MVCC | claim and transition transactions, write skew demo in `docs/demos.sql` |
| Atomic conditional UPDATE | claim race (two hospitals, one wins) |
| Idempotency and at-least-once delivery | `ON CONFLICT DO NOTHING`, Kafka offsets committed after insert, outbox relay |
| Event log / topic / key / consumer group / offset / DLQ | `server/log.js`, topics `vitals.raw`, `vitals.dlq` |
| Outbox pattern | `outbox` table + `server/outboxRelay.js` |
| PostGIS geography, distance | hospital routing, device map |
| pgcrypto encryption, bcrypt, SHA-256 | employee names, passwords, audit hash chain |
| Hash-chained tamper-evident log | `audit_log`, `audit_head`, `verify_audit_chain()` |
| Privacy by minimum group size | `org_summary()` returns nothing if fewer than 5 devices |
| Break-glass time-limited access | `break_glass_grants` + RLS policy `vitals_hospital_breakglass` |
| CQRS / read models | materialized view, WebSocket snapshots |
| Polyglot persistence | Postgres durable + Redis live + Redpanda log |
| CAP trade-off discussion | `docs/report.md` section 6 |
| Sharding by hash(device_id) | `server/router.js`, `docs/replication-and-sharding.md` |
| Streaming replication (sketch) | `docs/replication-and-sharding.md` |
| Retention by partition drop | `docs/demos.sql` Demo 6 |

---

## 15. Alternatives considered and why we chose this

Each choice below had other options. This section lists the options and the reason for the choice in this project.

| Area | Chosen here | Other options | Why we chose this |
|---|---|---|---|
| Main database | PostgreSQL 16 + PostGIS | MySQL 8, SQL Server, MongoDB, TimescaleDB | One database gives RLS, triggers, JSONB, materialized views, range partitioning, and spatial search. It fits the course topics without extra systems. TimescaleDB adds features we did not need. |
| Spatial search | PostGIS `geography` + GiST KNN (`<->`) | Compute Haversine distance in Node, or precompute a device-to-hospital table | PostGIS stores real positions, gives distance in meters, and the GiST index returns the nearest hospital with free beds in one query. App-side math would read every hospital row. |
| Event log | Redpanda (Kafka API), with automatic Redis Streams fallback | Write to PostgreSQL directly from the API; Redis Streams only; RabbitMQ | A durable log lets the API answer 202 even when the DB is down. Key `device_id` keeps one device's readings in order. Replay is possible. Redis Streams is kept as a small fallback if Redpanda is down. |
| Event log choice detail | Redpanda instead of Apache Kafka | Apache Kafka + ZooKeeper/KRaft | Redpanda uses the same Kafka API, runs as one small container, and needs no ZooKeeper. Code can move to Kafka without changes. |
| Ingestion API | HTTP `POST /vitals` with a JSON batch | MQTT, gRPC, raw TCP | HTTP is easy to test with `curl`, works through proxies, and the simulator is a Node script with `fetch`. Batching allows a watch to resend several stored readings later. |
| Rate limit | In-memory per-device counter (30 batches/s) | Redis token bucket, DB-based limit | One server process handles ingest. In-memory is simple and fast. A shared Redis limit would be needed only with several API instances. |
| Duplicate handling | Primary key `(device_id, ts)` + `INSERT ... ON CONFLICT DO NOTHING` | Check first in app code, then insert; Kafka exactly-once | The database blocks duplicates in one atomic step. A check-then-insert has a race. Replays of old batches add zero rows. |
| Batch insert | One `INSERT ... SELECT FROM UNNEST(...)` per batch | One insert per reading; `COPY` | One round trip for the whole batch and it is parameterized. `COPY` is faster for bulk load but cannot use `ON CONFLICT DO NOTHING`. |
| Alert detection | Consumer process with in-memory state and debounce timers | Trigger on `vitals` insert; ksqlDB/Flink stream rules; ML model | Rules need history windows (20 s to 60 s), a personal baseline, and activity context. A trigger would run on every insert and slow ingest. Flink or an ML model would add large systems for four rules. |
| Baseline | EWMA mean and variance in memory, snapshots saved to `baselines` | Fixed thresholds; SQL `avg()` over a time window for each reading | A personal baseline avoids false alarms (HR 150 while running does not alert). EWMA is O(1) per reading, and snapshots let the engine warm up after a restart. SQL averages per reading would add a query to every message. |
| Alert dedup | Partial unique index `uq_active_alert` + `ON CONFLICT DO NOTHING` | `SELECT` then `INSERT`; advisory lock | The index is enforced by the database, so two alert engine runs cannot make two active alerts for the same device and condition. |
| Alert state machine | `alert_transitions` table + `BEFORE UPDATE` trigger | Checks only in the API code | Direct SQL, scripts, or a second service cannot skip a step. The rule lives with the data. |
| Hospital routing | PostGIS KNN query with capacity filter | Join hospitals and sort by distance; loop in app code | The scalar subquery for the device location lets the planner use the GiST index. With more hospitals the plan reads only the nearest rows. |
| Privacy enforcement | Row-Level Security on every sensitive table, app connects as `app_user` | Filter in every API query with `WHERE org_id = ...`; separate schema or database per organization | RLS applies even if one query forgets its filter. One shared schema is simpler for cross-org admin and platform metrics. Separate databases per org would make the admin view and shared devices heavy to manage. |
| Name protection | `pgcrypto` encryption inside the DB, decrypt only in `reveal_employee_name()` | Encrypt in the app; store a hash of the name; store plain text | Decryption stays in a database function that checks the caller and writes an audit row. Limit: the demo key is a literal in SQL; production would use a secret manager or KMS and per-row keys. A hash cannot show the name to an allowed user. |
| Audit log | Hash chain in `audit_log` with a one-row `audit_head` lock; trigger blocks edits | Normal log table; external audit service; append-only file | No extra service, and tampering is visible through `verify_audit_chain()`. The head row lock prevents two writers from forking the chain. |
| Login | JWT signed by the server; password check in DB `authenticate()` with bcrypt | Server-side sessions in Redis; OAuth/OIDC provider | JWT needs no session store and works for WebSocket tokens. The bcrypt compare stays inside the database function, and the API never returns `password_hash`. OAuth would add an external provider for a class demo. |
| Event delivery to UI | Transactional outbox table + relay to Redis pub/sub | Publish to Redis right after commit; Postgres `LISTEN/NOTIFY` | If the process crashes after commit and before publish, the outbox row stays and is sent later. Direct publish can lose an event. `NOTIFY` is not stored and has a small payload limit. |
| Live updates | WebSocket hub in rooms (`hospital:<id>`, `org:<id>`, `admin`) | Polling every few seconds; Server-Sent Events | WebSocket gives instant alert and vitals updates and a heartbeat. Polling adds constant database reads from every open tab. Redis pub/sub lets more socket hubs run later. |
| Vitals storage | Monthly RANGE partitions + default partition | One large table; daily partitions; hash partitions | Queries on a time range scan only the needed month (partition pruning). Old data can be removed by dropping a partition. Daily partitions make too many tables at this scale; hash partitions break time-range pruning. |
| Time index | BRIN on `ts` plus B-tree on `(device_id, ts DESC)` | B-tree on `ts` only; no time index | BRIN is very small for append-only time data (about 24 kB versus about 2.5 MB for a B-tree). The composite B-tree matches chart and baseline queries. |
| Hourly reports | Materialized view `mv_vitals_hourly` refreshed on demand | Summary table updated by trigger; live `GROUP BY` every time | The view is simple and fast to read. A trigger summary would add work to every insert. Concurrent refresh needs the unique index, which we added. |
| Shard key (stretch) | `hash(device_id)` | Time-based sharding; `org_id` | Hash gives even writes and per-patient queries touch one shard. Time-based puts all new writes on the newest shard. `org_id` makes a hot shard for a large organization. |
| AI provider | Gemini first, then xAI, then Groq, then template | One provider only; local model | The project had a Gemini key with quota. The chain and template fallback mean an API error never blocks an alert. A local model would need a GPU or a large download. |
| AI timing | Async after alert commit | Call the model before inserting the alert | Alert detection and latency do not depend on the LLM. If the call is slow or fails, the template result is saved instead. |
| Frontend | React + Vite, Recharts, Leaflet | Next.js, plain HTML/JS; Google Maps; Chart.js | Vite is light and the dev proxy handles `/api` and `/ws`. Leaflet and Recharts are free and need no API key. Next.js server features are not needed for this dashboard. |
| Simulator | Node script with scenario and fault injection | k6 or Locust for traffic; real IoT hardware | We need health scenarios, duplicate batches, late data, and clock drift, not only traffic. A Node script uses the same packages as the server and can run inside Docker. |
| Load test | Custom open-loop Node script | k6, Artillery, autocannon | It needs no extra tool and measures write latency, read latency, and alert latency together. The open-loop pacer and in-flight cap avoid the limits of a closed-loop test. |
| Deployment | Docker Compose | Install each service by hand; Kubernetes | One command starts all six services with pinned images. `db/*.sql` runs on first start. Kubernetes would add a lot of setup for a single-machine demo. |
| Seed data | SQL files in `db/` with Islamabad and Rawalpindi coordinates | App seed script; old Bengaluru coordinates | Init SQL runs on the first database start and gives fixed ids that match the simulator device ids. Islamabad and Rawalpindi match the local context. |

## 16. Quick checks if something does not work

- **Page does not open:** `docker compose ps`. The client container may still be running `npm install` the first time.
- **No alerts appear:** open admin Simulation screen. Check `Batches failed` is 0. Check the device has no active alert for the same condition. Wait for the debounce time (20 s tachycardia, 15 s hypoxia, 60 s fever, 20 s fall; walking devices can take up to ~90 s).
- **AI source is `template`:** check `GEMINI_API_KEY` in `.env`, then `docker compose restart server`, then `docker compose logs server | grep "\[ai\]"`.
- **Database changes not visible:** old volume. Run `docker compose down -v` and start again.
- **Map shows a different city or no marker:** the map centers on Islamabad/Rawalpindi. A marker appears only after you claim an alert for your hospital.
- **Need the database viewer:** see section 11 (pgAdmin 4) or use `docker compose exec db psql`.
- **New feature shows errors on an old database:** apply `006_signup.sql` then `007_signup_review.sql`, or reset with `docker compose down -v && docker compose up --build -d`.
- **Pending signup cannot log in:** that is correct. Log in as `admin` → **Approvals** and approve it first.
- **Duplicate employee username:** usernames are unique across the platform. Use a unique identifier, for example `orgprefix.name`.
- **pgAdmin shows no tables:** wait for `db` to be healthy, then right-click `Tables` → **Refresh**. If `users` has no `status` or `signup_meta` column, the database is on the old schema (section 11.7).
