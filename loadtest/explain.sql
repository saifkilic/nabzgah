/*
INSERT INTO hospitals (name, location, capacity)
SELECT 'Hospital ' || i,
       ST_SetSRID(ST_MakePoint(72.9 + random() * 0.3, 33.4 + random() * 0.4), 4326)::geography,
       50
FROM generate_series(1, 10000) AS i;
ANALYZE hospitals;

INSERT INTO alerts (device_id, condition, severity, status, hospital_id)
SELECT 1 + (i % 100), 'tachycardia', 'warning',
       (ARRAY['resolved','false_alarm','claimed'])[1 + (i % 3)],
       1 + (i % 5)
FROM generate_series(1, 100000) AS i;
ANALYZE alerts;

INSERT INTO vitals (device_id, ts, ingested_at, hr, spo2, temp, steps, quality)
SELECT 1 + (i % 100),
       now() - (i || ' seconds')::interval,
       now() - (i || ' seconds')::interval,
       60 + (i % 40), 94 + (i % 6), 36.5 + (i % 5) * 0.1, i % 100, 'ok'
FROM generate_series(1, 500000) AS i;
ANALYZE vitals;
*/

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT ts, hr, spo2, temp
FROM vitals
WHERE device_id = 1
  AND ts >= '2026-12-15T00:00:00Z'
  AND ts <  '2026-12-16T00:00:00Z'
ORDER BY ts;

EXPLAIN (ANALYZE, COSTS OFF)
SELECT count(*) FROM vitals WHERE device_id = 1;

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT ts, hr, spo2
FROM vitals
WHERE device_id = 1 AND ts > now() - interval '10 minutes'
ORDER BY ts DESC
LIMIT 200;

BEGIN;
SET LOCAL enable_indexscan = off;
SET LOCAL enable_bitmapscan = off;
EXPLAIN (ANALYZE, COSTS OFF)
SELECT ts, hr, spo2
FROM vitals
WHERE device_id = 1 AND ts > now() - interval '10 minutes'
ORDER BY ts DESC
LIMIT 200;
ROLLBACK;

SELECT indexrelname, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE relname = 'vitals'
ORDER BY pg_relation_size(indexrelid);

EXPLAIN (ANALYZE, COSTS OFF)
SELECT count(*) FROM vitals
WHERE ts >= now() - interval '1 day' AND ts < now() - interval '12 hours';

EXPLAIN (ANALYZE, COSTS OFF)
SELECT id, device_id, condition
FROM alerts
WHERE status = 'open'
ORDER BY created_at
LIMIT 50;

EXPLAIN (COSTS OFF)
SELECT 1 FROM alerts
WHERE device_id = 1 AND condition = 'tachycardia'
  AND status IN ('open','escalated','acknowledged','claimed','dispatched');

EXPLAIN (ANALYZE, COSTS OFF)
SELECT id FROM alerts
WHERE ai_report @> '{"severity": "critical"}';

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT h.id, h.name,
       ST_Distance(h.location, (SELECT last_location FROM devices WHERE id = 1)) AS meters
FROM hospitals h
WHERE h.in_use < h.capacity
ORDER BY h.location <-> (SELECT last_location FROM devices WHERE id = 1)
LIMIT 3;

