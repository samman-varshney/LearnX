import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../config/db.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();

function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, name: user.name },
    env.jwtSecret,
    { expiresIn: '7d' }
  );
}

function serializeUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    streakCount: row.streak_count,
    lastStudyDate: row.last_study_date,
    createdAt: row.created_at,
  };
}

router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!name || !email || password.length < 6) {
      throw httpError(400, 'Name, valid email, and password (min 6 characters) are required.');
    }

    const existing = await query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rowCount > 0) {
      throw httpError(409, 'An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const { rows } = await query(
      `INSERT INTO users (name, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, name, email, streak_count, last_study_date, created_at`,
      [name, email, passwordHash]
    );

    const user = serializeUser(rows[0]);
    const token = signToken(user);
    res.status(201).json({ token, user });
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      throw httpError(400, 'Email and password are required.');
    }

    const { rows } = await query(
      `SELECT id, name, email, password_hash, streak_count, last_study_date, created_at
       FROM users WHERE email = $1`,
      [email]
    );

    if (rows.length === 0) {
      throw httpError(401, 'Invalid email or password.');
    }

    const row = rows[0];
    const valid = await bcrypt.compare(password, row.password_hash);
    if (!valid) {
      throw httpError(401, 'Invalid email or password.');
    }

    const user = serializeUser(row);
    const token = signToken(user);
    res.json({ token, user });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT id, name, email, streak_count, last_study_date, created_at
       FROM users WHERE id = $1`,
      [req.user.id]
    );
    if (rows.length === 0) {
      throw httpError(404, 'User not found.');
    }
    res.json({ user: serializeUser(rows[0]) });
  })
);

export default router;
