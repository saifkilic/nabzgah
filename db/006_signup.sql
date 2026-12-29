-- Signup approvals, unique usernames, and login status
ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  ALTER TABLE users ADD CONSTRAINT users_status_check
    CHECK (status IN ('pending', 'approved', 'rejected'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Case-insensitive unique usernames across the platform and within one organization.
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower ON users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_org_username_lower
  ON users (org_id, lower(username)) WHERE org_id IS NOT NULL;

GRANT SELECT, INSERT, UPDATE ON users TO app_user;
GRANT INSERT ON organizations TO app_user;
GRANT INSERT ON hospitals TO app_user;

DROP FUNCTION IF EXISTS authenticate(TEXT, TEXT);
CREATE FUNCTION authenticate(p_username TEXT, p_password TEXT)
RETURNS TABLE (user_id INT, username TEXT, role TEXT, org_id INT, hospital_id INT, employee_id INT, status TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.username, u.role, u.org_id, u.hospital_id, u.employee_id, u.status
  FROM users u
  WHERE lower(u.username) = lower(p_username)
    AND u.password_hash = crypt(p_password, u.password_hash);
$$;
GRANT EXECUTE ON FUNCTION authenticate(TEXT, TEXT) TO app_user;
