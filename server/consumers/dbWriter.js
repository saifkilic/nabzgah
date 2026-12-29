import { withService } from '../db.js';
import { normalizeReading } from '../quality.js';

export function startDbWriter(log) {
  let totalInsertedAttempts = 0;
  return log.createBatchConsumer({
    topic: 'vitals.raw',
    groupId: 'db-writer',
    async onBatch(messages) {
      const rows = [];
      for (const m of messages) {
        let raw;
        try {
          raw = JSON.parse(m.value);
        } catch {
          await log.publish('vitals.dlq', m.key, { reason: 'bad_json', raw: String(m.value).slice(0, 500) });
          continue;
        }

        const list = Array.isArray(raw?.readings) ? raw.readings : [raw];
        for (const item of list) {
          const { reading, error } = normalizeReading(item);
          if (error) {
            await log.publish('vitals.dlq', m.key, { reason: error, raw: JSON.stringify(item).slice(0, 500) });
            continue;
          }
          rows.push(reading);
        }
      }
      if (!rows.length) return;

      const seen = new Set();
      const unique = [];
      for (const r of rows) {
        const k = r.device_id + '@' + r.ts;
        if (seen.has(k)) continue;
        seen.add(k);
        unique.push(r);
      }

      await withService(async (client) => {
        await client.query(
          `INSERT INTO vitals (device_id, ts, hr, spo2, temp, steps, quality)
           SELECT * FROM UNNEST(
             $1::int[], $2::timestamptz[], $3::smallint[],
             $4::smallint[], $5::real[], $6::int[], $7::text[]
           )
           ON CONFLICT (device_id, ts) DO NOTHING`,
          [
            unique.map((r) => r.device_id),
            unique.map((r) => r.ts),
            unique.map((r) => (r.hr == null ? null : Math.round(r.hr))),
            unique.map((r) => (r.spo2 == null ? null : Math.round(r.spo2))),
            unique.map((r) => r.temp),
            unique.map((r) => (r.steps == null ? null : Math.round(r.steps))),
            unique.map((r) => r.quality),
          ]
        );
      });
      totalInsertedAttempts += unique.length;
    },
  });
}
