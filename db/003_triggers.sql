CREATE FUNCTION alerts_state_check() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT EXISTS (
      SELECT 1 FROM alert_transitions
      WHERE from_status = OLD.status AND to_status = NEW.status
    ) THEN
      RAISE EXCEPTION 'illegal alert transition % -> %', OLD.status, NEW.status
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE TRIGGER trg_alert_state BEFORE UPDATE ON alerts
  FOR EACH ROW EXECUTE FUNCTION alerts_state_check();

CREATE FUNCTION alerts_log_event() RETURNS trigger AS $$
DECLARE
  v_actor TEXT := COALESCE(NULLIF(current_setting('app.user', true), ''), 'engine');
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO alert_events (alert_id, from_status, to_status, actor)
    VALUES (NEW.id, NULL, NEW.status, v_actor);
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO alert_events (alert_id, from_status, to_status, actor)
    VALUES (NEW.id, OLD.status, NEW.status, v_actor);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE TRIGGER trg_alert_events AFTER INSERT OR UPDATE ON alerts
  FOR EACH ROW EXECUTE FUNCTION alerts_log_event();

CREATE FUNCTION vitals_quality() RETURNS trigger AS $$
BEGIN
  IF NEW.hr IS NULL OR NEW.hr <= 0 OR NEW.hr > 300
     OR NEW.spo2 IS NULL OR NEW.spo2 < 50 OR NEW.spo2 > 100
     OR NEW.temp IS NULL OR NEW.temp < 30 OR NEW.temp > 43 THEN
    NEW.quality := 'invalid';
  ELSIF NEW.quality = 'invalid' THEN
    NEW.quality := 'ok';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql SET search_path = public, pg_temp;

CREATE TRIGGER trg_vitals_quality BEFORE INSERT OR UPDATE ON vitals
  FOR EACH ROW EXECUTE FUNCTION vitals_quality();

CREATE FUNCTION audit_chain() RETURNS trigger AS $$
DECLARE p BYTEA;
BEGIN
  SELECT last_hash INTO p FROM audit_head FOR UPDATE;
  NEW.id := nextval(pg_get_serial_sequence('audit_log', 'id'));
  NEW.prev_hash := p;
  NEW.hash := digest(concat_ws('|',
    COALESCE(encode(p, 'hex'), ''),
    extract(epoch FROM NEW.at)::text,
    NEW.actor,
    NEW.action,
    COALESCE(NEW.target, '')), 'sha256');
  UPDATE audit_head SET last_hash = NEW.hash;
  RETURN NEW;
END $$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE TRIGGER trg_audit_chain BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_chain();

CREATE FUNCTION audit_block() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$ LANGUAGE plpgsql SET search_path = public, pg_temp;

CREATE TRIGGER trg_audit_noupdate BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_block();

CREATE FUNCTION verify_audit_chain()
RETURNS TABLE (is_valid BOOLEAN, broken_id BIGINT, checked_rows BIGINT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r RECORD;
  v_prev BYTEA := NULL;
  v_hash BYTEA;
  n BIGINT := 0;
BEGIN
  FOR r IN SELECT * FROM audit_log ORDER BY id LOOP
    n := n + 1;
    v_hash := digest(concat_ws('|',
      COALESCE(encode(v_prev, 'hex'), ''),
      extract(epoch FROM r.at)::text,
      r.actor,
      r.action,
      COALESCE(r.target, '')), 'sha256');
    IF r.prev_hash IS DISTINCT FROM v_prev OR r.hash IS DISTINCT FROM v_hash THEN
      RETURN QUERY SELECT false, r.id, n;
      RETURN;
    END IF;
    v_prev := r.hash;
  END LOOP;
  RETURN QUERY SELECT true, NULL::bigint, n;
END $$;

CREATE FUNCTION reveal_employee_name(p_employee_id INT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_role TEXT := current_setting('app.role', true);
  v_org INT := NULLIF(current_setting('app.org_id', true), '')::INT;
  v_emp INT := NULLIF(current_setting('app.employee_id', true), '')::INT;
  v_actor TEXT := COALESCE(NULLIF(current_setting('app.user', true), ''), 'system');
  v_allowed BOOLEAN := false;
  v_name TEXT;
BEGIN
  IF v_role = 'platform_admin' THEN
    v_allowed := true;
  ELSIF v_role = 'employee' AND p_employee_id = v_emp THEN
    v_allowed := true;
  ELSIF v_role = 'org_admin' THEN
    SELECT EXISTS (
      SELECT 1
        FROM employees e
        JOIN consents c ON c.employee_id = e.id
       WHERE e.id = p_employee_id
         AND e.org_id = v_org
         AND c.scope = 'individual'
         AND c.revoked_at IS NULL
         AND (c.valid_until IS NULL OR c.valid_until > now())
    ) INTO v_allowed;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'not allowed to read this name' USING ERRCODE = '42501';
  END IF;

  SELECT pgp_sym_decrypt(full_name_enc, 'pulsegrid-demo-key')
    INTO v_name
    FROM employees WHERE id = p_employee_id;

  INSERT INTO audit_log (actor, action, target)
  VALUES (v_actor, 'decrypt_name', 'employee:' || p_employee_id);
  RETURN v_name;
END $$;

CREATE FUNCTION authenticate(p_username TEXT, p_password TEXT)
RETURNS TABLE (user_id INT, username TEXT, role TEXT, org_id INT, hospital_id INT, employee_id INT)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.username, u.role, u.org_id, u.hospital_id, u.employee_id
  FROM users u
  WHERE u.username = p_username
    AND u.password_hash = crypt(p_password, u.password_hash);
$$;

CREATE FUNCTION org_summary()
RETURNS TABLE (
  org_name TEXT,
  device_count INT,
  reporting_devices INT,
  normal INT,
  warning INT,
  critical INT,
  avg_hr NUMERIC,
  avg_spo2 NUMERIC,
  avg_temp NUMERIC,
  open_alerts INT,
  generated_at TIMESTAMPTZ
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_org INT := NULLIF(current_setting('app.org_id', true), '')::INT;
  v_dev INT;
BEGIN
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'organization context is missing';
  END IF;

  SELECT count(*) INTO v_dev FROM devices WHERE org_id = v_org AND active;

  IF v_dev < 5 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH latest AS (
    SELECT DISTINCT ON (v.device_id)
      v.device_id, v.ts, v.hr, v.spo2, v.temp
    FROM vitals v
    JOIN devices d ON d.id = v.device_id
    WHERE d.org_id = v_org
      AND v.quality = 'ok'
      AND v.ts > now() - interval '15 minutes'
    ORDER BY v.device_id, v.ts DESC
  )
  SELECT
    o.name,
    v_dev,
    count(l.device_id)::INT,
    count(*) FILTER (WHERE l.hr BETWEEN 60 AND 100 AND l.spo2 >= 95 AND l.temp <= 37.5)::INT,
    count(*) FILTER (WHERE NOT (l.hr BETWEEN 60 AND 100 AND l.spo2 >= 95 AND l.temp <= 37.5)
                       AND NOT (l.hr > 130 OR l.spo2 < 90 OR l.temp > 38.5))::INT,
    count(*) FILTER (WHERE l.hr > 130 OR l.spo2 < 90 OR l.temp > 38.5)::INT,
    round(avg(l.hr), 1),
    round(avg(l.spo2), 1),
    round(avg(l.temp)::NUMERIC, 2),
    (SELECT count(*)::INT
       FROM alerts a JOIN devices d2 ON d2.id = a.device_id
      WHERE d2.org_id = v_org
        AND a.status IN ('open', 'acknowledged', 'escalated', 'claimed', 'dispatched')),
    now()
  FROM organizations o
  LEFT JOIN latest l ON true
  WHERE o.id = v_org
  GROUP BY o.name;
END $$;
