import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  GitMerge,
  History,
  Loader2,
  Maximize2,
  MoreVertical,
  Pencil,
  Play,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FolioIcon } from '@/components/brand/FolioIcon';
import {
  exitAppFullscreen,
  isFullscreenSupported,
  requestAppFullscreen,
} from '@/lib/fullscreen';
import {
  apiRequest,
  cachedApiRequest,
  getCachedApiData,
  getStoredToken,
  invalidateApiCache,
  type PaginatedTopicsResponse,
  type PaginationMeta,
  type QuizData,
  type QuizHistoryItem,
  type QuotaInfo,
  type StudyDocument,
  type Subject,
  type Topic,
  type TopicChunk,
} from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';

const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
const QUIZ_LENGTH_OPTIONS = [5, 10, 15] as const;

export function SubjectWorkspacePage() {
  const { subjectId } = useParams<{ subjectId: string }>();
  const navigate = useNavigate();
  const cachedSubj = subjectId
    ? getCachedApiData<{ subject: Subject }>(`/api/subjects/${subjectId}`, 60000)
    : null;
  const cachedDocs = subjectId
    ? getCachedApiData<{ documents: StudyDocument[] }>(
        `/api/documents/subject/${subjectId}`,
        60000
      )
    : null;

  const [subject, setSubject] = useState<Subject | null>(cachedSubj?.subject ?? null);
  const [documents, setDocuments] = useState<StudyDocument[]>(cachedDocs?.documents ?? []);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(!(cachedSubj && cachedDocs));
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [retryingDocIds, setRetryingDocIds] = useState<string[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Server-side topic search, file filter, and pagination state
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedDocId, setSelectedDocId] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(10);

  // Topic inline rename
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  // Topic merge selection (stored by ID so selection persists across pages)
  const [selectedTopicsMap, setSelectedTopicsMap] = useState<Record<string, Topic>>({});
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTitle, setMergeTitle] = useState('');
  const [merging, setMerging] = useState(false);

  // Chunk preview sheet
  const [previewTopic, setPreviewTopic] = useState<Topic | null>(null);
  const [previewChunks, setPreviewChunks] = useState<TopicChunk[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Topic quiz dialog & quiz history sheet
  const [quizTopic, setQuizTopic] = useState<Topic | null>(null);
  const [quizLength, setQuizLength] = useState<5 | 10 | 15>(5);
  const [generatingQuiz, setGeneratingQuiz] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [quizQuota, setQuizQuota] = useState<QuotaInfo | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [recentAttempts, setRecentAttempts] = useState<QuizHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [openMenuTopicId, setOpenMenuTopicId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Close topic 3-dot menu on outside click or Escape
  useEffect(() => {
    if (!openMenuTopicId) return;
    const close = () => setOpenMenuTopicId(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuTopicId]);

  // Debounce search input before hitting the server
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim();
      setDebouncedSearch((prev) => {
        if (prev !== trimmed) {
          setPage(1);
        }
        return trimmed;
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Reset filters when navigating between subjects
  useEffect(() => {
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedDocId('');
    setPage(1);
    setSelectedTopicsMap({});
  }, [subjectId]);

  const fetchTopics = useCallback(
    async (forceRefresh = false) => {
      if (!subjectId) return;
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (selectedDocId) params.set('documentId', selectedDocId);

      const url = `/api/topics/subject/${subjectId}?${params.toString()}`;
      const cached = !forceRefresh
        ? getCachedApiData<PaginatedTopicsResponse>(url, 60000)
        : null;
      if (cached) {
        setTopics(cached.topics);
        setPagination(cached.pagination);
      } else {
        setTopicsLoading(true);
      }

      try {
        const topicRes = await cachedApiRequest<PaginatedTopicsResponse>(url, {
          forceRefresh: forceRefresh || Boolean(cached),
        });
        setTopics(topicRes.topics);
        setPagination(topicRes.pagination);
        if (topicRes.pagination.page !== page) {
          setPage(topicRes.pagination.page);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load topics');
      } finally {
        setTopicsLoading(false);
      }
    },
    [subjectId, page, limit, debouncedSearch, selectedDocId]
  );

  const loadWorkspaceMeta = useCallback(
    async (forceRefresh = false) => {
      if (!subjectId) return;
      try {
        const [subjRes, docRes] = await Promise.all([
          cachedApiRequest<{ subject: Subject }>(`/api/subjects/${subjectId}`, {
            forceRefresh,
          }),
          cachedApiRequest<{ documents: StudyDocument[] }>(
            `/api/documents/subject/${subjectId}`,
            { forceRefresh }
          ),
        ]);
        setSubject(subjRes.subject);
        setDocuments(docRes.documents);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load workspace');
      } finally {
        setLoading(false);
      }
    },
    [subjectId]
  );

  const loadAll = useCallback(async () => {
    await Promise.all([loadWorkspaceMeta(true), fetchTopics(true)]);
  }, [loadWorkspaceMeta, fetchTopics]);

  useEffect(() => {
    loadWorkspaceMeta(Boolean(cachedSubj && cachedDocs));
  }, [loadWorkspaceMeta]);

  useEffect(() => {
    fetchTopics();
  }, [fetchTopics]);

  // Poll documents still processing
  useEffect(() => {
    const processingDocs = documents.filter((d) => d.status === 'processing');
    if (processingDocs.length === 0) return;

    const timer = setInterval(async () => {
      let finishedAny = false;
      for (const doc of processingDocs) {
        try {
          const res = await apiRequest<{ document: StudyDocument }>(
            `/api/documents/${doc.id}/status`
          );
          if (res.document.status !== 'processing') {
            finishedAny = true;
          }
        } catch {
          // ignore transient poll error
        }
      }
      if (finishedAny) {
        loadAll();
      }
    }, 2500);

    return () => clearInterval(timer);
  }, [documents, loadAll]);

  async function uploadPdf(file: File) {
    if (!subjectId) return;
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);

      const token = getStoredToken();
      const res = await fetch(`/api/documents/subject/${subjectId}`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'PDF upload failed');
      }
      invalidateApiCache(`/api/documents/subject/${subjectId}`);
      invalidateApiCache(`/api/subjects/${subjectId}`);
      setDocuments((prev) => [data.document, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload PDF');
    } finally {
      setUploading(false);
    }
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) uploadPdf(file);
    e.target.value = '';
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) uploadPdf(file);
  }

  async function handleRetryDoc(docId: string) {
    setRetryingDocIds((prev) => [...prev, docId]);
    setError(null);
    try {
      const res = await apiRequest<{ document: StudyDocument }>(`/api/documents/${docId}/retry`, {
        method: 'POST',
      });
      invalidateApiCache(`/api/documents/subject/${subjectId}`);
      setDocuments((prev) => prev.map((d) => (d.id === docId ? res.document : d)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to retry document processing');
    } finally {
      setRetryingDocIds((prev) => prev.filter((id) => id !== docId));
    }
  }

  async function handleDeleteDoc(docId: string) {
    try {
      await apiRequest(`/api/documents/${docId}`, { method: 'DELETE' });
      invalidateApiCache('/api/subjects');
      invalidateApiCache(`/api/documents/subject/${subjectId}`);
      invalidateApiCache(`/api/topics/subject/${subjectId}`);
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      setSelectedTopicsMap((prev) => {
        const next: Record<string, Topic> = {};
        for (const [id, topic] of Object.entries(prev)) {
          if (topic.documentId !== docId) next[id] = topic;
        }
        return next;
      });
      if (selectedDocId === docId) {
        setSelectedDocId('');
        setPage(1);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete document');
    }
  }

  async function saveRename(topicId: string) {
    if (!editingTitle.trim()) return;
    try {
      const nextTitle = editingTitle.trim();
      await apiRequest(`/api/topics/${topicId}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: nextTitle }),
      });
      invalidateApiCache(`/api/topics/subject/${subjectId}`);
      setTopics((prev) =>
        prev.map((t) => (t.id === topicId ? { ...t, title: nextTitle } : t))
      );
      setSelectedTopicsMap((prev) =>
        prev[topicId] ? { ...prev, [topicId]: { ...prev[topicId], title: nextTitle } } : prev
      );
      setEditingTopicId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename topic');
    }
  }

  function toggleSelect(topic: Topic) {
    setSelectedTopicsMap((prev) => {
      if (prev[topic.id]) {
        const next = { ...prev };
        delete next[topic.id];
        return next;
      }
      return { ...prev, [topic.id]: topic };
    });
  }

  const selectedTopics = Object.values(selectedTopicsMap);
  const selectedIds = selectedTopics.map((t) => t.id);
  const canMerge =
    selectedTopics.length >= 2 &&
    new Set(selectedTopics.map((t) => t.documentId)).size === 1;

  async function handleMerge(e: React.FormEvent) {
    e.preventDefault();
    if (!canMerge || !mergeTitle.trim()) return;
    setMerging(true);
    try {
      await apiRequest('/api/topics/merge', {
        method: 'POST',
        body: JSON.stringify({ topicIds: selectedIds, title: mergeTitle.trim() }),
      });
      invalidateApiCache(`/api/topics/subject/${subjectId}`);
      invalidateApiCache(`/api/subjects/${subjectId}`);
      setSelectedTopicsMap({});
      setMergeTitle('');
      setMergeOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to merge topics');
    } finally {
      setMerging(false);
    }
  }

  async function openChunkPreview(topic: Topic) {
    setPreviewTopic(topic);
    setPreviewChunks([]);
    setPreviewLoading(true);
    try {
      const res = await apiRequest<{ chunks: TopicChunk[] }>(`/api/topics/${topic.id}/chunks`);
      setPreviewChunks(res.chunks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load chunks');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function loadQuizMeta() {
    if (!subjectId) return;
    setHistoryLoading(true);
    try {
      const res = await apiRequest<{ recentAttempts: QuizHistoryItem[]; quota: QuotaInfo }>(
        `/api/quizzes/subject/${subjectId}`
      );
      setRecentAttempts(res.recentAttempts);
      setQuizQuota(res.quota);
    } catch {
      // non-fatal
    } finally {
      setHistoryLoading(false);
    }
  }

  function openQuizDialog(topic: Topic) {
    setQuizTopic(topic);
    setQuizLength(5);
    setQuizError(null);
    loadQuizMeta();
  }

  async function handleStartTopicQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (!quizTopic || generatingQuiz) return;

    // Trigger browser fullscreen synchronously inside user click gesture
    void requestAppFullscreen();

    setGeneratingQuiz(true);
    setQuizError(null);
    try {
      const res = await apiRequest<{ quiz: QuizData; quota: QuotaInfo }>(
        '/api/quizzes/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            topicId: quizTopic.id,
            questionCount: quizLength,
          }),
        }
      );
      setQuizQuota(res.quota);
      setQuizTopic(null);
      navigate(`/quiz/${res.quiz.id}`);
    } catch (err) {
      exitAppFullscreen();
      setQuizError(err instanceof Error ? err.message : 'Failed to generate quiz');
    } finally {
      setGeneratingQuiz(false);
    }
  }

  function clearFilters() {
    setSearchInput('');
    setDebouncedSearch('');
    setSelectedDocId('');
    setPage(1);
  }

  if (loading) {
    return <div className="h-40 rounded-lg border border-border bg-card animate-pulse" />;
  }

  if (!subject) {
    return (
      <div className="space-y-4">
        <Link
          to="/subjects"
          className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Subjects
        </Link>
        <p className="text-sm text-destructive">{error || 'Subject not found.'}</p>
      </div>
    );
  }

  const hasActiveFilters = Boolean(debouncedSearch || selectedDocId);
  const rangeStart = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const rangeEnd = Math.min(pagination.total, pagination.page * pagination.limit);

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <Link
          to="/subjects"
          className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Subjects
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight truncate">
              {subject.title}
            </h1>
            {subject.description && (
              <p className="hidden sm:block text-sm text-muted-foreground mt-1">
                {subject.description}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Badge variant="outline" className="hidden sm:inline-flex tabular-nums">
              {documents.length} PDFs · {subject.topicCount} Topics
            </Badge>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setHistoryOpen(true);
                loadQuizMeta();
              }}
            >
              <History className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Quiz History</span>
              <span className="sm:hidden">History</span>
            </Button>
            <Link to={`/tutor?subjectId=${subject.id}&new=1`} state={{ newThread: true }}>
              <Button variant="outline" size="sm">
                <FolioIcon className="h-3.5 w-3.5" decorative />
                <span className="hidden sm:inline">Ask Folio</span>
                <span className="sm:hidden">Folio</span>
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300">
          {error}
        </div>
      )}

      {/* PDF Upload Dropzone */}
      <Card
        className={`border-dashed transition-colors ${
          dragOver ? 'border-indigo-500 bg-accent/40' : ''
        }`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <CardContent className="py-8 flex flex-col items-center text-center space-y-3">
          <div className="h-10 w-10 rounded-full bg-secondary flex items-center justify-center">
            {uploading ? (
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            ) : (
              <Upload className="h-5 w-5 text-muted-foreground" />
            )}
          </div>
          <div>
            <p className="text-sm font-medium">
              {uploading ? 'Uploading PDF...' : 'Upload study notes (PDF)'}
            </p>
            <p className="hidden sm:block text-xs text-muted-foreground mt-1">
              Drag and drop a PDF here, or click to browse. Pages are indexed into pgvector automatically.
            </p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={handleFileInput}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            Select PDF
          </Button>
        </CardContent>
      </Card>

      {/* Documents List */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold tracking-tight text-muted-foreground uppercase">
          Uploaded PDFs
        </h2>
        {documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">No PDFs uploaded yet.</p>
        ) : (
          <div className="space-y-2">
            {documents.map((doc) => {
              const retrying = retryingDocIds.includes(doc.id);
              return (
                <div
                  key={doc.id}
                  className="flex items-center justify-between gap-4 rounded-lg border border-border bg-card px-4 py-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="h-4 w-4 text-muted-foreground shrink-0" />
                    <div className="min-w-0">
                      {doc.fileUrl ? (
                        <a
                          href={doc.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm font-medium truncate block hover:underline underline-offset-4"
                        >
                          {doc.filename}
                        </a>
                      ) : (
                        <p className="text-sm font-medium truncate">{doc.filename}</p>
                      )}
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {doc.status === 'ready'
                          ? `${doc.pageCount} pages · ${doc.topicCount} topics`
                          : doc.status === 'failed'
                          ? doc.errorMessage || 'Processing failed'
                          : 'Extracting pages & indexing vectors...'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {doc.status === 'processing' && (
                      <Badge variant="accent" className="gap-1">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Processing
                      </Badge>
                    )}
                    {doc.status === 'ready' && <Badge variant="success">Ready</Badge>}
                    {doc.status === 'failed' && (
                      <>
                        <Badge variant="danger">Failed</Badge>
                        {doc.fileUrl && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={retrying}
                            onClick={() => handleRetryDoc(doc.id)}
                            title="Retry processing uploaded PDF"
                          >
                            {retrying ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5" />
                            )}
                            Retry
                          </Button>
                        )}
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => handleDeleteDoc(doc.id)}
                      title="Delete PDF"
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Extracted Topics Outline */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-muted-foreground uppercase">
              Topic Outline
            </h2>
            <p className="hidden sm:block text-xs text-muted-foreground mt-0.5">
              Rename or merge topics anytime—page-range mapping updates instantly with zero vector re-indexing.
            </p>
          </div>
          {selectedIds.length >= 2 && (
            <Button
              size="sm"
              variant="outline"
              disabled={!canMerge}
              onClick={() => {
                setMergeTitle(selectedTopics[0]?.title || 'Merged Topic');
                setMergeOpen(true);
              }}
              title={
                canMerge
                  ? 'Merge selected topics'
                  : 'Select topics from the same PDF to merge'
              }
            >
              <GitMerge className="h-4 w-4" />
              Merge ({selectedIds.length})
            </Button>
          )}
        </div>

        {/* Search, File Filter & Page Size Toolbar */}
        {(subject.topicCount > 0 || hasActiveFilters) && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by topic name..."
                className="pl-9 pr-8"
                aria-label="Search by topic name"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedSearch('');
                    setPage(1);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={selectedDocId}
              onChange={(e) => {
                setSelectedDocId(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by file name"
              className="h-9 rounded-md border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-w-[240px]"
            >
              <option value="">All PDFs</option>
              {documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.filename}
                </option>
              ))}
            </select>

            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              aria-label="Topics per page"
              className="h-9 rounded-md border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring tabular-nums"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size} / page
                </option>
              ))}
            </select>
          </div>
        )}

        {topics.length === 0 && !topicsLoading ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground space-y-2">
              {hasActiveFilters ? (
                <>
                  <p>No topics match your current search or file filter.</p>
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                </>
              ) : (
                <p>Topics will appear here once a PDF finishes processing.</p>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            <div className={`space-y-2 transition-opacity ${topicsLoading ? 'opacity-60' : ''}`}>
              {topics.map((topic) => {
                const menuOpen = openMenuTopicId === topic.id;
                const badgeVariant =
                  topic.attemptsCount === 0
                    ? 'outline'
                    : topic.masteryScore >= 80
                    ? 'success'
                    : topic.masteryScore >= 50
                    ? 'warning'
                    : 'danger';

                return (
                  <Card
                    key={topic.id}
                    className="transition-colors hover:border-zinc-300 dark:hover:border-zinc-700"
                  >
                    <CardHeader className="py-3.5 px-4 flex-row items-start justify-between gap-3 space-y-0">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <Checkbox
                          className="mt-1"
                          checked={Boolean(selectedTopicsMap[topic.id])}
                          onCheckedChange={() => toggleSelect(topic)}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          {editingTopicId === topic.id ? (
                            <div className="flex items-center gap-2">
                              <Input
                                value={editingTitle}
                                onChange={(e) => setEditingTitle(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') saveRename(topic.id);
                                  if (e.key === 'Escape') setEditingTopicId(null);
                                }}
                                className="h-8 text-sm"
                                autoFocus
                              />
                              <Button size="sm" onClick={() => saveRename(topic.id)}>
                                <Check className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setEditingTopicId(null)}
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openChunkPreview(topic)}
                              className="text-sm font-medium text-left hover:underline underline-offset-4 cursor-pointer"
                            >
                              {topic.title}
                            </button>
                          )}
                          {topic.summary && (
                            <CardDescription className="hidden sm:block text-xs line-clamp-2">
                              {topic.summary}
                            </CardDescription>
                          )}
                          <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums pt-0.5">
                            <span className="truncate max-w-[140px] sm:max-w-none">
                              {topic.documentName}
                            </span>
                            <span>·</span>
                            <span className="shrink-0">
                              pp. {topic.pageStart}–{topic.pageEnd}
                            </span>
                            <span className="hidden sm:inline">·</span>
                            <span className="hidden sm:inline">{topic.chunkCount} chunks</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <Badge variant={badgeVariant} className="tabular-nums">
                          {topic.attemptsCount > 0 ? `${topic.masteryScore}%` : 'Unassessed'}
                        </Badge>

                        <div className="relative">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label={`Actions for ${topic.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuTopicId((prev) =>
                                prev === topic.id ? null : topic.id
                              );
                            }}
                          >
                            <MoreVertical className="h-4 w-4 text-muted-foreground" />
                          </Button>

                          {menuOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute right-0 top-9 z-30 w-44 rounded-lg border border-border bg-popover p-1 shadow-lg text-sm"
                            >
                              {topic.chunkCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuTopicId(null);
                                    openQuizDialog(topic);
                                  }}
                                  className="w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-secondary cursor-pointer"
                                >
                                  <Play className="h-3.5 w-3.5 text-muted-foreground" />
                                  Start Quiz
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuTopicId(null);
                                  navigate(
                                    `/tutor?subjectId=${subject.id}&topicId=${topic.id}&new=1`,
                                    { state: { newThread: true } }
                                  );
                                }}
                                className="w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-secondary cursor-pointer"
                              >
                                <FolioIcon className="h-3.5 w-3.5" decorative />
                                Ask Folio
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuTopicId(null);
                                  openChunkPreview(topic);
                                }}
                                className="w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-secondary cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                                Preview Chunks
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuTopicId(null);
                                  setEditingTopicId(topic.id);
                                  setEditingTitle(topic.title);
                                }}
                                className="w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-secondary cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                                Rename
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </CardHeader>
                  </Card>
                );
              })}
            </div>

            {/* Pagination Footer */}
            {pagination.total > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  Showing {rangeStart}–{rangeEnd} of {pagination.total}{' '}
                  {pagination.total === 1 ? 'topic' : 'topics'}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pagination.page <= 1 || topicsLoading}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <span className="tabular-nums px-1">
                    Page {pagination.page} of {pagination.totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pagination.page >= pagination.totalPages || topicsLoading}
                    onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Merge Topics Dialog */}
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Merge {selectedIds.length} Topics</DialogTitle>
            <DialogDescription>
              Combines their page ranges into a single topic without touching your vector index.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleMerge} className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <Label htmlFor="merge-title">New topic title</Label>
              <Input
                id="merge-title"
                value={mergeTitle}
                onChange={(e) => setMergeTitle(e.target.value)}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setMergeOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={merging}>
                {merging ? 'Merging...' : 'Merge Topics'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Extracted Chunks Preview Sheet */}
      <Sheet open={!!previewTopic} onOpenChange={(o) => !o && setPreviewTopic(null)}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>{previewTopic?.title}</SheetTitle>
            <p className="text-xs text-muted-foreground tabular-nums">
              {previewTopic?.documentName} · Pages {previewTopic?.pageStart}–{previewTopic?.pageEnd}
            </p>
          </SheetHeader>

          <div className="mt-5 flex-1 overflow-y-auto space-y-3 pr-1">
            {previewLoading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-24 rounded-md bg-secondary animate-pulse" />
                ))}
              </div>
            ) : previewChunks.length === 0 ? (
              <p className="text-sm text-muted-foreground">No indexed chunks found for this page range.</p>
            ) : (
              previewChunks.map((chunk) => (
                <div
                  key={chunk.id}
                  className="rounded-md border border-border bg-background p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                    <span>Page {chunk.pageNumber}</span>
                    <span>Chunk #{chunk.chunkIndex + 1}</span>
                  </div>
                  <p className="text-xs leading-relaxed whitespace-pre-wrap">{chunk.content}</p>
                </div>
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Topic-Focused Fullscreen Quiz Dialog */}
      <Dialog open={!!quizTopic} onOpenChange={(o) => !o && !generatingQuiz && setQuizTopic(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start Topic Quiz</DialogTitle>
            <DialogDescription>
              {quizTopic?.title} · {quizTopic?.documentName} (pp. {quizTopic?.pageStart}–
              {quizTopic?.pageEnd})
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleStartTopicQuiz} className="space-y-5 mt-2">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Number of MCQs</Label>
                {quizQuota && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {quizQuota.used} / {quizQuota.limit} quizzes today
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {QUIZ_LENGTH_OPTIONS.map((len) => (
                  <button
                    key={len}
                    type="button"
                    disabled={generatingQuiz}
                    onClick={() => setQuizLength(len)}
                    className={`h-10 rounded-md border text-sm font-medium tabular-nums transition-colors cursor-pointer ${
                      quizLength === len
                        ? 'border-indigo-600 bg-accent text-accent-foreground dark:border-indigo-400'
                        : 'border-border bg-background hover:bg-secondary/50'
                    }`}
                  >
                    {len} Questions
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-md bg-secondary/50 px-3.5 py-2.5 text-xs text-muted-foreground flex items-center gap-2">
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                {isFullscreenSupported()
                  ? 'Enters distraction-free fullscreen mode during the quiz.'
                  : 'Enters distraction-free focus mode during the quiz.'}
              </span>
            </div>

            {quizError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300">
                {quizError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={generatingQuiz}
                onClick={() => setQuizTopic(null)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={generatingQuiz}>
                {generatingQuiz ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    {isFullscreenSupported() ? 'Start Fullscreen Quiz' : 'Start Quiz'}
                  </>
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Quiz History Sheet */}
      <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Recent Quiz Attempts</SheetTitle>
            <p className="text-xs text-muted-foreground">
              Reopen any attempt to inspect explanations and source citations.
            </p>
          </SheetHeader>

          <div className="mt-5 flex-1 overflow-y-auto space-y-2.5 pr-1">
            {historyLoading ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-16 rounded-md bg-secondary animate-pulse" />
                ))}
              </div>
            ) : recentAttempts.length === 0 ? (
              <p className="text-sm text-muted-foreground pt-4">
                No completed topic quizzes yet. Click Quiz on any topic to begin.
              </p>
            ) : (
              recentAttempts.map((item) => (
                <Link
                  key={item.attemptId}
                  to={`/quiz/attempt/${item.attemptId}`}
                  className="block rounded-lg border border-border bg-background p-3.5 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium truncate">{item.topicTitle}</p>
                    <Badge
                      variant={
                        item.scorePercent >= 80
                          ? 'success'
                          : item.scorePercent >= 50
                          ? 'warning'
                          : 'danger'
                      }
                      className="tabular-nums shrink-0"
                    >
                      {item.scorePercent}%
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums mt-1">
                    {item.questionCount} MCQs · {new Date(item.completedAt).toLocaleDateString()}
                  </p>
                </Link>
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
