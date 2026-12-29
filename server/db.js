import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({
  connectionString: config.dbUrl,
  max: 20,
});

pool.on('error', (err) => {
  console.error('[db] idle client error:', err.message);
});

export async function withContext(ctx, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('app.role', $1, true),
              set_config('app.org_id', $2, true),
              set_config('app.hospital_id', $3, true),
              set_config('app.employee_id', $4, true),
              set_config('app.user', $5, true)`,
      [
        ctx?.role || 'service',
        ctx?.org_id != null ? String(ctx.org_id) : '',
        ctx?.hospital_id != null ? String(ctx.hospital_id) : '',
        ctx?.employee_id != null ? String(ctx.employee_id) : '',
        ctx?.username || 'system',
      ]
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {  }
    throw err;
  } finally {
    client.release();
  }
}

export function withService(fn) {
  return withContext({ role: 'service', username: 'engine' }, fn);
}
