import { Router } from 'express';
import { query } from '../config/db.js';
import { requireAuth, requireStudent } from '../middleware/auth.js';
import { deletePdfFromCloudinary } from '../services/cloudinary.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireStudent);

function serializeSubject(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    shareEnabled: row.share_enabled,
    shareToken: row.share_token,
    documentCount: Number(row.document_count ?? 0),
    topicCount: Number(row.topic_count ?? 0),
    avgMastery: row.avg_mastery !== null && row.avg_mastery !== undefined ? Math.round(Number(row.avg_mastery)) : 0,
    createdAt: row.created_at,
  };
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT s.*,
        (SELECT COUNT(*) FROM documents d WHERE d.subject_id = s.id) AS document_count,
        (SELECT COUNT(*) FROM topics t WHERE t.subject_id = s.id) AS topic_count,
        (SELECT AVG(p.mastery_score) FROM user_topic_progress p WHERE p.subject_id = s.id AND p.user_id = $1 AND p.attempts_count > 0) AS avg_mastery
       FROM subjects s
       WHERE s.user_id = $1
       ORDER BY s.created_at DESC`,
      [req.user.id]
    );
    res.json({ subjects: rows.map(serializeSubject) });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const title = String(req.body?.title || '').trim();
    const description = String(req.body?.description || '').trim();

    if (!title) {
      throw httpError(400, 'Subject title is required.');
    }

    const { rows } = await query(
      `INSERT INTO subjects (user_id, title, description)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [req.user.id, title, description]
    );
    res.status(201).json({ subject: serializeSubject(rows[0]) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT s.*,
        (SELECT COUNT(*) FROM documents d WHERE d.subject_id = s.id) AS document_count,
        (SELECT COUNT(*) FROM topics t WHERE t.subject_id = s.id) AS topic_count,
        (SELECT AVG(p.mastery_score) FROM user_topic_progress p WHERE p.subject_id = s.id AND p.user_id = $2 AND p.attempts_count > 0) AS avg_mastery
       FROM subjects s
       WHERE s.id = $1 AND s.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      throw httpError(404, 'Subject not found.');
    }
    res.json({ subject: serializeSubject(rows[0]) });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    const title = req.body?.title !== undefined ? String(req.body.title).trim() : undefined;
    const description = req.body?.description !== undefined ? String(req.body.description).trim() : undefined;

    if (title !== undefined && !title) {
      throw httpError(400, 'Subject title cannot be empty.');
    }

    const { rows } = await query(
      `UPDATE subjects
       SET title = COALESCE($3, title),
           description = COALESCE($4, description)
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [req.params.id, req.user.id, title ?? null, description ?? null]
    );
    if (rows.length === 0) {
      throw httpError(404, 'Subject not found.');
    }
    res.json({ subject: serializeSubject(rows[0]) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const docsRes = await query(
      'SELECT cloudinary_public_id FROM documents WHERE subject_id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    const { rowCount } = await query(
      'DELETE FROM subjects WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (rowCount === 0) {
      throw httpError(404, 'Subject not found.');
    }
    for (const row of docsRes.rows) {
      if (row.cloudinary_public_id) {
        await deletePdfFromCloudinary(row.cloudinary_public_id);
      }
    }
    res.json({ deleted: true });
  })
);

export default router;
