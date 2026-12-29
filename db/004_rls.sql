CREATE ROLE app_user LOGIN PASSWORD 'apppass' NOSUPERUSER NOCREATEDB NOCREATEROLE;

GRANT USAGE ON SCHEMA public TO app_user;

GRANT SELECT ON organizations TO app_user;
GRANT SELECT, UPDATE ON hospitals TO app_user;
GRANT SELECT, INSERT, UPDATE ON employees, devices, consents, alerts, alert_events TO app_user;
GRANT SELECT, INSERT, UPDATE ON break_glass_grants TO app_user;
GRANT SELECT, INSERT ON vitals TO app_user;
GRANT SELECT, INSERT, UPDATE ON outbox TO app_user;
GRANT SELECT, INSERT, UPDATE ON baselines TO app_user;
GRANT SELECT, INSERT ON audit_log TO app_user;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;

GRANT EXECUTE ON FUNCTION authenticate(TEXT, TEXT) TO app_user;
GRANT EXECUTE ON FUNCTION org_summary() TO app_user;
GRANT EXECUTE ON FUNCTION verify_audit_chain() TO app_user;
GRANT EXECUTE ON FUNCTION reveal_employee_name(INT) TO app_user;

ALTER TABLE hospitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE hospitals FORCE ROW LEVEL SECURITY;
CREATE POLICY hospitals_service ON hospitals FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');
CREATE POLICY hospitals_read ON hospitals FOR SELECT
  USING (current_setting('app.role', true) IN ('hospital', 'org_admin', 'platform_admin', 'employee'));
CREATE POLICY hospitals_update ON hospitals FOR UPDATE
  USING (current_setting('app.role', true) = 'service'
         OR (current_setting('app.role', true) = 'hospital'
             AND id = NULLIF(current_setting('app.hospital_id', true), '')::int))
  WITH CHECK (current_setting('app.role', true) IN ('service', 'hospital'));

ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees FORCE ROW LEVEL SECURITY;
CREATE POLICY employees_service ON employees FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');
CREATE POLICY employees_org ON employees FOR SELECT
  USING (current_setting('app.role', true) = 'org_admin'
         AND org_id = NULLIF(current_setting('app.org_id', true), '')::int);
CREATE POLICY employees_self ON employees FOR SELECT
  USING (current_setting('app.role', true) = 'employee'
         AND id = NULLIF(current_setting('app.employee_id', true), '')::int);
CREATE POLICY employees_admin ON employees FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');

ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices FORCE ROW LEVEL SECURITY;
CREATE POLICY devices_service ON devices FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');

CREATE POLICY devices_hospital ON devices FOR SELECT
  USING (current_setting('app.role', true) = 'hospital');
CREATE POLICY devices_org ON devices FOR SELECT
  USING (current_setting('app.role', true) = 'org_admin'
         AND org_id = NULLIF(current_setting('app.org_id', true), '')::int);
CREATE POLICY devices_self ON devices FOR SELECT
  USING (current_setting('app.role', true) = 'employee'
         AND employee_id = NULLIF(current_setting('app.employee_id', true), '')::int);
CREATE POLICY devices_admin ON devices FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');

ALTER TABLE consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE consents FORCE ROW LEVEL SECURITY;
CREATE POLICY consents_service ON consents FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');
CREATE POLICY consents_org ON consents FOR ALL
  USING (current_setting('app.role', true) = 'org_admin'
         AND org_id = NULLIF(current_setting('app.org_id', true), '')::int)
  WITH CHECK (current_setting('app.role', true) = 'org_admin'
              AND org_id = NULLIF(current_setting('app.org_id', true), '')::int);
CREATE POLICY consents_self ON consents FOR ALL
  USING (current_setting('app.role', true) = 'employee'
         AND employee_id = NULLIF(current_setting('app.employee_id', true), '')::int)
  WITH CHECK (current_setting('app.role', true) = 'employee'
              AND employee_id = NULLIF(current_setting('app.employee_id', true), '')::int);
CREATE POLICY consents_admin ON consents FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');

ALTER TABLE vitals ENABLE ROW LEVEL SECURITY;
ALTER TABLE vitals FORCE ROW LEVEL SECURITY;
CREATE POLICY vitals_service ON vitals FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');

CREATE POLICY vitals_org_consented ON vitals FOR SELECT
  USING (
    current_setting('app.role', true) = 'org_admin'
    AND device_id IN (
      SELECT d.id
      FROM devices d
      JOIN consents c ON c.employee_id = d.employee_id
      WHERE d.org_id = NULLIF(current_setting('app.org_id', true), '')::int
        AND c.scope = 'individual'
        AND c.revoked_at IS NULL
        AND (c.valid_until IS NULL OR c.valid_until > now())
        AND c.valid_from <= now()
    )
  );

CREATE POLICY vitals_hospital_breakglass ON vitals FOR SELECT
  USING (
    current_setting('app.role', true) = 'hospital'
    AND device_id IN (
      SELECT b.device_id FROM break_glass_grants b
      WHERE b.hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int
        AND b.expires_at > now()
    )
  );

CREATE POLICY vitals_self ON vitals FOR SELECT
  USING (
    current_setting('app.role', true) = 'employee'
    AND device_id IN (
      SELECT d.id FROM devices d
      WHERE d.employee_id = NULLIF(current_setting('app.employee_id', true), '')::int
    )
  );
CREATE POLICY vitals_admin ON vitals FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');

ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts FORCE ROW LEVEL SECURITY;
CREATE POLICY alerts_service ON alerts FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');

CREATE POLICY alerts_hospital_read ON alerts FOR SELECT
  USING (
    current_setting('app.role', true) = 'hospital'
    AND (status IN ('open', 'escalated')
         OR hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int)
  );
CREATE POLICY alerts_hospital_update ON alerts FOR UPDATE
  USING (
    current_setting('app.role', true) = 'hospital'
    AND (status IN ('open', 'escalated', 'acknowledged')
         OR hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int)
  )
  WITH CHECK (
    current_setting('app.role', true) = 'hospital'
    AND (hospital_id IS NULL
         OR hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int)
  );
CREATE POLICY alerts_org_consented ON alerts FOR SELECT
  USING (
    current_setting('app.role', true) = 'org_admin'
    AND device_id IN (
      SELECT d.id
      FROM devices d
      JOIN consents c ON c.employee_id = d.employee_id
      WHERE d.org_id = NULLIF(current_setting('app.org_id', true), '')::int
        AND c.scope = 'individual'
        AND c.revoked_at IS NULL
        AND (c.valid_until IS NULL OR c.valid_until > now())
    )
  );
CREATE POLICY alerts_admin ON alerts FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');

ALTER TABLE alert_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_events FORCE ROW LEVEL SECURITY;
CREATE POLICY alert_events_service ON alert_events FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');
CREATE POLICY alert_events_hospital ON alert_events FOR SELECT
  USING (current_setting('app.role', true) = 'hospital'
         AND alert_id IN (SELECT id FROM alerts));
CREATE POLICY alert_events_admin ON alert_events FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');

ALTER TABLE outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE outbox FORCE ROW LEVEL SECURITY;
CREATE POLICY outbox_service ON outbox FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');

CREATE POLICY outbox_insert ON outbox FOR INSERT
  WITH CHECK (current_setting('app.role', true) IN ('hospital', 'org_admin'));

ALTER TABLE baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE baselines FORCE ROW LEVEL SECURITY;
CREATE POLICY baselines_service ON baselines FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');

ALTER TABLE break_glass_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE break_glass_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY bgg_service ON break_glass_grants FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');
CREATE POLICY bgg_hospital_select ON break_glass_grants FOR SELECT
  USING (current_setting('app.role', true) = 'hospital'
         AND hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int);
CREATE POLICY bgg_hospital_insert ON break_glass_grants FOR INSERT
  WITH CHECK (current_setting('app.role', true) = 'hospital'
              AND hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int);
CREATE POLICY bgg_hospital_update ON break_glass_grants FOR UPDATE
  USING (current_setting('app.role', true) = 'hospital'
         AND hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int)
  WITH CHECK (current_setting('app.role', true) = 'hospital'
              AND hospital_id = NULLIF(current_setting('app.hospital_id', true), '')::int);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_insert ON audit_log FOR INSERT
  WITH CHECK (current_setting('app.role', true) IN ('service', 'hospital', 'org_admin', 'platform_admin', 'employee'));
CREATE POLICY audit_read_admin ON audit_log FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');
