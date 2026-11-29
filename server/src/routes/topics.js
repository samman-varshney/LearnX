import { Router } from 'express';
import { query, withTransaction } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(requireAuth);

function serializeTopic(row) {
  return {
    id: row.id,
    subjectId: row.subject_id,
    documentId: row.document_id,
    documentName: row.document_name,
    title: row.title,
    summary: row.summary,
    pageStart: row.page_start,
    pageEnd: row.page_end,
    chunkCount: row.chunk_count,
    masteryScore: row.mastery_score ?? 0,
    status: row.status ?? 'unassessed',
    attemptsCount: row.attempts_count ?? 0,
    nextReviewDate: row.next_review_date ?? null,
    createdAt: row.created_at,
  };
}

router.get(
  '/subject/:subjectId',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT t.*,
              d.filename AS document_name,
              p.mastery_score,
              p.status,
              p.attempts_count,
              p.next_review_date
       FROM topics t
       JOIN documents d ON d.id = t.document_id
       LEFT JOIN user_topic_progress p ON p.topic_id = t.id AND p.user_id = $2
       WHERE t.subject_id = $1 AND d.user_id = $2
       ORDER BY d.created_at DESC, t.page_start ASC`,
      [req.params.subjectId, req.user.id]
    );
    res.json({ topics: rows.map(serializeTopic) });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const title = req.body?.title !== undefined ? String(req.body.title).trim() : undefined;
    const summary = req.body?.summary !== undefined ? String(req.body.summary).trim() : undefined;

    if (title !== undefined && !title) {
      throw httpError(400, 'Topic title cannot be empty.');
    }

    const { rows } = await query(
      `UPDATE topics t
       SET title = COALESCE($3, t.title),
           summary = COALESCE($4, t.summary)
       FROM subjects s
       WHERE t.id = $1 AND t.subject_id = s.id AND s.user_id = $2
       RETURNING t.*`,
      [req.params.id, req.user.id, title ?? null, summary ?? null]
    );

    if (rows.length === 0) {
      throw httpError(404, 'Topic not found.');
    }
    res.json({ topic: serializeTopic(rows[0]) });
  })
);

router.post(
  '/merge',
  asyncHandler(async (req, res) => {
    const topicIds = Array.isArray(req.body?.topicIds) ? req.body.topicIds : [];
    const title = String(req.body?.title || '').trim();

    if (topicIds.length < 2 || !title) {
      throw httpError(400, 'Provide at least two topicIds and a merged topic title.');
    }

    const merged = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT t.*
         FROM topics t
         JOIN subjects s ON s.id = t.subject_id
         WHERE t.id = ANY($1::uuid[]) AND s.user_id = $2`,
        [topicIds, req.user.id]
      );

      if (rows.length !== topicIds.length) {
        throw httpError(404, 'One or more topics were not found.');
      }

      const documentIds = new Set(rows.map((r) => r.document_id));
      if (documentIds.size !== 1) {
        throw httpError(400, 'Merged topics must belong to the same PDF document.');
      }

      const subjectId = rows[0].subject_id;
      const documentId = rows[0].document_id;
      const pageStart = Math.min(...rows.map((r) => r.page_start));
      const pageEnd = Math.max(...rows.map((r) => r.page_end));
      const summary = rows.map((r) => r.summary).filter(Boolean).join(' ').slice(0, 400);

      const countRes = await client.query(
        `SELECT COUNT(*)::int AS cnt
         FROM document_chunks
         WHERE document_id = $1 AND page_number BETWEEN $2 AND $3`,
        [documentId, pageStart, pageEnd]
      );
      const chunkCount = countRes.rows[0]?.cnt ?? 0;

      const inserted = await client.query(
        `INSERT INTO topics (subject_id, document_id, title, summary, page_start, page_end, chunk_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [subjectId, documentId, title, summary, pageStart, pageEnd, chunkCount]
      );

      const newTopic = inserted.rows[0];
      await client.query(
        `INSERT INTO user_topic_progress (user_id, subject_id, topic_id)
         VALUES ($1, $2, $3)`,
        [req.user.id, subjectId, newTopic.id]
      );

      await client.query('DELETE FROM topics WHERE id = ANY($1::uuid[])', [topicIds]);
      return newTopic;
    });

    res.status(201).json({ topic: serializeTopic(merged) });
  })
);

router.get(
  '/:id/chunks',
  asyncHandler(async (req, res) => {
    const topicRes = await query(
      `SELECT t.*, d.filename AS document_name
       FROM topics t
       JOIN documents d ON d.id = t.document_id
       WHERE t.id = $1 AND d.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (topicRes.rowCount === 0) {
      throw httpError(404, 'Topic not found.');
    }

    const topic = topicRes.rows[0];
    const { rows } = await query(
      `SELECT id, page_number, chunk_index, content
       FROM document_chunks
       WHERE document_id = $1 AND page_number BETWEEN $2 AND $3
       ORDER BY page_number ASC, chunk_index ASC
       LIMIT 60`,
      [topic.document_id, topic.page_start, topic.page_end]
    );

    res.json({
      topic: serializeTopic(topic),
      chunks: rows.map((r) => ({
        id: r.id,
        pageNumber: r.page_number,
        chunkIndex: r.chunk_index,
        content: r.content,
      })),
    });
  })
);

export default router;
