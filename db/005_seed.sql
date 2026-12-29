SELECT set_config('app.role', 'service', false);
SELECT set_config('app.user', 'seed', false);

INSERT INTO organizations (name, address) VALUES
  ('Northwind Manufacturing', 'I-9 Industrial Area, Islamabad'),
  ('Helios Logistics', 'Saddar, Rawalpindi'),
  ('Vertex Software', 'Blue Area, Jinnah Avenue, Islamabad');

INSERT INTO hospitals (name, location, capacity, in_use) VALUES
  ('PIMS Hospital, Islamabad',       ST_SetSRID(ST_MakePoint(73.0455, 33.6938), 4326)::geography, 20, 0),
  ('Polyclinic Hospital, Islamabad', ST_SetSRID(ST_MakePoint(73.0653, 33.7008), 4326)::geography, 15, 0),
  ('Benazir Bhutto Hospital, Rawalpindi', ST_SetSRID(ST_MakePoint(73.0660, 33.5831), 4326)::geography, 10, 0),
  ('Holy Family Hospital, Rawalpindi',    ST_SetSRID(ST_MakePoint(73.0630, 33.5936), 4326)::geography, 12, 0),
  ('DHQ Hospital, Rawalpindi',       ST_SetSRID(ST_MakePoint(73.0524, 33.5905), 4326)::geography, 8, 0);

INSERT INTO employees (org_id, full_name_enc, birth_year)
SELECT
  1 + ((i - 1) % 3),
  pgp_sym_encrypt('Employee ' || i, 'pulsegrid-demo-key'),
  1955 + (i % 40)
FROM generate_series(1, 100) AS i;

INSERT INTO devices (employee_id, org_id, active, last_location)
SELECT
  e.id,
  e.org_id,
  true,
  ST_SetSRID(ST_MakePoint(
    72.98 + random() * 0.14,
    33.52 + random() * 0.20), 4326)::geography
FROM employees e
ORDER BY e.id;

INSERT INTO consents (employee_id, org_id, scope, valid_from, valid_until)
SELECT e.id, e.org_id, 'individual', now() - interval '1 day', now() + interval '90 days'
FROM employees e WHERE e.id <= 12
ORDER BY e.id;

INSERT INTO consents (employee_id, org_id, scope, valid_from, valid_until, revoked_at)
SELECT e.id, e.org_id, 'individual', now() - interval '30 days', now() + interval '90 days', now() - interval '1 day'
FROM employees e WHERE e.id IN (13, 14)
ORDER BY e.id;

INSERT INTO vitals (device_id, ts, ingested_at, hr, spo2, temp, steps, quality)
SELECT
  d.id,
  now() - (random() * 90) * interval '1 second',
  now(),
  (62 + random() * 18)::int,
  (96 + random() * 3)::int,
  (36.3 + random() * 0.5)::real,
  (random() * 20)::int,
  'ok'
FROM devices d
ORDER BY d.id;

INSERT INTO users (username, password_hash, role, org_id, hospital_id, employee_id) VALUES
  ('admin', crypt('admin123', gen_salt('bf', 8)), 'platform_admin', NULL, NULL, NULL),
  ('orgadmin1', crypt('org123', gen_salt('bf', 8)), 'org_admin', 1, NULL, NULL),
  ('orgadmin2', crypt('org123', gen_salt('bf', 8)), 'org_admin', 2, NULL, NULL),
  ('orgadmin3', crypt('org123', gen_salt('bf', 8)), 'org_admin', 3, NULL, NULL),
  ('hosp1', crypt('hosp123', gen_salt('bf', 8)), 'hospital', NULL, 1, NULL),
  ('hosp2', crypt('hosp123', gen_salt('bf', 8)), 'hospital', NULL, 2, NULL),
  ('hosp3', crypt('hosp123', gen_salt('bf', 8)), 'hospital', NULL, 3, NULL),
  ('hosp4', crypt('hosp123', gen_salt('bf', 8)), 'hospital', NULL, 4, NULL),
  ('hosp5', crypt('hosp123', gen_salt('bf', 8)), 'hospital', NULL, 5, NULL),
  ('emp1', crypt('emp123', gen_salt('bf', 8)), 'employee', 1, NULL, 1),
  ('emp2', crypt('emp123', gen_salt('bf', 8)), 'employee', 2, NULL, 2),
  ('emp3', crypt('emp123', gen_salt('bf', 8)), 'employee', 3, NULL, 3);

SELECT set_config('app.role', '', false);
