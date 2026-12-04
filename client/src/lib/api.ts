const TOKEN_KEY = 'learnx_token';

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const apiCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();

export function getCachedApiData<T>(path: string, maxAgeMs = 30000): T | null {
  const entry = apiCache.get(path);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > maxAgeMs) return null;
  return entry.data as T;
}

export function setCachedApiData<T>(path: string, data: T): void {
  apiCache.set(path, { data, timestamp: Date.now() });
}

export function invalidateApiCache(prefix?: string): void {
  if (!prefix) {
    apiCache.clear();
    return;
  }
  for (const key of apiCache.keys()) {
    if (key.startsWith(prefix)) {
      apiCache.delete(key);
    }
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
    apiCache.clear();
  }
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);

  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export interface StreamApiHandlers<TDone> {
  onStatus?: (stage: string) => void;
  onDelta?: (text: string) => void;
  onDone?: (payload: TDone) => void;
}

function parseSseBlock(block: string): { event: string; data: unknown } | null {
  const lines = block.split('\n');
  let event = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'event') {
      event = value || 'message';
    } else if (field === 'data') {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n');
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: { raw } };
  }
}

export async function streamApiRequest<TDone>(
  path: string,
  options: RequestInit = {},
  handlers: StreamApiHandlers<TDone> = {}
): Promise<TDone> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);

  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Accept', 'text/event-stream');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  if (!res.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let donePayload: TDone | null = null;

  const processBlock = (block: string) => {
    const parsed = parseSseBlock(block);
    if (!parsed) return;

    const payload = (parsed.data ?? {}) as Record<string, unknown>;
    if (parsed.event === 'error') {
      throw new Error(
        typeof payload.error === 'string' && payload.error
          ? payload.error
          : 'Failed to stream response'
      );
    }
    if (parsed.event === 'status' && typeof payload.stage === 'string') {
      handlers.onStatus?.(payload.stage);
    } else if (parsed.event === 'delta' && typeof payload.text === 'string') {
      handlers.onDelta?.(payload.text);
    } else if (parsed.event === 'done') {
      donePayload = parsed.data as TDone;
      handlers.onDone?.(donePayload);
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

    let boundaryIdx = buffer.indexOf('\n\n');
    while (boundaryIdx !== -1) {
      const block = buffer.slice(0, boundaryIdx);
      buffer = buffer.slice(boundaryIdx + 2);
      processBlock(block);
      boundaryIdx = buffer.indexOf('\n\n');
    }
  }

  const trailing = (buffer + decoder.decode()).trim();
  if (trailing) {
    processBlock(trailing);
  }

  if (donePayload === null) {
    throw new Error('Stream ended before receiving the final response.');
  }
  return donePayload;
}

/**
 * Cached GET helper with deduplication of concurrent identical requests.
 * Stores fresh data in an in-memory cache so navigating back renders instantaneously.
 */
export async function cachedApiRequest<T>(
  path: string,
  { ttlMs = 30000, forceRefresh = false }: { ttlMs?: number; forceRefresh?: boolean } = {}
): Promise<T> {
  if (!forceRefresh) {
    const cached = getCachedApiData<T>(path, ttlMs);
    if (cached !== null) return cached;
  }

  const inflight = inflightRequests.get(path);
  if (inflight) {
    return inflight as Promise<T>;
  }

  const promise = apiRequest<T>(path)
    .then((data) => {
      setCachedApiData(path, data);
      return data;
    })
    .finally(() => {
      inflightRequests.delete(path);
    });

  inflightRequests.set(path, promise);
  return promise;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'student' | 'admin';
  isActive?: boolean;
  lastActiveAt?: string | null;
  streakCount: number;
}

export interface AdminAiConfig {
  llmProvider: string;
  llmModel: string;
  llmFallbackModels: string[];
  maxUploadsPerDay: number;
  maxQuizzesPerDay: number;
  maxTutorMsgsPerDay: number;
  updatedAt: string;
}

export interface ProviderReadiness {
  id: string;
  label: string;
  envHint: string;
  configured: boolean;
  packageInstalled: boolean;
  ready: boolean;
  suggestedModels: string[];
}

export interface AdminAiConfigResponse {
  config: AdminAiConfig;
  providers: ProviderReadiness[];
  aiHealth: {
    ok?: boolean;
    database?: string;
    configSource?: string;
    llmConfigured?: boolean;
    llmProvider?: string;
    llmModel?: string;
    embeddingProvider?: string;
    embeddingModel?: string;
    error?: string;
  };
}

export interface AdminAiUsageResponse {
  summary: {
    days: number;
    totalCalls: number;
    llmCalls: number;
    embeddingCalls: number;
    totalEstimatedTokens: number;
    llmTokens: number;
    embeddingTokens: number;
    promptTokens: number;
    completionTokens: number;
    fallbackCount: number;
    errorCount: number;
    successCalls: number;
    fallbackSuccessCalls: number;
    failedCalls: number;
    avgDurationMs: number;
  };
  byDay: Array<{
    date: string;
    totalCalls: number;
    llmCalls: number;
    embeddingCalls: number;
    estimatedTokens: number;
    llmTokens: number;
    embeddingTokens: number;
    fallbackCount: number;
    errorCount: number;
  }>;
  byCallType: Array<{
    callType: 'llm' | 'embedding';
    calls: number;
    estimatedTokens: number;
    promptTokens: number;
    completionTokens: number;
    fallbackCount: number;
    errorCount: number;
  }>;
  byFeature: Array<{
    feature: string;
    calls: number;
    llmCalls: number;
    embeddingCalls: number;
    estimatedTokens: number;
    fallbackCount: number;
    errorCount: number;
  }>;
  byProviderModel: Array<{
    callType: 'llm' | 'embedding';
    provider: string;
    model: string;
    calls: number;
    estimatedTokens: number;
    fallbackCount: number;
    errorCount: number;
    avgDurationMs: number;
  }>;
  recentIncidents: Array<{
    id: string;
    callType: 'llm' | 'embedding';
    feature: string;
    provider: string;
    model: string;
    status: string;
    fallbackCount: number;
    errorCount: number;
    estimatedTokens: number;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

export interface AdminUserRecord {
  id: string;
  name: string;
  email: string;
  role: 'student' | 'admin';
  isActive: boolean;
  lastActiveAt: string | null;
  createdAt: string;
  pdfCount: number;
  uploadsToday: number;
  aiCallsToday: number;
  aiLlmCallsToday: number;
  aiEmbeddingCallsToday: number;
  sharedSubjectCount: number;
}

export interface AdminUsersResponse {
  users: AdminUserRecord[];
  pagination: PaginationMeta;
}

export interface AdminSharedSubject {
  id: string;
  title: string;
  shareToken: string | null;
  shareEnabled: boolean;
  createdAt: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
}

export interface AdminSharedSubjectsResponse {
  subjects: AdminSharedSubject[];
}

export interface Subject {
  id: string;
  title: string;
  description: string;
  documentCount: number;
  topicCount: number;
  avgMastery: number;
  createdAt: string;
}

export interface StudyDocument {
  id: string;
  subjectId: string;
  filename: string;
  fileUrl?: string | null;
  pageCount: number;
  status: 'uploading' | 'processing' | 'ready' | 'failed';
  errorMessage?: string | null;
  topicCount: number;
  createdAt: string;
}

export interface Topic {
  id: string;
  subjectId: string;
  documentId: string;
  documentName?: string;
  title: string;
  summary: string;
  pageStart: number;
  pageEnd: number;
  chunkCount: number;
  masteryScore: number;
  status: 'unassessed' | 'needs_focus' | 'developing' | 'mastered';
  attemptsCount: number;
  nextReviewDate: string | null;
}

export interface TopicChunk {
  id: string;
  pageNumber: number;
  chunkIndex: number;
  content: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedTopicsResponse {
  topics: Topic[];
  pagination: PaginationMeta;
}

export interface QuotaInfo {
  used: number;
  limit: number;
}

export interface SourceCitation {
  sourceIndex?: number;
  chunkId?: string;
  documentId: string;
  documentName: string;
  pageNumber: number;
  chunkIndex?: number;
  excerpt: string;
  similarity?: number;
}

export interface QuizQuestion {
  index: number;
  topicId: string;
  topicTitle: string;
  question: string;
  options: string[];
}

export interface QuizData {
  id: string;
  subjectId: string;
  subjectTitle?: string;
  mode: 'topic' | 'adaptive' | 'revision';
  topicId: string | null;
  topicTitle: string;
  documentName?: string;
  questionCount: number;
  questions: QuizQuestion[];
  createdAt: string;
}

export interface QuizAttemptResult {
  questionIndex: number;
  topicId: string;
  topicTitle: string;
  question: string;
  options: string[];
  selectedIndex: number;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
  citation: SourceCitation | null;
}

export interface QuizTopicDelta {
  topicId: string;
  topicTitle: string;
  oldMastery: number;
  newMastery: number;
  delta: number;
  status: string;
}

export interface QuizAttempt {
  id: string;
  quizId: string;
  subjectId: string;
  mode: string;
  topicId: string | null;
  topicTitle: string;
  scorePercent: number;
  correctCount: number;
  totalQuestions: number;
  timeSpentSec: number;
  topicDeltas?: QuizTopicDelta[];
  completedAt: string;
  results: QuizAttemptResult[];
}

export interface QuizHistoryItem {
  attemptId: string;
  quizId: string;
  mode: string;
  topicId: string | null;
  topicTitle: string;
  questionCount: number;
  scorePercent: number;
  timeSpentSec: number;
  completedAt: string;
}

export interface TutorSession {
  id: string;
  subjectId: string;
  subjectTitle?: string;
  title: string;
  scopeDocumentId: string | null;
  scopeDocumentName: string | null;
  scopeTopicId: string | null;
  scopeTopicTitle: string | null;
  messageCount: number;
  lastMessageAt: string;
  createdAt: string;
}

export interface TutorMessage {
  id: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  citations: SourceCitation[];
  createdAt: string;
}
