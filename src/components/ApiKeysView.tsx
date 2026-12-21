import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bell,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCw,
  X,
} from 'lucide-react';
import {
  createApiKey,
  fetchApiKeys,
  revokeApiKey,
  rotateApiKey,
} from '../api';
import type {
  AgentApiKeyRecord,
  ApiKeySecretResponse,
  ApiKeyStatusFilter,
} from '../types';
import { formatDateTime } from '../utils';

interface ApiKeysViewProps {
  token: string;
  onUnauthorized: (err: unknown) => boolean;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
  onAgentsChanged?: (agents: AgentApiKeyRecord[]) => void;
  onViewAgentMemories: (agentId: string) => void;
  onViewAgentInbox: (agentId: string) => void;
}

export function ApiKeysView({
  token,
  onUnauthorized,
  onNotify,
  onAgentsChanged,
  onViewAgentMemories,
  onViewAgentInbox,
}: ApiKeysViewProps) {
  const [statusFilter, setStatusFilter] = useState<ApiKeyStatusFilter>('active');
  const [records, setRecords] = useState<AgentApiKeyRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create key modal
  const [createOpen, setCreateOpen] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // One-time revealed key modal (kept strictly in memory while open)
  const [revealedKey, setRevealedKey] = useState<{
    title: string;
    name: string;
    apiKey: string;
    isRotated: boolean;
  } | null>(null);
  const [showKeyText, setShowKeyText] = useState(true);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedHeader, setCopiedHeader] = useState(false);

  // Rotate / Revoke confirmation state
  const [rotateTarget, setRotateTarget] = useState<AgentApiKeyRecord | null>(null);
  const [isRotating, setIsRotating] = useState(false);
  const [rotateError, setRotateError] = useState<string | null>(null);

  const [revokeTarget, setRevokeTarget] = useState<AgentApiKeyRecord | null>(null);
  const [isRevoking, setIsRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const loadKeys = useCallback(
    async (filter: ApiKeyStatusFilter) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await fetchApiKeys(token, filter);
        const list = Array.isArray(res.agents) ? res.agents : [];
        setRecords(list);
        if (filter === 'active') {
          onAgentsChanged?.(list);
        }
      } catch (err) {
        if (!onUnauthorized(err)) {
          setLoadError(
            err instanceof Error ? err.message : 'Could not load API keys',
          );
        }
      } finally {
        setIsLoading(false);
      }
    },
    [token, onUnauthorized, onAgentsChanged],
  );

  useEffect(() => {
    loadKeys(statusFilter);
  }, [statusFilter, loadKeys]);

  const handleOpenCreate = () => {
    setNameInput('');
    setDescInput('');
    setCreateError(null);
    setCreateOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = nameInput.trim();
    if (!trimmedName) return;
    setIsCreating(true);
    setCreateError(null);
    try {
      const res: ApiKeySecretResponse = await createApiKey(
        token,
        trimmedName,
        descInput,
      );
      setCreateOpen(false);
      setNameInput('');
      setDescInput('');
      setShowKeyText(true);
      setCopiedKey(false);
      setCopiedHeader(false);
      setRevealedKey({
        title: 'API key created',
        name: res.name || trimmedName,
        apiKey: res.api_key,
        isRotated: false,
      });
      await loadKeys(statusFilter);
      onNotify(`Created API key for "${res.name || trimmedName}"`, 'success');
    } catch (err) {
      if (!onUnauthorized(err)) {
        setCreateError(
          err instanceof Error ? err.message : 'Could not create API key',
        );
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmRotate = async () => {
    if (!rotateTarget) return;
    setIsRotating(true);
    setRotateError(null);
    try {
      const res = await rotateApiKey(token, rotateTarget.agent_id);
      const targetName = rotateTarget.name;
      setRotateTarget(null);
      setShowKeyText(true);
      setCopiedKey(false);
      setCopiedHeader(false);
      setRevealedKey({
        title: 'API key rotated',
        name: res.name || targetName,
        apiKey: res.api_key,
        isRotated: true,
      });
      await loadKeys(statusFilter);
      onNotify(`Rotated API key for "${targetName}"`, 'success');
    } catch (err) {
      if (!onUnauthorized(err)) {
        setRotateError(
          err instanceof Error ? err.message : 'Could not rotate API key',
        );
      }
    } finally {
      setIsRotating(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setIsRevoking(true);
    setRevokeError(null);
    try {
      const targetName = revokeTarget.name;
      await revokeApiKey(token, revokeTarget.agent_id);
      setRevokeTarget(null);
      await loadKeys(statusFilter);
      onNotify(`Revoked API key for "${targetName}"`, 'success');
    } catch (err) {
      if (!onUnauthorized(err)) {
        setRevokeError(
          err instanceof Error ? err.message : 'Could not revoke API key',
        );
      }
    } finally {
      setIsRevoking(false);
    }
  };

  const handleCopy = async (text: string, type: 'key' | 'header') => {
    try {
      await navigator.clipboard.writeText(text);
      if (type === 'key') {
        setCopiedKey(true);
        window.setTimeout(() => setCopiedKey(false), 1800);
      } else {
        setCopiedHeader(true);
        window.setTimeout(() => setCopiedHeader(false), 1800);
      }
    } catch {
      onNotify('Copy unavailable in this browser context.', 'error');
    }
  };

  const handleCloseReveal = () => {
    setRevealedKey(null);
    setCopiedKey(false);
    setCopiedHeader(false);
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden px-6 py-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            API keys
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Create, rotate, and revoke access keys for connected agents. Full
            key values are shown only once when generated.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => loadKeys(statusFilter)}
            disabled={isLoading}
            aria-label="Refresh API keys"
            className="glass-btn inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={handleOpenCreate}
            className="btn-primary-glow inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Create key
          </button>
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="mb-4 flex items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Filter API keys by status"
          className="glass-surface flex items-center gap-1 rounded-xl p-1"
        >
          {(['active', 'revoked', 'all'] as ApiKeyStatusFilter[]).map((key) => {
            const active = statusFilter === key;
            const label =
              key === 'active'
                ? 'Active'
                : key === 'revoked'
                  ? 'Revoked'
                  : 'All keys';
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(key)}
                className={`whitespace-nowrap rounded-lg px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  active
                    ? 'bg-slate-900/[0.08] text-slate-900 shadow-xs dark:bg-white/[0.12] dark:text-white dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <span className="font-mono text-xs tabular-nums text-slate-500">
          {records.length} {records.length === 1 ? 'key' : 'keys'}
        </span>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-4 py-3 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
          <span><strong className="font-semibold">Error:</strong> {loadError}</span>
        </div>
      )}

      {/* Keys Table */}
      <div className="glass-card flex-1 overflow-auto rounded-2xl">
        {isLoading && records.length === 0 ? (
          <div className="divide-y divide-slate-900/[0.06] p-4 dark:divide-white/[0.06]">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="my-2 h-12 animate-pulse rounded-lg bg-slate-900/[0.06] dark:bg-slate-800/50"
              />
            ))}
          </div>
        ) : records.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center p-8 text-center">
            <div className="glass-surface mb-3 flex h-11 w-11 items-center justify-center rounded-xl text-blue-600 dark:text-[#F87171]">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-200">
              {statusFilter === 'revoked'
                ? 'No revoked keys'
                : 'No API keys yet'}
            </h3>
            <p className="mt-1.5 max-w-sm text-xs text-slate-600 dark:text-slate-400">
              {statusFilter === 'revoked'
                ? 'Keys you revoke will remain listed here for audit history.'
                : 'Create an access key so external agents can store and recall memories securely.'}
            </p>
            {statusFilter !== 'revoked' && (
              <button
                type="button"
                onClick={handleOpenCreate}
                className="btn-primary-glow mt-5 inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" />
                Create key
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="space-y-3 p-3 md:hidden">
              {records.map((rec, idx) => {
                const isActive = rec.status === 'active';
                return (
                  <article
                    key={rec.agent_id}
                    style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                    className="glass-card-list animate-fade-rise rounded-2xl p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {rec.name}
                        </h3>
                        {rec.description && (
                          <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                            {rec.description}
                          </p>
                        )}
                      </div>
                      <span
                        className={`shrink-0 text-xs font-medium ${
                          isActive
                            ? 'text-teal-700 dark:text-teal-300'
                            : 'text-slate-500'
                        }`}
                      >
                        {isActive ? 'Active' : 'Revoked'}
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => onViewAgentMemories(rec.agent_id)}
                        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-mono tabular-nums text-blue-700 transition-colors hover:bg-blue-500/10 dark:text-blue-300"
                      >
                        <Database className="h-3.5 w-3.5" aria-hidden="true" />
                        {rec.contributed_count ?? 0} memories
                      </button>
                      <button
                        type="button"
                        onClick={() => onViewAgentInbox(rec.agent_id)}
                        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-mono tabular-nums transition-colors hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] ${
                          (rec.unread_notifications ?? 0) > 0
                            ? 'font-semibold text-amber-700 dark:text-amber-300'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                        {rec.unread_notifications ?? 0} unread
                      </button>
                    </div>

                    <div className="mt-2.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      Last seen:{' '}
                      {rec.last_seen_at || rec.last_seen_at_eat
                        ? formatDateTime(rec.last_seen_at, rec.last_seen_at_eat)
                        : 'Never'}
                    </div>

                    {isActive ? (
                      <div className="mt-3 flex items-center gap-2 border-t border-slate-900/[0.07] pt-3 dark:border-white/[0.07]">
                        <button
                          type="button"
                          onClick={() => {
                            setRotateError(null);
                            setRotateTarget(rec);
                          }}
                          className="glass-btn inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        >
                          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                          Rotate
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRevokeError(null);
                            setRevokeTarget(rec);
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          Revoke
                        </button>
                      </div>
                    ) : (
                      <p className="mt-3 border-t border-slate-900/[0.07] pt-2.5 font-mono text-[11px] text-slate-500 dark:border-white/[0.07]">
                        Revoked{' '}
                        {rec.revoked_at || rec.revoked_at_eat
                          ? formatDateTime(rec.revoked_at, rec.revoked_at_eat)
                          : ''}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>

            {/* Desktop table */}
            <table className="hidden w-full min-w-[720px] border-collapse text-left text-sm md:table">
              <thead>
                <tr className="border-b border-slate-900/10 text-xs text-slate-600 dark:border-white/[0.08] dark:text-slate-400">
                  <th className="py-3 pl-5 pr-3 font-medium">Agent</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 text-right font-medium">Memories</th>
                  <th className="px-3 py-3 text-right font-medium">Unread</th>
                  <th className="px-3 py-3 font-medium">Last seen</th>
                  <th className="px-3 py-3 font-medium">Created</th>
                  <th className="py-3 pl-3 pr-5 text-right font-medium">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                {records.map((rec) => {
                  const isActive = rec.status === 'active';
                  return (
                    <tr
                      key={rec.agent_id}
                      className="transition-colors hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]"
                    >
                      <td className="max-w-[280px] py-3.5 pl-5 pr-3">
                        <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {rec.name}
                        </p>
                        {rec.description && (
                          <p className="mt-0.5 truncate text-xs text-slate-500">
                            {rec.description}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-xs font-medium">
                        <span
                          className={
                            isActive
                              ? 'text-teal-700 dark:text-teal-300'
                              : 'text-slate-500'
                          }
                        >
                          {isActive ? 'Active' : 'Revoked'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        <button
                          type="button"
                          onClick={() => onViewAgentMemories(rec.agent_id)}
                          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-blue-700 transition-colors hover:bg-blue-500/10 dark:text-blue-300 dark:hover:bg-blue-400/15"
                          title="View memories from this agent"
                        >
                          <Database className="h-3 w-3" aria-hidden="true" />
                          {rec.contributed_count ?? 0}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 text-right font-mono text-xs tabular-nums">
                        <button
                          type="button"
                          onClick={() => onViewAgentInbox(rec.agent_id)}
                          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] ${
                            (rec.unread_notifications ?? 0) > 0
                              ? 'font-semibold text-amber-700 dark:text-amber-300'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                          title="Open this agent's updates inbox"
                        >
                          <Bell className="h-3 w-3" aria-hidden="true" />
                          {rec.unread_notifications ?? 0}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                        {rec.last_seen_at || rec.last_seen_at_eat
                          ? formatDateTime(rec.last_seen_at, rec.last_seen_at_eat)
                          : 'Never'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3.5 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                        {formatDateTime(rec.created_at, rec.created_at_eat)}
                      </td>
                      <td className="whitespace-nowrap py-3.5 pl-3 pr-5 text-right">
                        {isActive ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setRotateError(null);
                                setRotateTarget(rec);
                              }}
                              className="glass-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                              <RotateCw className="h-3 w-3" aria-hidden="true" />
                              Rotate
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRevokeError(null);
                                setRevokeTarget(rec);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                            >
                              <Ban className="h-3 w-3" aria-hidden="true" />
                              Revoke
                            </button>
                          </div>
                        ) : (
                          <span className="font-mono text-[11px] text-slate-500">
                            {rec.revoked_at || rec.revoked_at_eat
                              ? formatDateTime(rec.revoked_at, rec.revoked_at_eat)
                              : 'Revoked'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </div>

      {/* Create Key Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-key-title"
          onClick={() => setCreateOpen(false)}
        >
          <div
            className="glass-modal w-full max-w-md rounded-3xl p-6 animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="create-key-title"
                  className="text-xl font-semibold text-slate-900 dark:text-slate-100"
                >
                  Create API key
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Issue a new access key for an agent or integration.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="key-name"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Agent name
                </label>
                <input
                  id="key-name"
                  type="text"
                  required
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="coding-agent"
                  className="glass-input h-10 w-full rounded-xl px-3 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="key-desc"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Description (optional)
                </label>
                <textarea
                  id="key-desc"
                  rows={3}
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  placeholder="What this agent stores or recalls"
                  className="glass-input w-full resize-none rounded-xl px-3 py-2 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>

              {createError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                  <span><strong className="font-semibold">Error:</strong> {createError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!nameInput.trim() || isCreating}
                  className="btn-primary-glow rounded-xl px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isCreating ? 'Creating…' : 'Create key'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* One-Time Key Reveal Modal */}
      {revealedKey && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm dark:bg-black/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reveal-key-title"
        >
          <div className="glass-modal w-full max-w-lg rounded-3xl p-6 animate-modal-in">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="reveal-key-title"
                  className="text-xl font-semibold text-slate-900 dark:text-slate-100"
                >
                  {revealedKey.title}
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Agent: <span className="font-medium text-slate-900 dark:text-slate-200">{revealedKey.name}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseReveal}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:text-amber-100">
              Copy and store this key now. For security, it is shown only once
              and cannot be viewed again after you close this window.
              {revealedKey.isRotated &&
                ' The previous key has stopped working immediately.'}
            </div>

            <div className="mt-4">
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                API key
              </label>
              <div className="glass-surface flex items-center gap-2 rounded-xl px-3 py-2.5">
                <code className="min-w-0 flex-1 break-all font-mono text-xs text-teal-800 dark:text-teal-200">
                  {showKeyText
                    ? revealedKey.apiKey
                    : '•'.repeat(Math.min(40, revealedKey.apiKey.length))}
                </code>
                <button
                  type="button"
                  onClick={() => setShowKeyText((prev) => !prev)}
                  aria-label={showKeyText ? 'Hide key' : 'Show key'}
                  className="shrink-0 rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
                >
                  {showKeyText ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(revealedKey.apiKey, 'key')}
                  className="glass-btn inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100"
                >
                  {copiedKey ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-teal-600 dark:text-teal-300" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="glass-surface mt-4 flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs text-slate-600 dark:text-slate-400">
              <span className="font-mono truncate">
                Header: x-api-key: &lt;your key&gt;
              </span>
              <button
                type="button"
                onClick={() =>
                  handleCopy(`x-api-key: ${revealedKey.apiKey}`, 'header')
                }
                className="shrink-0 text-xs font-medium text-blue-700 hover:text-blue-900 dark:text-blue-300 dark:hover:text-white"
              >
                {copiedHeader ? 'Copied header' : 'Copy header'}
              </button>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={handleCloseReveal}
                className="btn-primary-glow rounded-xl px-5 py-2 text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rotate Confirmation Modal */}
      {rotateTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rotate-key-title"
          onClick={() => setRotateTarget(null)}
        >
          <div
            className="glass-modal w-full max-w-md rounded-3xl p-6 animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="rotate-key-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Rotate key for “{rotateTarget.name}”?
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              A new key will be generated immediately and the current key will
              stop working right away. Update your agent configuration after
              rotating.
            </p>
            {rotateError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                <span><strong className="font-semibold">Error:</strong> {rotateError}</span>
              </div>
            )}
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRotateTarget(null)}
                className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRotate}
                disabled={isRotating}
                className="btn-primary-glow rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {isRotating ? 'Rotating…' : 'Rotate key'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Revoke Confirmation Modal */}
      {revokeTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="revoke-key-title"
          onClick={() => setRevokeTarget(null)}
        >
          <div
            className="glass-modal w-full max-w-md rounded-3xl p-6 animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="revoke-key-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Revoke key for “{revokeTarget.name}”?
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              This agent will immediately lose access to your memory workspace.
              Revoked records remain visible under the Revoked tab.
            </p>
            {revokeError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                <span><strong className="font-semibold">Error:</strong> {revokeError}</span>
              </div>
            )}
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevokeTarget(null)}
                className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRevoke}
                disabled={isRevoking}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-900 bg-red-950 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-900 disabled:opacity-50 dark:border-red-400/60 dark:bg-red-950 dark:text-red-50 dark:hover:bg-red-900"
              >
                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                {isRevoking ? 'Revoking…' : 'Revoke key'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
