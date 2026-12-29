import express from 'express';
import { config } from '../config.js';
import { getLog } from '../log.js';
import { normalizeReading, qualityOf } from '../quality.js';

export const ingestRouter = express.Router();

const RATE_WINDOW_MS = 1000;
const RATE_MAX = 30;
const buckets = new Map();

function allow(deviceId, now) {
  let arr = buckets.get(deviceId);
  if (!arr) {
    arr = [];
    buckets.set(deviceId, arr);
  }
  while (arr.length && arr[0] < now - RATE_WINDOW_MS) arr.shift();
  if (arr.length >= RATE_MAX) return false;
  arr.push(now);
  return true;
}

ingestRouter.post('/vitals', async (req, res) => {
  if (req.headers['x-ingest-key'] !== config.ingestKey) {
    return res.status(401).json({ error: 'invalid device key' });
  }
  const body = req.body;
  const readings = Array.isArray(body) ? body : body?.readings;
  if (!Array.isArray(readings) || readings.length === 0) {
    return res.status(400).json({ error: 'body must contain a non-empty readings array' });
  }
  if (readings.length > 5000) {
    return res.status(413).json({ error: 'batch too large (max 5000 readings)' });
  }

  try {
    const log = await getLog();
    const now = Date.now();
    let accepted = 0;
    let invalid = 0;
    let dlq = 0;
    let limited = 0;

    for (const item of readings) {
      const deviceId = Number(item?.device_id);
      if (!Number.isInteger(deviceId) || !allow(deviceId, now)) {
        limited += 1;
        continue;
      }
      const { reading, error } = normalizeReading(item);
      if (error) {
        await log.publish('vitals.dlq', deviceId, {
          reason: error,
          raw: JSON.stringify(item).slice(0, 500),
        });
        dlq += 1;
        continue;
      }
      if (qualityOf(reading) !== 'ok') invalid += 1;
      await log.publish('vitals.raw', reading.device_id, reading);
      accepted += 1;
    }

    return res.status(202).json({ batch_id: body?.batch_id ?? null, accepted, invalid, dlq, limited });
  } catch (err) {
    console.error('[ingest] error:', err.message);
    return res.status(503).json({ error: 'event log unavailable' });
  }
});
