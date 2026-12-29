import { WebSocketServer } from 'ws';
import Redis from 'ioredis';
import { config } from './config.js';
import { verifyToken } from './auth.js';

export function initWs(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });
  const rooms = new Map();

  const addToRoom = (ws, room) => {
    if (!rooms.has(room)) rooms.set(room, new Set());
    rooms.get(room).add(ws);
    ws.rooms.add(room);
  };

  wss.on('connection', (ws, req) => {
    ws.rooms = new Set();
    try {
      const url = new URL(req.url, 'http://localhost');
      const token = url.searchParams.get('token');
      const payload = verifyToken(token);
      ws.user = payload;
      if (payload.role === 'hospital') addToRoom(ws, `hospital:${payload.hospital_id}`);
      else if (payload.role === 'org_admin' || payload.role === 'employee') addToRoom(ws, `org:${payload.org_id}`);
      else if (payload.role === 'platform_admin') addToRoom(ws, 'admin');
      ws.send(JSON.stringify({ type: 'hello', role: payload.role, rooms: [...ws.rooms] }));
    } catch {
      ws.close(1008, 'invalid token');
      return;
    }
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('message', (msg) => {
      if (String(msg) === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
    });
    ws.on('close', () => {
      for (const room of ws.rooms) rooms.get(room)?.delete(ws);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch {  }
    }
  }, 30000);
  heartbeat.unref?.();

  const sub = new Redis(config.redisUrl);
  sub.on('error', (err) => console.error('[ws] redis subscriber error:', err.message));
  sub.psubscribe('room:*').catch((e) => console.error('[ws] subscribe failed', e.message));
  sub.on('pmessage', (_pattern, channel, message) => {
    const room = channel.slice('room:'.length);
    const set = rooms.get(room);
    if (!set || !set.size) return;
    for (const ws of set) {
      if (ws.readyState === 1) {
        try { ws.send(message); } catch {  }
      }
    }
  });

  return {
    wss,
    publishLocal(room, payload) {
      const set = rooms.get(room);
      if (!set) return;
      const msg = JSON.stringify(payload);
      for (const ws of set) if (ws.readyState === 1) ws.send(msg);
    },
    close() {
      clearInterval(heartbeat);
      try { sub.disconnect(); } catch {  }
      wss.close();
    },
  };
}
