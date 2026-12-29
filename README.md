# nabzgah

Remote patient monitoring on PostgreSQL 16 + PostGIS, Redpanda, Redis, Node, and React: live vitals, alerts, consent, RLS, and a tamper-evident audit log.

A simulator streams smartwatch vitals (heart rate, SpO2, temperature, steps) from 100 virtual watches into an event log (Redpanda, with Redis Streams as fallback) and then into PostgreSQL. The database removes duplicates, keeps readings safe during outages, enforces legal alert states, applies Row Level Security, records a hash-chained audit log, and stores time-series data in monthly partitions.

![Landing page](docs/video-assets/01-landing.png)

## Screenshots

| Hospital triage desk | Alert with AI summary |
|---|---|
| ![Hospital alert feed](docs/video-assets/03-hospital-alerts.png) | ![Alert details and AI summary](docs/video-assets/04-alert-detail.png) |

| Claimed alert: vitals chart and map | Signup approvals (platform admin) |
|---|---|
| ![Claimed alert with vitals and map](docs/video-assets/05-claimed-vitals.png) | ![Signup approvals](docs/video-assets/09-admin-approvals.png) |

| Simulation lab | Metrics and audit hash chain |
|---|---|
| ![Simulation lab](docs/video-assets/08-admin-simulation.png) | ![Metrics and audit chain](docs/video-assets/10-admin-metrics.png) |

| Organization overview (groups only) | Employee consent |
|---|---|
| ![Organization overview](docs/video-assets/11-org-overview.png) | ![Employee consent](docs/video-assets/13-employee-consent.png) |

| Signup (organization) | Employees and consent (org admin) |
|---|---|
| ![Organization signup](docs/video-assets/15-signup-org.png) | ![Employees and consent](docs/video-assets/12-org-employees.png) |

More screenshots are in [`docs/video-assets/`](docs/video-assets): login page,
the alert after Dispatch and after Resolve, the hospital signup form, and the
organization and employee views.

## ER diagram

![ER diagram](docs/er-diagram.png)

Mermaid source and notes: [`docs/er-diagram.md`](docs/er-diagram.md).

## Features

- **Reliable ingest:** 100 virtual watches, 1 batch per second each. Duplicate,
  late, out-of-order, and garbage data are handled. Readings wait in Redpanda
  while the database is down, then get written once with no loss.
- **Time-series storage:** `vitals` is partitioned by month. A materialized
  view `mv_vitals_hourly` serves hourly group statistics.
- **Alert rules and triggers:** tachycardia, hypoxia, fever, fall, and combined
  critical. A trigger allows only legal state moves
  (`open -> claimed -> dispatched -> resolved`, `open/claimed -> false alarm`).
- **Nearest hospital routing with PostGIS:** the closest hospital with a free
  bed gets the alert. If an alert waits too long, it escalates.
- **AI summary per alert:** a short note with possible conditions and a next
  step. Source order is Gemini, xAI, Groq, then a template. It is an indication,
  not a diagnosis.
- **Privacy in the database:** Row Level Security, patient consent, break-glass
  access (60 minutes after claim), encrypted employee names, and a SHA-256
  hash-chained audit log.
- **Accounts:** only hospitals and organizations can sign up. A platform admin
  must approve each account before the first login. Organization admins add
  employees with unique usernames.

## Quick start

Requires Docker Desktop (running).

```bash
cp .env.example .env        # optional: add GEMINI_API_KEY for real AI summaries
docker compose up --build
```

Open **http://localhost:5173** and log in:

| Role | Username | Password | What you see |
|---|---|---|---|
| Hospital operator | `hosp1` (also `hosp2` ... `hosp5`) | `hosp123` | Live alert feed, claim, vitals chart, map, AI summary |
| Organization admin | `orgadmin1` (`orgadmin2`, `orgadmin3`) | `org123` | Aggregates, employees, consent, add an employee |
| Employee | `emp1` (`emp2`, `emp3`) | `emp123` | Own consent screen |
| Platform admin | `admin` | `admin123` | Simulation, signup approvals, metrics, audit chain |

Services: Postgres 16 + PostGIS on `5432`, Redis on `6379`, Redpanda on
`9092`, API + WebSocket on `4000`, simulator control on `4001`, Vite client on
`5173`.

The `db/*.sql` files run only on the first database start, in name order
`001` to `007`. On an older database without the signup feature, apply
`006_signup.sql` then `007_signup_review.sql`, or reset with
`docker compose down -v` then `docker compose up --build -d`.

## Local development (without Docker for app code)

```bash
docker compose up -d db redis redpanda

cp .env.example .env
cd server && npm install && npm start          # API + WS + consumers + outbox relay

cd simulator && npm install && node sim.js     # 100 devices at 1 Hz

cd client && npm install && npm run dev        # http://localhost:5173
```

Trigger a scenario from a terminal:

```bash
TOKEN=$(curl -s -X POST http://localhost:4000/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"admin123"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

curl -X POST http://localhost:4000/sim/scenario \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"tachycardia"}'
```

Scenarios: `normal_rest`, `normal_walk`, `sleep`, `benign_exercise`, `garbage`,
`tachycardia`, `hypoxia`, `fever`, `fall`, `combined_critical`.
`benign_exercise` (HR 150 while running) must NOT alert. It proves the personal
baseline and activity logic.

## Demo walkthrough

1. **Signup and approval:** sign up as an organization. Login is blocked.
   Log in as `admin`, open **Approvals**, and approve. Log in as the new org
   admin, then add an employee with a unique username.
2. **Hospital flow:** log in as `hosp1`. Trigger **tachycardia** in the Admin
   view. Open the alert, read the AI summary, click **Claim**, see vitals and
   map, then **Dispatch** and **Resolve**.
3. **Privacy check:** log in as `orgadmin1`. You see group numbers only.
   In **Employees & consent**, grant consent and individual vitals appear.
   Revoke it and they disappear.
4. **Outage test:** stop Postgres under load, wait, start it again. No data is
   lost and no duplicates appear:
   ```bash
   docker compose stop db
   docker compose start db
   docker compose exec db psql -U postgres -d pulsegrid -c \
   "SELECT count(*) FROM (SELECT device_id, ts FROM vitals GROUP BY 1,2 HAVING count(*) > 1) d;"
   ```
   Expected result: 0.
5. **Database features in SQL:** `docs/demos.sql` has demos for write skew,
   illegal alert transitions, RLS, and audit tamper detection.
6. **Performance:** `loadtest/explain.sql`, `loadtest/run.js`, and
   `loadtest/results.md`.

## API

| Method and path | Purpose | Role |
|---|---|---|
| `POST /auth/login` | JWT; 403 for pending/rejected accounts | all |
| `POST /auth/signup` | Create pending hospital or organization request | public |
| `GET /admin/approvals` | List signup requests | admin |
| `POST /admin/approvals/:id/:action` | Approve or reject (`approve`/`reject`) | admin |
| `POST /vitals` | Ingest batch (header `x-ingest-key`) | device |
| `POST /sim/scenario` | Trigger a simulator emergency | admin |
| `GET /alerts?status=` | List alerts (RLS applies) | hospital |
| `POST /alerts/:id/claim` | Atomic claim + break-glass + audit | hospital |
| `POST /alerts/:id/transition` | Move state (`{to: ...}`) | hospital |
| `GET /devices/:id/vitals?from=&to=` | History (RLS applies, audit logged) | hospital, org, employee, admin |
| `GET /org/summary` | Aggregates (min group size 5) | org_admin |
| `GET /org/employees` | Org name, employees, usernames, consent, consented vitals | org_admin |
| `POST /org/employees` | Add employee + device + approved login | org_admin |
| `GET/POST /consents` | List / grant consent | org_admin, employee |
| `POST /consents/:id/revoke` | Revoke consent | org_admin, employee |
| `GET /audit/verify` | Recompute hash chain | admin |
| `GET /audit` | Latest audit rows | admin |
| `GET /metrics` | Ingest rate, alerts, latency, outbox | admin |
| `GET /hospitals` | Hospital list | hospital, org_admin, admin |

WebSocket: `ws://localhost:4000/ws?token=JWT`. Rooms: `hospital:<id>`,
`org:<id>`, `admin`. Events: `alert_new`, `alert_claimed`, `alert_escalated`,
`alert_transition`, `ai_update`, `vitals_update`.

## Project structure

```
db/          001_schema.sql ... 005_seed.sql, 006_signup.sql, 007_signup_review.sql
server/      index.js, auth.js, ingest routes, consumers/dbWriter.js,
             consumers/alertEngine.js, outboxRelay.js, ws.js, ai.js, router.js
simulator/   sim.js, faults.js, scenarios.js
client/      Vite React app (Landing, HospitalView, OrgView, ConsentView, EmployeeView,
             AdminView + ApprovalsView, SimulationView)
loadtest/    run.js, explain.sql, results.md
docs/        complete-guide.md (viva guide), report.md, how-to-run.md,
             demos.sql, er-diagram.md, er-diagram.png, replication-and-sharding.md,
             video-script.md, video-assets/ (real app screenshots)
```

## Documentation

- [`docs/complete-guide.md`](docs/complete-guide.md): full guide with viva
  answers, every table and query, how to run the project, and how to show
  tables in pgAdmin 4. Word copy:
  [`docs/nabzgah_Complete_Guide.docx`](docs/nabzgah_Complete_Guide.docx).
- [`docs/how-to-run.md`](docs/how-to-run.md): step-by-step demo guide.
- [`docs/report.md`](docs/report.md): report draft.
- [`docs/er-diagram.md`](docs/er-diagram.md): ER diagram source.
- [`docs/video-script.md`](docs/video-script.md): video demo script that uses
  the screenshots in `docs/video-assets/`.

## Configuration

All settings live in `.env` (see `.env.example`):

- `EVENT_LOG=kafka` (default, Redpanda) or `redis` (Redis Streams fallback).
  The server automatically falls back to Redis Streams if Kafka is unreachable
  (`REDIS_FALLBACK=1`).
- `GEMINI_API_KEY`: optional. Gemini is used first, then xAI, then Groq.
  Without a key, or on error, the template summary is used.
- `ESCALATE_AFTER_S` (default 120), `BREAK_GLASS_MIN` (default 60).
- Simulator faults: `FAULT_DUPLICATE`, `FAULT_GARBAGE`, `FAULT_LATE`,
  `FAULT_OUT_OF_ORDER`, `FAULT_CLOCK_DRIFT`.

## Security notes

- The application connects as `app_user` (non-superuser) so Row-Level Security
  applies. Never point `DATABASE_URL` at `postgres` for the app.
- Access to personal vitals (hospital and org) is written to the audit log.
- Hashing and encryption are done inside PostgreSQL: passwords use pgcrypto
  `crypt()`/bcrypt, the audit chain uses `digest('sha256')` in a trigger, and
  employee names use `pgp_sym_encrypt`. Decryption stays in the database:
  `reveal_employee_name(id)` checks the role and consent and writes an audit
  row. The demo encryption key is a literal in SQL; production would use a
  secret manager or KMS.
- Signup creates only a pending `users` row (`signup_meta` holds the requested
  hospital or organization details). A platform admin must approve it before
  login. Approval creates the hospital or organization row. Usernames are
  globally unique, case-insensitively (`uq_users_username_lower`).
  Organization admins can add employees for their own organization only.
- Reading quality is enforced by the `trg_vitals_quality` trigger (HR = 0,
  SpO2 outside 50-100, temp outside 30-43 gives `quality = 'invalid'`).
- Alerts are simulated notifications. AI output is an indication, not a
  medical diagnosis.

Measured load test, outage, RLS, write-skew and EXPLAIN results are in
[`loadtest/results.md`](loadtest/results.md) and
[`docs/report.md`](docs/report.md).
