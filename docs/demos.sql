-- nabzgah live demos (psql).
-- Open two terminals:  docker compose exec db psql -U postgres -d pulsegrid
-- Some blocks run as postgres (superuser) on purpose to show what RLS prevents
-- for the application role.

-- ===========================================================================
-- DEMO 1: Write skew under REPEATABLE READ vs SERIALIZABLE (isolation levels)
-- Rule: at least one operator stays on duty.
-- ===========================================================================
DROP TABLE IF EXISTS duty;
CREATE TABLE duty (operator TEXT PRIMARY KEY, on_duty BOOLEAN);
INSERT INTO duty VALUES ('A', true), ('B', true);

-- Terminal 1                          -- Terminal 2 (same commands)
-- BEGIN ISOLATION LEVEL REPEATABLE READ;
-- SELECT count(*) FROM duty WHERE on_duty;          -- both see 2
-- UPDATE duty SET on_duty = false WHERE operator = 'A';  -- T2 updates 'B'
-- COMMIT;                             -- COMMIT
-- Result: both commit and nobody is on duty (write skew).
--
-- Reset and repeat with SERIALIZABLE:
-- UPDATE duty SET on_duty = true;
-- BEGIN ISOLATION LEVEL SERIALIZABLE;  -- same in T2
-- SELECT count(*) FROM duty WHERE on_duty;  -- both see 2
-- UPDATE duty SET on_duty = false WHERE operator = 'A';   -- T2: 'B'
-- COMMIT;  -- T2 fails with: could not serialize access due to read/write
--          -- dependencies among transactions (must retry)

-- ===========================================================================
-- DEMO 2: Atomic claim race (two hospital tabs / two psql sessions)
-- Use the API for each hospital, one after the other or in two tabs:
--   POST /alerts/:id/claim  with hosp1 token and hosp2 token
-- The conditional UPDATE returns 0 rows for the loser -> 409.
-- SQL equivalent as the application role:
--   psql "postgresql://app_user:apppass@localhost:5432/pulsegrid"
--   BEGIN;
--   SELECT set_config('app.role','hospital',true),
--          set_config('app.hospital_id','1',true),
--          set_config('app.user','hosp1',true);
--   UPDATE alerts SET status='claimed', hospital_id=1, claimed_at=now()
--    WHERE id = <id> AND status IN ('open','acknowledged','escalated')
--   RETURNING id, device_id;            -- 0 rows = lost the race
--   COMMIT;
-- The API also increments hospitals.in_use, inserts a break_glass_grant and
-- audit_log rows in the same transaction.

-- ===========================================================================
-- DEMO 3: RLS tenant isolation (run as the app role, not postgres)
-- ===========================================================================
-- psql "postgresql://app_user:apppass@localhost:5432/pulsegrid"
-- BEGIN;
-- SELECT set_config('app.role','org_admin',true),
--        set_config('app.org_id','1',true),
--        set_config('app.user','orgadmin1',true);
-- SELECT count(*) FROM devices;        -- only org 1 devices (34)
-- SELECT count(*) FROM vitals;         -- only devices with active consent
-- SELECT count(*) FROM consents;       -- only org 1 consents
-- ROLLBACK;
--
-- Now as hospital 1 with NO claimed alert (no break-glass grant):
-- BEGIN;
-- SELECT set_config('app.role','hospital',true),
--        set_config('app.hospital_id','1',true),
--        set_config('app.user','hosp1',true);
-- SELECT count(*) FROM vitals;         -- 0 rows (RLS blocks it)
-- ROLLBACK;
--
-- As org admin 1, try to read org 2 data by changing app.org_id:
-- BEGIN;
-- SELECT set_config('app.role','org_admin',true),
--        set_config('app.org_id','2',true);
-- SELECT count(*) FROM employees;      -- 33 rows (org 2) - the context IS the claim;
--                                      -- the API only sets it from the JWT.
-- ROLLBACK;
--
-- Note for the report: RLS enforces the tenant filter for every query; it does
-- not protect against a compromised app process that sets a false role context.

-- ===========================================================================
-- DEMO 4: State machine trigger rejects illegal transitions
-- ===========================================================================
-- As postgres (or via API):
--   UPDATE alerts SET status = 'resolved' WHERE id = <open alert id>;
--   -> ERROR: illegal alert transition open -> resolved
-- Try open -> dispatched:
--   UPDATE alerts SET status = 'dispatched' WHERE id = <open alert id>;
--   -> ERROR: illegal alert transition open -> dispatched
-- Allowed moves are listed in alert_transitions (for example open -> claimed,
-- claimed -> resolved).

-- ===========================================================================
-- DEMO 5: Tamper with the audit log and watch verification fail
-- ===========================================================================
-- First check (valid):
SELECT * FROM verify_audit_chain();
--
-- -- As superuser, disable the append-only trigger, edit one row, re-enable:
-- ALTER TABLE audit_log DISABLE TRIGGER trg_audit_noupdate;
-- UPDATE audit_log SET actor = 'mallory' WHERE id = 1;
-- ALTER TABLE audit_log ENABLE TRIGGER trg_audit_noupdate;
-- SELECT * FROM verify_audit_chain();
--   -> is_valid = false, broken_id = 1
-- -- Restore the original value:
-- ALTER TABLE audit_log DISABLE TRIGGER trg_audit_noupdate;
-- UPDATE audit_log SET actor = '<original actor>' WHERE id = 1;
-- ALTER TABLE audit_log ENABLE TRIGGER trg_audit_noupdate;

-- ===========================================================================
-- DEMO 6: Materialized view and retention (drop old partition)
-- ===========================================================================
-- Refresh hourly aggregates (CONCURRENTLY needs the unique index):
REFRESH MATERIALIZED VIEW CONCURRENTLY mv_vitals_hourly;
SELECT * FROM mv_vitals_hourly ORDER BY hour DESC LIMIT 10;

-- Retention: dropping a whole monthly partition is instant, unlike DELETE.
-- (Pick a partition that is outside the retention window.)
-- ALTER TABLE vitals DETACH PARTITION vitals_2026_09;
-- DROP TABLE vitals_2026_09;

-- ===========================================================================
-- DEMO 7: Idempotent replay
-- ===========================================================================
-- POST the same batch twice to /vitals (same device_id + ts).
--   SELECT count(*) FROM vitals;                          -- grows
--   (replay)
--   SELECT count(*) FROM vitals;                          -- unchanged
--   SELECT count(*) FROM (SELECT device_id, ts FROM vitals
--                         GROUP BY 1,2 HAVING count(*) > 1) d;  -- 0
