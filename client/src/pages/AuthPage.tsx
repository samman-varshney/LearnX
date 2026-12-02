import React, { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Moon, Sun } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/context/ThemeContext';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LearnXLogo } from '@/components/brand/LearnXLogo';
import { usePageMeta } from '@/hooks/usePageMeta';

export function AuthPage() {
  const { user, login, register } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  usePageMeta(
    `${mode === 'login' ? 'Sign in' : 'Create an account'} | LearnX`,
    'Organize your study notes, practice with adaptive quizzes, ask Folio grounded questions, and build knowledge with spaced repetition.'
  );

  if (user) {
    return <Navigate to={user.role === 'admin' ? '/admin' : '/subjects'} replace />;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register(name, email, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-background px-4 relative">
      <Button
        variant="ghost"
        size="icon"
        onClick={toggleTheme}
        className="absolute top-4 right-4"
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? (
          <Sun className="h-4 w-4 text-muted-foreground" />
        ) : (
          <Moon className="h-4 w-4 text-muted-foreground" />
        )}
      </Button>
      <div className="w-full max-w-sm space-y-6">
        <header className="flex flex-col items-center text-center space-y-2">
          <LearnXLogo decorative className="h-10 w-10" />
          <h1 className="text-xl font-semibold tracking-tight">Study smarter with LearnX</h1>
          <p className="text-sm text-muted-foreground">
            Adaptive quizzes, grounded answers from Folio, and spaced repetition from your own notes.
          </p>
        </header>

        <section aria-label={mode === 'login' ? 'Sign in' : 'Create account'}>
          <Card>
            <CardHeader>
              <CardTitle>{mode === 'login' ? 'Sign in' : 'Create account'}</CardTitle>
              <CardDescription>
                {mode === 'login'
                  ? 'Enter your email and password to continue studying.'
                  : 'Start organizing your PDFs into adaptive study plans.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="name">Name</Label>
                    <Input
                      id="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Sharma"
                      required
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@university.edu"
                    required
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    minLength={6}
                    required
                  />
                </div>

                {error && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 dark:text-red-300 dark:bg-red-950/60 dark:border-red-900/70 rounded-md px-3 py-2">
                    {error}
                  </p>
                )}

                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting
                    ? 'Please wait...'
                    : mode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
                </Button>
              </form>

              <div className="mt-4 text-center text-xs text-muted-foreground">
                {mode === 'login' ? (
                  <>
                    Don&apos;t have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError(null);
                      }}
                      className="font-medium text-foreground underline underline-offset-4 cursor-pointer"
                    >
                      Sign up
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError(null);
                      }}
                      className="font-medium text-foreground underline underline-offset-4 cursor-pointer"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  );
}
