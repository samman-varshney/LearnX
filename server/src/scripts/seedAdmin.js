import { initSchema, pool } from '../config/db.js';
import { ensureAdminUser } from '../services/adminSeed.js';

async function main() {
  try {
    await initSchema();
    const res = await ensureAdminUser({ resetPassword: true });
    console.log('[seed:admin] Result:', res);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[seed:admin] Failed:', err);
  process.exit(1);
});
