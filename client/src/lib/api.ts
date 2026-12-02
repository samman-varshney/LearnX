const TOKEN_KEY = 'learnx_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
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
