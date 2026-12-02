import { env } from '../config/env.js';

async function callAiService(endpoint, body, timeoutMs = 180000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${env.aiServiceUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Service-Key': env.aiServiceKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = data?.detail || data?.error || `AI service returned ${response.status}`;
      const err = new Error(detail);
      err.status = response.status >= 400 && response.status < 500 ? 400 : 502;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function ingestDocumentWithAi({ userId, subjectId, documentId, documentName, fileUrl }) {
  return callAiService('/api/ai/ingest', {
    user_id: userId,
    subject_id: subjectId,
    document_id: documentId,
    document_name: documentName,
    file_url: fileUrl,
  });
}

export async function generateQuizWithAi({ userId, subjectId, targets }) {
  return callAiService('/api/ai/quiz/generate', {
    user_id: userId,
    subject_id: subjectId,
    targets,
  });
}

export async function queryTutorWithAi({
  userId,
  subjectId,
  query,
  documentId = null,
  pageStart = null,
  pageEnd = null,
  history = [],
}) {
  return callAiService('/api/ai/tutor/query', {
    user_id: userId,
    subject_id: subjectId,
    query,
    document_id: documentId,
    page_start: pageStart,
    page_end: pageEnd,
    history,
  });
}

export async function checkAiHealth() {
  try {
    const res = await fetch(`${env.aiServiceUrl}/health`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { ok: false, status: res.status };
    return await res.json();
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
