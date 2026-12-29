import jwt from 'jsonwebtoken';
import { pool } from './db.js';
import { config } from './config.js';

export function signToken(user) {
  return jwt.sign(
    {
      sub: user.user_id,
      username: user.username,
      role: user.role,
      org_id: user.org_id,
      hospital_id: user.hospital_id,
      employee_id: user.employee_id,
    },
    config.jwtSecret,
    { expiresIn: '12h' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const USERNAME_RULE =
  'Username must be 3-40 characters: lowercase letters, numbers, dots, dashes, or underscores.';

export function requireAuth(...roles) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'missing token' });
    try {
      const payload = verifyToken(token);
      req.user = {
        user_id: payload.sub,
        username: payload.username,
        role: payload.role,
        org_id: payload.org_id ?? null,
        hospital_id: payload.hospital_id ?? null,
        employee_id: payload.employee_id ?? null,
      };
    } catch {
      return res.status(401).json({ error: 'invalid token' });
    }
    if (roles.length && !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'forbidden for role ' + req.user.role });
    }
    next();
  };
}

export function authRoutes() {
  return async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'username and password required' });
    try {
      const { rows } = await pool.query('SELECT * FROM authenticate($1, $2)', [username, password]);
      if (!rows.length) return res.status(401).json({ error: 'invalid username or password' });
      const user = rows[0];
      res.json({
        token: signToken(user),
        user: {
          username: user.username,
          role: user.role,
          org_id: user.org_id,
          hospital_id: user.hospital_id,
          employee_id: user.employee_id,
        },
      });
    } catch (err) {
      console.error('login error', err);
      res.status(500).json({ error: 'login failed' });
    }
  };
}
