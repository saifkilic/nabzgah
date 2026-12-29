import Redis from 'ioredis';
import { config } from './config.js';
import { withService } from './db.js';

export function startOutboxRelay() {
  const pub = new Redis(config.redisUrl);
  pub.on('error', (err) => console.error('[outbox] redis error:', err.message));
  let running = false;
  let stopped = false;

  async function poll() {
    if (stopped || running) return;
    running = true;
    try {
      await withService(async (client) => {
        const { rows } = await client.query(
          `SELECT id, event_type, payload
             FROM outbox
            WHERE published_at IS NULL
            ORDER BY id
            LIMIT 100
              FOR UPDATE SKIP LOCKED`
        );
        if (!rows.length) return;
        for (const row of rows) {
          const payload = row.payload || {};
          const rooms = Array.isArray(payload.rooms) ? payload.rooms : [];
          const data = { ...(payload.data || {}), event_type: row.event_type, outbox_id: Number(row.id) };
          const msg = JSON.stringify(data);
          for (const room of rooms) {
            await pub.publish('room:' + room, msg);
          }
        }
        await client.query(
          'UPDATE outbox SET published_at = now() WHERE id = ANY($1::bigint[])',
          [rows.map((r) => r.id)]
        );
      });
    } catch (err) {
      console.error('[outbox] relay error:', err.message);
    } finally {
      running = false;
    }
  }

  const timer = setInterval(poll, 300);
  poll();
  console.log('[outbox] relay started');

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
      try { pub.disconnect(); } catch {  }
    },
  };
}
