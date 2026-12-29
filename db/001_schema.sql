CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE organizations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT
);

CREATE TABLE hospitals (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  capacity INT NOT NULL CHECK (capacity > 0),
  in_use INT NOT NULL DEFAULT 0,
  CHECK (in_use BETWEEN 0 AND capacity)
);
CREATE INDEX idx_hospitals_loc ON hospitals USING GIST (location);

CREATE TABLE employees (
  id SERIAL PRIMARY KEY,
  org_id INT NOT NULL REFERENCES organizations(id),
  patient_token UUID NOT NULL DEFAULT gen_random_uuid(),
  full_name_enc BYTEA,
  birth_year INT
);
CREATE INDEX idx_employees_org ON employees (org_id);

CREATE TABLE devices (
  id SERIAL PRIMARY KEY,
  employee_id INT NOT NULL REFERENCES employees(id),
  org_id INT NOT NULL REFERENCES organizations(id),
  active BOOLEAN NOT NULL DEFAULT true,
  last_location GEOGRAPHY(Point, 4326)
);
CREATE INDEX idx_devices_org ON devices (org_id);
CREATE INDEX idx_devices_employee ON devices (employee_id);
CREATE INDEX idx_devices_loc ON devices USING GIST (last_location);

CREATE TABLE consents (
  id SERIAL PRIMARY KEY,
  employee_id INT NOT NULL REFERENCES employees(id),
  org_id INT NOT NULL REFERENCES organizations(id),
  scope TEXT NOT NULL CHECK (scope IN ('aggregate', 'individual')),
  valid_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_until TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX idx_consents_employee ON consents (employee_id);
CREATE INDEX idx_consents_org ON consents (org_id);

CREATE TABLE vitals (
  device_id INT NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  hr SMALLINT,
  spo2 SMALLINT,
  temp REAL,
  steps INT,
  quality TEXT NOT NULL DEFAULT 'ok' CHECK (quality IN ('ok', 'suspect', 'invalid')),
  PRIMARY KEY (device_id, ts)
) PARTITION BY RANGE (ts);

CREATE TABLE alerts (
  id BIGSERIAL PRIMARY KEY,
  device_id INT NOT NULL,
  condition TEXT NOT NULL,
  severity TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'acknowledged', 'escalated', 'claimed', 'dispatched', 'resolved', 'false_alarm')),
  hospital_id INT REFERENCES hospitals(id),
  ai_report JSONB,
  trigger_ts TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_active_alert ON alerts (device_id, condition)
  WHERE status IN ('open', 'escalated', 'acknowledged', 'claimed', 'dispatched');
CREATE INDEX idx_alerts_open ON alerts (created_at) WHERE status = 'open';
CREATE INDEX idx_alerts_ai ON alerts USING GIN (ai_report);
CREATE INDEX idx_alerts_device ON alerts (device_id);
CREATE INDEX idx_alerts_hospital ON alerts (hospital_id) WHERE hospital_id IS NOT NULL;

CREATE TABLE alert_events (
  id BIGSERIAL PRIMARY KEY,
  alert_id BIGINT NOT NULL REFERENCES alerts(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_alert_events_alert ON alert_events (alert_id);

CREATE TABLE alert_transitions (
  from_status TEXT,
  to_status TEXT,
  PRIMARY KEY (from_status, to_status)
);
INSERT INTO alert_transitions (from_status, to_status) VALUES
  ('open', 'acknowledged'),
  ('open', 'claimed'),
  ('open', 'escalated'),
  ('escalated', 'claimed'),
  ('acknowledged', 'claimed'),
  ('claimed', 'dispatched'),
  ('dispatched', 'resolved'),
  ('claimed', 'false_alarm'),
  ('claimed', 'resolved');

CREATE TABLE outbox (
  id BIGSERIAL PRIMARY KEY,
  event_type TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ
);
CREATE INDEX idx_outbox_pending ON outbox (id) WHERE published_at IS NULL;

CREATE TABLE break_glass_grants (
  id BIGSERIAL PRIMARY KEY,
  alert_id BIGINT NOT NULL REFERENCES alerts(id),
  hospital_id INT NOT NULL REFERENCES hospitals(id),
  device_id INT NOT NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_bgg_lookup ON break_glass_grants (hospital_id, device_id, expires_at);

CREATE TABLE baselines (
  device_id INT NOT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT now(),
  hr_mean REAL,
  hr_std REAL,
  spo2_mean REAL,
  spo2_std REAL,
  temp_mean REAL,
  samples INT,
  PRIMARY KEY (device_id, ts)
);

CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  prev_hash BYTEA,
  hash BYTEA
);

CREATE TABLE audit_head (
  only_row BOOLEAN PRIMARY KEY DEFAULT true CHECK (only_row),
  last_hash BYTEA
);
INSERT INTO audit_head DEFAULT VALUES;

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('platform_admin', 'org_admin', 'hospital', 'employee')),
  org_id INT REFERENCES organizations(id),
  hospital_id INT REFERENCES hospitals(id),
  employee_id INT REFERENCES employees(id)
);
