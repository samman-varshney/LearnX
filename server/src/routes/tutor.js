import { Router } from 'express';
import { query, withTransaction } from '../config/db.js';
import { requireAuth, requireStudent } from '../middleware/auth.js';
import { queryTutorWithAi, streamTutorWithAi } from '../services/aiClient.js';
import { enforceDailyQuota, getAiConfig, getDailyUsageCount } from '../services/governance.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireStudent);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function serializeSession(row) {
  return {
    id: row.id,
    subjectId: row.subject_id,
    subjectTitle: row.subject_title || undefined,
    title: row.title,
    scopeDocumentId: row.scope_document_id || null,
    scopeDocumentName: row.scope_document_name || null,
    scopeTopicId: row.scope_topic_id || null,
    scopeTopicTitle: row.scope_topic_title || null,
    messageCount: Number(row.message_count ?? 0),
    lastMessageAt: row.last_message_at || row.created_at,
    createdAt: row.created_at,
  };
}

function serializeMessage(row) {
  let citations = [];
  if (Array.isArray(row.citations)) {
    citations = row.citations;
  } else if (typeof row.citations === 'string') {
    try {
      const parsed = JSON.parse(row.citations);
      if (Array.isArray(parsed)) citations = parsed;
    } catch {
      citations = [];
    }
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    citations,
    createdAt: row.created_at,
  };
}

async function resolveValidatedScope({
  userId,
  subjectId,
  scopeDocumentId,
  scopeTopicId,
}) {
  let finalDocId = scopeDocumentId || null;
  let finalTopicId = scopeTopicId || null;
  let pageStart = null;
  let pageEnd = null;

  if (finalTopicId) {
    if (!UUID_REGEX.test(finalTopicId)) {
      throw httpError(400, 'Invalid scopeTopicId.');
    }
    const topicRes = await query(
      `SELECT t.id, t.document_id, t.page_start, t.page_end
       FROM topics t
       JOIN subjects s ON s.id = t.subject_id
       WHERE t.id = $1 AND t.subject_id = $2 AND s.user_id = $3`,
      [finalTopicId, subjectId, userId]
    );
    if (topicRes.rowCount === 0) {
      throw httpError(404, 'Selected scope topic not found in this subject.');
    }
    const topic = topicRes.rows[0];
    finalDocId = topic.document_id;
    pageStart = topic.page_start;
    pageEnd = topic.page_end;
  } else if (finalDocId) {
    if (!UUID_REGEX.test(finalDocId)) {
      throw httpError(400, 'Invalid scopeDocumentId.');
    }
    const docRes = await query(
      `SELECT id FROM documents WHERE id = $1 AND subject_id = $2 AND user_id = $3`,
      [finalDocId, subjectId, userId]
    );
    if (docRes.rowCount === 0) {
      throw httpError(404, 'Selected scope PDF not found in this subject.');
    }
  }

  return {
    scopeDocumentId: finalDocId,
    scopeTopicId: finalTopicId,
    pageStart,
    pageEnd,
  };
}

async function fetchSessionById(sessionId, userId) {
  const { rows } = await query(
    `SELECT ts.*,
            s.title AS subject_title,
            d.filename AS scope_document_name,
            t.title AS scope_topic_title,
            t.page_start AS scope_page_start,
            t.page_end AS scope_page_end,
            (SELECT COUNT(*)::int FROM tutor_messages tm WHERE tm.session_id = ts.id) AS message_count,
            (SELECT MAX(tm.created_at) FROM tutor_messages tm WHERE tm.session_id = ts.id) AS last_message_at
     FROM tutor_sessions ts
     JOIN subjects s ON s.id = ts.subject_id
     LEFT JOIN documents d ON d.id = ts.scope_document_id
     LEFT JOIN topics t ON t.id = ts.scope_topic_id
     WHERE ts.id = $1 AND ts.user_id = $2`,
    [sessionId, userId]
  );
  return rows[0] || null;
}

// List tutor threads (optionally filtered by subjectId) + daily quota
router.get(
  '/sessions',
  asyncHandler(async (req, res) => {
    const subjectId = String(req.query.subjectId || '').trim();
    const params = [req.user.id];
    let subjectFilter = '';
    if (subjectId) {
      if (!UUID_REGEX.test(subjectId)) {
        throw httpError(400, 'Invalid subjectId filter.');
      }
      params.push(subjectId);
      subjectFilter = 'AND ts.subject_id = $2';
    }

    const [{ rows }, config, usedToday] = await Promise.all([
      query(
        `SELECT ts.*,
                s.title AS subject_title,
                d.filename AS scope_document_name,
                t.title AS scope_topic_title,
                (SELECT COUNT(*)::int FROM tutor_messages tm WHERE tm.session_id = ts.id) AS message_count,
                (SELECT MAX(tm.created_at) FROM tutor_messages tm WHERE tm.session_id = ts.id) AS last_message_at
         FROM tutor_sessions ts
         JOIN subjects s ON s.id = ts.subject_id
         LEFT JOIN documents d ON d.id = ts.scope_document_id
         LEFT JOIN topics t ON t.id = ts.scope_topic_id
         WHERE ts.user_id = $1 ${subjectFilter}
         ORDER BY COALESCE(
           (SELECT MAX(tm.created_at) FROM tutor_messages tm WHERE tm.session_id = ts.id),
           ts.created_at
         ) DESC
         LIMIT 40`,
        params
      ),
      getAiConfig(),
      getDailyUsageCount(req.user.id, 'tutor'),
    ]);

    res.json({
      sessions: rows.map(serializeSession),
      quota: {
        used: usedToday,
        limit: config.maxTutorMsgsPerDay,
      },
    });
  })
);

// Create a new tutor thread scoped to a subject (and optional PDF or Topic)
router.post(
  '/sessions',
  asyncHandler(async (req, res) => {
    const subjectId = String(req.body?.subjectId || '').trim();
    const title = String(req.body?.title || 'Study Doubt Session').trim().slice(0, 120) || 'Study Doubt Session';
    const rawDocId = req.body?.scopeDocumentId ? String(req.body.scopeDocumentId).trim() : null;
    const rawTopicId = req.body?.scopeTopicId ? String(req.body.scopeTopicId).trim() : null;

    if (!UUID_REGEX.test(subjectId)) {
      throw httpError(400, 'A valid subjectId is required.');
    }

    const subjRes = await query(
      'SELECT id FROM subjects WHERE id = $1 AND user_id = $2',
      [subjectId, req.user.id]
    );
    if (subjRes.rowCount === 0) {
      throw httpError(404, 'Subject not found.');
    }

    const scope = await resolveValidatedScope({
      userId: req.user.id,
      subjectId,
      scopeDocumentId: rawDocId,
      scopeTopicId: rawTopicId,
    });

    const inserted = await query(
      `INSERT INTO tutor_sessions (user_id, subject_id, title, scope_document_id, scope_topic_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [req.user.id, subjectId, title, scope.scopeDocumentId, scope.scopeTopicId]
    );

    const fullRow = await fetchSessionById(inserted.rows[0].id, req.user.id);
    res.status(201).json({ session: serializeSession(fullRow) });
  })
);

// Update an existing session's scope (All Notes, Specific PDF, or Specific Topic)
router.patch(
  '/sessions/:sessionId/scope',
  asyncHandler(async (req, res) => {
    const { sessionId } = req.params;
    if (!UUID_REGEX.test(sessionId)) {
      throw httpError(400, 'Invalid sessionId.');
    }

    const existing = await fetchSessionById(sessionId, req.user.id);
    if (!existing) {
      throw httpError(404, 'Tutor session not found.');
    }

    const rawDocId = req.body?.scopeDocumentId ? String(req.body.scopeDocumentId).trim() : null;
    const rawTopicId = req.body?.scopeTopicId ? String(req.body.scopeTopicId).trim() : null;

    const scope = await resolveValidatedScope({
      userId: req.user.id,
      subjectId: existing.subject_id,
      scopeDocumentId: rawDocId,
      scopeTopicId: rawTopicId,
    });

    await query(
      `UPDATE tutor_sessions
       SET scope_document_id = $3,
           scope_topic_id = $4
       WHERE id = $1 AND user_id = $2`,
      [sessionId, req.user.id, scope.scopeDocumentId, scope.scopeTopicId]
    );

    const updated = await fetchSessionById(sessionId, req.user.id);
    res.json({ session: serializeSession(updated) });
  })
);

// Delete a tutor thread
router.delete(
  '/sessions/:sessionId',
  asyncHandler(async (req, res) => {
    if (!UUID_REGEX.test(req.params.sessionId)) {
      throw httpError(400, 'Invalid sessionId.');
    }
    const { rowCount } = await query(
      'DELETE FROM tutor_sessions WHERE id = $1 AND user_id = $2',
      [req.params.sessionId, req.user.id]
    );
    if (rowCount === 0) {
      throw httpError(404, 'Tutor session not found.');
    }
    res.json({ deleted: true });
  })
);

// Load messages for a tutor thread
router.get(
  '/sessions/:sessionId/messages',
  asyncHandler(async (req, res) => {
    const { sessionId } = req.params;
    if (!UUID_REGEX.test(sessionId)) {
      throw httpError(400, 'Invalid sessionId.');
    }

    const sessionRow = await fetchSessionById(sessionId, req.user.id);
    if (!sessionRow) {
      throw httpError(404, 'Tutor session not found.');
    }

    const { rows } = await query(
      `SELECT * FROM tutor_messages
       WHERE session_id = $1
       ORDER BY created_at ASC`,
      [sessionId]
    );

    res.json({
      session: serializeSession(sessionRow),
      messages: rows.map(serializeMessage),
    });
  })
);

async function prepareTutorMessageRequest(req) {
  const { sessionId } = req.params;
  if (!UUID_REGEX.test(sessionId)) {
    throw httpError(400, 'Invalid sessionId.');
  }

  const content = String(req.body?.content || '').trim();
  if (!content) {
    throw httpError(400, 'Message content cannot be empty.');
  }
  if (content.length > 15000) {
    throw httpError(400, 'Message must be 15000 characters or fewer.');
  }

  const sessionRow = await fetchSessionById(sessionId, req.user.id);
  if (!sessionRow) {
    throw httpError(404, 'Tutor session not found.');
  }

  const quota = await enforceDailyQuota(req.user.id, 'tutor');

  // Allow optional inline scope override if sent with the message
  const hasInlineScope =
    req.body?.scopeDocumentId !== undefined || req.body?.scopeTopicId !== undefined;

  let effectiveScope;
  if (hasInlineScope) {
    effectiveScope = await resolveValidatedScope({
      userId: req.user.id,
      subjectId: sessionRow.subject_id,
      scopeDocumentId: req.body?.scopeDocumentId ? String(req.body.scopeDocumentId).trim() : null,
      scopeTopicId: req.body?.scopeTopicId ? String(req.body.scopeTopicId).trim() : null,
    });
  } else {
    effectiveScope = {
      scopeDocumentId: sessionRow.scope_document_id || null,
      scopeTopicId: sessionRow.scope_topic_id || null,
      pageStart: sessionRow.scope_page_start || null,
      pageEnd: sessionRow.scope_page_end || null,
    };
  }

  const historyRes = await query(
    `SELECT role, content
     FROM tutor_messages
     WHERE session_id = $1
     ORDER BY created_at DESC
     LIMIT 6`,
    [sessionId]
  );
  const history = historyRes.rows.reverse().map((r) => ({
    role: r.role,
    content: r.content,
  }));

  return {
    sessionId,
    content,
    sessionRow,
    quota,
    hasInlineScope,
    effectiveScope,
    history,
  };
}

async function persistTutorTurn({
  sessionId,
  userId,
  sessionRow,
  content,
  aiRes,
  effectiveScope,
  hasInlineScope,
  quota,
}) {
  const derivedTitle =
    sessionRow.title === 'Study Doubt Session' && Number(sessionRow.message_count) === 0
      ? content.replace(/\s+/g, ' ').slice(0, 60) + (content.length > 60 ? '...' : '')
      : sessionRow.title;

  const saved = await withTransaction(async (client) => {
    if (hasInlineScope || derivedTitle !== sessionRow.title) {
      await client.query(
        `UPDATE tutor_sessions
         SET title = $3,
             scope_document_id = $4,
             scope_topic_id = $5
         WHERE id = $1 AND user_id = $2`,
        [
          sessionId,
          userId,
          derivedTitle,
          effectiveScope.scopeDocumentId,
          effectiveScope.scopeTopicId,
        ]
      );
    }

    const userInsert = await client.query(
      `INSERT INTO tutor_messages (session_id, role, content, citations)
       VALUES ($1, 'user', $2, '[]'::jsonb)
       RETURNING *`,
      [sessionId, content]
    );

    const assistantInsert = await client.query(
      `INSERT INTO tutor_messages (session_id, role, content, citations)
       VALUES ($1, 'assistant', $2, $3::jsonb)
       RETURNING *`,
      [sessionId, aiRes.answer || '', JSON.stringify(aiRes.citations || [])]
    );

    return {
      userRow: userInsert.rows[0],
      assistantRow: assistantInsert.rows[0],
    };
  });

  const refreshedSession = await fetchSessionById(sessionId, userId);

  return {
    session: serializeSession(refreshedSession),
    userMessage: serializeMessage(saved.userRow),
    assistantMessage: serializeMessage(saved.assistantRow),
    answeredFromNotes: Boolean(aiRes.answeredFromNotes),
    quota: { used: quota.used + 1, limit: quota.limit },
  };
}

// Send a student doubt and get a grounded RAG answer with verified citations
router.post(
  '/sessions/:sessionId/messages',
  asyncHandler(async (req, res) => {
    const {
      sessionId,
      content,
      sessionRow,
      quota,
      hasInlineScope,
      effectiveScope,
      history,
    } = await prepareTutorMessageRequest(req);

    // Call FastAPI BEFORE persisting messages so failed AI calls don't consume daily quota
    const aiRes = await queryTutorWithAi({
      userId: req.user.id,
      subjectId: sessionRow.subject_id,
      query: content,
      documentId: effectiveScope.scopeDocumentId,
      pageStart: effectiveScope.pageStart,
      pageEnd: effectiveScope.pageEnd,
      history,
    });

    const payload = await persistTutorTurn({
      sessionId,
      userId: req.user.id,
      sessionRow,
      content,
      aiRes,
      effectiveScope,
      hasInlineScope,
      quota,
    });

    res.status(201).json(payload);
  })
);

// Stream a student doubt answer word-by-word via Server-Sent Events (SSE)
router.post(
  '/sessions/:sessionId/messages/stream',
  asyncHandler(async (req, res) => {
    const {
      sessionId,
      content,
      sessionRow,
      quota,
      hasInlineScope,
      effectiveScope,
      history,
    } = await prepareTutorMessageRequest(req);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    const handleClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', handleClose);

    const writeSse = (event, data) => {
      if (!res.writableEnded && !abortController.signal.aborted) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const aiRes = await streamTutorWithAi({
        userId: req.user.id,
        subjectId: sessionRow.subject_id,
        query: content,
        documentId: effectiveScope.scopeDocumentId,
        pageStart: effectiveScope.pageStart,
        pageEnd: effectiveScope.pageEnd,
        history,
        signal: abortController.signal,
        onEvent: (event, data) => {
          if (event === 'status' || event === 'delta') {
            writeSse(event, data);
          }
        },
      });

      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }

      const payload = await persistTutorTurn({
        sessionId,
        userId: req.user.id,
        sessionRow,
        content,
        aiRes,
        effectiveScope,
        hasInlineScope,
        quota,
      });

      writeSse('done', payload);
      res.end();
    } catch (err) {
      if (abortController.signal.aborted || res.writableEnded) {
        return;
      }
      writeSse('error', { error: err.message || 'Failed to get tutor response' });
      res.end();
    } finally {
      res.off('close', handleClose);
    }
  })
);

export default router;
