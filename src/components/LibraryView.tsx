import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  FolderSync,
  Plus,
  RefreshCw,
  Search,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  AgentApiKeyRecord,
  AgentCategory,
  DocumentStatusRecord,
  MemoryRecord,
} from '../types';
import {
  formatShortDate,
  getDisplayTitle,
  getMemoryAgentName,
  getTierMeta,
  truncateText,
} from '../utils';

interface LibraryViewProps {
  memories: MemoryRecord[];
  totalCount?: number;
  agents: AgentApiKeyRecord[];
  agentCategories: AgentCategory[];
  agentFilterId: string;
  onChangeAgentFilter: (agentId: string) => void;
  documentStatuses: Record<string, DocumentStatusRecord>;
  selectedId: string | null;
  isLoading: boolean;
  isIngesting: boolean;
  onSelectMemory: (memory: MemoryRecord) => void;
  onRefresh: () => void;
  onSyncBucket: () => void;
  onOpenAdd: () => void;
  onOpenUpload: () => void;
}

type SortKey = 'updated_at' | 'title' | 'access_count';

export function LibraryView({
  memories,
  totalCount,
  agents,
  agentCategories,
  agentFilterId,
  onChangeAgentFilter,
  documentStatuses,
  selectedId,
  isLoading,
  isIngesting,
  onSelectMemory,
  onRefresh,
  onSyncBucket,
  onOpenAdd,
  onOpenUpload,
}: LibraryViewProps) {
  const [filterText, setFilterText] = useState('');
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [sortKey, setSortKey] = useState<SortKey>('updated_at');
  const [sortAsc, setSortAsc] = useState(false);

  const availableTiers = useMemo(() => {
    const set = new Set<string>();
    for (const m of memories) {
      if (m.tier) set.add(m.tier.toLowerCase());
    }
    return ['all', ...Array.from(set)];
  }, [memories]);

  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const list = memories.filter((m) => {
      const agentId = m.created_by_agent_id || m.attribution?.agent_id || '';
      if (agentFilterId === '__admin__') {
        if (agentId) return false;
      } else if (agentFilterId && agentId !== agentFilterId) {
        return false;
      }
      if (tierFilter !== 'all' && (m.tier || '').toLowerCase() !== tierFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        m.title,
        m.summary,
        m.type,
        m.source,
        m.subject || '',
        getMemoryAgentName(m),
        ...(m.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'title') {
        cmp = getDisplayTitle(a).localeCompare(getDisplayTitle(b));
      } else if (sortKey === 'access_count') {
        cmp = (a.access_count || 0) - (b.access_count || 0);
      } else {
        const ta = new Date(a.updated_at || a.created_at || 0).getTime();
        const tb = new Date(b.updated_at || b.created_at || 0).getTime();
        cmp = ta - tb;
      }
      return sortAsc ? cmp : -cmp;
    });

    return list;
  }, [memories, agentFilterId, filterText, tierFilter, sortKey, sortAsc]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'title');
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden px-6 py-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-3 h-4 w-4 text-slate-500"
              aria-hidden="true"
            />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter library…"
              aria-label="Filter library"
              className="glass-input h-9 w-60 rounded-xl pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
          </div>

          <div
            role="tablist"
            aria-label="Filter by layer"
            className="glass-surface flex items-center gap-1 rounded-xl p-1"
          >
            {availableTiers.map((tierKey) => {
              const active = tierFilter === tierKey;
              const label =
                tierKey === 'all' ? 'All layers' : getTierMeta(tierKey).label;
              return (
                <button
                  key={tierKey}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTierFilter(tierKey)}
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

        </div>

        <div className="flex items-center gap-2">
          <span className="hidden font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 sm:inline whitespace-nowrap">
            Showing {filtered.length.toLocaleString()} of{' '}
            {Math.max(memories.length, totalCount ?? memories.length).toLocaleString()}
          </span>
          <button
            type="button"
            onClick={onSyncBucket}
            disabled={isIngesting}
            className="glass-btn inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-medium text-slate-800 dark:text-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <FolderSync
              className={`h-3.5 w-3.5 ${isIngesting ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isIngesting ? 'Syncing…' : 'Sync bucket'}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            aria-label="Refresh library"
            className="glass-btn inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {/* Agent categories */}
      {(agentCategories.length > 0 || agents.length > 0) && (
        <section aria-label="Memory categories by agent" className="mb-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              Categories by agent
            </span>
            {agentFilterId && (
              <button
                type="button"
                onClick={() => onChangeAgentFilter('')}
                className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-500/10 dark:text-blue-300 dark:hover:bg-blue-400/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                Show all agents
              </button>
            )}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              aria-pressed={!agentFilterId}
              onClick={() => onChangeAgentFilter('')}
              className={`min-h-11 shrink-0 rounded-xl border px-3.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                !agentFilterId
                  ? 'border-blue-600/45 bg-blue-500/10 text-blue-800 dark:border-blue-400/50 dark:bg-blue-400/10 dark:text-blue-200'
                  : 'border-slate-900/[0.09] bg-[var(--glass-card-bg)] text-slate-700 hover:border-slate-900/20 dark:border-white/[0.09] dark:text-slate-200 dark:hover:border-white/20'
              }`}
            >
              <span className="block text-xs font-semibold">All memories</span>
              <span className="mt-0.5 block font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {Math.max(memories.length, totalCount ?? memories.length).toLocaleString()} total
              </span>
            </button>
            {agentCategories.map((category) => {
              const active = agentFilterId === category.id;
              const latest = formatShortDate(category.latestAt, category.latestAtEat);
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={active}
                  title={category.description || undefined}
                  onClick={() => onChangeAgentFilter(active ? '' : category.id)}
                  className={`min-h-11 shrink-0 rounded-xl border px-3.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    active
                      ? 'border-blue-600/45 bg-blue-500/10 text-blue-800 dark:border-blue-400/50 dark:bg-blue-400/10 dark:text-blue-200'
                      : 'border-slate-900/[0.09] bg-[var(--glass-card-bg)] text-slate-700 hover:border-slate-900/20 dark:border-white/[0.09] dark:text-slate-200 dark:hover:border-white/20'
                  }`}
                >
                  <span className="flex items-center gap-2 text-xs font-semibold">
                    <span>{category.label}</span>
                    <span className="rounded-md bg-slate-900/[0.06] px-1.5 py-0.5 font-mono text-[10px] tabular-nums dark:bg-white/[0.08]">
                      {category.count.toLocaleString()}
                    </span>
                  </span>
                  <span className="mt-0.5 block font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {category.sharedCount.toLocaleString()} shared
                    {category.latestAt ? ` · ${latest}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Table */}
      <div className="glass-card flex-1 overflow-auto rounded-2xl">
        {isLoading && memories.length === 0 ? (
          <div className="divide-y divide-slate-900/[0.06] p-4 dark:divide-white/[0.06]">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="my-2 h-11 animate-pulse rounded-lg bg-slate-900/[0.06] dark:bg-slate-800/50"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center p-8 text-center">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-200">
              {agentFilterId && memories.length === 0
                ? 'No memories from this agent yet'
                : memories.length === 0
                  ? 'Your library is empty'
                  : 'No entries match your filter'}
            </h3>
            <p className="mt-1.5 max-w-sm text-xs text-slate-600 dark:text-slate-400">
              {agentFilterId && memories.length === 0
                ? 'This agent has not saved any memories yet. Try selecting All agents.'
                : memories.length === 0
                  ? 'Upload a document, sync your storage bucket, or add a note directly.'
                  : 'Adjust your search query or layer filter to see more records.'}
            </p>
            {memories.length === 0 && !agentFilterId && (
              <div className="mt-5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenAdd}
                  className="btn-primary-glow inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add memory
                </button>
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="glass-btn inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload document
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Mobile cards */}
            <div className="space-y-3 p-3 md:hidden">
              {filtered.map((memory, idx) => {
                const tier = getTierMeta(memory.tier);
                const isSelected = memory.memory_id === selectedId;
                const docStatus = documentStatuses[memory.memory_id]?.status;
                return (
                  <article
                    key={memory.memory_id}
                    style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                    className={`glass-card-list card-interactive animate-fade-rise rounded-2xl p-4 ${
                      isSelected
                        ? 'glass-card-selected border-blue-500/50 dark:border-[#F87171]/55'
                        : 'hover:border-blue-500/35 dark:hover:border-white/[0.18]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectMemory(memory)}
                      className="w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:rounded-lg"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        <span className={tier.textClass}>{tier.label}</span>
                        <span aria-hidden="true">·</span>
                        <span>{getMemoryAgentName(memory)}</span>
                        {docStatus && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="capitalize">{docStatus}</span>
                          </>
                        )}
                        {memory.stale && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-amber-700 dark:text-amber-300">Stale</span>
                          </>
                        )}
                      </div>
                      <h3 className="mt-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {getDisplayTitle(memory)}
                      </h3>
                      {memory.summary && (
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                          {truncateText(memory.summary, 140)}
                        </p>
                      )}
                      <div className="mt-2.5 flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        <span>{memory.type || 'memory'}</span>
                        <span>
                          {memory.access_count ?? 0} reads ·{' '}
                          {formatShortDate(
                            memory.updated_at || memory.created_at,
                            memory.updated_at_eat || memory.created_at_eat,
                          )}
                        </span>
                      </div>
                    </button>
                  </article>
                );
              })}
            </div>

            {/* Desktop table */}
            <table className="hidden w-full min-w-[680px] border-collapse text-left text-sm md:table">
              <thead>
                <tr className="border-b border-slate-900/10 text-xs text-slate-600 dark:border-white/[0.08] dark:text-slate-400">
                  <th className="py-3 pl-5 pr-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('title')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                    >
                      Title
                      <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="px-3 py-3 font-medium">Agent</th>
                  <th className="px-3 py-3 font-medium">Layer</th>
                  <th className="px-3 py-3 font-medium">Type</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-3 py-3 font-medium">Tags</th>
                  <th className="px-3 py-3 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('access_count')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                    >
                      Reads
                      <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                  <th className="py-3 pl-3 pr-5 text-right font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('updated_at')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200"
                    >
                      Updated
                      <ArrowUpDown className="h-3 w-3 opacity-60" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                {filtered.map((memory) => {
                  const tier = getTierMeta(memory.tier);
                  const isSelected = memory.memory_id === selectedId;
                  return (
                    <tr
                      key={memory.memory_id}
                      onClick={() => onSelectMemory(memory)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-500/[0.1] dark:bg-[#F87171]/12'
                          : 'hover:bg-slate-900/[0.035] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <td className="max-w-[340px] py-3 pl-5 pr-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectMemory(memory);
                          }}
                          className="block max-w-full truncate rounded text-left font-medium text-slate-900 hover:text-blue-700 dark:text-slate-100 dark:hover:text-blue-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                        >
                          {getDisplayTitle(memory)}
                        </button>
                        {memory.summary && (
                          <p className="mt-0.5 truncate text-xs text-slate-500">
                            {memory.stale && (
                              <span className="mr-1.5 font-mono text-[10px] font-semibold uppercase text-amber-700 dark:text-amber-300">
                                Stale ·
                              </span>
                            )}
                            {truncateText(memory.summary, 90)}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs font-medium text-slate-700 dark:text-slate-300">
                        {getMemoryAgentName(memory)}
                      </td>
                      <td className={`whitespace-nowrap px-3 py-3 text-xs font-medium ${tier.textClass}`}>
                        {tier.label}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs text-slate-600 dark:text-slate-400">
                        {memory.type || 'memory'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-xs font-medium">
                        {(() => {
                          const docStatus = documentStatuses[memory.memory_id]?.status;
                          if (!docStatus) {
                            return (
                              <span className="text-slate-400 dark:text-slate-500">
                                {memory.type === 'file' ? '—' : 'Indexed'}
                              </span>
                            );
                          }
                          const lower = docStatus.toLowerCase();
                          const cls =
                            lower === 'ready'
                              ? 'text-teal-700 dark:text-teal-300'
                              : lower === 'failed'
                                ? 'text-red-700 dark:text-red-300'
                                : lower === 'processing'
                                  ? 'text-blue-700 dark:text-blue-300'
                                  : 'text-amber-700 dark:text-amber-300';
                          const label =
                            lower.charAt(0).toUpperCase() + lower.slice(1);
                          return <span className={cls}>{label}</span>;
                        })()}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-3 text-xs text-slate-600 dark:text-slate-400">
                        {memory.tags && memory.tags.length > 0
                          ? memory.tags.join(' · ')
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                        {memory.access_count ?? 0}
                      </td>
                      <td className="whitespace-nowrap py-3 pl-3 pr-5 text-right font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                        {formatShortDate(
                          memory.updated_at || memory.created_at,
                          memory.updated_at_eat || memory.created_at_eat,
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

      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
        <span className="font-mono tabular-nums">
          Showing {filtered.length} of {memories.length}{' '}
          {memories.length === 1 ? 'record' : 'records'}
        </span>
      </div>
    </div>
  );
}
