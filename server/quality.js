export function qualityOf(r) {
  if (!r || typeof r !== 'object') return 'invalid';
  if (r.hr == null || !Number.isFinite(Number(r.hr)) || Number(r.hr) <= 0 || Number(r.hr) > 300) return 'invalid';
  if (r.spo2 == null || !Number.isFinite(Number(r.spo2)) || Number(r.spo2) < 50 || Number(r.spo2) > 100) return 'invalid';
  if (r.temp == null || !Number.isFinite(Number(r.temp)) || Number(r.temp) < 30 || Number(r.temp) > 43) return 'invalid';
  return 'ok';
}

export function normalizeReading(r) {
  if (!r || typeof r !== 'object') return { error: 'bad_schema' };
  const deviceId = Number(r.device_id);
  if (!Number.isInteger(deviceId) || deviceId <= 0) return { error: 'bad_device_id' };
  const t = new Date(r.ts);
  if (!r.ts || Number.isNaN(t.getTime())) return { error: 'bad_ts' };
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const out = {
    device_id: deviceId,
    ts: t.toISOString(),
    hr: num(r.hr),
    spo2: num(r.spo2),
    temp: num(r.temp),
    steps: num(r.steps),
    quality: r.quality === 'suspect' ? 'suspect' : 'ok',
  };
  return { reading: out };
}
