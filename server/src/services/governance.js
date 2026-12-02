import { query } from '../config/db.js';
import { httpError } from '../utils/http.js';

export const ALLOWED_LLM_PROVIDERS = [
  'gemini',
  'openai',
  'openai_compatible',
  'groq',
  'openrouter',
  'ollama',
  'anthropic',
];

export const FALLBACK_PROVIDER_CATALOG = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    envHint: 'GEMINI_API_KEY',
    suggestedModels: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    envHint: 'OPENAI_API_KEY',
    suggestedModels: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
  },
  {
    id: 'groq',
    label: 'Groq',
    envHint: 'GROQ_API_KEY',
    suggestedModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    envHint: 'OPENROUTER_API_KEY',
    suggestedModels: ['google/gemini-2.5-flash', 'openai/gpt-4o-mini'],
  },
  {
    id: 'openai_compatible',
    label: 'OpenAI-Compatible',
    envHint: 'LLM_API_KEY + LLM_BASE_URL',
    suggestedModels: ['gpt-4o-mini'],
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    envHint: 'OLLAMA_BASE_URL',
    suggestedModels: ['llama3.2', 'qwen2.5:7b'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    envHint: 'ANTHROPIC_API_KEY',
    suggestedModels: ['claude-sonnet-4-20250514', 'claude-3-5-haiku-latest'],
  },
];

export function serializeAiConfig(row) {
  let fallbacks = [];
  if (Array.isArray(row.llm_fallback_models)) {
    fallbacks = row.llm_fallback_models.map((m) => String(m).trim()).filter(Boolean);
  } else if (typeof row.llm_fallback_models === 'string') {
    try {
      const parsed = JSON.parse(row.llm_fallback_models);
      if (Array.isArray(parsed)) {
        fallbacks = parsed.map((m) => String(m).trim()).filter(Boolean);
      }
    } catch {
      fallbacks = [];
    }
  }

  return {
    llmProvider: row.llm_provider,
    llmModel: row.llm_model,
    llmFallbackModels: fallbacks,
    maxUploadsPerDay: Number(row.max_uploads_per_day),
    maxQuizzesPerDay: Number(row.max_quizzes_per_day),
    maxTutorMsgsPerDay: Number(row.max_tutor_msgs_per_day),
    updatedAt: row.updated_at,
  };
}

const AI_CONFIG_CACHE_TTL_MS = 15_000;
let aiConfigCache = { value: null, expiresAt: 0 };

export function invalidateAiConfigCache() {
  aiConfigCache = { value: null, expiresAt: 0 };
}

export async function getAiConfig() {
  if (aiConfigCache.value && Date.now() < aiConfigCache.expiresAt) {
    return aiConfigCache.value;
  }
  const { rows } = await query('SELECT * FROM system_ai_config WHERE id = 1');
  let serialized;
  if (rows.length === 0) {
    const inserted = await query(
      `INSERT INTO system_ai_config (id) VALUES (1)
       ON CONFLICT (id) DO UPDATE SET id = 1
       RETURNING *`
    );
    serialized = serializeAiConfig(inserted.rows[0]);
  } else {
    serialized = serializeAiConfig(rows[0]);
  }
  aiConfigCache = { value: serialized, expiresAt: Date.now() + AI_CONFIG_CACHE_TTL_MS };
  return serialized;
}

function parsePositiveLimit(raw, fieldLabel) {
  const num = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(num) || num < 1 || num > 10000) {
    throw httpError(400, `${fieldLabel} must be an integer between 1 and 10000.`);
  }
  return num;
}

export async function updateAiConfig(body, adminUserId) {
  const llmProvider = String(body?.llmProvider || '').trim().toLowerCase();
  const llmModel = String(body?.llmModel || '').trim();
  const rawFallbacks = body?.llmFallbackModels;

  if (!ALLOWED_LLM_PROVIDERS.includes(llmProvider)) {
    throw httpError(
      400,
      `Unsupported llm_provider '${llmProvider}'. Supported: ${ALLOWED_LLM_PROVIDERS.join(', ')}`
    );
  }
  if (!llmModel || llmModel.length > 120) {
    throw httpError(400, 'llm_model is required (max 120 characters).');
  }

  let fallbacks = [];
  if (Array.isArray(rawFallbacks)) {
    fallbacks = rawFallbacks.map((m) => String(m).trim()).filter(Boolean);
  } else if (typeof rawFallbacks === 'string') {
    fallbacks = rawFallbacks
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
  } else if (rawFallbacks !== undefined) {
    throw httpError(400, 'llm_fallback_models must be an array of model names or comma-separated string.');
  }

  const maxUploadsPerDay = parsePositiveLimit(body?.maxUploadsPerDay, 'max_uploads_per_day');
  const maxQuizzesPerDay = parsePositiveLimit(body?.maxQuizzesPerDay, 'max_quizzes_per_day');
  const maxTutorMsgsPerDay = parsePositiveLimit(body?.maxTutorMsgsPerDay, 'max_tutor_msgs_per_day');

  const { rows } = await query(
    `INSERT INTO system_ai_config (
       id, llm_provider, llm_model, llm_fallback_models,
       max_uploads_per_day, max_quizzes_per_day, max_tutor_msgs_per_day,
       updated_at, updated_by
     )
     VALUES (1, $1, $2, $3::jsonb, $4, $5, $6, NOW(), $7)
     ON CONFLICT (id) DO UPDATE SET
       llm_provider = EXCLUDED.llm_provider,
       llm_model = EXCLUDED.llm_model,
       llm_fallback_models = EXCLUDED.llm_fallback_models,
       max_uploads_per_day = EXCLUDED.max_uploads_per_day,
       max_quizzes_per_day = EXCLUDED.max_quizzes_per_day,
       max_tutor_msgs_per_day = EXCLUDED.max_tutor_msgs_per_day,
       updated_at = NOW(),
       updated_by = EXCLUDED.updated_by
     RETURNING *`,
    [
      llmProvider,
      llmModel,
      JSON.stringify(fallbacks),
      maxUploadsPerDay,
      maxQuizzesPerDay,
      maxTutorMsgsPerDay,
      adminUserId || null,
    ]
  );

  const serialized = serializeAiConfig(rows[0]);
  aiConfigCache = { value: serialized, expiresAt: Date.now() + AI_CONFIG_CACHE_TTL_MS };
  return serialized;
}

export async function getDailyUsageCount(userId, action) {
  if (action === 'upload') {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS cnt
       FROM documents
       WHERE user_id = $1
         AND status IN ('processing', 'ready')
         AND (created_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date`,
      [userId]
    );
    return rows[0]?.cnt ?? 0;
  }

  if (action === 'quiz') {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS cnt
       FROM quizzes
       WHERE user_id = $1
         AND (created_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date`,
      [userId]
    );
    return rows[0]?.cnt ?? 0;
  }

  if (action === 'tutor') {
    const { rows } = await query(
      `SELECT COUNT(*)::int AS cnt
       FROM tutor_messages m
       JOIN tutor_sessions s ON s.id = m.session_id
       WHERE s.user_id = $1
         AND m.role = 'user'
         AND (m.created_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date`,
      [userId]
    );
    return rows[0]?.cnt ?? 0;
  }

  throw new Error(`Unknown quota action: ${action}`);
}

export async function enforceDailyQuota(userId, action) {
  const config = await getAiConfig();
  const used = await getDailyUsageCount(userId, action);

  const limitMap = {
    upload: { limit: config.maxUploadsPerDay, label: 'PDF uploads' },
    quiz: { limit: config.maxQuizzesPerDay, label: 'quiz generations' },
    tutor: { limit: config.maxTutorMsgsPerDay, label: 'AI tutor messages' },
  };
  const target = limitMap[action];
  if (!target) {
    throw new Error(`Unknown quota action: ${action}`);
  }

  if (used >= target.limit) {
    throw httpError(
      429,
      `Daily limit reached (${used}/${target.limit} ${target.label} used today). Limits reset at 00:00 UTC.`
    );
  }

  return { used, limit: target.limit };
}
