# nabzgah ER diagram

![nabzgah ER diagram](er-diagram.png)

Open `docs/er-diagram.png` for the viva. The Mermaid source below is the same
model. Render it in GitHub, VS Code, or https://mermaid.live, and export it
again if you change the schema.

**Line legend**

- **Solid line** = a foreign key that PostgreSQL enforces with a `REFERENCES`
  constraint.
- **Dotted line** = a logical link without a foreign key constraint. This is
  used for high-write or partitioned tables (`vitals`, `alerts`, `baselines`,
  `break_glass_grants`). The application keeps these links correct, and RLS
  checks them.
- `PK` = primary key. `FK` = foreign key. `UK` = unique key.
- `vitals` is partitioned by month on `ts`. Its primary key is
  `(device_id, ts)` on each partition.
- `mv_vitals_hourly` is a materialized view derived from `vitals`.
- `outbox` has no foreign key. It is an independent queue of events waiting
  for the relay.
- `audit_head` has one row. The audit trigger locks it `FOR UPDATE` so the
  hash chain cannot fork. `audit_log` stores the chain.

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ EMPLOYEES : "has"
    ORGANIZATIONS ||--o{ DEVICES : "owns"
    ORGANIZATIONS ||--o{ CONSENTS : "records"
    ORGANIZATIONS |o--o{ USERS : "org_admin_or_employee"
    HOSPITALS |o--o{ USERS : "operator"
    EMPLOYEES |o--o{ USERS : "employee_login"
    EMPLOYEES ||--o{ DEVICES : "assigned"
    EMPLOYEES ||--o{ CONSENTS : "grants"
    DEVICES ||..o{ VITALS : "sends_logical"
    DEVICES ||..o{ ALERTS : "raises_logical"
    DEVICES ||..o{ BASELINES : "learns_logical"
    DEVICES ||..o{ BREAK_GLASS_GRANTS : "unlocked_logical"
    HOSPITALS |o--o{ ALERTS : "assigned_to"
    HOSPITALS ||--o{ BREAK_GLASS_GRANTS : "receives"
    ALERTS ||--o{ ALERT_EVENTS : "logs"
    ALERTS ||--o{ BREAK_GLASS_GRANTS : "unlocks"
    ALERT_TRANSITIONS ||..o{ ALERTS : "guards_moves"
    VITALS ||..o{ MV_VITALS_HOURLY : "aggregated_into"
    AUDIT_HEAD ||..o{ AUDIT_LOG : "tracks_head"

    ORGANIZATIONS {
        int id PK
        text name
        text address
    }
    HOSPITALS {
        int id PK
        text name
        geography location
        int capacity
        int in_use
    }
    EMPLOYEES {
        int id PK
        int org_id FK
        uuid patient_token
        bytea full_name_enc
        int birth_year
    }
    DEVICES {
        int id PK
        int employee_id FK
        int org_id FK
        bool active
        geography last_location
    }
    CONSENTS {
        int id PK
        int employee_id FK
        int org_id FK
        text scope
        timestamptz valid_from
        timestamptz valid_until
        timestamptz revoked_at
    }
    VITALS {
        int device_id PK
        timestamptz ts PK
        timestamptz ingested_at
        smallint hr
        smallint spo2
        real temp
        int steps
        text quality
    }
    ALERTS {
        bigint id PK
        int device_id
        text condition
        text severity
        text status
        int hospital_id FK
        jsonb ai_report
        timestamptz trigger_ts
        timestamptz created_at
        timestamptz claimed_at
    }
    ALERT_EVENTS {
        bigint id PK
        bigint alert_id FK
        text from_status
        text to_status
        text actor
        timestamptz at
    }
    ALERT_TRANSITIONS {
        text from_status PK
        text to_status PK
    }
    OUTBOX {
        bigint id PK
        text event_type
        jsonb payload
        timestamptz created_at
        timestamptz published_at
    }
    AUDIT_LOG {
        bigint id PK
        timestamptz at
        text actor
        text action
        text target
        bytea prev_hash
        bytea hash
    }
    AUDIT_HEAD {
        bool only_row PK
        bytea last_hash
    }
    BREAK_GLASS_GRANTS {
        bigint id PK
        bigint alert_id FK
        int hospital_id FK
        int device_id
        timestamptz granted_at
        timestamptz expires_at
    }
    BASELINES {
        int device_id PK
        timestamptz ts PK
        real hr_mean
        real hr_std
        real spo2_mean
        real spo2_std
        real temp_mean
        int samples
    }
    USERS {
        int id PK
        text username UK
        text password_hash
        text role
        text status
        int org_id FK
        int hospital_id FK
        int employee_id FK
        jsonb signup_meta
        timestamptz created_at
    }
    MV_VITALS_HOURLY {
        timestamptz hour PK
        int device_id PK
        bigint readings
        numeric avg_hr
        numeric avg_spo2
        numeric avg_temp
        int max_steps
    }
```
