import bcrypt from 'bcryptjs';
import { query } from '../config/db.js';
import { env } from '../config/env.js';

/**
 * Idempotently ensure the configured admin account exists and has role='admin'.
 * Credentials are read strictly from environment variables (ADMIN_EMAIL / ADMIN_PASSWORD).
 */
export async function ensureAdminUser({ resetPassword = false } = {}) {
  if (!env.databaseUrl) {
    return { skipped: true, reason: 'DATABASE_URL not configured' };
  }
  if (!env.adminEmail || !env.adminPassword) {
    console.warn(
      '[admin-seed] ADMIN_EMAIL or ADMIN_PASSWORD not set; skipping admin bootstrap.'
    );
    return { skipped: true, reason: 'ADMIN_EMAIL or ADMIN_PASSWORD not set' };
  }

  const existing = await query(
    'SELECT id, email, role, is_active FROM users WHERE email = $1',
    [env.adminEmail]
  );

  if (existing.rows.length > 0) {
    const user = existing.rows[0];
    if (resetPassword) {
      const passwordHash = await bcrypt.hash(env.adminPassword, 10);
      await query(
        `UPDATE users
         SET name = $2, password_hash = $3, role = 'admin', is_active = TRUE
         WHERE id = $1`,
        [user.id, env.adminName, passwordHash]
      );
    } else if (user.role !== 'admin' || !user.is_active) {
      await query(
        `UPDATE users
         SET role = 'admin', is_active = TRUE
         WHERE id = $1`,
        [user.id]
      );
    }
    return { created: false, email: env.adminEmail, id: user.id };
  }

  const passwordHash = await bcrypt.hash(env.adminPassword, 10);
  const { rows } = await query(
    `INSERT INTO users (name, email, password_hash, role, is_active)
     VALUES ($1, $2, $3, 'admin', TRUE)
     RETURNING id, email`,
    [env.adminName, env.adminEmail, passwordHash]
  );
  console.log(`[admin-seed] Created admin account: ${rows[0].email}`);
  return { created: true, email: rows[0].email, id: rows[0].id };
}
