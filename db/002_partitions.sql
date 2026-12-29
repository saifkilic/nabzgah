DO $$
DECLARE
  m DATE;
  part TEXT;
  start_d DATE;
  end_d DATE;
BEGIN
  FOR m IN
    SELECT generate_series('2026-09-01'::date, '2027-08-01'::date, interval '1 month')::date
  LOOP
    start_d := m;
    end_d := (m + interval '1 month')::date;
    part := format('vitals_%s', to_char(m, 'YYYY_MM'));
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I PARTITION OF vitals FOR VALUES FROM (%L) TO (%L)',
      part, start_d, end_d
    );
  END LOOP;
END $$;

CREATE TABLE vitals_default PARTITION OF vitals DEFAULT;

CREATE INDEX idx_vitals_ts_brin ON vitals USING BRIN (ts) WITH (pages_per_range = 32);

CREATE INDEX idx_vitals_device_ts ON vitals (device_id, ts DESC);

CREATE INDEX idx_vitals_ingested ON vitals (ingested_at);

CREATE MATERIALIZED VIEW mv_vitals_hourly AS
SELECT
  date_trunc('hour', ts) AS hour,
  device_id,
  count(*) AS readings,
  round(avg(hr)::numeric, 1) AS avg_hr,
  round(avg(spo2)::numeric, 1) AS avg_spo2,
  round(avg(temp)::numeric, 2) AS avg_temp,
  max(steps) AS max_steps
FROM vitals
WHERE quality = 'ok'
GROUP BY 1, 2;

CREATE UNIQUE INDEX mv_vitals_hourly_pk ON mv_vitals_hourly (hour, device_id);
