import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Maximize2,
  Minimize2,
  X,
  XCircle,
} from 'lucide-react';
import {
  apiRequest,
  invalidateApiCache,
  type QuizAttempt,
  type QuizData,
  type SourceCitation,
} from '@/lib/api';
import {
  exitAppFullscreen,
  getFullscreenElement,
  isFullscreenSupported,
  requestAppFullscreen,
  subscribeFullscreenChange,
} from '@/lib/fullscreen';
import { MarkdownMessage } from '@/components/MarkdownMessage';
import { SourceCitationSheet } from '@/components/SourceCitationSheet';
import { FolioIcon } from '@/components/brand/FolioIcon';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function formatDuration(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatQuestionForFolio(
  item: QuizAttempt['results'][number],
  questionNumber?: number
): string {
  const heading =
    questionNumber !== undefined ? `Q${questionNumber}. ${item.question}` : `"${item.question}"`;
  const formattedOptions = item.options
    .map((opt, oIdx) => {
      const label = OPTION_LETTERS[oIdx] ?? String(oIdx + 1);
      const marker = oIdx === item.correctIndex ? ' [Correct Answer]' : '';
      return `${label}) ${opt}${marker}`;
    })
    .join('\n');
  return `${heading}\n${formattedOptions}`;
}

export function QuizPage() {
  const { quizId, attemptId } = useParams<{ quizId?: string; attemptId?: string }>();
  const navigate = useNavigate();

  const [quiz, setQuiz] = useState<QuizData | null>(null);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [currentIdx, setCurrentIdx] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const fullscreenSupported = isFullscreenSupported();
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => Boolean(getFullscreenElement()));
  const [activeCitation, setActiveCitation] = useState<SourceCitation | null>(null);

  const exitFullscreenSafely = useCallback(() => {
    exitAppFullscreen();
  }, []);

  const enterFullscreenSafely = useCallback(() => {
    void requestAppFullscreen();
  }, []);

  useEffect(() => {
    setIsFullscreen(Boolean(getFullscreenElement()));
    return subscribeFullscreenChange(setIsFullscreen);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        if (attemptId) {
          const res = await apiRequest<{ attempt: QuizAttempt }>(
            `/api/quizzes/attempts/${attemptId}`
          );
          if (!cancelled) {
            setAttempt(res.attempt);
          }
        } else if (quizId) {
          const res = await apiRequest<{ quiz: QuizData; latestAttempt: QuizAttempt | null }>(
            `/api/quizzes/${quizId}`
          );
          if (!cancelled) {
            setQuiz(res.quiz);
            setSelected(new Array(res.quiz.questions.length).fill(-1));
            if (res.latestAttempt) {
              setAttempt(res.latestAttempt);
              exitFullscreenSafely();
            } else {
              enterFullscreenSafely();
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load quiz');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [quizId, attemptId, enterFullscreenSafely, exitFullscreenSafely]);

  // Active quiz timer
  useEffect(() => {
    if (loading || !quiz || attempt) return;
    const timer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [loading, quiz, attempt]);

  // Exit fullscreen only on browser Back navigation (avoid StrictMode unmount false-exit!)
  useEffect(() => {
    const onPopState = () => {
      exitFullscreenSafely();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [exitFullscreenSafely]);

  // Keyboard shortcuts during active quiz
  useEffect(() => {
    if (!quiz || attempt || submitting) return;
    const total = quiz.questions.length;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key >= '1' && e.key <= '4') {
        const optIdx = Number(e.key) - 1;
        setSelected((prev) => {
          const next = [...prev];
          next[currentIdx] = optIdx;
          return next;
        });
      } else if (e.key === 'ArrowRight' && currentIdx < total - 1) {
        setCurrentIdx((i) => Math.min(total - 1, i + 1));
      } else if (e.key === 'ArrowLeft' && currentIdx > 0) {
        setCurrentIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quiz, attempt, submitting, currentIdx]);

  function selectOption(optionIdx: number) {
    setSelected((prev) => {
      const next = [...prev];
      next[currentIdx] = optionIdx;
      return next;
    });
  }

  async function handleSubmitQuiz() {
    if (!quiz || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ attempt: QuizAttempt }>(
        `/api/quizzes/${quiz.id}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            selectedIndices: selected,
            timeSpentSec: elapsedSec,
          }),
        }
      );
      invalidateApiCache('/api/subjects');
      invalidateApiCache(`/api/topics/subject/${quiz.subjectId}`);
      invalidateApiCache(`/api/quizzes/subject/${quiz.subjectId}`);
      invalidateApiCache('/api/revision');
      exitFullscreenSafely();
      setAttempt(res.attempt);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit quiz');
    } finally {
      setSubmitting(false);
    }
  }

  function handleExitQuiz() {
    exitFullscreenSafely();
    const targetSubject = attempt?.subjectId || quiz?.subjectId;
    navigate(targetSubject ? `/subjects/${targetSubject}` : '/subjects');
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
        <div className="w-full max-w-xl space-y-4">
          <div className="h-2 w-full rounded-full bg-secondary animate-pulse" />
          <div className="h-72 rounded-xl border border-border bg-card animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || (!quiz && !attempt)) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center p-6">
        <Card className="w-full max-w-md">
          <CardContent className="py-8 text-center space-y-4">
            <p className="text-sm text-destructive">{error || 'Quiz not found.'}</p>
            <Button variant="outline" onClick={() => navigate('/subjects')}>
              <ArrowLeft className="h-4 w-4" />
              Back to Subjects
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Results & Review View (shown after submission or when opening an attempt)
  if (attempt) {
    const uniqueTopicIds = Array.from(
      new Set(attempt.results.map((r) => r.topicId).filter(Boolean))
    );
    const quizScopeTopicId =
      uniqueTopicIds.length === 1 ? uniqueTopicIds[0] : uniqueTopicIds.length === 0 ? attempt.topicId : null;
    const tutorHref = quizScopeTopicId
      ? `/tutor?subjectId=${attempt.subjectId}&topicId=${quizScopeTopicId}&new=1`
      : `/tutor?subjectId=${attempt.subjectId}&new=1`;
    const quizTutorPrompt = `Explain every question from this quiz (${attempt.topicTitle}) and why its marked answer is correct:\n\n${attempt.results
      .map((item, idx) => formatQuestionForFolio(item, idx + 1))
      .join('\n\n')}`;

    return (
      <div className="min-h-dvh bg-background text-foreground">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              to={`/subjects/${attempt.subjectId}`}
              className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Subject
            </Link>
            <Link
              to={tutorHref}
              state={{ tutorPrompt: quizTutorPrompt, newThread: true }}
            >
              <Button variant="outline" size="sm">
                <FolioIcon className="h-3.5 w-3.5" decorative />
                Ask Folio about quiz
              </Button>
            </Link>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Quiz Summary
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">{attempt.topicTitle}</h1>
          </div>

          {/* Minimalist KPI Strip */}
          <div className="grid grid-cols-3 gap-3">
            <Card>
              <CardContent className="py-4 px-4 sm:px-5">
                <p className="text-xs text-muted-foreground">Score</p>
                <p className="text-xl sm:text-2xl font-semibold tracking-tight tabular-nums mt-1">
                  {attempt.scorePercent}%
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4 px-4 sm:px-5">
                <p className="text-xs text-muted-foreground">Correct</p>
                <p className="text-xl sm:text-2xl font-semibold tracking-tight tabular-nums mt-1">
                  {attempt.correctCount} / {attempt.totalQuestions}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="py-4 px-4 sm:px-5">
                <p className="text-xs text-muted-foreground">
                  {attempt.topicDeltas && attempt.topicDeltas.length > 0 ? 'Mastery' : 'Time'}
                </p>
                <p className="text-xl sm:text-2xl font-semibold tracking-tight tabular-nums mt-1">
                  {attempt.topicDeltas && attempt.topicDeltas.length > 0
                    ? `${attempt.topicDeltas[0].newMastery}%`
                    : formatDuration(attempt.timeSpentSec)}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Question-by-question review */}
          <div className="space-y-4">
            {attempt.results.map((item, idx) => {
              const tutorPrompt = `Explain this question from my notes and why the marked answer is correct:\n\n${formatQuestionForFolio(item)}`;
              const askUrl = `/tutor?subjectId=${attempt.subjectId}${
                item.topicId ? `&topicId=${item.topicId}` : ''
              }&new=1`;

              return (
                <Card key={item.questionIndex} className="overflow-hidden">
                  <CardContent className="p-5 space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <p className="text-sm font-medium leading-relaxed">
                        <span className="text-muted-foreground tabular-nums mr-2">
                          {idx + 1}.
                        </span>
                        {item.question}
                      </p>
                      {item.isCorrect ? (
                        <Badge variant="success" className="shrink-0 gap-1">
                          <CheckCircle2 className="h-3 w-3" />
                          Correct
                        </Badge>
                      ) : (
                        <Badge variant="danger" className="shrink-0 gap-1">
                          <XCircle className="h-3 w-3" />
                          {item.selectedIndex === -1 ? 'Skipped' : 'Incorrect'}
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      {item.options.map((opt, optIdx) => {
                        const isCorrectOpt = optIdx === item.correctIndex;
                        const isWrongSelected =
                          optIdx === item.selectedIndex && !isCorrectOpt;

                        return (
                          <div
                            key={optIdx}
                            className={cn(
                              'flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm',
                              isCorrectOpt &&
                                'border-emerald-300 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
                              isWrongSelected &&
                                'border-red-300 bg-red-50/70 text-red-950 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200',
                              !isCorrectOpt &&
                                !isWrongSelected &&
                                'border-border bg-background text-muted-foreground'
                            )}
                          >
                            <span className="text-xs font-semibold w-5 shrink-0 tabular-nums">
                              {OPTION_LETTERS[optIdx]}
                            </span>
                            <span className="flex-1">{opt}</span>
                          </div>
                        );
                      })}
                    </div>

                    {item.explanation && (
                      <div className="rounded-md bg-secondary/50 px-3.5 py-2.5 text-muted-foreground">
                        <MarkdownMessage
                          content={item.explanation}
                          className="text-xs leading-relaxed space-y-1.5"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {item.citation ? (
                        <button
                          type="button"
                          onClick={() => setActiveCitation(item.citation)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs text-foreground hover:bg-secondary transition-colors cursor-pointer tabular-nums"
                        >
                          <BookOpen className="h-3.5 w-3.5 text-muted-foreground" />
                          <span>
                            {item.citation.documentName} · p. {item.citation.pageNumber}
                          </span>
                        </button>
                      ) : (
                        <span />
                      )}

                      <Link
                        to={askUrl}
                        state={{ tutorPrompt, newThread: true }}
                        className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                      >
                        <FolioIcon className="h-3.5 w-3.5" decorative />
                        Ask Folio
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>

        <SourceCitationSheet
          citation={activeCitation}
          onClose={() => setActiveCitation(null)}
        />
      </div>
    );
  }

  // Active Distraction-Free Fullscreen Quiz Mode
  const activeQuiz = quiz!;
  const question = activeQuiz.questions[currentIdx];
  const total = activeQuiz.questions.length;
  const answeredCount = selected.filter((s) => s !== -1).length;
  const progressPct = Math.round(((currentIdx + 1) / total) * 100);
  const currentChoice = selected[currentIdx];

  return (
    <div className="min-h-dvh bg-background text-foreground flex flex-col">
      {/* Minimal Header */}
      <header className="h-14 px-4 sm:px-6 border-b border-border flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-medium truncate">{activeQuiz.topicTitle}</span>
          <span className="text-xs text-muted-foreground tabular-nums shrink-0">
            {currentIdx + 1} / {total}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums mr-1">
            <Clock className="h-3.5 w-3.5" />
            {formatDuration(elapsedSec)}
          </span>
          {fullscreenSupported && (
            <Button
              variant="ghost"
              size="icon"
              onClick={() =>
                isFullscreen ? exitFullscreenSafely() : enterFullscreenSafely()
              }
              title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4 text-muted-foreground" />
              ) : (
                <Maximize2 className="h-4 w-4 text-muted-foreground" />
              )}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={handleExitQuiz}>
            <X className="h-4 w-4" />
            Exit
          </Button>
        </div>
      </header>

      {/* Thin progress bar */}
      <div className="h-1 w-full bg-secondary">
        <div
          className="h-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Centered Single-Question Canvas */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-6 sm:py-8">
        <div className="w-full max-w-2xl space-y-6">
          {fullscreenSupported && !isFullscreen && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-2.5 text-xs text-muted-foreground">
              <span>Fullscreen keeps your focus distraction-free.</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs shrink-0"
                onClick={enterFullscreenSafely}
              >
                <Maximize2 className="h-3 w-3" />
                Enter Fullscreen
              </Button>
            </div>
          )}

          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300">
              {error}
            </div>
          )}

          <Card className="shadow-sm">
            <CardContent className="p-7 space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider tabular-nums">
                  Question {currentIdx + 1} of {total}
                </p>
                <h2 className="text-lg font-medium leading-relaxed text-foreground">
                  {question.question}
                </h2>
              </div>

              <div className="space-y-2.5">
                {question.options.map((opt, optIdx) => {
                  const isSelected = currentChoice === optIdx;
                  return (
                    <button
                      key={optIdx}
                      type="button"
                      onClick={() => selectOption(optIdx)}
                      className={cn(
                        'w-full text-left flex items-center gap-3.5 rounded-lg border px-4 py-3.5 text-sm transition-all cursor-pointer',
                        isSelected
                          ? 'border-indigo-600 bg-accent/60 text-foreground ring-1 ring-indigo-600 dark:border-indigo-400 dark:ring-indigo-400'
                          : 'border-border bg-background hover:border-zinc-400 dark:hover:border-zinc-600'
                      )}
                    >
                      <span
                        className={cn(
                          'h-6 w-6 rounded-md border text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums transition-colors',
                          isSelected
                            ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-400 dark:bg-indigo-400 dark:text-zinc-950'
                            : 'border-border bg-card text-muted-foreground'
                        )}
                      >
                        {OPTION_LETTERS[optIdx]}
                      </span>
                      <span className="leading-snug">{opt}</span>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* Question Navigation */}
          <div className="flex items-center justify-between gap-4">
            <Button
              variant="outline"
              disabled={currentIdx === 0}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
            >
              <ArrowLeft className="h-4 w-4" />
              Previous
            </Button>

            <div className="hidden sm:flex items-center gap-1.5">
              {activeQuiz.questions.map((q, idx) => {
                const answered = selected[idx] !== -1;
                const active = idx === currentIdx;
                return (
                  <button
                    key={q.index}
                    type="button"
                    onClick={() => setCurrentIdx(idx)}
                    aria-label={`Go to question ${idx + 1}`}
                    className={cn(
                      'h-2.5 rounded-full transition-all cursor-pointer',
                      active
                        ? 'w-6 bg-indigo-600 dark:bg-indigo-400'
                        : answered
                        ? 'w-2.5 bg-foreground/50'
                        : 'w-2.5 bg-border hover:bg-muted-foreground/50'
                    )}
                  />
                );
              })}
            </div>

            {currentIdx < total - 1 ? (
              <Button onClick={() => setCurrentIdx((i) => Math.min(total - 1, i + 1))}>
                Next
                <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <Button onClick={handleSubmitQuiz} disabled={submitting}>
                {submitting
                  ? 'Grading...'
                  : `Submit Quiz (${answeredCount}/${total})`}
              </Button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
