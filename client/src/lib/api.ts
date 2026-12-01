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
  streakCount: number;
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
