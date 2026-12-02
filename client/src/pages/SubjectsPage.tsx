import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, FileText, Plus, Trash2 } from 'lucide-react';
import { apiRequest, cachedApiRequest, getCachedApiData, invalidateApiCache, type Subject } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePageMeta } from '@/hooks/usePageMeta';

export function SubjectsPage() {
  const cached = getCachedApiData<{ subjects: Subject[] }>('/api/subjects', 60000);
  const [subjects, setSubjects] = useState<Subject[]>(cached?.subjects ?? []);
  const [loading, setLoading] = useState(!cached);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  usePageMeta(
    'Subjects | LearnX',
    'Organize PDFs, courses, and study topics in your LearnX study workspace.'
  );

  async function loadSubjects(forceRefresh = false) {
    try {
      const res = await cachedApiRequest<{ subjects: Subject[] }>('/api/subjects', {
        forceRefresh,
      });
      setSubjects(res.subjects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load subjects');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSubjects(Boolean(cached));
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiRequest<{ subject: Subject }>('/api/subjects', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), description: description.trim() }),
      });
      invalidateApiCache('/api/subjects');
      setSubjects((prev) => [res.subject, ...prev]);
      setTitle('');
      setDescription('');
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create subject');
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(e: React.MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    try {
      await apiRequest(`/api/subjects/${id}`, { method: 'DELETE' });
      invalidateApiCache('/api/subjects');
      setSubjects((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete subject');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Subjects</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Organize your PDFs by course or exam topic.
          </p>
        </div>

        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="h-4 w-4" />
              New Subject
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create Subject</DialogTitle>
              <DialogDescription>
                Add a workspace for a course, module, or exam syllabus.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4 mt-2">
              <div className="space-y-1.5">
                <Label htmlFor="subj-title">Subject title</Label>
                <Input
                  id="subj-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Operating Systems"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="subj-desc">Description (optional)</Label>
                <Input
                  id="subj-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Midterm notes and textbook chapters"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creating}>
                  {creating ? 'Creating...' : 'Create'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/60 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div key={i} className="h-36 rounded-lg border border-border bg-card animate-pulse" />
          ))}
        </div>
      ) : subjects.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 flex flex-col items-center text-center space-y-3">
            <div className="h-10 w-10 rounded-full bg-secondary flex items-center justify-center">
              <BookOpen className="h-5 w-5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-sm font-medium">No subjects yet</p>
              <p className="text-xs text-muted-foreground mt-1">
                Create your first subject and upload study PDFs to extract topics.
              </p>
            </div>
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" />
              Create Subject
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {subjects.map((subj) => (
            <Link key={subj.id} to={`/subjects/${subj.id}`} className="group block">
              <Card className="transition-colors group-hover:border-zinc-400 dark:group-hover:border-zinc-700 h-full">
                <CardHeader className="flex-row items-start justify-between space-y-0">
                  <div className="space-y-1 min-w-0 pr-2">
                    <CardTitle className="truncate">{subj.title}</CardTitle>
                    <CardDescription className="line-clamp-2">
                      {subj.description || 'No description'}
                    </CardDescription>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity shrink-0"
                    onClick={(e) => handleDelete(e, subj.id)}
                    title="Delete subject"
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                  </Button>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="h-3.5 w-3.5" />
                      {subj.documentCount} {subj.documentCount === 1 ? 'PDF' : 'PDFs'}
                    </span>
                    <span>{subj.topicCount} topics</span>
                    <span className="ml-auto font-medium text-foreground">
                      {subj.avgMastery}% mastery
                    </span>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
