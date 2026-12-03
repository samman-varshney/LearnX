import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, BookOpen, CalendarClock, RefreshCw } from 'lucide-react';
import {
  apiRequest,
  cachedApiRequest,
  getCachedApiData,
  invalidateApiCache,
  type RevisionQueueResponse,
  type RevisionTopic,
} from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { usePageMeta } from '@/hooks/usePageMeta';

function getDueLabel(topic: RevisionTopic): string {
  if (topic.reviewState === 'new') return 'First review';
  if (topic.reviewState === 'due') return 'Due today';

  const dueDate = new Date(`${topic.nextReviewDate}T00:00:00Z`);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const daysLate = Math.max(1, Math.floor((today.getTime() - dueDate.getTime()) / 86400000));
  return `${daysLate} day${daysLate === 1 ? '' : 's'} overdue`;
}

export function RevisionPage() {
  const navigate = useNavigate();
  const cached = getCachedApiData<RevisionQueueResponse>('/api/revision', 30000);
  const [queue, setQueue] = useState<RevisionQueueResponse | null>(cached);
  const [loading, setLoading] = useState(!cached);
  const [generatingTopicId, setGeneratingTopicId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  usePageMeta(
    'Daily Revision | LearnX',
    'Review topics that are due using short, source-grounded recall quizzes.'
  );

  async function loadQueue(forceRefresh = false) {
    setError(null);
    try {
      const result = await cachedApiRequest<RevisionQueueResponse>('/api/revision', {
        forceRefresh,
      });
      setQueue(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load your revision queue.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadQueue(Boolean(cached));
  }, []);

  async function startReview(topic: RevisionTopic) {
    setGeneratingTopicId(topic.id);
    setError(null);
    try {
      const result = await apiRequest<{ quiz: { id: string } }>(
        `/api/revision/${topic.id}/quiz`,
        { method: 'POST' }
      );
      invalidateApiCache('/api/revision');
      navigate(`/quiz/${result.quiz.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start the revision quiz.');
    } finally {
      setGeneratingTopicId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <CalendarClock className="h-5 w-5 text-muted-foreground" />
            <h1 className="text-2xl font-semibold tracking-tight">Daily Revision</h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Short recall quizzes keep important topics fresh.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => {
            setLoading(true);
            void loadQueue(true);
          }}
          disabled={loading}
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

      {queue && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Ready to review</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{queue.summary.dueCount}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">Overdue</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{queue.summary.overdueCount}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-5">
              <p className="text-sm text-muted-foreground">First reviews</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{queue.summary.newCount}</p>
            </CardContent>
          </Card>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground" role="status">
            Loading your revision queue...
          </CardContent>
        </Card>
      ) : queue?.dueTopics.length ? (
        <div className="space-y-3">
          {queue.dueTopics.map((topic) => (
            <Card key={topic.id}>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-medium">{topic.title}</h2>
                    <Badge variant={topic.reviewState === 'overdue' ? 'danger' : 'accent'}>
                      {getDueLabel(topic)}
                    </Badge>
                  </div>
                  <CardDescription>
                    {topic.subjectTitle} · {topic.documentName} · pages {topic.pageStart}–{topic.pageEnd}
                  </CardDescription>
                  <p className="text-xs text-muted-foreground">
                    {topic.attemptsCount > 0
                      ? `${topic.masteryScore}% mastery · ${topic.attemptsCount} previous review${topic.attemptsCount === 1 ? '' : 's'}`
                      : 'Not reviewed yet'}
                  </p>
                </div>
                <Button
                  onClick={() => void startReview(topic)}
                  disabled={generatingTopicId !== null}
                >
                  {generatingTopicId === topic.id ? 'Preparing quiz...' : 'Start 5-question review'}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>You’re all caught up</CardTitle>
            <CardDescription>
              No topics are due right now. New study topics will appear here for their first review.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline">
              <Link to="/subjects">
                <BookOpen className="h-4 w-4" />
                Browse subjects
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
