import multer from 'multer';
import { Router } from 'express';
import { query, withTransaction } from '../config/db.js';
import { requireAuth, requireStudent } from '../middleware/auth.js';
import { ingestDocumentWithAi } from '../services/aiClient.js';
import {
  deletePdfFromCloudinary,
  uploadPdfBufferToCloudinary,
} from '../services/cloudinary.js';
import { enforceDailyQuota } from '../services/governance.js';
import { asyncHandler, httpError } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireStudent);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      return cb(httpError(400, 'Only PDF files are supported.'));
    }
    cb(null, true);
  },
});

function serializeDocument(row) {
  return {
    id: row.id,
    subjectId: row.subject_id,
    filename: row.filename,
    fileUrl: row.storage_path?.startsWith('http') ? row.storage_path : null,
    pageCount: row.page_count,
    status: row.status,
    errorMessage: row.error_message,
    topicCount: Number(row.topic_count ?? 0),
    createdAt: row.created_at,
  };
}

async function runAsyncIngestion({ userId, subjectId, documentId, filename, fileUrl }) {
  try {
    const result = await ingestDocumentWithAi({
      userId,
      subjectId,
      documentId,
      documentName: filename,
      fileUrl,
    });

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE documents
         SET status = 'ready', page_count = $2, error_message = NULL
         WHERE id = $1`,
        [documentId, result.page_count || 0]
      );

      for (const topic of result.topics || []) {
        const topicRes = await client.query(
          `INSERT INTO topics (subject_id, document_id, title, summary, page_start, page_end, chunk_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            subjectId,
            documentId,
            topic.title,
            topic.summary || '',
            topic.page_start,
            topic.page_end,
            topic.chunk_count || 0,
          ]
        );

        await client.query(
          `INSERT INTO user_topic_progress (user_id, subject_id, topic_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (user_id, topic_id) DO NOTHING`,
          [userId, subjectId, topicRes.rows[0].id]
        );
      }
    });
  } catch (err) {
    console.error(`[ingest] Document ${documentId} failed:`, err.message);
    await query(
      `UPDATE documents SET status = 'failed', error_message = $2 WHERE id = $1`,
      [documentId, err.message.slice(0, 500)]
    );
  }
}

router.get(
  '/subject/:subjectId',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT d.*,
        (SELECT COUNT(*) FROM topics t WHERE t.document_id = d.id) AS topic_count
       FROM documents d
       WHERE d.subject_id = $1 AND d.user_id = $2
       ORDER BY d.created_at DESC`,
      [req.params.subjectId, req.user.id]
    );
    res.json({ documents: rows.map(serializeDocument) });
  })
);

router.post(
  '/subject/:subjectId',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw httpError(400, 'Please attach a PDF file.');
    }

    const subj = await query(
      'SELECT id FROM subjects WHERE id = $1 AND user_id = $2',
      [req.params.subjectId, req.user.id]
    );
    if (subj.rowCount === 0) {
      throw httpError(404, 'Subject not found.');
    }

    await enforceDailyQuota(req.user.id, 'upload');

    const uploaded = await uploadPdfBufferToCloudinary(
      req.file.buffer,
      req.file.originalname
    );

    const { rows } = await query(
      `INSERT INTO documents (subject_id, user_id, filename, storage_path, cloudinary_public_id, status)
       VALUES ($1, $2, $3, $4, $5, 'processing')
       RETURNING *`,
      [
        req.params.subjectId,
        req.user.id,
        req.file.originalname,
        uploaded.url,
        uploaded.publicId,
      ]
    );

    const doc = rows[0];

    setImmediate(() => {
      runAsyncIngestion({
        userId: req.user.id,
        subjectId: req.params.subjectId,
        documentId: doc.id,
        filename: doc.filename,
        fileUrl: uploaded.url,
      });
    });

    res.status(202).json({ document: serializeDocument(doc) });
  })
);

router.get(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT d.*,
        (SELECT COUNT(*) FROM topics t WHERE t.document_id = d.id) AS topic_count
       FROM documents d
       WHERE d.id = $1 AND d.user_id = $2`,
      [req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      throw httpError(404, 'Document not found.');
    }
    res.json({ document: serializeDocument(rows[0]) });
  })
);

router.post(
  '/:id/retry',
  asyncHandler(async (req, res) => {
    await enforceDailyQuota(req.user.id, 'upload');

    const updatedDoc = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT *
         FROM documents
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [req.params.id, req.user.id]
      );

      if (rows.length === 0) {
        throw httpError(404, 'Document not found.');
      }

      const doc = rows[0];
      if (doc.status !== 'failed') {
        throw httpError(400, 'Only failed documents can be retried.');
      }
      if (!doc.storage_path || !doc.storage_path.startsWith('http')) {
        throw httpError(
          400,
          'Uploaded PDF URL is unavailable for retry. Please delete and re-upload the file.'
        );
      }

      await client.query('DELETE FROM topics WHERE document_id = $1', [doc.id]);
      await client.query('DELETE FROM document_chunks WHERE document_id = $1', [doc.id]);

      const updated = await client.query(
        `UPDATE documents
         SET status = 'processing', error_message = NULL
         WHERE id = $1
         RETURNING *`,
        [doc.id]
      );
      return updated.rows[0];
    });

    setImmediate(() => {
      runAsyncIngestion({
        userId: req.user.id,
        subjectId: updatedDoc.subject_id,
        documentId: updatedDoc.id,
        filename: updatedDoc.filename,
        fileUrl: updatedDoc.storage_path,
      });
    });

    res.status(202).json({ document: serializeDocument(updatedDoc) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      'DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING cloudinary_public_id',
      [req.params.id, req.user.id]
    );
    if (rows.length === 0) {
      throw httpError(404, 'Document not found.');
    }
    if (rows[0].cloudinary_public_id) {
      await deletePdfFromCloudinary(rows[0].cloudinary_public_id);
    }
    res.json({ deleted: true });
  })
);

export default router;
