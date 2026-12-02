import jwt from 'jsonwebtoken';
import { query } from '../config/db.js';
import { env } from '../config/env.js';

const ACTIVE_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  try {
    const { rows } = await query(
      `SELECT id, name, email, role, is_active, last_active_at
       FROM users
       WHERE id = $1`,
      [payload.sub]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    const userRow = rows[0];
    if (!userRow.is_active) {
      return res.status(403).json({
        error: 'Your account has been suspended. Please contact an administrator.',
      });
    }

    const lastActiveMs = userRow.last_active_at
      ? new Date(userRow.last_active_at).getTime()
      : 0;
    if (!lastActiveMs || Date.now() - lastActiveMs > ACTIVE_TOUCH_INTERVAL_MS) {
      query('UPDATE users SET last_active_at = NOW() WHERE id = $1', [userRow.id]).catch(
        () => {}
      );
    }

    req.user = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      role: userRow.role,
      isActive: userRow.is_active,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access required.' });
  }
  return next();
}

export function requireStudent(req, res, next) {
  if (req.user?.role !== 'student') {
    return res.status(403).json({
      error: 'Student workspace is restricted to student accounts.',
    });
  }
  return next();
}
