import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env.js';
import { query } from './config/db.js';
import { checkAiHealth } from './services/aiClient.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import subjectRoutes from './routes/subjects.js';
import documentRoutes from './routes/documents.js';
import topicRoutes from './routes/topics.js';
import quizRoutes from './routes/quizzes.js';
import revisionRoutes from './routes/revision.js';
import tutorRoutes from './routes/tutor.js';

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.clientOrigin, credentials: true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(morgan('dev'));

  app.get('/api/health', async (_req, res) => {
    let dbOk = false;
    try {
      await query('SELECT 1');
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const ai = await checkAiHealth();
    res.json({
      ok: dbOk,
      database: dbOk ? 'connected' : 'disconnected',
      aiService: ai,
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/subjects', subjectRoutes);
  app.use('/api/documents', documentRoutes);
  app.use('/api/topics', topicRoutes);
  app.use('/api/quizzes', quizRoutes);
  app.use('/api/revision', revisionRoutes);
  app.use('/api/tutor', tutorRoutes);

  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) {
      console.error('[server error]', err);
    }
    res.status(status).json({ error: err.message || 'Internal server error' });
  });

  return app;
}
