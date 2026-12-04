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

function parseSseFrame(frameText) {
  const lines = frameText.split('\n');
  let eventName = 'message';
  const dataLines = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'event') {
      eventName = value || 'message';
    } else if (field === 'data') {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) return null;
  const rawData = dataLines.join('\n');
  try {
    return { event: eventName, data: JSON.parse(rawData) };
  } catch {
    return { event: eventName, data: { raw: rawData } };
  }
}

export async function streamTutorWithAi({
  userId,
  subjectId,
  query,
  documentId = null,
  pageStart = null,
  pageEnd = null,
  history = [],
  signal,
  onEvent,
  timeoutMs = 180000,
}) {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      controller.abort(signal.reason);
    } else {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timer = setTimeout(() => controller.abort(new Error('AI tutor stream timed out')), timeoutMs);

  try {
    const response = await fetch(`${env.aiServiceUrl}/api/ai/tutor/query/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'X-Service-Key': env.aiServiceKey,
      },
      body: JSON.stringify({
        user_id: userId,
        subject_id: subjectId,
        query,
        document_id: documentId,
        page_start: pageStart,
        page_end: pageEnd,
        history,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const detail = data?.detail || data?.error || `AI service returned ${response.status}`;
      const err = new Error(detail);
      err.status = response.status >= 400 && response.status < 500 ? 400 : 502;
      throw err;
    }

    if (!response.body) {
      throw new Error('AI service returned an empty stream body.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let donePayload = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundaryIdx = buffer.indexOf('\n\n');
      while (boundaryIdx !== -1) {
        const frame = buffer.slice(0, boundaryIdx);
        buffer = buffer.slice(boundaryIdx + 2);
        const parsed = parseSseFrame(frame);
        if (parsed) {
          if (parsed.event === 'error') {
            throw new Error(parsed.data?.error || 'AI streaming failed');
          }
          if (parsed.event === 'done') {
            donePayload = parsed.data;
          }
          if (onEvent) {
            await onEvent(parsed.event, parsed.data);
          }
        }
        boundaryIdx = buffer.indexOf('\n\n');
      }
    }

    const trailing = (buffer + decoder.decode()).trim();
    if (trailing) {
      const parsed = parseSseFrame(trailing);
      if (parsed) {
        if (parsed.event === 'error') {
          throw new Error(parsed.data?.error || 'AI streaming failed');
        }
        if (parsed.event === 'done') {
          donePayload = parsed.data;
        }
        if (onEvent) {
          await onEvent(parsed.event, parsed.data);
        }
      }
    }

    if (!donePayload) {
      throw new Error('AI stream ended before completing the response.');
    }

    return donePayload;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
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
