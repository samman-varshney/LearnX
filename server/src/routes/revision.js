import { Router } from 'express';
import { query } from '../config/db.js';
import { requireAuth, requireStudent } from '../middleware/auth.js';
import { generateQuizWithAi } from '../services/aiClient.js';
import { enforceDailyQuota } from '../services/governance.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireStudent);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DUE_TOPIC_QUERY = `
  SELECT t.id, t.subject_id, t.document_id, t.title, t.page_start, t.page_end,
         t.chunk_count, s.title AS subject_title, d.filename AS document_name,
         COALESCE(p.mastery_score, 0) AS mastery_score,
         COALESCE(p.status, 'unassessed') AS status,
         COALESCE(p.attempts_count, 0) AS attempts_count,
         p.next_review_date,
         CASE
           WHEN p.next_review_date < CURRENT_DATE THEN 'overdue'
           WHEN p.next_review_date = CURRENT_DATE THEN 'due'
           ELSE 'new'
         END AS review_state
  FROM topics t
  JOIN subjects s ON s.id = t.subject_id AND s.user_id = $1
  JOIN documents d ON d.id = t.document_id AND d.status = 'ready'
  LEFT JOIN user_topic_progress p ON p.topic_id = t.id AND p.user_id = $1
  WHERE t.chunk_count > 0
    AND (p.next_review_date IS NULL OR p.next_review_date <= CURRENT_DATE)
`;

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `${DUE_TOPIC_QUERY}
       ORDER BY
         CASE
           WHEN p.next_review_date < CURRENT_DATE THEN 0
           WHEN p.next_review_date = CURRENT_DATE THEN 1
           ELSE 2
         END,
         p.next_review_date ASC NULLS LAST, s.title ASC, t.title ASC`,
      [req.user.id]
    );

    res.json({
      dueTopics: rows.map((row) => ({
        id: row.id,
        subjectId: row.subject_id,
        subjectTitle: row.subject_title,
        documentId: row.document_id,
        documentName: row.document_name,
        title: row.title,
        pageStart: row.page_start,
        pageEnd: row.page_end,
        chunkCount: row.chunk_count,
        masteryScore: row.mastery_score,
        status: row.status,
        attemptsCount: row.attempts_count,
        nextReviewDate: row.next_review_date,
        reviewState: row.review_state,
      })),
      summary: {
        dueCount: rows.length,
        overdueCount: rows.filter((row) => row.review_state === 'overdue').length,
        newCount: rows.filter((row) => row.review_state === 'new').length,
      },
    });
  })
);

router.post(
  '/:topicId/quiz',
  asyncHandler(async (req, res) => {
    const { topicId } = req.params;
    if (!UUID_REGEX.test(topicId)) {
      throw httpError(400, 'Invalid topicId.');
    }

    const topicRes = await query(
      `${DUE_TOPIC_QUERY}
       AND t.id = $2
       LIMIT 1`,
      [req.user.id, topicId]
    );
    if (topicRes.rowCount === 0) {
      throw httpError(404, 'Due topic not found or its study document is not ready.');
    }

    const topic = topicRes.rows[0];
    const quota = await enforceDailyQuota(req.user.id, 'quiz');
    const aiRes = await generateQuizWithAi({
      userId: req.user.id,
      subjectId: topic.subject_id,
      targets: [
        {
          topic_id: topic.id,
          topic_title: topic.title,
          document_id: topic.document_id,
          page_start: topic.page_start,
          page_end: topic.page_end,
          question_count: 5,
        },
      ],
    });

    const questions = Array.isArray(aiRes?.questions) ? aiRes.questions.slice(0, 5) : [];
    if (questions.length !== 5) {
      throw httpError(502, 'AI service did not return all five revision questions.');
    }

    const inserted = await query(
      `INSERT INTO quizzes (subject_id, user_id, mode, questions)
       VALUES ($1, $2, 'revision', $3::jsonb)
       RETURNING id, created_at`,
      [topic.subject_id, req.user.id, JSON.stringify(questions)]
    );

    res.status(201).json({
      quiz: {
        id: inserted.rows[0].id,
        subjectId: topic.subject_id,
        subjectTitle: topic.subject_title,
        mode: 'revision',
        topicId: topic.id,
        topicTitle: topic.title,
        documentName: topic.document_name,
        questionCount: questions.length,
        createdAt: inserted.rows[0].created_at,
      },
      quota: { used: quota.used + 1, limit: quota.limit },
    });
  })
);

export default router;
