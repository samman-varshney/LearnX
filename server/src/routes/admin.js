import { Router } from 'express';
import { query } from '../config/db.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { checkAiHealth } from '../services/aiClient.js';
import {
  FALLBACK_PROVIDER_CATALOG,
  getAiConfig,
  updateAiConfig,
} from '../services/governance.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireAdmin);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function parsePositiveInt(raw, fallback) {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

function buildUtcDateRange(days) {
  const result = [];
  const now = new Date();
  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const d = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset)
    );
    result.push(d.toISOString().slice(0, 10));
  }
  return result;
}

async function getAiGovernancePayload(configOverride = null) {
  const [config, aiHealth] = await Promise.all([
    configOverride ? Promise.resolve(configOverride) : getAiConfig(),
    checkAiHealth(),
  ]);
  const providers =
    Array.isArray(aiHealth?.providers) && aiHealth.providers.length > 0
      ? aiHealth.providers
      : FALLBACK_PROVIDER_CATALOG.map((p) => ({
          ...p,
          configured: false,
          packageInstalled: true,
          ready: false,
        }));

  return { config, providers, aiHealth };
}

router.get(
  '/ai-config',
  asyncHandler(async (_req, res) => {
    res.json(await getAiGovernancePayload());
  })
);

router.put(
  '/ai-config',
  asyncHandler(async (req, res) => {
    const updated = await updateAiConfig(req.body, req.user.id);
    res.json(await getAiGovernancePayload(updated));
  })
);

router.get(
  '/ai-usage',
  asyncHandler(async (req, res) => {
    const days = Math.min(30, Math.max(1, parsePositiveInt(req.query.days, 7)));

    const [totalsRes, dailyRes, callTypeRes, featureRes, providerModelRes, recentErrorsRes] =
      await Promise.all([
        query(
          `SELECT
             COUNT(*)::int AS total_calls,
             COUNT(*) FILTER (WHERE call_type = 'llm')::int AS llm_calls,
             COUNT(*) FILTER (WHERE call_type = 'embedding')::int AS embedding_calls,
             COALESCE(SUM(estimated_tokens), 0)::bigint AS total_estimated_tokens,
             COALESCE(SUM(estimated_tokens) FILTER (WHERE call_type = 'llm'), 0)::bigint AS llm_tokens,
             COALESCE(SUM(estimated_tokens) FILTER (WHERE call_type = 'embedding'), 0)::bigint AS embedding_tokens,
             COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
             COALESCE(SUM(completion_tokens), 0)::bigint AS completion_tokens,
             COALESCE(SUM(fallback_count), 0)::int AS fallback_count,
             COALESCE(SUM(error_count), 0)::int AS error_count,
             COUNT(*) FILTER (WHERE status = 'success')::int AS success_calls,
             COUNT(*) FILTER (WHERE status = 'fallback_success')::int AS fallback_success_calls,
             COUNT(*) FILTER (WHERE status = 'error')::int AS failed_calls,
             COALESCE(AVG(duration_ms), 0)::int AS avg_duration_ms
           FROM ai_usage_logs
           WHERE created_at >= (NOW() AT TIME ZONE 'UTC')::date - ($1::int - 1)`,
          [days]
        ),
        query(
          `SELECT
             TO_CHAR((created_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day,
             COUNT(*)::int AS total_calls,
             COUNT(*) FILTER (WHERE call_type = 'llm')::int AS llm_calls,
             COUNT(*) FILTER (WHERE call_type = 'embedding')::int AS embedding_calls,
             COALESCE(SUM(estimated_tokens), 0)::bigint AS estimated_tokens,
             COALESCE(SUM(estimated_tokens) FILTER (WHERE call_type = 'llm'), 0)::bigint AS llm_tokens,
             COALESCE(SUM(estimated_tokens) FILTER (WHERE call_type = 'embedding'), 0)::bigint AS embedding_tokens,
             COALESCE(SUM(fallback_count), 0)::int AS fallback_count,
             COALESCE(SUM(error_count), 0)::int AS error_count
           FROM ai_usage_logs
           WHERE created_at >= (NOW() AT TIME ZONE 'UTC')::date - ($1::int - 1)
           GROUP BY 1
           ORDER BY 1 ASC`,
          [days]
        ),
        query(
          `SELECT
             call_type,
             COUNT(*)::int AS calls,
             COALESCE(SUM(estimated_tokens), 0)::bigint AS estimated_tokens,
             COALESCE(SUM(prompt_tokens), 0)::bigint AS prompt_tokens,
             COALESCE(SUM(completion_tokens), 0)::bigint AS completion_tokens,
             COALESCE(SUM(fallback_count), 0)::int AS fallback_count,
             COALESCE(SUM(error_count), 0)::int AS error_count
           FROM ai_usage_logs
           WHERE created_at >= (NOW() AT TIME ZONE 'UTC')::date - ($1::int - 1)
           GROUP BY call_type
           ORDER BY call_type ASC`,
          [days]
        ),
        query(
          `SELECT
             feature,
             COUNT(*)::int AS calls,
             COUNT(*) FILTER (WHERE call_type = 'llm')::int AS llm_calls,
             COUNT(*) FILTER (WHERE call_type = 'embedding')::int AS embedding_calls,
             COALESCE(SUM(estimated_tokens), 0)::bigint AS estimated_tokens,
             COALESCE(SUM(fallback_count), 0)::int AS fallback_count,
             COALESCE(SUM(error_count), 0)::int AS error_count
           FROM ai_usage_logs
           WHERE created_at >= (NOW() AT TIME ZONE 'UTC')::date - ($1::int - 1)
           GROUP BY feature
           ORDER BY calls DESC`,
          [days]
        ),
        query(
          `SELECT
             call_type,
             provider,
             model,
             COUNT(*)::int AS calls,
             COALESCE(SUM(estimated_tokens), 0)::bigint AS estimated_tokens,
             COALESCE(SUM(fallback_count), 0)::int AS fallback_count,
             COALESCE(SUM(error_count), 0)::int AS error_count,
             COALESCE(AVG(duration_ms), 0)::int AS avg_duration_ms
           FROM ai_usage_logs
           WHERE created_at >= (NOW() AT TIME ZONE 'UTC')::date - ($1::int - 1)
           GROUP BY call_type, provider, model
           ORDER BY calls DESC, provider ASC`,
          [days]
        ),
        query(
          `SELECT
             id, call_type, feature, provider, model, status,
             fallback_count, error_count, estimated_tokens, error_message, created_at
           FROM ai_usage_logs
           WHERE created_at >= (NOW() AT TIME ZONE 'UTC')::date - ($1::int - 1)
             AND (status <> 'success' OR error_count > 0)
           ORDER BY created_at DESC
           LIMIT 10`,
          [days]
        ),
      ]);

    const t = totalsRes.rows[0] || {};
    const dayMap = new Map(dailyRes.rows.map((r) => [r.day, r]));
    const byDay = buildUtcDateRange(days).map((day) => {
      const row = dayMap.get(day);
      return {
        date: day,
        totalCalls: Number(row?.total_calls ?? 0),
        llmCalls: Number(row?.llm_calls ?? 0),
        embeddingCalls: Number(row?.embedding_calls ?? 0),
        estimatedTokens: Number(row?.estimated_tokens ?? 0),
        llmTokens: Number(row?.llm_tokens ?? 0),
        embeddingTokens: Number(row?.embedding_tokens ?? 0),
        fallbackCount: Number(row?.fallback_count ?? 0),
        errorCount: Number(row?.error_count ?? 0),
      };
    });

    res.json({
      summary: {
        days,
        totalCalls: Number(t.total_calls ?? 0),
        llmCalls: Number(t.llm_calls ?? 0),
        embeddingCalls: Number(t.embedding_calls ?? 0),
        totalEstimatedTokens: Number(t.total_estimated_tokens ?? 0),
        llmTokens: Number(t.llm_tokens ?? 0),
        embeddingTokens: Number(t.embedding_tokens ?? 0),
        promptTokens: Number(t.prompt_tokens ?? 0),
        completionTokens: Number(t.completion_tokens ?? 0),
        fallbackCount: Number(t.fallback_count ?? 0),
        errorCount: Number(t.error_count ?? 0),
        successCalls: Number(t.success_calls ?? 0),
        fallbackSuccessCalls: Number(t.fallback_success_calls ?? 0),
        failedCalls: Number(t.failed_calls ?? 0),
        avgDurationMs: Number(t.avg_duration_ms ?? 0),
      },
      byDay,
      byCallType: callTypeRes.rows.map((r) => ({
        callType: r.call_type,
        calls: Number(r.calls),
        estimatedTokens: Number(r.estimated_tokens),
        promptTokens: Number(r.prompt_tokens),
        completionTokens: Number(r.completion_tokens),
        fallbackCount: Number(r.fallback_count),
        errorCount: Number(r.error_count),
      })),
      byFeature: featureRes.rows.map((r) => ({
        feature: r.feature,
        calls: Number(r.calls),
        llmCalls: Number(r.llm_calls),
        embeddingCalls: Number(r.embedding_calls),
        estimatedTokens: Number(r.estimated_tokens),
        fallbackCount: Number(r.fallback_count),
        errorCount: Number(r.error_count),
      })),
      byProviderModel: providerModelRes.rows.map((r) => ({
        callType: r.call_type,
        provider: r.provider,
        model: r.model,
        calls: Number(r.calls),
        estimatedTokens: Number(r.estimated_tokens),
        fallbackCount: Number(r.fallback_count),
        errorCount: Number(r.error_count),
        avgDurationMs: Number(r.avg_duration_ms),
      })),
      recentIncidents: recentErrorsRes.rows.map((r) => ({
        id: r.id,
        callType: r.call_type,
        feature: r.feature,
        provider: r.provider,
        model: r.model,
        status: r.status,
        fallbackCount: Number(r.fallback_count),
        errorCount: Number(r.error_count),
        estimatedTokens: Number(r.estimated_tokens),
        errorMessage: r.error_message,
        createdAt: r.created_at,
      })),
    });
  })
);

router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || '').trim();
    const role = String(req.query.role || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim().toLowerCase();
    const requestedPage = parsePositiveInt(req.query.page, 1);
    const limit = Math.min(50, Math.max(1, parsePositiveInt(req.query.limit, 20)));

    const conditions = ['1 = 1'];
    const params = [];

    if (search) {
      params.push(`%${escapeLikePattern(search)}%`);
      conditions.push(`(u.name ILIKE $${params.length} ESCAPE '\\' OR u.email ILIKE $${params.length} ESCAPE '\\')`);
    }
    if (role === 'student' || role === 'admin') {
      params.push(role);
      conditions.push(`u.role = $${params.length}`);
    }
    if (status === 'active') {
      conditions.push('u.is_active = TRUE');
    } else if (status === 'suspended') {
      conditions.push('u.is_active = FALSE');
    }

    const whereClause = conditions.join(' AND ');
    const countRes = await query(
      `SELECT COUNT(*)::int AS total FROM users u WHERE ${whereClause}`,
      params
    );

    const total = countRes.rows[0]?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(requestedPage, totalPages);
    const offset = (page - 1) * limit;

    const dataParams = [...params, limit, offset];
    const { rows } = await query(
      `SELECT
         u.id,
         u.name,
         u.email,
         u.role,
         u.is_active,
         u.last_active_at,
         u.created_at,
         (SELECT COUNT(*)::int FROM documents d WHERE d.user_id = u.id) AS pdf_count,
         (SELECT COUNT(*)::int FROM documents d WHERE d.user_id = u.id AND d.status IN ('processing', 'ready') AND (d.created_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date) AS uploads_today,
         (SELECT COUNT(*)::int FROM ai_usage_logs a WHERE a.user_id = u.id AND (a.created_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date) AS ai_calls_today,
         (SELECT COUNT(*)::int FROM ai_usage_logs a WHERE a.user_id = u.id AND a.call_type = 'llm' AND (a.created_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date) AS ai_llm_calls_today,
         (SELECT COUNT(*)::int FROM ai_usage_logs a WHERE a.user_id = u.id AND a.call_type = 'embedding' AND (a.created_at AT TIME ZONE 'UTC')::date = (NOW() AT TIME ZONE 'UTC')::date) AS ai_embedding_calls_today,
         (SELECT COUNT(*)::int FROM subjects s WHERE s.user_id = u.id AND s.share_enabled = TRUE AND s.share_token IS NOT NULL) AS shared_subject_count
       FROM users u
       WHERE ${whereClause}
       ORDER BY u.created_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    res.json({
      users: rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        isActive: r.is_active,
        lastActiveAt: r.last_active_at,
        createdAt: r.created_at,
        pdfCount: Number(r.pdf_count ?? 0),
        uploadsToday: Number(r.uploads_today ?? 0),
        aiCallsToday: Number(r.ai_calls_today ?? 0),
        aiLlmCallsToday: Number(r.ai_llm_calls_today ?? 0),
        aiEmbeddingCallsToday: Number(r.ai_embedding_calls_today ?? 0),
        sharedSubjectCount: Number(r.shared_subject_count ?? 0),
      })),
      pagination: { page, limit, total, totalPages },
    });
  })
);

router.patch(
  '/users/:id/status',
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    if (!UUID_REGEX.test(userId)) {
      throw httpError(400, 'Invalid user ID.');
    }
    if (typeof req.body?.isActive !== 'boolean') {
      throw httpError(400, 'isActive boolean field is required.');
    }

    const nextActive = req.body.isActive;
    if (userId === req.user.id && !nextActive) {
      throw httpError(400, 'You cannot suspend your own active admin account.');
    }

    const { rows } = await query(
      `UPDATE users
       SET is_active = $2
       WHERE id = $1
       RETURNING id, name, email, role, is_active, last_active_at, created_at`,
      [userId, nextActive]
    );
    if (rows.length === 0) {
      throw httpError(404, 'User not found.');
    }

    const r = rows[0];
    res.json({
      user: {
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        isActive: r.is_active,
        lastActiveAt: r.last_active_at,
        createdAt: r.created_at,
      },
    });
  })
);

router.get(
  '/subjects/shared',
  asyncHandler(async (req, res) => {
    const search = String(req.query.search || '').trim();
    const userId = String(req.query.userId || '').trim();

    if (userId && !UUID_REGEX.test(userId)) {
      throw httpError(400, 'Invalid userId filter.');
    }

    const conditions = ['(s.share_token IS NOT NULL OR s.share_enabled = TRUE)'];
    const params = [];

    if (userId) {
      params.push(userId);
      conditions.push(`s.user_id = $${params.length}::uuid`);
    }
    if (search) {
      params.push(`%${escapeLikePattern(search)}%`);
      conditions.push(
        `(s.title ILIKE $${params.length} ESCAPE '\\' OR u.name ILIKE $${params.length} ESCAPE '\\' OR u.email ILIKE $${params.length} ESCAPE '\\')`
      );
    }

    const { rows } = await query(
      `SELECT
         s.id, s.title, s.share_token, s.share_enabled, s.created_at,
         u.id AS owner_id, u.name AS owner_name, u.email AS owner_email
       FROM subjects s
       JOIN users u ON u.id = s.user_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY s.created_at DESC
       LIMIT 100`,
      params
    );

    res.json({
      subjects: rows.map((r) => ({
        id: r.id,
        title: r.title,
        shareToken: r.share_token,
        shareEnabled: r.share_enabled,
        createdAt: r.created_at,
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        ownerEmail: r.owner_email,
      })),
    });
  })
);

router.post(
  '/subjects/:id/revoke-share',
  asyncHandler(async (req, res) => {
    const subjectId = req.params.id;
    if (!UUID_REGEX.test(subjectId)) {
      throw httpError(400, 'Invalid subject ID.');
    }

    const { rows } = await query(
      `UPDATE subjects
       SET share_token = NULL, share_enabled = FALSE
       WHERE id = $1
       RETURNING id, title, user_id`,
      [subjectId]
    );
    if (rows.length === 0) {
      throw httpError(404, 'Subject not found.');
    }

    res.json({
      revoked: true,
      subjectId: rows[0].id,
      title: rows[0].title,
    });
  })
);

export default router;
