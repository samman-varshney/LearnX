import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Link2Off,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  apiRequest,
  type AdminAiConfigResponse,
  type AdminAiUsageResponse,
  type AdminSharedSubject,
  type AdminSharedSubjectsResponse,
  type AdminUserRecord,
  type AdminUsersResponse,
} from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { usePageMeta } from '@/hooks/usePageMeta';

type AdminSection = 'ai-config' | 'ai-usage' | 'users' | 'shares';

const adminSections: readonly AdminSection[] = ['ai-config', 'ai-usage', 'users', 'shares'];

function formatDateTime(value: string | null | undefined) {
  if (!value) return 'Never';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return 'Never';
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatNumber(n: number) {
  return n.toLocaleString();
}

export function AdminPage() {
  const { user: currentUser } = useAuth();
  const [searchParams] = useSearchParams();
  const sectionParam = searchParams.get('section');
  const activeSection: AdminSection = adminSections.includes(sectionParam as AdminSection)
    ? (sectionParam as AdminSection)
    : 'ai-config';
  const sectionTitle: Record<AdminSection, string> = {
    'ai-config': 'AI Provider & Daily Limits',
    'ai-usage': 'AI Activity',
    users: 'User Accounts',
    shares: 'Shared Subject Links',
  };

  usePageMeta(`${sectionTitle[activeSection]} | LearnX Admin`, 'LearnX administrator workspace.');

  // AI Governance state
  const [configData, setConfigData] = useState<AdminAiConfigResponse | null>(null);
  const [usageData, setUsageData] = useState<AdminAiUsageResponse | null>(null);
  const [govLoading, setGovLoading] = useState(true);
  const [govSaving, setGovSaving] = useState(false);
  const [govError, setGovError] = useState<string | null>(null);
  const [govSuccess, setGovSuccess] = useState<string | null>(null);

  // Editable form state
  const [llmProvider, setLlmProvider] = useState('gemini');
  const [llmModel, setLlmModel] = useState('gemini-3.8-flash');
  const [llmFallbackModels, setLlmFallbackModels] = useState('');
  const [maxUploadsPerDay, setMaxUploadsPerDay] = useState('10');
  const [maxQuizzesPerDay, setMaxQuizzesPerDay] = useState('20');
  const [maxTutorMsgsPerDay, setMaxTutorMsgsPerDay] = useState('50');

  // Users & Access state
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [userPage, setUserPage] = useState(1);
  const [userTotalPages, setUserTotalPages] = useState(1);
  const [userTotal, setUserTotal] = useState(0);
  const [userSearch, setUserSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'student' | 'admin'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [sharedSubjects, setSharedSubjects] = useState<AdminSharedSubject[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [usersNotice, setUsersNotice] = useState<string | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);
  const [revokingSubjectId, setRevokingSubjectId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(userSearch.trim());
      setUserPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [userSearch]);

  const loadGovernance = useCallback(async () => {
    setGovLoading(true);
    setGovError(null);
    try {
      const [cfgRes, usageRes] = await Promise.all([
        apiRequest<AdminAiConfigResponse>('/api/admin/ai-config'),
        apiRequest<AdminAiUsageResponse>('/api/admin/ai-usage?days=7'),
      ]);
      setConfigData(cfgRes);
      setUsageData(usageRes);
      setLlmProvider(cfgRes.config.llmProvider);
      setLlmModel(cfgRes.config.llmModel);
      setLlmFallbackModels(cfgRes.config.llmFallbackModels.join(', '));
      setMaxUploadsPerDay(String(cfgRes.config.maxUploadsPerDay));
      setMaxQuizzesPerDay(String(cfgRes.config.maxQuizzesPerDay));
      setMaxTutorMsgsPerDay(String(cfgRes.config.maxTutorMsgsPerDay));
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Failed to load AI governance data.');
    } finally {
      setGovLoading(false);
    }
  }, []);

  const loadUsersAndShares = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const params = new URLSearchParams({
        page: String(userPage),
        limit: '15',
      });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (roleFilter !== 'all') params.set('role', roleFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);

      const [usersRes, sharedRes] = await Promise.all([
        apiRequest<AdminUsersResponse>(`/api/admin/users?${params.toString()}`),
        apiRequest<AdminSharedSubjectsResponse>('/api/admin/subjects/shared'),
      ]);
      setUsers(usersRes.users);
      setUserTotalPages(usersRes.pagination.totalPages);
      setUserTotal(usersRes.pagination.total);
      setSharedSubjects(sharedRes.subjects);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to load user access data.');
    } finally {
      setUsersLoading(false);
    }
  }, [debouncedSearch, roleFilter, statusFilter, userPage]);

  useEffect(() => {
    if (activeSection === 'ai-config' || activeSection === 'ai-usage') {
      loadGovernance();
    }
  }, [activeSection, loadGovernance]);

  useEffect(() => {
    if (activeSection === 'users' || activeSection === 'shares') {
      loadUsersAndShares();
    }
  }, [activeSection, loadUsersAndShares]);

  const selectedProviderMeta = useMemo(
    () => configData?.providers.find((p) => p.id === llmProvider) || null,
    [configData, llmProvider]
  );

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setGovSaving(true);
    setGovError(null);
    setGovSuccess(null);
    try {
      const res = await apiRequest<AdminAiConfigResponse>('/api/admin/ai-config', {
        method: 'PUT',
        body: JSON.stringify({
          llmProvider,
          llmModel: llmModel.trim(),
          llmFallbackModels: llmFallbackModels
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean),
          maxUploadsPerDay: Number(maxUploadsPerDay),
          maxQuizzesPerDay: Number(maxQuizzesPerDay),
          maxTutorMsgsPerDay: Number(maxTutorMsgsPerDay),
        }),
      });
      setConfigData(res);
      setLlmFallbackModels(res.config.llmFallbackModels.join(', '));
      setGovSuccess('Runtime AI configuration and daily limits saved.');
    } catch (err) {
      setGovError(err instanceof Error ? err.message : 'Failed to save configuration.');
    } finally {
      setGovSaving(false);
    }
  }

  async function handleToggleUserStatus(target: AdminUserRecord) {
    setTogglingUserId(target.id);
    setUsersError(null);
    setUsersNotice(null);
    try {
      const nextActive = !target.isActive;
      await apiRequest(`/api/admin/users/${target.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: nextActive }),
      });
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, isActive: nextActive } : u))
      );
      setUsersNotice(
        `${target.email} is now ${nextActive ? 'active' : 'suspended'}.`
      );
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to update account status.');
    } finally {
      setTogglingUserId(null);
    }
  }

  async function handleRevokeShare(subject: AdminSharedSubject) {
    setRevokingSubjectId(subject.id);
    setUsersError(null);
    setUsersNotice(null);
    try {
      await apiRequest(`/api/admin/subjects/${subject.id}/revoke-share`, {
        method: 'POST',
      });
      setSharedSubjects((prev) => prev.filter((s) => s.id !== subject.id));
      setUsers((prev) =>
        prev.map((u) =>
          u.id === subject.ownerId
            ? { ...u, sharedSubjectCount: Math.max(0, u.sharedSubjectCount - 1) }
            : u
        )
      );
      setUsersNotice(`Revoked public share link for "${subject.title}".`);
    } catch (err) {
      setUsersError(err instanceof Error ? err.message : 'Failed to revoke share link.');
    } finally {
      setRevokingSubjectId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Admin Console</p>
          <h1 className="text-2xl font-semibold tracking-tight">{sectionTitle[activeSection]}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {activeSection === 'ai-config'
              ? 'Configure AI providers, fallback models, and daily student quotas.'
              : activeSection === 'ai-usage'
              ? 'Review AI calls, token estimates, provider usage, and recent incidents.'
              : activeSection === 'users'
              ? 'Search accounts, review aggregate usage, and manage account access.'
              : 'Review and revoke public subject share links.'}
          </p>
        </div>
      </div>

      {activeSection === 'ai-config' || activeSection === 'ai-usage' ? (
        <div className="space-y-6">
          {govError && (
            <div className="rounded-md border border-red-200 bg-red-50 dark:border-red-900/70 dark:bg-red-950/60 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {govError}
            </div>
          )}
          {govSuccess && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/60 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
              {govSuccess}
            </div>
          )}

          {activeSection === 'ai-config' && <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle>Runtime LLM Configuration & Daily Quotas</CardTitle>
                <CardDescription>
                  Switch active chat/generation provider, primary model, and fallback chain at runtime via PostgreSQL. API keys remain strictly in environment variables.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={loadGovernance}
                disabled={govLoading}
              >
                <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', govLoading && 'animate-spin')} />
                Refresh
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSaveConfig} className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="llm-provider">Active LLM Provider</Label>
                    <select
                      id="llm-provider"
                      value={llmProvider}
                      onChange={(e) => {
                        const next = e.target.value;
                        setLlmProvider(next);
                        const meta = configData?.providers.find((p) => p.id === next);
                        if (meta && meta.suggestedModels.length > 0) {
                          setLlmModel(meta.suggestedModels[0]);
                        }
                      }}
                      className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {(configData?.providers || []).map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} ({p.id}) {p.ready ? '• Ready' : '• Env key missing'}
                        </option>
                      ))}
                    </select>
                    {selectedProviderMeta && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <Badge variant={selectedProviderMeta.ready ? 'success' : 'warning'}>
                          {selectedProviderMeta.ready
                            ? 'Env credentials ready'
                            : `Requires ${selectedProviderMeta.envHint}`}
                        </Badge>
                        {configData?.aiHealth?.ok ? (
                          <span>
                            AI Service live ({configData.aiHealth.configSource || 'database'})
                          </span>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400">
                            AI Service unreachable — DB config saved for next request
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="llm-model">Primary LLM Model</Label>
                    <Input
                      id="llm-model"
                      value={llmModel}
                      onChange={(e) => setLlmModel(e.target.value)}
                      placeholder="e.g. gemini-3.8-flash"
                      required
                    />
                    {selectedProviderMeta && selectedProviderMeta.suggestedModels.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs text-muted-foreground">Presets:</span>
                        {selectedProviderMeta.suggestedModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setLlmModel(m)}
                            className="text-xs rounded border border-border px-2 py-0.5 hover:bg-secondary cursor-pointer"
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="llm-fallbacks">
                    Fallback Models (comma-separated, same provider)
                  </Label>
                  <Input
                    id="llm-fallbacks"
                    value={llmFallbackModels}
                    onChange={(e) => setLlmFallbackModels(e.target.value)}
                    placeholder="gemini-3.5-flash-lite, gemini-3.8-flash"
                  />
                  <p className="text-xs text-muted-foreground">
                    Note: Embeddings stay pinned to{' '}
                    <code className="font-mono">
                      {configData?.aiHealth?.embeddingProvider || 'gemini'} /{' '}
                      {configData?.aiHealth?.embeddingModel || 'models/gemini-embedding-001'}
                    </code>{' '}
                    to preserve existing 768-dim pgvector indexes.
                  </p>
                </div>

                <div className="border-t border-border pt-5 space-y-3">
                  <div>
                    <h4 className="text-sm font-medium">Per-Student Daily Limits (Resets 00:00 UTC)</h4>
                    <p className="text-xs text-muted-foreground">
                      Uploads count successful or currently processing PDFs created today (UTC).
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="max-uploads">max_uploads_per_day</Label>
                      <Input
                        id="max-uploads"
                        type="number"
                        min={1}
                        max={10000}
                        value={maxUploadsPerDay}
                        onChange={(e) => setMaxUploadsPerDay(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="max-quizzes">max_quizzes_per_day</Label>
                      <Input
                        id="max-quizzes"
                        type="number"
                        min={1}
                        max={10000}
                        value={maxQuizzesPerDay}
                        onChange={(e) => setMaxQuizzesPerDay(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="max-tutor">Folio messages per student per day</Label>
                      <Input
                        id="max-tutor"
                        type="number"
                        min={1}
                        max={10000}
                        value={maxTutorMsgsPerDay}
                        onChange={(e) => setMaxTutorMsgsPerDay(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Last updated: {formatDateTime(configData?.config?.updatedAt)}
                  </span>
                  <Button type="submit" disabled={govSaving || govLoading}>
                    {govSaving ? 'Saving...' : 'Save Runtime Config'}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>}

          {/* 7-Day AI Usage Summary */}
          {activeSection === 'ai-usage' && <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                7-Day AI Activity Summary (LLM + Embeddings)
              </h2>
              <p className="text-xs text-muted-foreground">
                Covers both LLM chat/generation calls and embedding calls across UTC days.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card>
                <CardHeader className="pb-2">
                  <CardDescription>Total AI Calls (7d)</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">
                    {formatNumber(usageData?.summary.totalCalls ?? 0)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground tabular-nums">
                  {formatNumber(usageData?.summary.llmCalls ?? 0)} LLM ·{' '}
                  {formatNumber(usageData?.summary.embeddingCalls ?? 0)} Embeddings
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription>Estimated Tokens (7d)</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">
                    {formatNumber(usageData?.summary.totalEstimatedTokens ?? 0)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground tabular-nums">
                  {formatNumber(usageData?.summary.llmTokens ?? 0)} LLM ·{' '}
                  {formatNumber(usageData?.summary.embeddingTokens ?? 0)} Embeddings
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription>Fallbacks Triggered (7d)</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">
                    {formatNumber(usageData?.summary.fallbackCount ?? 0)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground tabular-nums">
                  {formatNumber(usageData?.summary.fallbackSuccessCalls ?? 0)} recovered via fallback
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2">
                  <CardDescription>Errors Logged (7d)</CardDescription>
                  <CardTitle className="text-2xl tabular-nums">
                    {formatNumber(usageData?.summary.errorCount ?? 0)}
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground tabular-nums">
                  {formatNumber(usageData?.summary.failedCalls ?? 0)} failed calls · avg{' '}
                  {usageData?.summary.avgDurationMs ?? 0} ms
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-muted-foreground" />
                    Daily AI Calls (Last 7 UTC Days)
                  </CardTitle>
                  <CardDescription>
                    Stacked comparison of LLM generation calls vs. embedding calls.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={usageData?.byDay || []}>
                        <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(v) => String(v).slice(5)} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="llmCalls" name="LLM Calls" stackId="a" fill="#4f46e5" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="embeddingCalls" name="Embedding Calls" stackId="a" fill="#10b981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Breakdown by Call Type & Feature</CardTitle>
                  <CardDescription>
                    Descriptive split between LLM chat/structured output, vector embeddings, and product feature.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground text-left">
                          <th className="py-2 font-medium">Call Type</th>
                          <th className="py-2 font-medium text-right">Calls</th>
                          <th className="py-2 font-medium text-right">Tokens</th>
                          <th className="py-2 font-medium text-right">Fallbacks</th>
                          <th className="py-2 font-medium text-right">Errors</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(usageData?.byCallType || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-4 text-center text-muted-foreground">
                              No AI calls logged in the last 7 days.
                            </td>
                          </tr>
                        ) : (
                          usageData?.byCallType.map((row) => (
                            <tr key={row.callType} className="border-b border-border/60 tabular-nums">
                              <td className="py-2 font-medium">
                                {row.callType === 'llm' ? 'LLM Chat / Generation' : 'Vector Embeddings'}
                              </td>
                              <td className="py-2 text-right">{formatNumber(row.calls)}</td>
                              <td className="py-2 text-right">{formatNumber(row.estimatedTokens)}</td>
                              <td className="py-2 text-right">{formatNumber(row.fallbackCount)}</td>
                              <td className="py-2 text-right">{formatNumber(row.errorCount)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground text-left">
                          <th className="py-2 font-medium">Feature</th>
                          <th className="py-2 font-medium text-right">LLM</th>
                          <th className="py-2 font-medium text-right">Embed</th>
                          <th className="py-2 font-medium text-right">Tokens</th>
                          <th className="py-2 font-medium text-right">Errors</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(usageData?.byFeature || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-3 text-center text-muted-foreground">
                              No feature telemetry yet.
                            </td>
                          </tr>
                        ) : (
                          usageData?.byFeature.map((row) => (
                            <tr key={row.feature} className="border-b border-border/60 tabular-nums">
                              <td className="py-2 font-medium capitalize">{row.feature}</td>
                              <td className="py-2 text-right">{formatNumber(row.llmCalls)}</td>
                              <td className="py-2 text-right">{formatNumber(row.embeddingCalls)}</td>
                              <td className="py-2 text-right">{formatNumber(row.estimatedTokens)}</td>
                              <td className="py-2 text-right">{formatNumber(row.errorCount)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <CardHeader>
                  <CardTitle>Usage by Provider & Model (7d)</CardTitle>
                  <CardDescription>
                    Model-level call distribution, token estimates, and latency.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground text-left">
                          <th className="py-2 font-medium">Type</th>
                          <th className="py-2 font-medium">Provider / Model</th>
                          <th className="py-2 font-medium text-right">Calls</th>
                          <th className="py-2 font-medium text-right">Tokens</th>
                          <th className="py-2 font-medium text-right">Errors</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(usageData?.byProviderModel || []).length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-4 text-center text-muted-foreground">
                              No model activity recorded yet.
                            </td>
                          </tr>
                        ) : (
                          usageData?.byProviderModel.map((row, i) => (
                            <tr
                              key={`${row.callType}-${row.provider}-${row.model}-${i}`}
                              className="border-b border-border/60 tabular-nums"
                            >
                              <td className="py-2">
                                <Badge variant={row.callType === 'llm' ? 'accent' : 'outline'}>
                                  {row.callType}
                                </Badge>
                              </td>
                              <td className="py-2 font-mono">
                                {row.provider} / {row.model}
                              </td>
                              <td className="py-2 text-right">{formatNumber(row.calls)}</td>
                              <td className="py-2 text-right">{formatNumber(row.estimatedTokens)}</td>
                              <td className="py-2 text-right">{formatNumber(row.errorCount)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-muted-foreground" />
                    Recent Fallback & Error Incidents
                  </CardTitle>
                  <CardDescription>
                    Most recent non-primary or failed AI calls (no student content logged).
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {(usageData?.recentIncidents || []).length === 0 ? (
                    <p className="text-xs text-muted-foreground py-4 text-center">
                      Zero fallbacks or errors in the last 7 days.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                      {usageData?.recentIncidents.map((inc) => (
                        <div
                          key={inc.id}
                          className="rounded-md border border-border p-2.5 text-xs space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Badge variant={inc.status === 'error' ? 'danger' : 'warning'}>
                                {inc.status}
                              </Badge>
                              <span className="font-mono">
                                {inc.callType} · {inc.provider}/{inc.model}
                              </span>
                            </div>
                            <span className="text-muted-foreground tabular-nums">
                              {formatDateTime(inc.createdAt)}
                            </span>
                          </div>
                          {inc.errorMessage && (
                            <p className="text-muted-foreground break-words">
                              {inc.errorMessage}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-md border border-border bg-secondary/40 px-4 py-2.5 text-xs text-muted-foreground flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            <span>
              Privacy guardrail active: Admin views expose account status, aggregate usage counts, and public share links only. Private student <code className="font-mono">tutor_messages</code> are never exposed.
            </span>
          </div>

          {usersError && (
            <div className="rounded-md border border-red-200 bg-red-50 dark:border-red-900/70 dark:bg-red-950/60 px-4 py-3 text-sm text-red-700 dark:text-red-300">
              {usersError}
            </div>
          )}
          {usersNotice && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/60 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
              {usersNotice}
            </div>
          )}

          {activeSection === 'users' && <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle>Registered Accounts ({formatNumber(userTotal)})</CardTitle>
                  <CardDescription>
                    Search accounts, inspect PDF & daily AI usage, and suspend or reactivate abusive accounts.
                  </CardDescription>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={loadUsersAndShares}
                  disabled={usersLoading}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', usersLoading && 'animate-spin')} />
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="relative">
                  <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-2.5" />
                  <Input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search by name or email..."
                    className="pl-9"
                  />
                </div>
                <select
                  value={roleFilter}
                  onChange={(e) => {
                    setRoleFilter(e.target.value as 'all' | 'student' | 'admin');
                    setUserPage(1);
                  }}
                  className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm"
                >
                  <option value="all">All roles</option>
                  <option value="student">Students only</option>
                  <option value="admin">Admins only</option>
                </select>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as 'all' | 'active' | 'suspended');
                    setUserPage(1);
                  }}
                  className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm"
                >
                  <option value="all">All statuses</option>
                  <option value="active">Active only</option>
                  <option value="suspended">Suspended only</option>
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground text-left">
                      <th className="py-2.5 font-medium">Account</th>
                      <th className="py-2.5 font-medium">Status</th>
                      <th className="py-2.5 font-medium text-right">PDFs Uploaded</th>
                      <th className="py-2.5 font-medium text-right">AI Calls Today (UTC)</th>
                      <th className="py-2.5 font-medium">Last Active</th>
                      <th className="py-2.5 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-sm text-muted-foreground">
                          {usersLoading ? 'Loading accounts...' : 'No matching accounts found.'}
                        </td>
                      </tr>
                    ) : (
                      users.map((u) => {
                        const isSelf = u.id === currentUser?.id;
                        return (
                          <tr key={u.id} className="border-b border-border/60">
                            <td className="py-3 pr-3">
                              <div className="flex items-center gap-2">
                                <span className="font-medium">{u.name}</span>
                                <Badge variant={u.role === 'admin' ? 'accent' : 'outline'}>
                                  {u.role}
                                </Badge>
                              </div>
                              <p className="text-xs text-muted-foreground">{u.email}</p>
                            </td>
                            <td className="py-3 pr-3">
                              <Badge variant={u.isActive ? 'success' : 'danger'}>
                                {u.isActive ? 'Active' : 'Suspended'}
                              </Badge>
                            </td>
                            <td className="py-3 pr-3 text-right tabular-nums">
                              <div className="font-medium">{formatNumber(u.pdfCount)}</div>
                              <div className="text-xs text-muted-foreground">
                                {u.uploadsToday} today
                              </div>
                            </td>
                            <td className="py-3 pr-3 text-right tabular-nums">
                              <div className="font-medium">{formatNumber(u.aiCallsToday)}</div>
                              <div className="text-xs text-muted-foreground">
                                {u.aiLlmCallsToday} LLM · {u.aiEmbeddingCallsToday} Embed
                              </div>
                            </td>
                            <td className="py-3 pr-3 text-xs text-muted-foreground tabular-nums">
                              {formatDateTime(u.lastActiveAt)}
                            </td>
                            <td className="py-3 text-right">
                              <Button
                                type="button"
                                size="sm"
                                variant={u.isActive ? 'outline' : 'default'}
                                disabled={isSelf || togglingUserId === u.id}
                                onClick={() => handleToggleUserStatus(u)}
                                title={isSelf ? 'Cannot suspend your own admin account' : undefined}
                              >
                                {togglingUserId === u.id ? (
                                  'Updating...'
                                ) : u.isActive ? (
                                  <>
                                    <ShieldAlert className="h-3.5 w-3.5 mr-1.5" />
                                    Suspend
                                  </>
                                ) : (
                                  'Reactivate'
                                )}
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {userTotalPages > 1 && (
                <div className="flex items-center justify-between text-xs text-muted-foreground pt-2">
                  <span className="tabular-nums">
                    Page {userPage} of {userTotalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={userPage <= 1}
                      onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={userPage >= userTotalPages}
                      onClick={() => setUserPage((p) => Math.min(userTotalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>}

          {activeSection === 'shares' && <Card>
            <CardHeader>
              <CardTitle>Public Subject Share Links (`share_token`)</CardTitle>
              <CardDescription>
                Subjects with an active or assigned public share link. Revoking clears <code className="font-mono">share_token</code> and disables public access immediately.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {sharedSubjects.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4 text-center">
                  No subjects currently have an active public share link.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-muted-foreground text-left">
                        <th className="py-2 font-medium">Subject</th>
                        <th className="py-2 font-medium">Owner</th>
                        <th className="py-2 font-medium">Share Token</th>
                        <th className="py-2 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sharedSubjects.map((s) => (
                        <tr key={s.id} className="border-b border-border/60">
                          <td className="py-2.5 pr-3 font-medium">{s.title}</td>
                          <td className="py-2.5 pr-3 text-xs text-muted-foreground">
                            {s.ownerName} ({s.ownerEmail})
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-xs">
                            {s.shareToken ? `${s.shareToken.slice(0, 12)}...` : '—'}
                          </td>
                          <td className="py-2.5 text-right">
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={revokingSubjectId === s.id}
                              onClick={() => handleRevokeShare(s)}
                            >
                              <Link2Off className="h-3.5 w-3.5 mr-1.5" />
                              {revokingSubjectId === s.id ? 'Revoking...' : 'Revoke'}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>}
        </div>
      )}
    </div>
  );
}
