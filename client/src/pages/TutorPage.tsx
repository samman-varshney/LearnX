import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  ArrowUp,
  BookOpen,
  History,
  Loader2,
  MessageSquarePlus,
  Trash2,
} from 'lucide-react';
import {
  apiRequest,
  cachedApiRequest,
  getCachedApiData,
  invalidateApiCache,
  streamApiRequest,
  type PaginatedTopicsResponse,
  type QuotaInfo,
  type SourceCitation,
  type StudyDocument,
  type Subject,
  type Topic,
  type TutorMessage,
  type TutorSession,
} from '@/lib/api';
import { MarkdownMessage } from '@/components/MarkdownMessage';
import { SourceCitationSheet } from '@/components/SourceCitationSheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { FolioIcon } from '@/components/brand/FolioIcon';
import { usePageMeta } from '@/hooks/usePageMeta';

type ScopeMode = 'all' | 'document' | 'topic';

export function TutorPage() {
  usePageMeta(
    'Folio | LearnX',
    'Ask Folio questions grounded in your uploaded study notes and explore answers with verified page citations.'
  );

  const location = useLocation();
  const [searchParams] = useSearchParams();
  const locationState = location.state as { tutorPrompt?: string; newThread?: boolean } | null;
  const initialSubjectParam = searchParams.get('subjectId') || '';
  const initialDocumentParam = searchParams.get('documentId') || '';
  const initialTopicParam = searchParams.get('topicId') || '';
  const initialQueryParam = locationState?.tutorPrompt ?? searchParams.get('q') ?? '';
  const shouldStartNewThread = Boolean(
    locationState?.newThread ||
      searchParams.get('new') === '1' ||
      initialSubjectParam ||
      initialDocumentParam ||
      initialTopicParam ||
      initialQueryParam
  );

  const cachedSubjects = getCachedApiData<{ subjects: Subject[] }>('/api/subjects', 60000);
  const [subjects, setSubjects] = useState<Subject[]>(cachedSubjects?.subjects ?? []);
  const [selectedSubjectId, setSelectedSubjectId] = useState(
    initialSubjectParam || cachedSubjects?.subjects?.[0]?.id || ''
  );
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);

  const [sessions, setSessions] = useState<TutorSession[]>([]);
  const [activeSession, setActiveSession] = useState<TutorSession | null>(null);
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);

  const [scopeMode, setScopeMode] = useState<ScopeMode>(
    initialTopicParam ? 'topic' : initialDocumentParam ? 'document' : 'all'
  );
  const [scopeDocumentId, setScopeDocumentId] = useState(initialDocumentParam);
  const [scopeTopicId, setScopeTopicId] = useState(initialTopicParam);

  const [inputText, setInputText] = useState(initialQueryParam);
  const [loadingInit, setLoadingInit] = useState(!cachedSubjects);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [streamStage, setStreamStage] = useState<'searching' | 'generating'>('searching');
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [activeCitation, setActiveCitation] = useState<SourceCitation | null>(null);
  const [error, setError] = useState<string | null>(null);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const deepLinkPendingRef = useRef(shouldStartNewThread);
  const sendingRef = useRef(false);
  const skipLoadSessionIdRef = useRef<string | null>(null);
  const lastLocationKeyRef = useRef(location.key);
  const isNearBottomRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const wordQueueRef = useRef<string[]>([]);
  const drainTimerRef = useRef<number | null>(null);
  const streamDoneResolveRef = useRef<(() => void) | null>(null);

  const stopWordDrain = useCallback(() => {
    if (drainTimerRef.current !== null) {
      window.clearInterval(drainTimerRef.current);
      drainTimerRef.current = null;
    }
    wordQueueRef.current = [];
    if (streamDoneResolveRef.current) {
      const resolve = streamDoneResolveRef.current;
      streamDoneResolveRef.current = null;
      resolve();
    }
  }, []);

  const cancelActiveStream = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    stopWordDrain();
    sendingRef.current = false;
    setSending(false);
    setStreamingContent('');
    setStreamStage('searching');
  }, [stopWordDrain]);

  useEffect(() => {
    return () => {
      cancelActiveStream();
    };
  }, [cancelActiveStream]);

  // Handle subsequent navigations to /tutor while component stays mounted
  useEffect(() => {
    if (lastLocationKeyRef.current === location.key) return;
    lastLocationKeyRef.current = location.key;
    cancelActiveStream();
    skipLoadSessionIdRef.current = null;
    setError(null);

    if (shouldStartNewThread) {
      deepLinkPendingRef.current = true;
      if (initialSubjectParam) {
        setSelectedSubjectId(initialSubjectParam);
      }
      setScopeMode(initialTopicParam ? 'topic' : initialDocumentParam ? 'document' : 'all');
      setScopeTopicId(initialTopicParam);
      setScopeDocumentId(initialDocumentParam);
      setActiveSession(null);
      setMessages([]);
      setInputText(initialQueryParam);
    } else {
      deepLinkPendingRef.current = false;
      setInputText('');
    }
  }, [
    location.key,
    shouldStartNewThread,
    initialSubjectParam,
    initialDocumentParam,
    initialTopicParam,
    initialQueryParam,
  ]);

  const readyDocs = useMemo(
    () => documents.filter((d) => d.status === 'ready'),
    [documents]
  );

  // Auto-resize textarea up to max height (160px) on long input
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 160);
    el.style.height = `${Math.max(44, nextHeight)}px`;
  }, [inputText]);

  // Load subjects on mount (uses client SWR cache for instant navigation)
  useEffect(() => {
    let cancelled = false;
    async function loadSubjects() {
      try {
        const res = await cachedApiRequest<{ subjects: Subject[] }>('/api/subjects');
        if (cancelled) return;
        setSubjects(res.subjects);
        if (!initialSubjectParam && res.subjects.length > 0) {
          setSelectedSubjectId((prev) => prev || res.subjects[0].id);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load subjects');
        }
      } finally {
        if (!cancelled) setLoadingInit(false);
      }
    }
    loadSubjects();
    return () => {
      cancelled = true;
    };
  }, [initialSubjectParam]);

  const fetchAllSubjectTopics = useCallback(async (subjectId: string): Promise<Topic[]> => {
    const firstPage = await cachedApiRequest<PaginatedTopicsResponse>(
      `/api/topics/subject/${subjectId}?page=1&limit=50`
    );
    const allTopics = [...firstPage.topics];
    const totalPages = firstPage.pagination?.totalPages ?? 1;
    if (totalPages > 1) {
      const restPages = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, i) =>
          cachedApiRequest<PaginatedTopicsResponse>(
            `/api/topics/subject/${subjectId}?page=${i + 2}&limit=50`
          )
        )
      );
      for (const pageRes of restPages) {
        allTopics.push(...pageRes.topics);
      }
    }
    return allTopics;
  }, []);

  useEffect(() => {
    if (!selectedSubjectId) return;
    let cancelled = false;

    async function loadSubjectContextAndSessions() {
      setError(null);
      try {
        const [docsRes, allTopics, sessRes] = await Promise.all([
          cachedApiRequest<{ documents: StudyDocument[] }>(
            `/api/documents/subject/${selectedSubjectId}`
          ),
          fetchAllSubjectTopics(selectedSubjectId),
          cachedApiRequest<{ sessions: TutorSession[]; quota: QuotaInfo }>(
            `/api/tutor/sessions?subjectId=${selectedSubjectId}`
          ),
        ]);
        if (cancelled) return;

        setDocuments(docsRes.documents);
        setTopics(allTopics);
        setSessions(sessRes.sessions);
        setQuota(sessRes.quota);

        if (deepLinkPendingRef.current) {
          if (initialTopicParam) {
            const matchedTopic = allTopics.find((t) => t.id === initialTopicParam);
            setScopeMode('topic');
            setScopeTopicId(matchedTopic ? matchedTopic.id : initialTopicParam);
            setScopeDocumentId(matchedTopic ? matchedTopic.documentId : '');
          } else if (initialDocumentParam) {
            const matchedDoc = docsRes.documents.find(
              (d) => d.id === initialDocumentParam && d.status === 'ready'
            );
            if (matchedDoc) {
              setScopeMode('document');
              setScopeDocumentId(matchedDoc.id);
              setScopeTopicId('');
            } else {
              setScopeMode('all');
              setScopeDocumentId('');
              setScopeTopicId('');
            }
          } else {
            setScopeMode('all');
            setScopeDocumentId('');
            setScopeTopicId('');
          }
          setActiveSession(null);
          setMessages([]);
        } else if (sessRes.sessions.length > 0) {
          const latest = sessRes.sessions[0];
          setActiveSession(latest);
          if (latest.scopeTopicId) {
            setScopeMode('topic');
            setScopeTopicId(latest.scopeTopicId);
            setScopeDocumentId(latest.scopeDocumentId || '');
          } else if (latest.scopeDocumentId) {
            setScopeMode('document');
            setScopeDocumentId(latest.scopeDocumentId);
            setScopeTopicId('');
          } else {
            setScopeMode('all');
            setScopeDocumentId('');
            setScopeTopicId('');
          }
        } else {
          setActiveSession(null);
          setMessages([]);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load tutor context');
        }
      }
    }

    loadSubjectContextAndSessions();
    return () => {
      cancelled = true;
    };
  }, [
    selectedSubjectId,
    fetchAllSubjectTopics,
    initialTopicParam,
    initialDocumentParam,
    location.key,
  ]);

  // Load messages whenever activeSession changes
  useEffect(() => {
    if (!activeSession) {
      if (!sendingRef.current) {
        setMessages([]);
      }
      return;
    }
    if (sendingRef.current && skipLoadSessionIdRef.current === activeSession.id) {
      return;
    }
    const msgPath = `/api/tutor/sessions/${activeSession.id}/messages`;
    const cachedMsgs = getCachedApiData<{ session: TutorSession; messages: TutorMessage[] }>(
      msgPath,
      30000
    );
    if (cachedMsgs) {
      setMessages(cachedMsgs.messages);
    }

    let cancelled = false;
    async function loadMessages() {
      if (!cachedMsgs) setLoadingMessages(true);
      try {
        const res = await cachedApiRequest<{ session: TutorSession; messages: TutorMessage[] }>(
          msgPath
        );
        if (!cancelled) {
          setMessages(res.messages);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load messages');
        }
      } finally {
        if (!cancelled) setLoadingMessages(false);
      }
    }
    loadMessages();
    return () => {
      cancelled = true;
    };
  }, [activeSession?.id]);

  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }, []);

  useEffect(() => {
    if (!isNearBottomRef.current) return;
    messagesEndRef.current?.scrollIntoView({
      behavior: sending && streamingContent ? 'auto' : 'smooth',
    });
  }, [messages, sending, streamingContent]);

  function getEffectiveScopePayload(): {
    scopeDocumentId: string | null;
    scopeTopicId: string | null;
  } {
    if (scopeMode === 'topic' && scopeTopicId) {
      const topic = topics.find((t) => t.id === scopeTopicId);
      return {
        scopeDocumentId: topic?.documentId || null,
        scopeTopicId,
      };
    }
    if (scopeMode === 'document' && scopeDocumentId) {
      return {
        scopeDocumentId,
        scopeTopicId: null,
      };
    }
    return { scopeDocumentId: null, scopeTopicId: null };
  }

  async function syncScopeToActiveSession(nextMode: ScopeMode, docId: string, topicId: string) {
    if (!activeSession) return;
    const payload =
      nextMode === 'topic' && topicId
        ? {
            scopeDocumentId: topics.find((t) => t.id === topicId)?.documentId || null,
            scopeTopicId: topicId,
          }
        : nextMode === 'document' && docId
        ? { scopeDocumentId: docId, scopeTopicId: null }
        : { scopeDocumentId: null, scopeTopicId: null };

    try {
      const res = await apiRequest<{ session: TutorSession }>(
        `/api/tutor/sessions/${activeSession.id}/scope`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        }
      );
      invalidateApiCache('/api/tutor/sessions');
      setActiveSession(res.session);
      setSessions((prev) => prev.map((s) => (s.id === res.session.id ? res.session : s)));
    } catch {
      // Scope still applies on next message send
    }
  }

  function handleScopeModeChange(nextMode: ScopeMode) {
    deepLinkPendingRef.current = false;
    setScopeMode(nextMode);
    let nextDoc = '';
    let nextTopic = '';
    if (nextMode === 'document' && readyDocs.length > 0) {
      nextDoc = scopeDocumentId || readyDocs[0].id;
    } else if (nextMode === 'topic' && topics.length > 0) {
      nextTopic = scopeTopicId || topics[0].id;
      nextDoc = topics.find((t) => t.id === nextTopic)?.documentId || '';
    }
    setScopeDocumentId(nextDoc);
    setScopeTopicId(nextTopic);
    syncScopeToActiveSession(nextMode, nextDoc, nextTopic);
  }

  function handleStartNewThread() {
    cancelActiveStream();
    deepLinkPendingRef.current = false;
    skipLoadSessionIdRef.current = null;
    setActiveSession(null);
    setMessages([]);
    setThreadsOpen(false);
    setError(null);
  }

  function handleSelectSession(sess: TutorSession) {
    cancelActiveStream();
    deepLinkPendingRef.current = false;
    skipLoadSessionIdRef.current = null;
    setActiveSession(sess);
    if (sess.scopeTopicId) {
      setScopeMode('topic');
      setScopeTopicId(sess.scopeTopicId);
      setScopeDocumentId(sess.scopeDocumentId || '');
    } else if (sess.scopeDocumentId) {
      setScopeMode('document');
      setScopeDocumentId(sess.scopeDocumentId);
      setScopeTopicId('');
    } else {
      setScopeMode('all');
      setScopeDocumentId('');
      setScopeTopicId('');
    }
    setThreadsOpen(false);
  }

  async function handleDeleteSession(e: React.MouseEvent, sessionId: string) {
    e.stopPropagation();
    try {
      if (activeSession?.id === sessionId) {
        cancelActiveStream();
      }
      await apiRequest(`/api/tutor/sessions/${sessionId}`, { method: 'DELETE' });
      invalidateApiCache('/api/tutor/sessions');
      const remaining = sessions.filter((s) => s.id !== sessionId);
      setSessions(remaining);
      if (activeSession?.id === sessionId) {
        setActiveSession(remaining[0] || null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete thread');
    }
  }

  const startWordDrain = useCallback(() => {
    if (drainTimerRef.current !== null) return;
    drainTimerRef.current = window.setInterval(() => {
      const queue = wordQueueRef.current;
      if (queue.length === 0) {
        window.clearInterval(drainTimerRef.current!);
        drainTimerRef.current = null;
        if (streamDoneResolveRef.current) {
          const resolve = streamDoneResolveRef.current;
          streamDoneResolveRef.current = null;
          resolve();
        }
        return;
      }

      const batchSize =
        queue.length > 200 ? 8 : queue.length > 90 ? 4 : queue.length > 35 ? 2 : 1;
      const chunk = queue.splice(0, batchSize).join('');
      setStreamingContent((prev) => prev + chunk);
    }, 18);
  }, []);

  const waitForWordDrain = useCallback(() => {
    if (wordQueueRef.current.length === 0 && drainTimerRef.current === null) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      streamDoneResolveRef.current = resolve;
      startWordDrain();
    });
  }, [startWordDrain]);

  async function handleSend(e?: React.FormEvent) {
    e?.preventDefault();
    const content = inputText.trim();
    if (!content || !selectedSubjectId || sending) return;

    const tempUserId = `temp-user-${Date.now()}`;
    const optimisticUserMessage: TutorMessage = {
      id: tempUserId,
      sessionId: activeSession?.id || 'pending',
      role: 'user',
      content,
      citations: [],
      createdAt: new Date().toISOString(),
    };

    stopWordDrain();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    deepLinkPendingRef.current = false;
    isNearBottomRef.current = true;
    sendingRef.current = true;
    setSending(true);
    setStreamingContent('');
    setStreamStage('searching');
    setError(null);
    setInputText('');
    setMessages((prev) => [...prev, optimisticUserMessage]);
    const scopePayload = getEffectiveScopePayload();

    try {
      let targetSession = activeSession;
      if (!targetSession) {
        const created = await apiRequest<{ session: TutorSession }>('/api/tutor/sessions', {
          method: 'POST',
          body: JSON.stringify({
            subjectId: selectedSubjectId,
            ...scopePayload,
          }),
          signal: controller.signal,
        });
        targetSession = created.session;
        skipLoadSessionIdRef.current = targetSession.id;
        setActiveSession(targetSession);
      }

      const res = await streamApiRequest<{
        session: TutorSession;
        userMessage: TutorMessage;
        assistantMessage: TutorMessage;
        quota: QuotaInfo;
      }>(
        `/api/tutor/sessions/${targetSession.id}/messages/stream`,
        {
          method: 'POST',
          body: JSON.stringify({
            content,
            ...scopePayload,
          }),
          signal: controller.signal,
        },
        {
          onStatus: (stage) => {
            if (stage === 'generating' || stage === 'searching') {
              setStreamStage(stage);
            }
          },
          onDelta: (deltaText) => {
            if (!deltaText) return;
            const tokens = deltaText.match(/\S+\s*|\s+/g);
            if (tokens && tokens.length > 0) {
              wordQueueRef.current.push(...tokens);
            } else {
              wordQueueRef.current.push(deltaText);
            }
            startWordDrain();
          },
        }
      );

      await waitForWordDrain();
      if (controller.signal.aborted) return;

      invalidateApiCache('/api/tutor/sessions');
      invalidateApiCache(`/api/tutor/sessions/${res.session.id}/messages`);
      skipLoadSessionIdRef.current = res.session.id;
      setStreamingContent('');
      setActiveSession(res.session);
      setQuota(res.quota);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempUserId),
        res.userMessage,
        res.assistantMessage,
      ]);
      setSessions((prev) => {
        const without = prev.filter((s) => s.id !== res.session.id);
        return [res.session, ...without];
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      stopWordDrain();
      setStreamingContent('');
      setMessages((prev) => prev.filter((m) => m.id !== tempUserId));
      setInputText((prev) => prev || content);
      setError(err instanceof Error ? err.message : 'Failed to get tutor response');
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        sendingRef.current = false;
        setSending(false);
      }
    }
  }

  function renderAssistantBody(msg: TutorMessage) {
    return (
      <div className="space-y-3">
        <MarkdownMessage
          content={msg.content}
          citations={msg.citations}
          onSelectCitation={setActiveCitation}
        />

        {msg.citations && msg.citations.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1 border-t border-border/60">
            {msg.citations.map((cit, idx) => (
              <button
                key={`${cit.chunkId || idx}-${idx}`}
                type="button"
                onClick={() => setActiveCitation(cit)}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors cursor-pointer tabular-nums"
              >
                <BookOpen className="h-3 w-3 shrink-0" />
                <span className="font-medium text-foreground">
                  [{cit.sourceIndex ?? idx + 1}]
                </span>
                <span className="truncate max-w-[140px] sm:max-w-[200px]">
                  {cit.documentName}
                </span>
                <span>· p. {cit.pageNumber}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (loadingInit) {
    return <div className="h-64 rounded-xl border border-border bg-card animate-pulse" />;
  }

  if (subjects.length === 0) {
    return (
      <section aria-labelledby="folio-title">
        <h1 id="folio-title" className="sr-only">Folio</h1>
        <Card className="border-dashed">
          <CardContent className="py-12 text-center space-y-2">
            <FolioIcon className="h-7 w-7 mx-auto" />
            <p className="text-sm font-medium">No subjects yet</p>
            <p className="text-xs text-muted-foreground">
              Create a subject and upload PDF notes first to ask Folio grounded questions.
            </p>
          </CardContent>
        </Card>
      </section>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100dvh-7rem)] md:h-[calc(100dvh-4rem)] max-w-4xl mx-auto">
      {/* Compact Header & Scope Bar */}
      <div className="pb-3.5 border-b border-border space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-lg sm:text-xl font-semibold tracking-tight">
              <FolioIcon className="h-6 w-6" />
              Folio
            </h1>
            <p className="hidden sm:block text-xs text-muted-foreground">
              Answers strictly from your uploaded notes with verified citations.
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {quota && (
              <Badge
                variant="outline"
                className="hidden sm:inline-flex tabular-nums text-xs font-normal"
              >
                {quota.used} / {quota.limit} today
              </Badge>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setThreadsOpen(true)}
            >
              <History className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Threads</span>
              <span className="tabular-nums">({sessions.length})</span>
            </Button>
            <Button variant="outline" size="sm" onClick={handleStartNewThread}>
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New</span>
            </Button>
          </div>
        </div>

        {/* Clean Subject + Scope Selector */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSubjectId}
            onChange={(e) => {
              cancelActiveStream();
              deepLinkPendingRef.current = false;
              setSelectedSubjectId(e.target.value);
              setScopeMode('all');
              setScopeDocumentId('');
              setScopeTopicId('');
            }}
            aria-label="Select subject"
            className="h-8 rounded-md border border-input bg-card px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-w-[160px] sm:max-w-[200px]"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-md border border-border bg-secondary/40 p-0.5 text-xs">
            {(
              [
                { id: 'all', label: 'All Notes', shortLabel: 'All' },
                { id: 'document', label: 'Specific PDF', shortLabel: 'PDF' },
                { id: 'topic', label: 'Specific Topic', shortLabel: 'Topic' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={
                  (opt.id === 'document' && readyDocs.length === 0) ||
                  (opt.id === 'topic' && topics.length === 0)
                }
                onClick={() => handleScopeModeChange(opt.id)}
                className={cn(
                  'px-2.5 py-1 rounded-sm transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                  scopeMode === opt.id
                    ? 'bg-card text-foreground font-medium shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <span className="sm:hidden">{opt.shortLabel}</span>
                <span className="hidden sm:inline">{opt.label}</span>
              </button>
            ))}
          </div>

          {scopeMode === 'document' && readyDocs.length > 0 && (
            <select
              value={scopeDocumentId}
              onChange={(e) => {
                deepLinkPendingRef.current = false;
                setScopeDocumentId(e.target.value);
                syncScopeToActiveSession('document', e.target.value, '');
              }}
              aria-label="Select PDF scope"
              className="h-8 rounded-md border border-input bg-card px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-w-[180px] sm:max-w-[220px]"
            >
              {readyDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.filename}
                </option>
              ))}
            </select>
          )}

          {scopeMode === 'topic' && topics.length > 0 && (
            <select
              value={scopeTopicId}
              onChange={(e) => {
                deepLinkPendingRef.current = false;
                const tId = e.target.value;
                const t = topics.find((item) => item.id === tId);
                setScopeTopicId(tId);
                setScopeDocumentId(t?.documentId || '');
                syncScopeToActiveSession('topic', t?.documentId || '', tId);
              }}
              aria-label="Select topic scope"
              className="h-8 rounded-md border border-input bg-card px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-w-[190px] sm:max-w-[250px]"
            >
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} (pp. {t.pageStart}–{t.pageEnd})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Chat Feed (hidden scrollbar for clean look) */}
      <div
        ref={feedRef}
        onScroll={handleFeedScroll}
        className="flex-1 overflow-y-auto scrollbar-none py-5 space-y-4"
      >
        {loadingMessages ? (
          <div className="space-y-3">
            <div className="h-16 w-2/3 rounded-lg bg-secondary animate-pulse" />
            <div className="h-24 w-3/4 rounded-lg bg-secondary animate-pulse" />
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10 space-y-3">
            <div className="h-10 w-10 rounded-full bg-secondary flex items-center justify-center">
              <FolioIcon className="h-6 w-6" />
            </div>
            <div className="space-y-1 max-w-md">
              <p className="text-sm font-medium">Ask anything from your notes</p>
              <p className="text-xs text-muted-foreground">
                {readyDocs.length === 0
                  ? 'Upload and finish processing a PDF in this subject first.'
                  : 'Questions are answered strictly from your indexed PDFs with clickable page citations.'}
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div key={msg.id} className={cn('flex items-end gap-2', isUser ? 'justify-end' : 'justify-start')}>
                {!isUser && <FolioIcon className="h-6 w-6 mb-1" />}
                <div
                  className={cn(
                    'max-w-[92%] sm:max-w-[85%] rounded-2xl px-4 py-3',
                    isUser
                      ? 'bg-primary text-primary-foreground rounded-br-sm'
                      : 'border border-border bg-card text-card-foreground rounded-bl-sm'
                  )}
                >
                  {isUser ? (
                    <p className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                  ) : (
                    renderAssistantBody(msg)
                  )}
                </div>
              </div>
            );
          })
        )}

        {sending && (
          <div className="flex items-end gap-2 justify-start">
            <FolioIcon className="h-6 w-6 mb-1" />
            {streamingContent ? (
              <div className="max-w-[92%] sm:max-w-[85%] rounded-2xl rounded-bl-sm border border-border bg-card text-card-foreground px-4 py-3">
                <MarkdownMessage content={streamingContent} isStreaming />
              </div>
            ) : (
              <div className="rounded-2xl rounded-bl-sm border border-border bg-card px-4 py-3 text-xs text-muted-foreground inline-flex items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {streamStage === 'generating'
                  ? 'Generating grounded response...'
                  : 'Searching your notes & verifying citations...'}
              </div>
            )}
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Error Banner */}
      {error && (
        <div className="mb-2.5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300 shrink-0">
          {error}
        </div>
      )}

      {/* Sleek Auto-Growing Composer with Embedded Ask Button */}
      <form onSubmit={handleSend} className="pt-2 shrink-0">
        <div className="relative flex items-end rounded-2xl border border-input bg-card shadow-xs focus-within:ring-2 focus-within:ring-ring transition-shadow pl-4 pr-2 py-2 gap-2">
          <textarea
            ref={textareaRef}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!sending) handleSend();
              }
            }}
            rows={1}
            disabled={readyDocs.length === 0}
            placeholder={
              readyDocs.length === 0
                ? 'Upload a PDF to this subject first...'
                : 'Ask a doubt from your notes...'
            }
            className="flex-1 resize-none bg-transparent py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50 max-h-40 overflow-y-auto scrollbar-none leading-relaxed"
          />
          <Button
            type="submit"
            size="sm"
            disabled={!inputText.trim() || readyDocs.length === 0 || sending}
            className="h-9 rounded-xl px-3.5 shrink-0"
            title="Ask Folio (Enter)"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <>
                <span className="hidden sm:inline text-xs font-medium">Ask Folio</span>
                <ArrowUp className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>
      </form>

      {/* Threads Slide-Over Sheet */}
      <Sheet open={threadsOpen} onOpenChange={setThreadsOpen}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Conversation Threads</SheetTitle>
            <p className="text-xs text-muted-foreground">
              Saved doubt threads for this subject.
            </p>
          </SheetHeader>

          <div className="mt-4 flex-1 overflow-y-auto scrollbar-none space-y-2 pr-1">
            {sessions.length === 0 ? (
              <p className="text-xs text-muted-foreground pt-6 text-center">
                No saved threads yet.
              </p>
            ) : (
              sessions.map((sess) => {
                const active = activeSession?.id === sess.id;
                return (
                  <div
                    key={sess.id}
                    onClick={() => handleSelectSession(sess)}
                    className={cn(
                      'group flex items-start justify-between gap-2 rounded-lg border p-3 cursor-pointer transition-colors',
                      active
                        ? 'border-indigo-500 bg-accent/40'
                        : 'border-border bg-background hover:bg-secondary/50'
                    )}
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium truncate">{sess.title}</p>
                      <p className="text-xs text-muted-foreground truncate tabular-nums">
                        {sess.scopeTopicTitle
                          ? `Topic: ${sess.scopeTopicTitle}`
                          : sess.scopeDocumentName
                          ? `PDF: ${sess.scopeDocumentName}`
                          : 'All Notes'}{' '}
                        · {sess.messageCount} msgs
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 shrink-0"
                      onClick={(e) => handleDeleteSession(e, sess.id)}
                      title="Delete thread"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                );
              })
            )}
          </div>
        </SheetContent>
      </Sheet>

      <SourceCitationSheet
        citation={activeCitation}
        onClose={() => setActiveCitation(null)}
      />
    </div>
  );
}
