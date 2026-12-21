import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  Database,
  FileText,
  HardDrive,
  Layers,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import {
  fetchArchiveContents,
  fetchMemoryUsage,
  fetchStorageCapacity,
  runBackupNow,
} from '../api';
import type {
  AgentApiKeyRecord,
  ArchiveContentsResponse,
  MemoryUsageResponse,
  StorageCapacityResponse,
  UsageDatabaseInfo,
} from '../types';
import { formatBytes, formatDateTime, formatShortDate } from '../utils';

interface UsageViewProps {
  token: string;
  agents: AgentApiKeyRecord[];
  onUnauthorized: (err: unknown) => boolean;
  onViewAgentMemories: (agentId: string) => void;
}

interface MergedAgentRow {
  key: string;
  agentId: string | null;
  name: string;
  status: string;
  memories: number;
  chunks: number;
  bytes: number;
  latestAt: string | null;
  latestAtEat?: string | null;
}

function pctLabel(ratio: number | undefined): string {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return '0%';
  const pct = Math.max(0, Math.min(100, ratio * 100));
  return pct < 0.1 && pct > 0 ? '<0.1%' : `${pct.toFixed(1)}%`;
}

function formatMb(mb: number | undefined, fallbackBytes?: number): string {
  const value =
    typeof mb === 'number' && Number.isFinite(mb)
      ? mb
      : typeof fallbackBytes === 'number' && Number.isFinite(fallbackBytes)
        ? fallbackBytes / (1024 * 1024)
        : 0;
  if (value >= 1024) return `${(value / 1024).toFixed(2)} GB`;
  return `${value.toFixed(value < 10 ? 2 : 1)} MB`;
}

function pctFromDb(info: UsageDatabaseInfo | undefined): number {
  if (typeof info?.utilization_percent === 'number' && Number.isFinite(info.utilization_percent)) {
    return Math.max(0, Math.min(100, info.utilization_percent));
  }
  if (typeof info?.utilization === 'number' && Number.isFinite(info.utilization)) {
    return Math.max(0, Math.min(100, info.utilization * 100));
  }
  return 0;
}

export function UsageView({
  token,
  agents,
  onUnauthorized,
  onViewAgentMemories,
}: UsageViewProps) {
  const [usage, setUsage] = useState<MemoryUsageResponse | null>(null);
  const [capacity, setCapacity] = useState<StorageCapacityResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agentQuery, setAgentQuery] = useState('');

  const loadUsage = useCallback(
    async (forceRefresh = false) => {
      setIsLoading(true);
      setError(null);
      try {
        const [usageResult, capacityResult] = await Promise.allSettled([
          fetchMemoryUsage(token, { forceRefresh }),
          fetchStorageCapacity(token, { forceRefresh }),
        ]);

        let unauthorizedTriggered = false;
        let firstError: string | null = null;

        if (usageResult.status === 'fulfilled') {
          setUsage(usageResult.value);
        } else {
          if (onUnauthorized(usageResult.reason)) {
            unauthorizedTriggered = true;
          } else {
            firstError =
              usageResult.reason instanceof Error
                ? usageResult.reason.message
                : 'Could not load usage metrics';
          }
        }

        if (capacityResult.status === 'fulfilled') {
          setCapacity(capacityResult.value);
        } else if (!unauthorizedTriggered) {
          if (onUnauthorized(capacityResult.reason)) {
            unauthorizedTriggered = true;
          } else if (!firstError) {
            firstError =
              capacityResult.reason instanceof Error
                ? capacityResult.reason.message
                : 'Could not load storage capacity';
          }
        }

        if (!unauthorizedTriggered && firstError) {
          setError(firstError);
        }
      } finally {
        setIsLoading(false);
      }
    },
    [token, onUnauthorized],
  );

  useEffect(() => {
    loadUsage(false);
  }, [loadUsage]);

  const [archiveData, setArchiveData] =
    useState<ArchiveContentsResponse | null>(null);
  const [isArchiveLoading, setIsArchiveLoading] = useState(false);
  const [isBackupRunning, setIsBackupRunning] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);

  const loadArchive = useCallback(async () => {
    setIsArchiveLoading(true);
    try {
      setArchiveData(await fetchArchiveContents(token, { limit: 100 }));
    } catch (err) {
      if (!onUnauthorized(err)) {
        setBackupMessage(
          err instanceof Error ? err.message : 'Could not load backup contents',
        );
      }
    } finally {
      setIsArchiveLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    loadArchive();
  }, [loadArchive]);

  const handleRunBackup = async () => {
    setIsBackupRunning(true);
    setBackupMessage(null);
    try {
      const result = await runBackupNow(token);
      const archived = result.archived ?? 0;
      setBackupMessage(
        archived > 0
          ? `Backed up ${archived} ${archived === 1 ? 'memory' : 'memories'} to the cold archive.`
          : 'Nothing to back up: no memory passed the archive threshold.',
      );
      await loadArchive();
    } catch (err) {
      if (!onUnauthorized(err)) {
        setBackupMessage(err instanceof Error ? err.message : 'Backup failed');
      }
    } finally {
      setIsBackupRunning(false);
    }
  };

  const mergedAgents = useMemo<MergedAgentRow[]>(() => {
    const map = new Map<string, MergedAgentRow>();

    // Seed full roster from /api-keys so zero-usage agents appear too
    for (const a of agents) {
      map.set(a.agent_id, {
        key: a.agent_id,
        agentId: a.agent_id,
        name: a.name,
        status: a.status || 'active',
        memories: a.contributed_count ?? 0,
        chunks: 0,
        bytes: 0,
        latestAt: a.latest_memory_at || a.last_seen_at || null,
        latestAtEat: a.latest_memory_at_eat || a.last_seen_at_eat || null,
      });
    }

    // Merge real byte & chunk usage from /memory/usage
    for (const row of usage?.by_agent || []) {
      const key = row.agent_id ?? '__admin__';
      const existing = map.get(key);
      if (existing) {
        existing.memories = row.memories;
        existing.chunks = row.chunks;
        existing.bytes = row.total_bytes || row.raw_file_bytes + row.text_bytes;
        existing.status = row.status || existing.status;
        if (row.latest_memory_at) {
          existing.latestAt = row.latest_memory_at;
          existing.latestAtEat = row.latest_memory_at_eat || existing.latestAtEat;
        }
      } else {
        map.set(key, {
          key,
          agentId: row.agent_id,
          name: row.agent_name || (row.agent_id ? `Agent ${row.agent_id.slice(0, 8)}` : 'Admin'),
          status: row.status || 'active',
          memories: row.memories,
          chunks: row.chunks,
          bytes: row.total_bytes || row.raw_file_bytes + row.text_bytes,
          latestAt: row.latest_memory_at || null,
          latestAtEat: row.latest_memory_at_eat || null,
        });
      }
    }

    const q = agentQuery.trim().toLowerCase();
    return Array.from(map.values())
      .filter((r) => !q || r.name.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          b.memories - a.memories ||
          b.bytes - a.bytes ||
          a.name.localeCompare(b.name),
      );
  }, [agents, usage, agentQuery]);

  const summary = usage?.summary;
  const mem = usage?.memory;
  const rawFiles = usage?.storage?.raw_files ?? capacity?.raw_files;
  const vectors = usage?.storage?.vectors ?? capacity?.vectors;
  const primaryDb =
    capacity?.databases?.supabase ?? usage?.storage?.databases?.supabase;
  const secondaryDb =
    capacity?.databases?.neon ?? usage?.storage?.databases?.neon;
  const archive = usage?.storage?.archive ?? capacity?.archive;
  const totals = capacity?.totals;

  const totalTypeCount = Math.max(1, summary?.memories ?? mem?.total ?? 0);
  const typeCards = [
    {
      key: 'file',
      label: 'Files',
      count: mem?.by_type?.file?.count ?? summary?.files ?? 0,
      chunks: mem?.by_type?.file?.chunks ?? 0,
      bytes: mem?.by_type?.file?.raw_file_bytes ?? summary?.raw_file_bytes ?? 0,
      color: 'bg-blue-500',
    },
    {
      key: 'document',
      label: 'Documents',
      count: mem?.by_type?.document?.count ?? summary?.documents ?? 0,
      chunks: mem?.by_type?.document?.chunks ?? 0,
      bytes: mem?.by_type?.document?.text_bytes ?? summary?.text_bytes ?? 0,
      color: 'bg-teal-500',
    },
    {
      key: 'fact',
      label: 'Facts',
      count: mem?.by_type?.fact?.count ?? summary?.facts ?? 0,
      chunks: mem?.by_type?.fact?.chunks ?? 0,
      bytes: mem?.by_type?.fact?.text_bytes ?? 0,
      color: 'bg-amber-500',
    },
  ];

  const filesReady = summary?.files_ready ?? mem?.file_statuses?.ready ?? 0;
  const filesPending =
    (summary?.files_pending ?? mem?.file_statuses?.pending ?? 0) +
    (mem?.file_statuses?.processing ?? 0);
  const filesFailed = summary?.files_failed ?? mem?.file_statuses?.failed ?? 0;
  const filesTotal = Math.max(1, filesReady + filesPending + filesFailed);

  const dbCards = [
    {
      label: 'Primary database',
      tierLabel: 'Hot tier',
      info: primaryDb,
      barColor: 'bg-teal-500',
    },
    {
      label: 'Secondary database',
      tierLabel: 'Warm tier',
      info: secondaryDb,
      barColor: 'bg-blue-500',
    },
  ];

  const combinedUsedMb =
    totals?.used_mb ??
    ((primaryDb?.database_bytes ?? 0) + (secondaryDb?.database_bytes ?? 0)) /
      (1024 * 1024);
  const combinedLimitMb =
    totals?.limit_mb ??
    ((primaryDb?.limit_bytes ?? 0) + (secondaryDb?.limit_bytes ?? 0)) /
      (1024 * 1024);
  const combinedFreeMb =
    totals?.free_mb ?? Math.max(0, combinedLimitMb - combinedUsedMb);
  const combinedPct =
    typeof totals?.utilization_percent === 'number' &&
    Number.isFinite(totals.utilization_percent)
      ? Math.max(0, Math.min(100, totals.utilization_percent))
      : combinedLimitMb > 0
        ? Math.max(0, Math.min(100, (combinedUsedMb / combinedLimitMb) * 100))
        : 0;

  const maxAgentBytes = Math.max(1, ...mergedAgents.map((a) => a.bytes));

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-5">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
            Usage &amp; storage
          </h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Live memory counts, file health, capacity bars, and per-agent usage.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadUsage(true)}
          disabled={isLoading}
          className="glass-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium text-slate-800 dark:text-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {isLoading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-4 py-3 text-sm text-red-900 dark:border-red-400/30 dark:border-l-red-400 dark:text-red-100"
        >
          <span className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
            <span><strong className="font-semibold">Error:</strong> {error}</span>
          </span>
          <button
            type="button"
            onClick={() => loadUsage(true)}
            disabled={isLoading}
            className="shrink-0 text-xs font-semibold underline hover:opacity-80 disabled:opacity-50"
          >
            Retry
          </button>
        </div>
      )}

      {/* Initial loading skeleton */}
      {isLoading && !usage && !capacity ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="glass-card h-28 animate-pulse rounded-2xl p-5"
            />
          ))}
        </div>
      ) : (
        <div className="space-y-5 pb-6">
          {/* Headline KPI Row */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <div className="glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Total storage</span>
                <HardDrive className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              </div>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {formatBytes(summary?.total_bytes ?? 0)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                DB {formatBytes(summary?.database_bytes ?? 0)} · Files{' '}
                {formatBytes(summary?.file_storage_bytes ?? 0)}
              </p>
            </div>

            <div className="glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Memories</span>
                <Database className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
              </div>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {(summary?.memories ?? 0).toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {summary?.files ?? 0} files · {summary?.documents ?? 0} docs ·{' '}
                {summary?.facts ?? 0} facts
              </p>
            </div>

            <div className="glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Indexed sections</span>
                <Layers className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              </div>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {(summary?.chunks ?? 0).toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {(vectors?.chunk_tokens ?? mem?.chunk_tokens ?? 0).toLocaleString()}{' '}
                tokens · {formatBytes(summary?.vector_bytes ?? 0)} vectors
              </p>
            </div>

            <div className="glass-card rounded-2xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>Agents</span>
                <Users className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              </div>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {(summary?.agents ?? agents.length).toLocaleString()}
              </p>
              <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
                {mem?.latest_memory_updated_at || mem?.latest_memory_at
                  ? `Updated ${formatShortDate(mem.latest_memory_updated_at || mem.latest_memory_at, mem.latest_memory_updated_at_eat || mem.latest_memory_at_eat)}`
                  : 'No recent activity'}
              </p>
            </div>
          </div>

          {/* Breakdown + File Health Row */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Memory by type */}
            <section className="glass-card rounded-2xl p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  Memory breakdown
                </h3>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {summary?.memories ?? 0} total
                </span>
              </div>
              <div className="space-y-4">
                {typeCards.map((tc) => {
                  const share = (tc.count / totalTypeCount) * 100;
                  return (
                    <div key={tc.key}>
                      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {tc.label}
                        </span>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {tc.count} · {tc.chunks} sections · {formatBytes(tc.bytes)}
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.08]">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${tc.color}`}
                          style={{ width: `${Math.max(tc.count > 0 ? 3 : 0, share)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* File health */}
            <section className="glass-card rounded-2xl p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Activity className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                  File health
                </h3>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {filesReady + filesPending + filesFailed} files
                </span>
              </div>

              <div className="mb-4 flex h-3 w-full overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.08]">
                {filesReady > 0 && (
                  <div
                    className="h-full bg-teal-500 transition-all"
                    style={{ width: `${(filesReady / filesTotal) * 100}%` }}
                  />
                )}
                {filesPending > 0 && (
                  <div
                    className="h-full bg-amber-500 transition-all"
                    style={{ width: `${(filesPending / filesTotal) * 100}%` }}
                  />
                )}
                {filesFailed > 0 && (
                  <div
                    className="h-full bg-red-500 transition-all"
                    style={{ width: `${(filesFailed / filesTotal) * 100}%` }}
                  />
                )}
              </div>

              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="glass-surface rounded-xl p-3">
                  <p className="font-mono text-lg font-semibold tabular-nums text-teal-700 dark:text-teal-300">
                    {filesReady}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Ready</p>
                </div>
                <div className="glass-surface rounded-xl p-3">
                  <p className="font-mono text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {filesPending}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Pending</p>
                </div>
                <div className="glass-surface rounded-xl p-3">
                  <p className="font-mono text-lg font-semibold tabular-nums text-red-700 dark:text-red-300">
                    {filesFailed}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Failed</p>
                </div>
              </div>

              {rawFiles && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.07] pt-3 text-xs text-slate-600 dark:border-white/[0.08] dark:text-slate-400">
                  <span>
                    File storage:{' '}
                    <strong className="font-medium text-slate-900 dark:text-slate-100">
                      {rawFiles.live
                        ? `${rawFiles.objects.toLocaleString()} objects · ${formatBytes(rawFiles.bytes)}`
                        : `${formatBytes(usage?.storage?.raw_files?.tracked?.bytes ?? rawFiles.bytes ?? 0)} tracked`}
                    </strong>
                  </span>
                  {archive && (
                    <span className="inline-flex items-center gap-1">
                      <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                      Archive: {archive.objects} · {formatBytes(archive.bytes)}
                    </span>
                  )}
                </div>
              )}
              {rawFiles && !rawFiles.live && rawFiles.error && (
                <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                  Showing tracked file totals right now.
                </p>
              )}
              {usage?.last_archive_run && (() => {
                const run = usage.last_archive_run;
                const failedCount = typeof run.failed === 'number' ? run.failed : 0;
                const hasTime = Boolean(run.at_eat || run.at);
                const hasCutoff = Boolean(run.cutoff_eat || run.cutoff);
                return (
                  <div className="mt-3 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.025] px-3 py-2.5 text-xs text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-slate-400">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-800 dark:text-slate-200">
                        <Archive className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                        Last archive run
                      </span>
                      {hasTime && (
                        <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {formatDateTime(run.at ?? undefined, run.at_eat ?? undefined)}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums">
                      <span>
                        Archived:{' '}
                        <strong className="font-medium text-slate-900 dark:text-slate-100">
                          {typeof run.archived === 'number' ? run.archived : 0}
                        </strong>
                      </span>
                      {typeof run.scanned === 'number' && (
                        <span>
                          Scanned:{' '}
                          <strong className="font-medium text-slate-900 dark:text-slate-100">
                            {run.scanned}
                          </strong>
                        </span>
                      )}
                      <span
                        className={
                          failedCount > 0
                            ? 'font-medium text-red-700 dark:text-red-300'
                            : undefined
                        }
                      >
                        Failed: <strong className="font-medium">{failedCount}</strong>
                      </span>
                      {typeof run.older_than_days === 'number' && (
                        <span>Older than {run.older_than_days}d</span>
                      )}
                      {hasCutoff && (
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          Cutoff: {formatDateTime(run.cutoff ?? undefined, run.cutoff_eat ?? undefined)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}
            </section>
          </div>

          {/* Database Capacity Section */}
          <section className="glass-card rounded-2xl p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Database className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                  Database capacity
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Used and remaining space against configured tier limits. Actual plan quotas may differ.
                </p>
              </div>
              {capacity?.reported_at_eat && (
                <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {capacity.reported_at_eat}
                </span>
              )}
            </div>

            {/* Combined summary bar */}
            {combinedLimitMb > 0 && (
              <div className="glass-surface mb-4 rounded-xl p-4">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Combined databases
                  </span>
                  <span className="font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {combinedPct.toFixed(combinedPct < 1 && combinedPct > 0 ? 2 : 1)}% used
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900/[0.08] dark:bg-white/[0.1]">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      primaryDb?.over_threshold || secondaryDb?.over_threshold
                        ? 'bg-red-500'
                        : primaryDb?.over_warn_threshold ||
                            secondaryDb?.over_warn_threshold
                          ? 'bg-amber-500'
                          : 'bg-teal-500'
                    }`}
                    style={{
                      width: `${Math.max(combinedPct > 0 ? 1.5 : 0, combinedPct)}%`,
                    }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                  <span>{formatMb(combinedUsedMb)} used</span>
                  <span>
                    {formatMb(combinedFreeMb)} free · {formatMb(combinedLimitMb)} limit
                  </span>
                </div>
              </div>
            )}

            {/* Individual database tier bars */}
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
              {dbCards.map(({ label, tierLabel, info, barColor }) => {
                const pct = pctFromDb(info);
                const isOver = Boolean(info?.over_threshold);
                const isWarn = !isOver && Boolean(info?.over_warn_threshold);
                const freeMb =
                  typeof info?.free_mb === 'number'
                    ? info.free_mb
                    : info?.free_bytes !== undefined
                      ? info.free_bytes / (1024 * 1024)
                      : info?.limit_bytes && info?.database_bytes !== undefined
                        ? Math.max(0, info.limit_bytes - info.database_bytes) /
                          (1024 * 1024)
                        : undefined;

                return (
                  <div
                    key={label}
                    className={`glass-surface rounded-xl p-4 ${
                      isOver
                        ? 'ring-1 ring-red-500/40'
                        : isWarn
                          ? 'ring-1 ring-amber-500/40'
                          : ''
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {label}
                        </h4>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {tierLabel}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-xs font-medium tabular-nums ${
                          isOver
                            ? 'text-red-700 dark:text-red-300'
                            : isWarn
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {(isOver || isWarn) && (
                          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {info?.configured
                          ? typeof info.utilization_percent === 'number'
                            ? `${pct.toFixed(pct < 1 && pct > 0 ? 2 : 1)}%`
                            : pctLabel(info.utilization)
                          : 'Not configured'}
                      </span>
                    </div>

                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-900/[0.08] dark:bg-white/[0.1]">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isOver
                            ? 'bg-red-500'
                            : isWarn
                              ? 'bg-amber-500'
                              : barColor
                        }`}
                        style={{
                          width: `${Math.max(pct > 0 ? 1.5 : 0, pct)}%`,
                        }}
                      />
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                      <span>
                        {formatMb(info?.used_mb, info?.database_bytes)} used
                      </span>
                      <span>
                        {freeMb !== undefined ? `${formatMb(freeMb)} free` : '—'}
                        {info?.limit_mb || info?.limit_bytes
                          ? ` / ${formatMb(info?.limit_mb, info?.limit_bytes)}`
                          : ''}
                      </span>
                    </div>

                    {isOver && (
                      <p className="mt-2 text-[11px] font-medium text-red-700 dark:text-red-300">
                        Above the configured capacity threshold.
                      </p>
                    )}
                    {isWarn && (
                      <p className="mt-2 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        Approaching the configured capacity threshold.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Backup and archive */}
          <section className="glass-card overflow-hidden rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.08] px-5 py-4 dark:border-white/[0.08]">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Backup and archive
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Memories past the archive threshold move to Cloudflare R2 cold
                  storage.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunBackup}
                disabled={
                  isBackupRunning ||
                  isArchiveLoading ||
                  archiveData?.archive.configured === false
                }
                className="glass-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium text-slate-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-100"
              >
                {isBackupRunning ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isBackupRunning ? 'Backing up…' : 'Run backup now'}
              </button>
            </div>

            <div className="grid gap-3 px-5 py-4 sm:grid-cols-3">
              <div className="glass-surface rounded-xl p-3">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Archived memories
                </p>
                <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                  {archiveData ? archiveData.total : '–'}
                </p>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Backup objects
                </p>
                <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                  {archiveData ? archiveData.archive.objects : '–'}
                </p>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Backup size
                </p>
                <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                  {archiveData ? formatBytes(archiveData.archive.bytes) : '–'}
                </p>
              </div>
            </div>

            {archiveData?.archive.configured === false && (
              <p className="mx-5 mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-400/30 dark:text-amber-100">
                Archive storage is not configured on the API, so backups cannot
                run.
              </p>
            )}

            {backupMessage && (
              <p
                role="status"
                className="mx-5 mb-3 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] px-3 py-2 text-xs text-slate-700 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300"
              >
                {backupMessage}
              </p>
            )}

            {isArchiveLoading && !archiveData ? (
              <div className="space-y-2 border-t border-slate-900/[0.06] p-4 dark:border-white/[0.06]">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-9 animate-pulse rounded-lg bg-slate-900/[0.06] dark:bg-slate-800/50"
                  />
                ))}
              </div>
            ) : archiveData && archiveData.memories.length > 0 ? (
              <ul className="max-h-64 divide-y divide-slate-900/[0.06] overflow-y-auto border-t border-slate-900/[0.06] dark:divide-white/[0.06] dark:border-white/[0.06]">
                {archiveData.memories.map((item) => (
                  <li
                    key={item.memory_id}
                    className="flex items-center justify-between gap-3 px-5 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                        {item.title}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {item.type}
                        {' · '}
                        {formatDateTime(item.updated_at, item.updated_at_eat)}
                        {!item.object_present && (
                          <span className="ml-1 text-red-700 dark:text-red-300">
                            · object missing
                          </span>
                        )}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                      {item.size_bytes != null ? formatBytes(item.size_bytes) : '–'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="border-t border-slate-900/[0.06] px-5 py-8 text-center dark:border-white/[0.06]">
                <Archive
                  className="mx-auto h-5 w-5 text-slate-400 dark:text-slate-500"
                  aria-hidden="true"
                />
                <p className="mt-2 text-xs font-medium text-slate-800 dark:text-slate-200">
                  No memories archived yet
                </p>
                <p className="mx-auto mt-1 max-w-sm text-[11px] text-slate-500 dark:text-slate-400">
                  Old memories are archived automatically. Use “Run backup now”
                  to archive eligible ones immediately.
                </p>
              </div>
            )}
          </section>

          {/* Per-agent usage table */}
          <section className="glass-card overflow-hidden rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.08] px-5 py-4 dark:border-white/[0.08]">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Usage by agent
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Select an agent to inspect their saved memories in Library.
                </p>
              </div>
              <div className="relative flex w-full items-center sm:w-56">
                <Search
                  className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={agentQuery}
                  onChange={(e) => setAgentQuery(e.target.value)}
                  placeholder="Filter agents…"
                  aria-label="Filter agents"
                  className="glass-input h-8 w-full rounded-xl pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-900/[0.06] text-xs text-slate-500 dark:border-white/[0.06] dark:text-slate-400">
                    <th className="py-2.5 pl-5 pr-3 font-medium">Agent</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 text-right font-medium">Memories</th>
                    <th className="px-3 py-2.5 text-right font-medium">Sections</th>
                    <th className="px-3 py-2.5 font-medium">Storage</th>
                    <th className="py-2.5 pl-3 pr-5 text-right font-medium">Latest activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900/[0.05] dark:divide-white/[0.05]">
                  {mergedAgents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="px-5 py-8 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        No agents match your filter.
                      </td>
                    </tr>
                  ) : (
                    mergedAgents.map((row) => (
                      <tr
                        key={row.key}
                        onClick={() => {
                          if (row.agentId) onViewAgentMemories(row.agentId);
                        }}
                        className={`transition-colors ${
                          row.agentId
                            ? 'cursor-pointer hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]'
                            : ''
                        }`}
                      >
                        <td className="py-3 pl-5 pr-3 text-xs font-medium text-slate-900 dark:text-slate-100">
                          {row.name}
                        </td>
                        <td className="px-3 py-3 text-xs">
                          <span
                            className={`font-medium ${
                              row.status === 'active'
                                ? 'text-teal-700 dark:text-teal-300'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {row.status === 'active'
                              ? 'Active'
                              : row.status.charAt(0).toUpperCase() + row.status.slice(1)}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                          {row.memories.toLocaleString()}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          {row.chunks.toLocaleString()}
                        </td>
                        <td className="min-w-[140px] px-3 py-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.08]">
                              <div
                                className="h-full rounded-full bg-blue-500"
                                style={{
                                  width: `${Math.max(row.bytes > 0 ? 3 : 0, (row.bytes / maxAgentBytes) * 100)}%`,
                                }}
                              />
                            </div>
                            <span className="w-16 text-right font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                              {formatBytes(row.bytes)}
                            </span>
                          </div>
                        </td>
                        <td className="whitespace-nowrap py-3 pl-3 pr-5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                          {row.latestAt
                            ? formatDateTime(row.latestAt, row.latestAtEat)
                            : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
