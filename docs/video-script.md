# nabzgah — Video Demo Script (for Claude)

This file tells Claude how to make a short demo video for the nabzgah project.
It has the full narration, the scene list, the timing, and the exact image
files to use. All images are real screenshots from the running project.
Do not make new screens or fake data. Use only the files in `docs/video-assets/`
and `docs/er-diagram.png`.

## Brief for Claude

- **Goal:** a viva demo video that shows what nabzgah does and why the database
  work matters.
- **Length:** about 4 minutes 30 seconds (270 s). Target range: 4:15 to 4:45.
- **Format:** 1920x1080, 30 fps, MP4 (H.264, AAC audio). Also keep the project
  files so I can re-render at a different length.
- **Look:** clean and calm. Dark navy background like the landing page
  (`#070B1A` to `#101A3A`). Accent colors: blue `#6C8CFF`, green `#4ADE80`,
  amber `#FBBF24`, red `#F87171`. White text. Font: Inter or a clean sans-serif.
- **Motion:** slow Ken Burns zoom (1.00 to 1.06) on each screenshot, 8 to 14 px
  slide-in for captions, quick 0.3 s cross-dissolve between scenes. No fast
  spins, no zoom-bounce, no flashy transitions.
- **Text:** show a small label at the top-left of each scene (for example
  "1 · Landing page") and a lower-third caption for the key point. Keep on-screen
  text short. The voiceover says the details.
- **Voice:** clear, friendly, medium pace (about 140 words per minute). Use a
  natural text-to-speech voice, or a human voice if available.
- **Sound:** soft background music at low volume (about -22 dB under the voice).
  A calm, light electronic pad. Add a soft click at each new scene.
- **Screenshots:** they are 2680 px wide (2x scale on a 1920-wide viewport).
  Place them inside a 16:9 frame. Never stretch them. For tall screenshots
  (full page), either crop the top part or do a slow vertical pan down.
- **Safety text:** end with the line "Alerts only. Not a medical diagnosis."
- **Do not:** add stock footage of doctors, fake patients, or numbers that are
  not in the screenshots.

## Image files

All paths are from the project root.

| File | What it shows | Size |
|---|---|---|
| `docs/video-assets/01-landing.png` | Landing page hero | 1787x1005 |
| `docs/video-assets/02-login.png` | Login page with demo accounts | 1787x1005 |
| `docs/video-assets/03-hospital-alerts.png` | Hospital triage desk, alert feed | 2680x1508 |
| `docs/video-assets/04-alert-detail.png` | Alert #3 with AI summary, before claim | 2680x1508 |
| `docs/video-assets/05-claimed-vitals.png` | Claimed alert with vitals chart and map | 2680x1537 |
| `docs/video-assets/06-dispatched.png` | Alert after Dispatch | 2680x1508 |
| `docs/video-assets/07-resolved.png` | Alert after Resolve | 2680x1508 |
| `docs/video-assets/08-admin-simulation.png` | Platform admin: Simulation lab | 2680x1943 |
| `docs/video-assets/09-admin-approvals.png` | Platform admin: Signup approvals | 2680x1508 |
| `docs/video-assets/10-admin-metrics.png` | Platform admin: Metrics and audit chain | 2680x2166 |
| `docs/video-assets/11-org-overview.png` | Organization overview (team groups) | 2680x1508 |
| `docs/video-assets/12-org-employees.png` | Employees, consent, add employee form | 2680x3125 (tall) |
| `docs/video-assets/13-employee-consent.png` | Employee consent and privacy page | 2680x1508 |
| `docs/video-assets/14-signup.png` | Signup form, Hospital selected | 2680x1508 |
| `docs/video-assets/15-signup-org.png` | Signup form, Organization selected | 2680x1508 |
| `docs/er-diagram.png` | ER diagram of the database | 2600x1860 |

Notes for cropping:

- `08-admin-simulation.png` and `10-admin-metrics.png` are taller than 16:9.
  Show the top 16:9 part first, then pan down slowly to show the rest.
- `12-org-employees.png` is very tall. Show the top part (header plus first six
  rows), then pan down to the "Add an employee" form at the bottom.
- `01`, `02`, `14`, `15` are 16:9 already.

## Scene list and voiceover

Each scene block has: time, image, what the editor does, caption text, and
voiceover. Start times are exact for a 160 s video.

---

### Scene 1 — Opening (0:00 to 0:14)

- **Image:** `docs/video-assets/01-landing.png` (slow zoom in from 1.00 to 1.05)
- **Title overlay (center, fades in at 0:01):**
  "nabzgah"
  "Remote patient monitoring"
- **Voiceover (0:00 to 0:14):**
  "This is nabzgah, a remote patient monitoring platform. One hundred virtual
  watches send health readings every second. The database decides what to store,
  who can see it, and when to raise an alert."

---

### Scene 2 — The database is the core (0:14 to 0:36)

- **Image:** `docs/er-diagram.png` on the dark background. Fit to about 85% of
  the frame width. Add a slow pan from the `users` and `organizations` boxes
  toward the `vitals` and `alerts` boxes.
- **Caption (lower third):** "15 tables + 1 materialized view. Constraints,
  triggers, RLS, and an audit chain do the work."
- **Voiceover (0:14 to 0:36):**
  "The database is the core of the project. Fifteen tables and one materialized
  view run on PostgreSQL 16 with PostGIS. Foreign keys and check constraints
  block bad data. Triggers enforce legal alert states. Row Level Security
  filters rows per role. And a hash chain in the audit log shows if anyone
  changed history."

---

### Scene 3 — Data flow and login (0:36 to 1:03)

- **Image:** Start on `docs/video-assets/01-landing.png`, then cross-dissolve to
  `docs/video-assets/02-login.png` at 0:48.
- **Caption (lower third, 0:38):** "Watch -> Redpanda -> two consumers ->
  PostgreSQL -> alert rules -> WebSocket"
- **Voiceover (0:36 to 1:03):**
  "This is how data moves. A watch batch goes to the server and into Redpanda,
  an event log that keeps the data safe if the database is down. A writer
  stores each reading once, skips duplicates, and splits readings into monthly
  partitions. An alert consumer checks the rules, and the browser gets updates
  over a WebSocket. Here is the login page with the demo accounts."

---

### Scene 4 — Hospital triage desk (1:03 to 1:24)

- **Image:** `docs/video-assets/03-hospital-alerts.png`, slow zoom.
- **Caption (lower third):** "Hospital staff see alerts for their own hospital"
- **Voiceover (1:03 to 1:24):**
  "We log in as hospital one. This is the triage desk. The feed lists active
  alerts for this hospital only. Row Level Security hides alerts that belong to
  other hospitals. Each alert shows the condition, the severity, and the
  distance to the patient. Before claiming, the location is the only hint."

---

### Scene 5 — Alert with AI summary (1:24 to 1:45)

- **Image:** `docs/video-assets/04-alert-detail.png`, slow zoom toward the AI
  summary card.
- **Caption (lower third):** "Every alert has a short AI summary"
- **Voiceover (1:24 to 1:45):**
  "We open alert number three, tachycardia for device sixty-three. The AI
  summary lists possible conditions and a recommended next step, with a clear
  note that this is not a diagnosis. The vitals and the location are still
  locked. The panel says they unlock only after the hospital claims the alert."

---

### Scene 6 — Claim, vitals, and map (1:45 to 2:12)

- **Image:** `docs/video-assets/05-claimed-vitals.png`, slow pan from the alert
  header down to the chart and the map.
- **Caption (lower third):** "Claim opens a 60-minute break-glass grant and
  writes to the audit log"
- **Voiceover (1:45 to 2:12):**
  "We claim the alert. The status changes to claimed. The database adds a
  break-glass grant for sixty minutes and writes a row to the audit log. Now
  the vitals chart and the map appear. The chart plots heart rate and oxygen
  for the last ten minutes. The heart rate jumps above one hundred fifty beats
  per minute, and the map shows the device location."

---

### Scene 7 — Dispatch and resolve (2:12 to 2:27)

- **Image:** `docs/video-assets/05-claimed-vitals.png`, then cut to
  `docs/video-assets/06-dispatched.png` at 2:17, then cut to
  `docs/video-assets/07-resolved.png` at 2:22.
- **Caption (lower third):** "Legal moves only: a trigger blocks any other
  transition"
- **Voiceover (2:12 to 2:27):**
  "We dispatch the alert, then resolve it. A database trigger allows only legal
  state moves. A direct jump from open to resolved is rejected. Every change
  goes to alert events and to the audit log."

---

### Scene 8 — Platform admin, simulation lab (2:27 to 2:48)

- **Image:** `docs/video-assets/08-admin-simulation.png`, top part first, slow
  pan down.
- **Caption (lower third):** "Scenario lab: 100 watches, 1 Hz, 5 fault types"
- **Voiceover (2:27 to 2:48):**
  "Now we log in as the platform admin. The simulation lab runs one hundred
  virtual watches. The admin triggers scenarios such as tachycardia, hypoxia,
  fever, and fall. The status cards show readings sent, batches accepted in
  Redpanda, failed batches, and offline devices. The right side lists alerts
  with the AI source."

---

### Scene 9 — Platform admin, approvals and audit chain (2:48 to 3:15)

- **Image:** `docs/video-assets/09-admin-approvals.png` for 9 s, then
  `docs/video-assets/10-admin-metrics.png` for 18 s. On the metrics image, pan
  from the metric cards down to the audit table.
- **Caption (lower third, 2:50):** "New hospital and organization signups wait
  for platform admin approval"
- **Caption (lower third, 3:00):** "Audit log hash chain · chain valid"
- **Voiceover (2:48 to 3:15):**
  "This is the signup approvals page. Only hospitals and organizations can sign
  up, and the platform admin must approve the account before the first login.
  The metrics page shows the live ingest rate, invalid rows rejected by quality
  checks, open alerts, and outbox health. At the bottom is the audit log hash
  chain. The verifier checks every row, and here the chain is valid."

---

### Scene 10 — Organization view (3:15 to 3:41)

- **Image:** `docs/video-assets/11-org-overview.png` for 13 s, then
  `docs/video-assets/12-org-employees.png` for 13 s. On the tall image, show the
  top rows first, then pan down to the "Add an employee" form.
- **Caption (lower third, 3:17):** "Organization admins see group numbers only"
- **Caption (lower third, 3:30):** "Add employee · unique username per account"
- **Voiceover (3:15 to 3:41):**
  "An organization admin sees group numbers, not individual people. The
  database hides any group smaller than five. On the employees page, each
  employee has a device and a consent status. Individual vitals show only for
  employees with active consent. At the bottom, the admin can add an employee
  with a username and password. A unique index stops two accounts from sharing
  a username."

---

### Scene 11 — Employee consent (3:41 to 3:58)

- **Image:** `docs/video-assets/13-employee-consent.png`, slow zoom.
- **Caption (lower third):** "Consent is stored in the database and enforced
  by RLS"
- **Voiceover (3:41 to 3:58):**
  "An employee sees only their own consent page. They can grant individual
  consent for ninety days, or revoke it at any time. Revoking hides their
  vitals at once. The policy is enforced in PostgreSQL, so a direct query
  cannot bypass it."

---

### Scene 12 — Signup flow (3:58 to 4:16)

- **Image:** `docs/video-assets/14-signup.png` for 9 s, cross-dissolve to
  `docs/video-assets/15-signup-org.png` for 9 s.
- **Caption (lower third):** "Hospital or organization signup -> approval ->
  first login"
- **Voiceover (3:58 to 4:16):**
  "Signup has two choices: hospital or organization. A hospital gives a name,
  bed capacity, and map position. An organization gives a name and an address.
  In both cases the account starts as pending. It cannot log in until the
  platform admin approves it."

---

### Scene 13 — Closing (4:16 to 4:29)

- **Image:** `docs/er-diagram.png` again, or a dark end card with the nabzgah
  logo text. Show the ER diagram fading to 40% and text on top.
- **Text on screen:**
  "nabzgah"
  "PostgreSQL 16 + PostGIS · Redpanda · Redis · Node · React"
  "Alerts only. Not a medical diagnosis."
- **Voiceover (4:16 to 4:29):**
  "To sum up: nabzgah keeps every reading in PostgreSQL, protects privacy with
  Row Level Security and consent, keeps a tamper-evident audit chain, and turns
  raw readings into timely alerts. Thank you."

---

## Total voiceover word count and timing

The voiceover is 644 words. At 150 words per minute, plus about 1 second of
pause per scene, the video takes about 4 minutes 29 seconds. The scene times
above already match this.

If the voice reads faster or slower than planned, keep the image cuts close to
the voiceover by moving each cut a little. Do not change the order of scenes.

## Captions file (optional)

If you add subtitles, use these short lines:

1. 0:00 nabzgah: remote patient monitoring for wearable health data.
2. 0:14 PostgreSQL 16 + PostGIS is the core: constraints, triggers, RLS, audit chain.
3. 0:36 Watch to Redpanda to consumers to PostgreSQL to alerts to WebSocket.
4. 1:03 Hospital staff see only their hospital's alerts, enforced by RLS.
5. 1:24 Each alert has a short AI summary, marked as not a diagnosis.
6. 1:45 Claiming opens a 60-minute break-glass grant and logs it.
7. 2:12 Dispatch and resolve; triggers block illegal state moves.
8. 2:27 Simulation lab: 100 watches, 1 Hz, 5 fault types.
9. 2:48 Approvals page: signups wait for platform admin approval.
10. 3:00 Metrics page: live ingest rate and a valid audit hash chain.
11. 3:15 Organization admins see groups only; groups under 5 are hidden.
12. 3:41 Employees control consent; RLS enforces it in the database.
13. 3:58 Only hospitals and organizations can sign up.
14. 4:16 Thank you. Alerts only. Not a medical diagnosis.

## Facts to keep correct

- 100 virtual watches, one batch per second per watch.
- PostgreSQL 16 with PostGIS 3.4, Redpanda event log, Redis Streams fallback.
- 15 tables plus the `mv_vitals_hourly` materialized view.
- RLS hides groups smaller than 5 in organization queries.
- Break-glass grant lasts 60 minutes.
- Consent lasts 90 days.
- Password minimum is 6 characters.
- Usernames are unique across the whole system.
- The AI summary is an indication only, not a diagnosis.
- Alert legal flow: open -> claimed -> dispatched -> resolved; open -> false alarm;
  claimed -> false alarm. Open to resolved is not allowed.
