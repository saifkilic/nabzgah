-- Review fixes for signup, approvals and employee management.

-- Pending signup details stay on the user row until the platform admin approves.
-- No organization or hospital row is created before approval.
ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_meta JSONB;

-- The global case-insensitive unique index on lower(username) already prevents
-- two employees of the same organization from sharing a username.
DROP INDEX IF EXISTS uq_users_org_username_lower;

-- Put users under RLS, like the other tables. RLS is enabled without FORCE so
-- the SECURITY DEFINER authenticate() function (owned by postgres) can still
-- read users at login time. Application code sets app.role for every other path.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_service ON users;
CREATE POLICY users_service ON users FOR ALL
  USING (current_setting('app.role', true) = 'service')
  WITH CHECK (current_setting('app.role', true) = 'service');

DROP POLICY IF EXISTS users_admin ON users;
CREATE POLICY users_admin ON users FOR SELECT
  USING (current_setting('app.role', true) = 'platform_admin');

DROP POLICY IF EXISTS users_org ON users;
CREATE POLICY users_org ON users FOR SELECT
  USING (current_setting('app.role', true) = 'org_admin'
         AND org_id = NULLIF(current_setting('app.org_id', true), '')::int);

-- app_user keeps UPDATE so the service paths (approval) can update rows.
-- RLS policies above limit direct updates to role 'service' only.
GRANT SELECT, INSERT, UPDATE ON users TO app_user;
