import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  GitMerge,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiRequest,
  getStoredToken,
  type PaginatedTopicsResponse,
  type PaginationMeta,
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

export function SubjectWorkspacePage() {
  const { subjectId } = useParams<{ subjectId: string }>();
  const [subject, setSubject] = useState<Subject | null>(null);
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(true);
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const fetchTopics = useCallback(async () => {
    if (!subjectId) return;
    setTopicsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
      });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (selectedDocId) params.set('documentId', selectedDocId);

      const topicRes = await apiRequest<PaginatedTopicsResponse>(
        `/api/topics/subject/${subjectId}?${params.toString()}`
      );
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
  }, [subjectId, page, limit, debouncedSearch, selectedDocId]);

  const loadWorkspaceMeta = useCallback(async () => {
    if (!subjectId) return;
    try {
      const [subjRes, docRes] = await Promise.all([
        apiRequest<{ subject: Subject }>(`/api/subjects/${subjectId}`),
        apiRequest<{ documents: StudyDocument[] }>(`/api/documents/subject/${subjectId}`),
      ]);
      setSubject(subjRes.subject);
      setDocuments(docRes.documents);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load workspace');
    } finally {
      setLoading(false);
    }
  }, [subjectId]);

  const loadAll = useCallback(async () => {
    await Promise.all([loadWorkspaceMeta(), fetchTopics()]);
  }, [loadWorkspaceMeta, fetchTopics]);

  useEffect(() => {
    loadWorkspaceMeta();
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
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{subject.title}</h1>
            {subject.description && (
              <p className="text-sm text-muted-foreground mt-1">{subject.description}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="tabular-nums">
              {documents.length} PDFs · {subject.topicCount} Topics
            </Badge>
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
            <p className="text-xs text-muted-foreground mt-1">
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
            <p className="text-xs text-muted-foreground mt-0.5">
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
              {topics.map((topic) => (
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
                              className="h-8 text-sm"
                              autoFocus
                            />
                            <Button size="sm" onClick={() => saveRename(topic.id)}>
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => openChunkPreview(topic)}
                              className="text-sm font-medium text-left hover:underline underline-offset-4 cursor-pointer"
                            >
                              {topic.title}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTopicId(topic.id);
                                setEditingTitle(topic.title);
                              }}
                              className="text-muted-foreground hover:text-foreground cursor-pointer"
                              title="Rename topic"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                        {topic.summary && (
                          <CardDescription className="text-xs">{topic.summary}</CardDescription>
                        )}
                        <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums pt-0.5">
                          <span>{topic.documentName}</span>
                          <span>·</span>
                          <span>
                            pp. {topic.pageStart}–{topic.pageEnd}
                          </span>
                          <span>·</span>
                          <span>{topic.chunkCount} chunks</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="outline" className="tabular-nums">
                        {topic.attemptsCount > 0 ? `${topic.masteryScore}%` : 'Unassessed'}
                      </Badge>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openChunkPreview(topic)}
                      >
                        Preview
                      </Button>
                    </div>
                  </CardHeader>
                </Card>
              ))}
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
    </div>
  );
}
