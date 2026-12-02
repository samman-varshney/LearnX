import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import { env } from './env.js';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (!env.databaseUrl) {
  console.warn('[db] Warning: DATABASE_URL is not set. Database queries will fail until configured.');
}

const isRemote = env.databaseUrl && !env.databaseUrl.includes('localhost') && !env.databaseUrl.includes('127.0.0.1');

export const pool = new Pool({
  connectionString: env.databaseUrl || undefined,
  ssl: isRemote ? { rejectUnauthorized: false } : false,
});

export async function query(text, params) {
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function initSchema() {
  if (!env.databaseUrl) return;
  const schemaPath = path.resolve(__dirname, '../../../db/schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf-8');
  await pool.query(sql);
  await pool.query(
    `INSERT INTO system_ai_config (id, llm_provider, llm_model, llm_fallback_models)
     VALUES (1, $1, $2, $3::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [
      env.defaultLlmProvider || 'gemini',
      env.defaultLlmModel || 'gemini-3.8-flash',
      JSON.stringify(env.defaultLlmFallbackModels),
    ]
  );
  console.log('[db] Unified PostgreSQL + pgvector schema verified.');
}
