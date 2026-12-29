# nabzgah — How to Run, Check, and Demo (A to Z)

This guide shows how to start nabzgah, test every feature by hand, and show the simulation to your instructor.

For the full explanation of every table, query, file, and database concept, and for how to view the database on your own machine, read `docs/complete-guide.md`.

## 1. What the project does

- A simulator acts as 100 smartwatches. It sends heart rate (HR), oxygen (SpO2), temperature, and steps.
- The server writes the readings to an event log (Redpanda). Redis Streams is the fallback.
- A consumer stores the readings in PostgreSQL. Duplicate readings are ignored.
- The alert engine checks the rules: tachycardia, hypoxia, fever, and fall.
- A rule that fires creates an alert for the nearest hospital with free capacity.
- An AI summary is made for each alert. Gemini is the first choice. Template text is the fallback.
- The database enforces privacy: row-level security, consent, break-glass access, and a hash-chained audit log.
- The browser shows live dashboards for hospitals, organizations, employees, and the platform admin.

## 2. What you need

- Docker Desktop, running.
- Git Bash (Windows) or any terminal.
- Node 20 only for the load test.

## 3. Start the project

```bash
cd /d/proj/adb-project
docker compose up --build -d
```

The first start takes 1 to 3 minutes. The SQL files in `db/*.sql` run only on the first start.

Check that the services are up:

```bash
docker compose ps
curl http://localhost:4000/health
```

Expected output: `{"ok":true}`.

Open the app: **http://localhost:5173**

Services and ports:

| Service | Port | Purpose |
|---|---|---|
| Client (Vite) | 5173 | Browser UI |
| Server (API + WebSocket) | 4000 | REST API, WebSocket |
| Simulator control | 4001 | Simulator status and scenarios |
| PostgreSQL 16 + PostGIS | 5432 | Main database |
| Redis | 6379 | Fallback event log |
| Redpanda | 9092 | Event log (Kafka API) |

## 4. Login accounts

| Role | Username | Password | What you see |
|---|---|---|---|
| Hospital operator | `hosp1` ... `hosp5` | `hosp123` | Alert feed, claim, vitals chart, map, AI summary |
| Organization admin | `orgadmin1` ... `orgadmin3` | `org123` | Aggregates, consent, consented vitals |
| Employee | `emp1` ... `emp3` | `emp123` | Own consent screen |
| Platform admin | `admin` | `admin123` | Simulation screen, signup approvals, metrics, audit chain |

## 5. The Simulation screen (for your instructor)

Log in as `admin`. The dark admin dashboard opens on the **Simulation** screen. The left rail switches between **Simulation** and **Metrics**. This screen is built to show the whole pipeline in one place.

### 5.1 Simulator status (top panel)

Shows live values from the simulator:

- Virtual watches: number of simulated smartwatches (100 by default).
- Send rate: readings per second per watch.
- Readings sent and batches sent: total since the simulator started.
- Batches accepted and batches failed: HTTP results from the server.
- Offline devices: watches that are in a late-data fault period.
- Active scenarios: scenarios that are running now.

The panel refreshes every 2 seconds. Click **Refresh now** at any time.

### 5.2 Test a scenario manually (second panel)

1. Choose a watch device. Use **Auto** to let the simulator pick a resting device. This is the fastest way to see an alert. Or pick a fixed device from 1 to 100.
2. Click a scenario button. The buttons are in two groups:

   **Normal and non-alert cases (no alert expected):**
   - **Normal rest** — normal HR, SpO2, and temperature; no movement. No alert.
   - **Normal walk** — HR rises about 25 bpm and steps increase. No alert.
   - **Sleep** — HR a little below baseline; no movement. No alert.
   - **Exercise (running)** — HR 150 while running. Must NOT create an alert.
   - **Sensor garbage** — HR or SpO2 becomes 0. The row is stored as `invalid`. No alert.

   **Health issues (alert expected):**
   - **Tachycardia** — HR 150-175 at rest. Expect a warning alert.
   - **Hypoxia** — SpO2 falls from 97 to 86 over 60 seconds. Expect a critical alert.
   - **Fever** — temperature climbs to 39.5 C. Expect a warning alert.
   - **Fall** — walking for 10 seconds, then steps stop and HR spikes. Expect a critical alert.
   - **Critical: HR + SpO2** — tachycardia and hypoxia at the same time. Expect a critical alert.
3. The screen shows a message like: `HR 150-175 at rest (sustained tachycardia) started on device 12 for 150 s`.
4. The device is watched automatically after the trigger.
5. Running scenarios appear as buttons. Click one to watch that device.

Important notes:

- The alert engine needs time to see a sustained condition: tachycardia 20 s, hypoxia 15 s, fever 60 s, fall 20 s.
- A walking device can take up to about 90 seconds for tachycardia. The system waits for 60 seconds of low steps, then the sustained window.
- Use a device that has no open alert for the same condition. The database blocks duplicate active alerts for the same device and condition.
- Watch the active scenario button. A resting device with no open alert usually fires in about 20 seconds.

### 5.3 Live watch monitor (left panel)

Shows the selected device as stored in PostgreSQL:

- Current HR, SpO2, temperature, and steps.
- The time of the latest stored reading and its quality (`ok` or `invalid`).
- A chart of HR and SpO2 for the last 5 minutes.

You can type a device id and click **Watch** to monitor any device. The panel refreshes every 2 seconds.

If the chart is flat or empty, check the simulator status panel. `Batches failed` should stay at 0. Also check that the device id exists.

### 5.4 Alerts and AI summaries (right panel)

Shows the latest 50 alerts, newest first. Each card shows:

- Condition and device id.
- Status badge and severity color.
- Hospital, creation time, and AI source.

Click a card to open the detail box. It shows:

- Possible conditions.
- Recommended action.
- Confidence note.
- Source: `gemini`, `xai`, `groq`, or `template`.
- The disclaimer: "AI-assisted risk indication, not a diagnosis."

The AI summary appears a few seconds after the alert. If the box says "Waiting for the AI summary...", wait 2 to 5 seconds. If it stays empty, check the server log.

Use the checkbox **Only device X** to filter alerts for the watched device. This is useful when you test one scenario and want to see only related alerts.

### 5.5 Full manual test for one scenario

1. Log in as `admin`. Stay on the **Simulation** screen.
2. Wait 5 seconds. Check that **Virtual watches** is 100 and **Batches accepted** grows.
3. Choose **Auto** for the watch device.
4. Click **Tachycardia**.
5. Read the message. Note the device id. The live monitor starts for that device.
6. Wait 20 to 90 seconds. The HR on the monitor rises to about 150-175. Steps stay low.
7. An alert appears in **Alerts and AI summaries**. Click it.
8. Wait 2 to 5 seconds. The AI summary appears. Source should be `gemini`.
9. Open a second browser tab or window. Log in as `hosp1` (or the hospital named on the alert).
10. The same alert appears in the hospital alert feed. Click it. The AI summary is shown there too.
11. Claim the alert. The vitals chart and map appear.
12. Click **Dispatch**, then **Resolve**. The alert closes. The hospital capacity counter goes back down.

To test a normal case:

1. On the Simulation tab, choose **Auto** and click **Normal rest**.
2. Wait 30 seconds. Do not click other scenarios.
3. The monitor shows normal HR, SpO2, and temperature. Steps do not change.
4. No new alert should appear for that device. Filter with **Only device X** to check.
5. Repeat with **Normal walk** and **Sleep**. Both must not create an alert.

To test `benign_exercise`:

1. On the Simulation tab, choose **Auto** and click **Exercise (running)**.
2. Wait 30 seconds. Do not click other scenarios.
3. No new tachycardia alert should appear for that device. The HR rises to 150, and steps rise quickly. The alert engine sees running activity, so it does not fire.
4. Compare this with the tachycardia test.

To test `garbage`:

1. Choose **Auto** and click **Sensor garbage**.
2. Wait 10 seconds and watch the monitor. HR or SpO2 shows 0, and `quality` shows `invalid` in the latest reading line.
3. No alert should appear. The alert engine skips invalid readings.

To test hypoxia, fever, fall, and combined critical, repeat the same steps with the matching button. Delete or filter old alerts by device so the new result is easy to see. For the combined critical case, use a free device or Auto, because one active critical alert blocks a second critical alert for the same device.

## 6. Where the simulator is

| File | What it does |
|---|---|
| `simulator/sim.js` | Starts 100 virtual watches. Sends one batch per watch per second to `POST /vitals`. Runs the control server on port 4001. |
| `simulator/scenarios.js` | Normal watch behavior and the 5 scenarios. |
| `simulator/faults.js` | Faults: duplicates, garbage values, late batches, out-of-order batches, clock drift. |

Check the simulator from a terminal:

```bash
curl http://localhost:4001/state
```

Trigger a scenario from the API:

```bash
TOKEN=$(curl -s -X POST http://localhost:4000/auth/login \
  -H 'content-type: application/json' \
  -d '{"username":"admin","password":"admin123"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).token')

curl -X POST http://localhost:4000/sim/scenario \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"tachycardia","device_id":5}'
```

Leave out `device_id` to let the simulator pick a resting device.

Run the simulator outside Docker (optional):

```bash
cd simulator
npm install
node sim.js
node sim.js --scenario tachycardia --device 5
```

## 7. How AI summaries work

1. The alert engine saves the alert and commits.
2. After commit, `runAiSummary()` reads the last 5 minutes of vitals and the employee birth year.
3. `server/ai.js` calls the AI provider with a JSON request.
4. Provider order in `server/config.js`:
   - Gemini, if `GEMINI_API_KEY` is set. Default model: `gemini-3.5-flash-lite`.
   - xAI (Grok), if `XAI_API_KEY` is set. The old xAI key has no credits and returns HTTP 403.
   - Groq, if `GROQ_API_KEY` is set.
   - Template, if no key exists or any call fails.
5. The result is saved in `alerts.ai_report` and sent to the browser as `ai_update`.

Check the AI key setup:

```bash
grep -E "^GEMINI_MODEL=|^GEMINI_API_KEY=" .env | sed 's/=.*/=.../'
docker compose logs server | grep "\[ai\]" | tail -5
```

- No `[ai]` line means the AI call worked.
- `[ai] gemini failed, using template` means the call failed and the template was used.

Get a new Gemini key from https://aistudio.google.com/apikey. Put it in `.env` as `GEMINI_API_KEY=...`, then run:

```bash
docker compose restart server
```

Check the latest AI summaries in the database:

```bash
docker compose exec db psql -U postgres -d pulsegrid -c \
"SELECT id, device_id, condition, ai_report->>'source' AS source, ai_report->>'recommended_action' AS action FROM alerts ORDER BY id DESC LIMIT 5;"
```

## 8. Test the hospital flow

1. Log in as `hosp1`.
2. Trigger `tachycardia` from the admin Simulation tab.
3. Open the alert. Read the AI summary.
4. Click **Claim alert**. The status becomes `claimed`.
5. The vitals chart and the map appear. The system also adds a break-glass grant and audit rows.
6. Click **Dispatch**, then **Resolve**.
7. Open a second tab as `hosp2`. Try to claim the same alert while it is already claimed. You get an error: "alert is not claimable".
8. Try an illegal move in SQL to see the trigger reject it (see section 11).

## 9. Test the organization and employee flow

1. Log in as `orgadmin1`. You see aggregate numbers only. Small groups with fewer than 5 devices return nothing.
2. Open "Employees and consent".
3. Grant individual consent for an employee. The employee's vitals appear.
4. Revoke the consent. The vitals disappear.
5. Log in as `emp1`. You see your own consent screen.

### 9.1 Test signup, approval, and add an employee

1. Log out. Click **Sign up** on the landing page.
2. Select Hospital or Organization. Fill the name, the short slug, and the first admin username and password (at least 6 characters). Send the form.
3. Try to log in with the new account. Login is blocked until a platform admin approves it.
4. Log in as `admin` (password `admin123`). Open **Signup approvals**. Approve the new account.
5. Log in with the new account. If it is an organization, open **Employees & consent** and add an employee with a username and password.
6. Try to add the same username again. The system rejects it. A username can be used only once in the whole system.

## 10. Test database outage and recovery

The event log holds readings while the database is stopped.

```bash
docker compose stop db
# wait 60 seconds
docker compose start db
```

Wait a few seconds, then check that data is not lost and not duplicated:

```bash
docker compose exec db psql -U postgres -d pulsegrid -c \
"SELECT count(*) FROM (SELECT device_id, ts FROM vitals GROUP BY 1,2 HAVING count(*) > 1) d;"
```

Expected result: 0.

During the outage, the Admin **Metrics and audit** tab shows the server is still up. The DB writer retries and commits offsets only after a successful write.

## 11. Test database features in SQL

Open a database shell:

```bash
docker compose exec db psql -U postgres -d pulsegrid
```

- Audit chain check:
  ```sql
  SELECT * FROM verify_audit_chain();
  ```
- Tamper test: open `docs/demos.sql`, Demo 5. Disable the guard trigger, change one row, enable the trigger, run `verify_audit_chain()` again. It must show `is_valid = false`. Restore the row afterwards.
- Illegal state move:
  ```sql
  UPDATE alerts SET status = 'resolved' WHERE id = <an open alert id>;
  ```
  The trigger rejects it with `illegal alert transition`.
- Write skew: open two shells and run Demo 1 from `docs/demos.sql`. Compare `REPEATABLE READ` with `SERIALIZABLE`.
- RLS: run Demo 3 from `docs/demos.sql` as `app_user`:
  ```bash
  docker compose exec db psql "postgresql://app_user:apppass@localhost:5432/pulsegrid"
  ```
  The org admin sees only its own organization. The hospital sees vitals only after a break-glass grant.
- Hourly materialized view:
  ```sql
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_vitals_hourly;
  SELECT * FROM mv_vitals_hourly ORDER BY hour DESC LIMIT 10;
  ```

## 12. Check metrics and the audit chain in the UI

In the admin **Metrics and audit** tab:

- Rows per second, total vitals rows, invalid rows.
- Open alerts and other alert counts.
- Alert latency: detection (trigger reading to alert row), delivery (alert row to event publish), and end-to-end. Values are average, p95, and p99 for the last 30 minutes.
- Outbox pending count.
- Audit chain: "Chain valid: N rows checked."
- Latest audit rows with a short hash.

## 13. Load test (optional)

```bash
node loadtest/run.js --rate 200 --duration 20 --devices 100
```

Options:

- `--rate` readings per second
- `--duration` seconds
- `--devices` number of devices
- `--scenario` scenario to start mid-run
- `--device` device for the scenario
- `--max-inflight` client concurrency cap (default 600)

Measured results are in `loadtest/results.md`. Explain plans are in `loadtest/explain.sql`.

## 14. Where the important code is

| Area | File |
|---|---|
| Database schema | `db/001_schema.sql` |
| Partitions, indexes, hourly view | `db/002_partitions.sql` |
| State machine, audit chain, quality trigger, login, org summary | `db/003_triggers.sql` |
| Row-level security and grants | `db/004_rls.sql` |
| Seed data | `db/005_seed.sql` |
| API routes | `server/routes/*.js` |
| Ingest and DB writer | `server/routes/ingest.js`, `server/consumers/dbWriter.js` |
| Alert rules and AI call | `server/consumers/alertEngine.js` |
| AI provider selection | `server/config.js`, `server/ai.js` |
| Outbox relay and WebSocket | `server/outboxRelay.js`, `server/ws.js` |
| Simulator | `simulator/sim.js`, `simulator/scenarios.js`, `simulator/faults.js` |
| Simulation screen | `client/src/components/SimulationView.jsx` |
| Hospital screen | `client/src/components/HospitalView.jsx` |
| Admin metrics and audit screen | `client/src/components/AdminView.jsx` |
| SQL demos | `docs/demos.sql` |

## 15. Stop, reset, and troubleshoot

Stop and keep data:

```bash
docker compose down
```

Stop and delete all data:

```bash
docker compose down -v
docker compose up --build -d
```

Common checks:

- Page does not open: run `docker compose ps`. The client container may still be running `npm install`.
- Alerts do not appear: read the simulator status panel. Check `Batches failed`. Check the admin metrics screen for open alerts. Check that the device has no open alert for the same condition.
- AI summary is `template`: check `GEMINI_API_KEY` in `.env`. Restart the server. Check the `[ai]` log lines.
- Simulator control unreachable: run `docker compose logs simulator`. Ensure port 4001 is free.
- Database has old data after a schema change: run `docker compose down -v` and start again.
- Port already in use: stop the other program on ports 5173, 4000, 4001, 5432, 6379, or 9092.

## 16. Short demo checklist for the instructor

1. Start the stack. Open the admin Simulation tab.
2. Show the simulator status: 100 watches sending about 100 readings per second.
3. Trigger Tachycardia on Auto. Show the live watch monitor. Point out HR 150-175 and low steps.
4. Show the new alert and the Gemini summary.
5. Show a normal case (Normal walk or Exercise). Point out that no alert appears.
5. Open the hospital tab. Show the same alert, claim it, show the vitals chart and map.
6. Trigger Benign exercise. Show that no alert appears.
7. Show the organization consent flow and the employee consent view.
8. Stop the database for 60 seconds, start it again, and show no duplicates.
9. Run `verify_audit_chain()` and show the chain is valid.
10. Open the admin Metrics and audit tab. Show latency values and audit rows.
