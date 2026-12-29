# Replication and sharding

Both are stretch items in the specification. The scripts and notes below are
enough for the report and for a short demo.

## Sharding: hash(device_id) router over two Postgres nodes

Shard key choice: `hash(device_id)`.

- Even write distribution across shards (device ids are spread evenly).
- Per-patient queries (`WHERE device_id = ?`) touch exactly one shard.
- Cost: organization-wide queries become scatter-gather (ask every shard,
  merge partial aggregates in the router).
- Rejected: time-based sharding (all new writes hit the newest shard) and
  `org_id` (one large organization makes a hot shard).
- Adding shards would use consistent hashing to limit data movement.
- Honest note: on one laptop the shards share the same CPU, so the demo shows
  the mechanism, not a speedup.

Run it:

```bash
docker compose --profile shards up -d
cd server && npm run shard-demo
```

What `server/router.js` shows:

1. Creates `shard_vitals` on shard 0 (port 5433) and shard 1 (port 5434).
2. Inserts 2,000 readings through the router (`hash(device_id) % 2`).
3. Prints the distribution table (rows and devices per shard).
4. Runs a scatter-gather query (average HR per device) and merges partials.
5. Runs a local per-patient query that touches only one shard.

## Streaming replication (stretch)

Target shape: Postgres primary with one streaming standby; read-only reports
can go to the replica (faster reads, possible stale reads).

Sketch with Docker (two Postgres containers on the same network):

1. Primary (`pg-primary`): `postgres` with `wal_level=replica`,
   `max_wal_senders=5`, `hot_standby=on`, and a replication role with
   password. Start with `pg_basebackup` for the standby.
2. Standby (`pg-replica`): run `pg_basebackup -h pg-primary -U replicator -D
   /var/lib/postgresql/data -Fp -Xs -P -R`, then start Postgres. It enters
   standby mode and streams WAL.
3. Check lag on the primary:
   `SELECT client_addr, state, sent_lsn, write_lsn, replay_lsn,
    pg_size_pretty(pg_wal_lsn_diff(sent_lsn, replay_lsn)) AS lag
    FROM pg_stat_replication;`
4. Stale read demo: insert a row on the primary and read it on the replica
   immediately; it may be missing for a few milliseconds. Stop WAL replay
   (`SELECT pg_wal_replay_pause();` on the replica) to make the lag visible.

If setup takes too long, move this to the report discussion (the spec allows
that). The concepts to discuss: synchronous vs asynchronous commit, read
scaling vs stale reads, failover, and why alerts and claims stay on the
primary (consistency priority: CP), while live dashboards and reports can
tolerate eventual consistency (AP).
