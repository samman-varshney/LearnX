import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env'), override: true });

export const env = {
  port: Number(process.env.PORT || 5000),
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecret: process.env.JWT_SECRET || 'learnx-dev-secret-change-in-prod',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  aiServiceUrl: (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/$/, ''),
  aiServiceKey: process.env.AI_SERVICE_KEY || 'learnx-internal-key',
  cloudinaryUrl: process.env.CLOUDINARY_URL || '',
  adminName: process.env.ADMIN_NAME || 'LearnX Admin',
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  defaultLlmProvider: (process.env.LLM_PROVIDER || 'gemini').trim().toLowerCase(),
  defaultLlmModel:
    process.env.LLM_MODEL || process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash',
  defaultLlmFallbackModels: (
    process.env.LLM_FALLBACK_MODELS || 'gemini-3.5-flash-lite,gemini-3.8-flash'
  )
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean),
};
