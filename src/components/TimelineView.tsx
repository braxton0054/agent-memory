import { useMemo, useState } from 'react';
import { BookOpen, Plus } from 'lucide-react';
import type { AgentCategory, MemoryRecord } from '../types';
import {
  formatDateTime,
  formatDayHeading,
  getDisplayTitle,
  getMemoryAgentName,
  getTierMeta,
  truncateText,
} from '../utils';

interface TimelineViewProps {
  memories: MemoryRecord[];
  agentCategories?: AgentCategory[];
  selectedId: string | null;
  onSelectMemory: (memory: MemoryRecord) => void;
  onViewInGraph: (memory: MemoryRecord) => void;
  onOpenAdd: () => void;
}

export function TimelineView({
  memories,
  agentCategories = [],
  selectedId,
  onSelectMemory,
  onViewInGraph,
  onOpenAdd,
}: TimelineViewProps) {
  const [agentFilter, setAgentFilter] = useState('all');

  const scopedMemories = useMemo(() => {
    if (agentFilter === 'all') return memories;
    return memories.filter((m) => {
      const agentId = m.created_by_agent_id || m.attribution?.agent_id || '';
      if (agentFilter === '__admin__') return !agentId;
      return agentId === agentFilter;
    });
  }, [memories, agentFilter]);

  const groups = useMemo(() => {
    const sorted = [...scopedMemories].sort((a, b) => {
      const ta = new Date(a.created_at || a.updated_at || 0).getTime();
      const tb = new Date(b.created_at || b.updated_at || 0).getTime();
      return tb - ta;
    });

    const buckets = new Map<string, MemoryRecord[]>();
    for (const m of sorted) {
      const heading = formatDayHeading(m.created_at || m.updated_at);
      const list = buckets.get(heading) || [];
      list.push(m);
      buckets.set(heading, list);
    }
    return Array.from(buckets.entries());
  }, [scopedMemories]);

  if (memories.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="glass-card max-w-sm rounded-3xl p-7 text-center animate-fade-rise">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            No timeline events yet
          </h3>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Every memory or uploaded document will appear here in chronological
            order.
          </p>
          <button
            type="button"
            onClick={onOpenAdd}
            className="btn-primary-glow mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            Add memory
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto h-full w-full max-w-4xl overflow-y-auto px-6 py-8">
      <div className="mb-8 animate-fade-rise">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Memory timeline
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Chronological record of indexed documents and saved notes in order of
          capture.
        </p>
        {agentCategories.length > 0 && (
          <div
            role="group"
            aria-label="Filter timeline by agent"
            className="mt-4 flex items-center gap-2 overflow-x-auto pb-1"
          >
            <button
              type="button"
              aria-pressed={agentFilter === 'all'}
              onClick={() => setAgentFilter('all')}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                agentFilter === 'all'
                  ? 'border-blue-600/45 bg-blue-500/10 text-blue-800 dark:border-blue-400/50 dark:bg-blue-400/10 dark:text-blue-200'
                  : 'border-slate-900/[0.09] text-slate-700 hover:border-slate-900/20 dark:border-white/[0.09] dark:text-slate-200 dark:hover:border-white/20'
              }`}
            >
              All agents
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {memories.length}
              </span>
            </button>
            {agentCategories.map((category) => {
              const active = agentFilter === category.id;
              return (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={active}
                  title={category.description || undefined}
                  onClick={() => setAgentFilter(active ? 'all' : category.id)}
                  className={`inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    active
                      ? 'border-blue-600/45 bg-blue-500/10 text-blue-800 dark:border-blue-400/50 dark:bg-blue-400/10 dark:text-blue-200'
                      : 'border-slate-900/[0.09] text-slate-700 hover:border-slate-900/20 dark:border-white/[0.09] dark:text-slate-200 dark:hover:border-white/20'
                  }`}
                >
                  {category.label}
                  <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {category.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {groups.length === 0 ? (
        <div className="glass-card rounded-2xl p-8 text-center">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-200">
            No timeline events for this agent
          </p>
          <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
            Choose All agents to see every capture again.
          </p>
        </div>
      ) : (
      <div className="space-y-8">
        {groups.map(([dayLabel, items]) => (
          <section key={dayLabel} className="space-y-3 animate-fade-rise">
            <h3 className="border-b border-slate-900/10 pb-2 text-xs font-semibold text-slate-600 dark:border-white/[0.08] dark:text-slate-400">
              {dayLabel}{' '}
              <span className="ml-1 font-mono font-normal tabular-nums text-slate-500">
                · {items.length}
              </span>
            </h3>

            <div className="space-y-3">
              {items.map((memory, idx) => {
                const tier = getTierMeta(memory.tier);
                const active = memory.memory_id === selectedId;
                return (
                  <article
                    key={memory.memory_id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={active}
                    onClick={() => onSelectMemory(memory)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectMemory(memory);
                      }
                    }}
                    style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                    className={`glass-card-list card-interactive animate-fade-rise cursor-pointer rounded-2xl p-4.5 ${
                      active
                        ? 'glass-card-selected border-blue-500/50 dark:border-[#F87171]/55'
                        : 'hover:border-blue-500/35 dark:hover:border-white/[0.18]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          <span className={tier.textClass}>{tier.label}</span>
                          <span aria-hidden="true">·</span>
                          <span>{memory.type || 'memory'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{getMemoryAgentName(memory)}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {formatDateTime(
                              memory.created_at || memory.updated_at,
                              memory.created_at_eat || memory.updated_at_eat,
                            )}
                          </span>
                          {memory.stale && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-amber-700 dark:text-amber-300">
                                Stale
                              </span>
                            </>
                          )}
                        </div>
                        <h4 className="mt-1.5 text-base font-semibold text-slate-900 dark:text-slate-100">
                          {getDisplayTitle(memory)}
                        </h4>
                        {memory.summary && (
                          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                            {truncateText(memory.summary, 220)}
                          </p>
                        )}
                        {memory.tags && memory.tags.length > 0 && (
                          <p className="mt-2.5 text-xs text-slate-500">
                            {memory.tags.join(' · ')}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onViewInGraph(memory);
                        }}
                        className="glass-btn inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        Read in book
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      )}
    </div>
  );
}
