import { Router } from 'express';
import { query, withTransaction } from '../config/db.js';
import { requireAuth, requireStudent } from '../middleware/auth.js';
import { generateQuizWithAi } from '../services/aiClient.js';
import { enforceDailyQuota, getAiConfig, getDailyUsageCount } from '../services/governance.js';
import {
  computeMasteryStatus,
  computeNextReview,
  computeUpdatedMastery,
} from '../services/mastery.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireStudent);

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_COUNTS = new Set([5, 10, 15]);

function parseQuestions(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function sanitizeQuestionsForQuiz(questions) {
  return questions.map((q, index) => ({
    index,
    topicId: q.topicId,
    topicTitle: q.topicTitle,
    question: q.question,
    options: Array.isArray(q.options) ? q.options : [],
  }));
}

function buildGradedResults(questions, selectedIndices) {
  let correctCount = 0;
  const results = questions.map((q, index) => {
    const rawSel = selectedIndices[index];
    const selectedIndex =
      Number.isInteger(rawSel) && rawSel >= 0 && rawSel <= 3 ? rawSel : -1;
    const correctIndex = Number(q.correctIndex ?? 0);
    const isCorrect = selectedIndex === correctIndex;
    if (isCorrect) correctCount += 1;

    return {
      questionIndex: index,
      topicId: q.topicId,
      topicTitle: q.topicTitle,
      question: q.question,
      options: Array.isArray(q.options) ? q.options : [],
      selectedIndex,
      correctIndex,
      isCorrect,
      explanation: q.explanation || '',
      citation: q.citation || null,
    };
  });

  const totalQuestions = questions.length;
  const scorePercent =
    totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;

  return { correctCount, totalQuestions, scorePercent, results };
}

function parseTopicDeltas(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function serializeAttempt(attemptRow, quizRow) {
  const questions = parseQuestions(quizRow.questions);
  const selectedIndices = Array.isArray(attemptRow.selected_indices)
    ? attemptRow.selected_indices
    : [];
  const graded = buildGradedResults(questions, selectedIndices);

  return {
    id: attemptRow.id,
    quizId: quizRow.id,
    subjectId: quizRow.subject_id,
    mode: quizRow.mode,
    topicId: questions[0]?.topicId || null,
    topicTitle: questions[0]?.topicTitle || 'Topic Quiz',
    scorePercent: attemptRow.score_percent,
    correctCount: graded.correctCount,
    totalQuestions: graded.totalQuestions,
    timeSpentSec: attemptRow.time_spent_sec,
    topicDeltas: parseTopicDeltas(attemptRow.topic_deltas),
    completedAt: attemptRow.completed_at,
    results: graded.results,
  };
}

// Generate a Topic-Focused MCQ Quiz (5, 10, or 15 questions)
router.post(
  '/generate',
  asyncHandler(async (req, res) => {
    const topicId = String(req.body?.topicId || '').trim();
    const questionCount = Number.parseInt(String(req.body?.questionCount ?? '5'), 10);

    if (!UUID_REGEX.test(topicId)) {
      throw httpError(400, 'A valid topicId is required.');
    }
    if (!ALLOWED_COUNTS.has(questionCount)) {
      throw httpError(400, 'questionCount must be 5, 10, or 15.');
    }

    const topicRes = await query(
      `SELECT t.*, d.status AS doc_status, d.filename AS document_name
       FROM topics t
       JOIN documents d ON d.id = t.document_id
       JOIN subjects s ON s.id = t.subject_id
       WHERE t.id = $1 AND s.user_id = $2`,
      [topicId, req.user.id]
    );
    if (topicRes.rowCount === 0) {
      throw httpError(404, 'Topic not found.');
    }

    const topic = topicRes.rows[0];
    if (topic.doc_status !== 'ready') {
      throw httpError(400, 'The PDF for this topic is not ready yet.');
    }
    if (Number(topic.chunk_count) <= 0) {
      throw httpError(400, 'This topic has no indexed chunks available for quiz generation.');
    }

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
          question_count: questionCount,
        },
      ],
    });

    const questions = Array.isArray(aiRes?.questions) ? aiRes.questions : [];
    if (questions.length === 0) {
      throw httpError(502, 'AI service returned no quiz questions.');
    }

    const inserted = await query(
      `INSERT INTO quizzes (subject_id, user_id, mode, questions)
       VALUES ($1, $2, 'topic', $3::jsonb)
       RETURNING *`,
      [topic.subject_id, req.user.id, JSON.stringify(questions)]
    );

    const quizRow = inserted.rows[0];
    res.status(201).json({
      quiz: {
        id: quizRow.id,
        subjectId: quizRow.subject_id,
        mode: quizRow.mode,
        topicId: topic.id,
        topicTitle: topic.title,
        documentName: topic.document_name,
        questionCount: questions.length,
        questions: sanitizeQuestionsForQuiz(questions),
        createdAt: quizRow.created_at,
      },
      quota: { used: quota.used + 1, limit: quota.limit },
    });
  })
);

// List recent topic quiz attempts for a subject + remaining daily quiz quota
router.get(
  '/subject/:subjectId',
  asyncHandler(async (req, res) => {
    const { subjectId } = req.params;
    if (!UUID_REGEX.test(subjectId)) {
      throw httpError(400, 'Invalid subjectId.');
    }

    const subjCheck = await query(
      'SELECT id FROM subjects WHERE id = $1 AND user_id = $2',
      [subjectId, req.user.id]
    );
    if (subjCheck.rowCount === 0) {
      throw httpError(404, 'Subject not found.');
    }

    const [{ rows }, config, usedToday] = await Promise.all([
      query(
        `SELECT qa.id AS attempt_id,
                qa.quiz_id,
                qa.score_percent,
                qa.time_spent_sec,
                qa.completed_at,
                q.mode,
                q.questions
         FROM quiz_attempts qa
         JOIN quizzes q ON q.id = qa.quiz_id
         WHERE qa.subject_id = $1 AND qa.user_id = $2
         ORDER BY qa.completed_at DESC
         LIMIT 12`,
        [subjectId, req.user.id]
      ),
      getAiConfig(),
      getDailyUsageCount(req.user.id, 'quiz'),
    ]);

    const recentAttempts = rows.map((r) => {
      const qs = parseQuestions(r.questions);
      return {
        attemptId: r.attempt_id,
        quizId: r.quiz_id,
        mode: r.mode,
        topicId: qs[0]?.topicId || null,
        topicTitle: qs[0]?.topicTitle || 'Topic Quiz',
        questionCount: qs.length,
        scorePercent: r.score_percent,
        timeSpentSec: r.time_spent_sec,
        completedAt: r.completed_at,
      };
    });

    res.json({
      recentAttempts,
      quota: {
        used: usedToday,
        limit: config.maxQuizzesPerDay,
      },
    });
  })
);

// Fetch an existing quiz (sanitized questions + latest attempt if already submitted)
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    if (!UUID_REGEX.test(req.params.id)) {
      throw httpError(400, 'Invalid quiz ID.');
    }

    const quizRes = await query(
      `SELECT q.*, s.title AS subject_title
       FROM quizzes q
       JOIN subjects s ON s.id = q.subject_id
       WHERE q.id = $1 AND q.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (quizRes.rowCount === 0) {
      throw httpError(404, 'Quiz not found.');
    }

    const quizRow = quizRes.rows[0];
    const questions = parseQuestions(quizRow.questions);

    const attemptRes = await query(
      `SELECT * FROM quiz_attempts
       WHERE quiz_id = $1 AND user_id = $2
       ORDER BY completed_at DESC
       LIMIT 1`,
      [quizRow.id, req.user.id]
    );

    res.json({
      quiz: {
        id: quizRow.id,
        subjectId: quizRow.subject_id,
        subjectTitle: quizRow.subject_title,
        mode: quizRow.mode,
        topicId: questions[0]?.topicId || null,
        topicTitle: questions[0]?.topicTitle || 'Topic Quiz',
        questionCount: questions.length,
        questions: sanitizeQuestionsForQuiz(questions),
        createdAt: quizRow.created_at,
      },
      latestAttempt:
        attemptRes.rowCount > 0 ? serializeAttempt(attemptRes.rows[0], quizRow) : null,
    });
  })
);

// Submit answers for deterministic instant grading
router.post(
  '/:id/submit',
  asyncHandler(async (req, res) => {
    if (!UUID_REGEX.test(req.params.id)) {
      throw httpError(400, 'Invalid quiz ID.');
    }

    const quizRes = await query(
      'SELECT * FROM quizzes WHERE id = $1 AND user_id = $2',
      [req.params.id, req.user.id]
    );
    if (quizRes.rowCount === 0) {
      throw httpError(404, 'Quiz not found.');
    }

    const quizRow = quizRes.rows[0];
    const questions = parseQuestions(quizRow.questions);
    const selectedIndices = Array.isArray(req.body?.selectedIndices)
      ? req.body.selectedIndices
      : null;

    if (!selectedIndices || selectedIndices.length !== questions.length) {
      throw httpError(
        400,
        `selectedIndices must be an array of length ${questions.length}.`
      );
    }

    const normalizedSelections = selectedIndices.map((val) => {
      if (val === null || val === undefined || val === -1) return -1;
      const num = Number(val);
      return Number.isInteger(num) && num >= 0 && num <= 3 ? num : -1;
    });

    const rawTime = Number.parseInt(String(req.body?.timeSpentSec ?? '0'), 10);
    const timeSpentSec = Number.isFinite(rawTime) && rawTime >= 0 ? Math.min(rawTime, 86400) : 0;

    const graded = buildGradedResults(questions, normalizedSelections);

    const attemptRow = await withTransaction(async (client) => {
      // Group per-topic accuracy and update user_topic_progress immediately
      const topicBuckets = new Map();
      for (const r of graded.results) {
        if (!r.topicId || !UUID_REGEX.test(String(r.topicId))) continue;
        const bucket = topicBuckets.get(r.topicId) || {
          topicId: r.topicId,
          topicTitle: r.topicTitle || 'Topic',
          correct: 0,
          total: 0,
        };
        bucket.total += 1;
        if (r.isCorrect) bucket.correct += 1;
        topicBuckets.set(r.topicId, bucket);
      }

      const topicDeltas = [];
      for (const bucket of topicBuckets.values()) {
        const newScore =
          bucket.total > 0 ? Math.round((bucket.correct / bucket.total) * 100) : 0;

        // Verify topic still exists before upserting progress
        const topicExists = await client.query(
          'SELECT id, title FROM topics WHERE id = $1 AND subject_id = $2',
          [bucket.topicId, quizRow.subject_id]
        );
        if (topicExists.rowCount === 0) continue;

        const existingRes = await client.query(
          `SELECT mastery_score, attempts_count, easiness_factor, interval_days, repetitions
           FROM user_topic_progress
           WHERE user_id = $1 AND topic_id = $2`,
          [req.user.id, bucket.topicId]
        );

        const prev = existingRes.rows[0];
        const oldMastery = prev ? Number(prev.mastery_score ?? 0) : 0;
        const prevAttempts = prev ? Number(prev.attempts_count ?? 0) : 0;
        const newMastery = computeUpdatedMastery(oldMastery, prevAttempts, newScore);
        const newStatus = computeMasteryStatus(newMastery);
        const review = computeNextReview({
          scorePercent: newScore,
          easinessFactor: prev?.easiness_factor,
          intervalDays: prev?.interval_days,
          repetitions: prev?.repetitions,
        });

        await client.query(
          `INSERT INTO user_topic_progress (
             user_id, subject_id, topic_id, mastery_score, status,
             attempts_count, easiness_factor, interval_days, repetitions,
             next_review_date, last_reviewed_at
           )
           VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $8, $9::date, NOW())
           ON CONFLICT (user_id, topic_id) DO UPDATE SET
             mastery_score = EXCLUDED.mastery_score,
             status = EXCLUDED.status,
             attempts_count = user_topic_progress.attempts_count + 1,
             easiness_factor = EXCLUDED.easiness_factor,
             interval_days = EXCLUDED.interval_days,
             repetitions = EXCLUDED.repetitions,
             next_review_date = EXCLUDED.next_review_date,
             last_reviewed_at = NOW()`,
          [
            req.user.id,
            quizRow.subject_id,
            bucket.topicId,
            newMastery,
            newStatus,
            review.easinessFactor,
            review.intervalDays,
            review.repetitions,
            review.nextReviewDate,
          ]
        );

        topicDeltas.push({
          topicId: bucket.topicId,
          topicTitle: topicExists.rows[0].title || bucket.topicTitle,
          oldMastery,
          newMastery,
          delta: newMastery - oldMastery,
          status: newStatus,
          nextReviewDate: review.nextReviewDate,
        });
      }

      const inserted = await client.query(
        `INSERT INTO quiz_attempts (
           quiz_id, user_id, subject_id, selected_indices,
           score_percent, topic_deltas, time_spent_sec
         )
         VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7)
         RETURNING *`,
        [
          quizRow.id,
          req.user.id,
          quizRow.subject_id,
          JSON.stringify(normalizedSelections),
          graded.scorePercent,
          JSON.stringify(topicDeltas),
          timeSpentSec,
        ]
      );
      return inserted.rows[0];
    });

    res.status(201).json({
      attempt: serializeAttempt(attemptRow, quizRow),
    });
  })
);

// Reopen a past attempt with full explanations and source citations
router.get(
  '/attempts/:attemptId',
  asyncHandler(async (req, res) => {
    if (!UUID_REGEX.test(req.params.attemptId)) {
      throw httpError(400, 'Invalid attempt ID.');
    }

    const { rows } = await query(
      `SELECT qa.*, q.id AS q_id, q.subject_id AS q_subject_id, q.mode AS q_mode, q.questions AS q_questions
       FROM quiz_attempts qa
       JOIN quizzes q ON q.id = qa.quiz_id
       WHERE qa.id = $1 AND qa.user_id = $2`,
      [req.params.attemptId, req.user.id]
    );

    if (rows.length === 0) {
      throw httpError(404, 'Quiz attempt not found.');
    }

    const row = rows[0];
    res.json({
      attempt: serializeAttempt(row, {
        id: row.q_id,
        subject_id: row.q_subject_id,
        mode: row.q_mode,
        questions: row.q_questions,
      }),
    });
  })
);

export default router;
