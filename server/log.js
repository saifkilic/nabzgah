import { Kafka, logLevel } from 'kafkajs';
import Redis from 'ioredis';
import { config } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let _log = null;

export async function getLog() {
  if (_log) return _log;
  if (config.eventLog === 'redis') {
    console.log('[log] using Redis Streams (EVENT_LOG=redis)');
    _log = createRedisStreams();
  } else {
    try {
      _log = await createKafka();
      console.log('[log] using Redpanda/Kafka at ' + config.kafkaBrokers.join(','));
    } catch (err) {
      if (!config.redisFallback) throw err;
      console.warn('[log] Kafka unavailable (' + err.message + '), falling back to Redis Streams');
      _log = createRedisStreams();
    }
  }
  return _log;
}

export async function closeLog() {
  if (_log && _log.close) await _log.close();
  _log = null;
}

function createRedisStreams() {
  const publisher = new Redis(config.redisUrl);
  publisher.on('error', (err) => console.error('[log] redis publisher error:', err.message));
  const consumers = new Set();
  return {
    kind: 'redis-streams',
    async publish(topic, key, value) {
      const v = typeof value === 'string' ? value : JSON.stringify(value);
      await publisher.xadd(topic, '*', 'key', key == null ? '' : String(key), 'value', v);
    },
    createBatchConsumer({ topic, groupId, onBatch }) {
      const consumerName = `c-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
      let stopped = false;
      let client = null;
      const handle = {
        async start() {
          client = new Redis(config.redisUrl);
          client.on('error', (err) => console.error(`[log:${groupId}] redis error:`, err.message));
          try {
            await client.xgroup('CREATE', topic, groupId, '0', 'MKSTREAM');
          } catch (e) {
            if (!String(e.message).includes('BUSYGROUP')) throw e;
          }
          console.log(`[log:${groupId}] redis stream consumer started on ${topic}`);
          (async () => {
            while (!stopped) {
              try {
                const res = await client.xreadgroup(
                  'GROUP', groupId, consumerName,
                  'COUNT', 100, 'BLOCK', 1000,
                  'STREAMS', topic, '>'
                );
                if (!res || !res.length) continue;
                for (const [, entries] of res) {
                  if (!entries || !entries.length) continue;
                  const msgs = entries.map(([id, fields]) => {
                    const obj = {};
                    for (let i = 0; i < fields.length; i += 2) obj[fields[i]] = fields[i + 1];
                    return { key: obj.key, value: obj.value, meta: { id } };
                  });
                  while (!stopped) {
                    try {
                      await onBatch(msgs);
                      break;
                    } catch (e) {
                      console.error(`[log:${groupId}] batch failed, retrying:`, e.message);
                      await sleep(1000);
                    }
                  }
                  if (stopped) break;
                  await client.xack(topic, groupId, ...entries.map(([id]) => id));
                }
              } catch (e) {
                if (!stopped) {
                  console.error(`[log:${groupId}] read error:`, e.message);
                  await sleep(1000);
                }
              }
            }
          })();
        },
        async stop() {
          stopped = true;
          if (client) {
            try { client.disconnect(); } catch {  }
          }
        },
      };
      consumers.add(handle);
      return handle;
    },
    async close() {
      for (const c of consumers) await c.stop();
      publisher.disconnect();
    },
  };
}

async function createKafka() {
  const kafka = new Kafka({
    clientId: 'pulsegrid',
    brokers: config.kafkaBrokers,
    logLevel: logLevel.ERROR,
    retry: { retries: 3, initialRetryTime: 300 },
  });

  const admin = kafka.admin();
  await Promise.race([
    admin.connect(),
    sleep(6000).then(() => { throw new Error('kafka connect timeout'); }),
  ]);
  await admin.createTopics({
    waitForLeaders: true,
    topics: [
      { topic: 'vitals.raw', numPartitions: 3, replicationFactor: 1 },
      { topic: 'vitals.dlq', numPartitions: 1, replicationFactor: 1 },
    ],
  }).catch(() => {  });
  await admin.disconnect();

  const producer = kafka.producer({ allowAutoTopicCreation: true });
  await producer.connect();

  const consumers = [];
  return {
    kind: 'kafka',
    async publish(topic, key, value) {
      const v = typeof value === 'string' ? value : JSON.stringify(value);
      await producer.send({
        topic,
        messages: [{ key: key == null ? null : String(key), value: v }],
      });
    },
    createBatchConsumer({ topic, groupId, onBatch }) {
      const consumer = kafka.consumer({
        groupId,
        sessionTimeout: 30000,
        heartbeatInterval: 3000,
        maxBytesPerPartition: 4 * 1024 * 1024,
      });
      let stopped = false;
      const handle = {
        async start() {
          await consumer.connect();
          await consumer.subscribe({ topics: [topic], fromBeginning: true });
          consumer.run({
            autoCommit: false,
            eachBatchAutoResolve: false,
            eachBatch: async ({ batch, resolveOffset, heartbeat, commitOffsetsIfNecessary, isRunning, isStale }) => {
              if (!batch.messages.length) return;
              const msgs = batch.messages
                .filter((m) => m.value != null)
                .map((m) => ({
                  key: m.key?.toString(),
                  value: m.value.toString(),
                  meta: { partition: batch.partition, offset: m.offset },
                }));
              let ok = false;
              while (!stopped && isRunning() && !isStale()) {
                try {
                  await onBatch(msgs);
                  ok = true;
                  break;
                } catch (e) {
                  console.error(`[log:${groupId}] batch failed, retrying:`, e.message);
                  await heartbeat().catch(() => {});
                  await sleep(1000);
                }
              }
              if (!ok) return;
              for (const m of batch.messages) {
                if (m.offset != null) resolveOffset(m.offset);
              }
              await heartbeat().catch(() => {});

              const nextOffset = (BigInt(batch.lastOffset()) + 1n).toString();
              await commitOffsetsIfNecessary({
                topics: [{ topic, partitions: [{ partition: batch.partition, offset: nextOffset }] }],
              }).catch((e) => console.error(`[log:${groupId}] offset commit failed:`, e.message));
            },
          }).catch((e) => {
            if (!stopped) console.error(`[log:${groupId}] consumer stopped:`, e.message);
          });
          console.log(`[log:${groupId}] kafka consumer started on ${topic}`);
        },
        async stop() {
          stopped = true;
          try { await consumer.disconnect(); } catch {  }
        },
      };
      consumers.push(handle);
      return handle;
    },
    async close() {
      for (const c of consumers) await c.stop();
      await producer.disconnect().catch(() => {});
    },
  };
}
