import pg from 'pg';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const SHARD_URLS = [
  process.env.SHARD0_URL || 'postgres://postgres:pass@localhost:5433/pulsegrid',
  process.env.SHARD1_URL || 'postgres://postgres:pass@localhost:5434/pulsegrid',
];

function shardFor(deviceId) {
  const h = Math.imul(deviceId, 2654435761) >>> 0;
  return h % SHARD_URLS.length;
}

async function main() {
  const shards = SHARD_URLS.map((u) => new pg.Pool({ connectionString: u }));
  for (const pool of shards) {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS shard_vitals (
        device_id INT NOT NULL,
        ts TIMESTAMPTZ NOT NULL,
        hr SMALLINT,
        spo2 SMALLINT,
        PRIMARY KEY (device_id, ts)
      )`);
  }

  const N_READINGS = Number(process.env.SHARD_READINGS || 2000);
  const base = Date.now() - N_READINGS * 1000;
  for (let i = 0; i < N_READINGS; i += 1) {
    const deviceId = 1 + (i % 100);
    const ts = new Date(base + i * 1000);
    const s = shardFor(deviceId);
    await shards[s].query(
      'INSERT INTO shard_vitals (device_id, ts, hr, spo2) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [deviceId, ts, 65 + (i % 25), 96 + (i % 3)]
    );
  }

  const counts = [];
  for (let s = 0; s < shards.length; s += 1) {
    const r = await shards[s].query(
      'SELECT count(*)::int AS rows, count(DISTINCT device_id)::int AS devices FROM shard_vitals'
    );
    counts.push({ shard: s, ...r.rows[0] });
  }
  console.log('Shard distribution:');
  console.table(counts);

  const t0 = Date.now();
  const partials = [];
  for (let s = 0; s < shards.length; s += 1) {
    const r = await shards[s].query(
      `SELECT device_id, count(*)::int AS n, avg(hr)::numeric(6,2) AS avg_hr
         FROM shard_vitals GROUP BY device_id`
    );
    partials.push(...r.rows);
  }

  const merged = new Map();
  for (const p of partials) {
    const cur = merged.get(p.device_id) || { device_id: p.device_id, n: 0, sum: 0 };
    cur.n += p.n;
    cur.sum += Number(p.avg_hr) * p.n;
    merged.set(p.device_id, cur);
  }
  const result = [...merged.values()]
    .map((r) => ({ device_id: r.device_id, readings: r.n, avg_hr: Number((r.sum / r.n).toFixed(2)) }))
    .sort((a, b) => a.device_id - b.device_id);
  console.log(`Scatter-gather over ${shards.length} shards in ${Date.now() - t0} ms: ${result.length} devices`);
  console.log(result.slice(0, 10));

  const dev = 42;
  const localShard = shardFor(dev);
  const local = await shards[localShard].query(
    'SELECT count(*)::int AS rows, avg(hr)::numeric(6,2) AS avg_hr FROM shard_vitals WHERE device_id = $1',
    [dev]
  );
  console.log(`Device ${dev} lives on shard ${localShard}:`, local.rows[0]);

  for (const pool of shards) await pool.end();
}

main().catch((err) => {
  console.error('shard demo failed:', err.message);
  process.exit(1);
});
