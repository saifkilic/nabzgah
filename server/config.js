import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(root, '.env') });
dotenv.config();

const geminiKey = process.env.GEMINI_API_KEY || '';
const xaiKey = process.env.XAI_API_KEY || '';
const groqKey = process.env.GROQ_API_KEY || '';
const isXai = !geminiKey && (Boolean(xaiKey) || groqKey.startsWith('xai-'));
const aiKey = geminiKey || (isXai ? (xaiKey || groqKey) : groqKey);

export const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 4000),
  dbUrl: process.env.DATABASE_URL || 'postgres://app_user:apppass@localhost:5432/pulsegrid',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  kafkaBrokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
  eventLog: process.env.EVENT_LOG || 'kafka',
  redisFallback: process.env.REDIS_FALLBACK !== '0',
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-me',
  ingestKey: process.env.INGEST_API_KEY || 'pulsegrid-device-key',
  escalateAfterSeconds: Number(process.env.ESCALATE_AFTER_S || 120),
  breakGlassMinutes: Number(process.env.BREAK_GLASS_MIN || 60),
  simControlUrl: process.env.SIM_CONTROL_URL || 'http://localhost:4001',

  aiKey,
  aiProvider: !aiKey ? 'none' : geminiKey ? 'gemini' : isXai ? 'xai' : 'groq',
  aiEndpoint: geminiKey
    ? 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    : isXai
      ? 'https://api.x.ai/v1/chat/completions'
      : 'https://api.groq.com/openai/v1/chat/completions',
  aiModel:
    process.env.AI_MODEL ||
    (geminiKey
      ? process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
      : isXai
        ? process.env.XAI_MODEL || 'grok-3-mini'
        : process.env.GROQ_MODEL || 'llama-3.3-70b-versatile'),
};
