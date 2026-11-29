import { env } from './config/env.js';
import { initSchema } from './config/db.js';
import { createApp } from './app.js';

async function start() {
  try {
    await initSchema();
  } catch (err) {
    console.warn('[startup] Could not verify DB schema yet:', err.message);
  }

  const app = createApp();
  app.listen(env.port, () => {
    console.log(`[server] LearnX Express API listening on http://localhost:${env.port}`);
  });
}

start();
