import { useState } from 'react';
import { AlertTriangle, BookOpen, Search, SlidersHorizontal, X } from 'lucide-react';
import type {
  AgentCategory,
  MemoryRecord,
  QueryHistoryEntry,
  SearchFilters,
  SearchResponse,
} from '../types';
import {
  formatDateTime,
  formatScore,
  getDisplayTitle,
  getMemoryAgentName,
  getTierMeta,
  parseTagsInput,
} from '../utils';

interface SearchViewProps {
  memories: MemoryRecord[];
  agentCategories?: AgentCategory[];
  activeSearch: SearchResponse | null;
  isSearching: boolean;
  searchError: string | null;
  history: QueryHistoryEntry[];
  onRunSearch: (query: string, filters?: SearchFilters) => void;
  onClearSearch: () => void;
  onInspectMemory: (memory: MemoryRecord) => void;
  onViewInGraph: (memory: MemoryRecord) => void;
}

export function SearchView({
  memories,
  agentCategories = [],
  activeSearch,
  isSearching,
  searchError,
  history,
  onRunSearch,
  onClearSearch,
  onInspectMemory,
  onViewInGraph,
}: SearchViewProps) {
  const [input, setInput] = useState(activeSearch?.query || '');
  const [showFilters, setShowFilters] = useState(false);
  const [topK, setTopK] = useState<number>(8);
  const [threshold, setThreshold] = useState<number>(0.35);
  const [thresholdDirty, setThresholdDirty] = useState(false);
  const [tagsRaw, setTagsRaw] = useState('');
  const [selectedType, setSelectedType] = useState<string>('all');
  const [selectedAgent, setSelectedAgent] = useState<string>('all');
  const [freshness, setFreshness] = useState<'any' | 'fresh' | 'stale'>('any');
  const [sortBy, setSortBy] = useState<'relevance' | 'updated_at' | 'last_confirmed' | 'stale_after'>('relevance');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [explain, setExplain] = useState<boolean>(false);

  const memoryMap = new Map(memories.map((m) => [m.memory_id, m]));

  const buildFilters = (): SearchFilters => {
    const filters: SearchFilters = { topK };
    if (thresholdDirty) {
      filters.threshold = threshold;
    }
    const tags = parseTagsInput(tagsRaw);
    if (tags.length > 0) filters.tags = tags;
    if (selectedType !== 'all') filters.types = [selectedType];
    if (selectedAgent !== 'all') filters.agent_id = selectedAgent;
    if (freshness === 'fresh') filters.include_stale = false;
    if (freshness === 'stale') filters.stale = true;
    if (sortBy !== 'relevance') filters.sort_by = sortBy;
    if (sortBy !== 'relevance' && sortOrder !== 'desc') filters.sort_order = sortOrder;
    if (explain) filters.explain = true;
    return filters;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    onRunSearch(trimmed, buildFilters());
  };

  const retrievalLabel = (() => {
    const r = activeSearch?.retrieval;
    if (!r) return null;
    if (typeof r === 'string') return r;
    const mode = typeof r.mode === 'string' ? r.mode : typeof r.strategy === 'string' ? r.strategy : null;
    return mode;
  })();

  return (
    <div className="mx-auto flex h-full w-full max-w-5xl flex-col overflow-y-auto px-6 py-8">
      <div className="animate-fade-rise">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Hybrid search and recall
        </h2>
        <p className="mt-1.5 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
          Search your memories using hybrid keyword and meaning matching, ranked by relevance score.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="relative flex flex-1 items-center">
              <Search
                className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-500"
                aria-hidden="true"
              />
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask a question or describe a topic to recall…"
                aria-label="Hybrid search query"
                className="glass-input h-12 w-full rounded-2xl pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
              />
              {input && (
                <button
                  type="button"
                  onClick={() => {
                    setInput('');
                    onClearSearch();
                  }}
                  aria-label="Clear search query"
                  className="absolute right-2.5 rounded-md p-1 text-slate-500 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowFilters((prev) => !prev)}
              aria-expanded={showFilters}
              aria-label="Toggle search filters"
              className={`inline-flex h-12 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl px-4 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                showFilters
                  ? 'border border-blue-500/45 bg-blue-500/12 text-blue-800 backdrop-blur-md dark:border-[#F87171]/55 dark:bg-[#F87171]/15 dark:text-[#FCA5A5]'
                  : 'glass-btn text-slate-800 dark:text-slate-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Filters</span>
            </button>
            <button
              type="submit"
              disabled={isSearching || !input.trim()}
              className="btn-primary-glow h-12 shrink-0 whitespace-nowrap rounded-2xl px-6 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {isSearching ? 'Searching…' : 'Search'}
            </button>
          </div>

          {showFilters && (
            <div className="glass-card space-y-4 rounded-2xl p-4 animate-fade-rise">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                <div>
                  <label
                    htmlFor="search-type"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Type
                  </label>
                  <select
                    id="search-type"
                    value={selectedType}
                    onChange={(e) => setSelectedType(e.target.value)}
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-xs"
                  >
                    <option value="all">All types</option>
                    <option value="file">Documents</option>
                    <option value="document">Text documents</option>
                    <option value="fact">Facts & notes</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="search-agent"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Agent category
                  </label>
                  <select
                    id="search-agent"
                    value={selectedAgent}
                    onChange={(e) => setSelectedAgent(e.target.value)}
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-xs"
                  >
                    <option value="all">All agents</option>
                    {agentCategories
                      .filter((category) => !category.isAdmin)
                      .map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.label} ({category.count})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="search-tags"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Tags (match all)
                  </label>
                  <input
                    id="search-tags"
                    type="text"
                    value={tagsRaw}
                    onChange={(e) => setTagsRaw(e.target.value)}
                    placeholder="report, fees"
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-xs placeholder:text-slate-400 dark:placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label
                    htmlFor="search-topk"
                    className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    <span>Max matches</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-300">
                      {topK}
                    </span>
                  </label>
                  <input
                    id="search-topk"
                    type="range"
                    min={1}
                    max={25}
                    value={topK}
                    onChange={(e) => setTopK(Number(e.target.value))}
                    className="mt-2 w-full accent-blue-600 dark:accent-[#F87171]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="search-threshold"
                    className="mb-1 flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    <span>Min match{!thresholdDirty ? ' (default)' : ''}</span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-slate-300">
                      {Math.round(threshold * 100)}%
                    </span>
                  </label>
                  <input
                    id="search-threshold"
                    type="range"
                    min={0.1}
                    max={0.85}
                    step={0.05}
                    value={threshold}
                    onChange={(e) => {
                      setThreshold(Number(e.target.value));
                      setThresholdDirty(true);
                    }}
                    className="mt-2 w-full accent-blue-600 dark:accent-[#F87171]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 border-t border-slate-900/10 pt-3 sm:grid-cols-4 dark:border-white/[0.08]">
                <div>
                  <label
                    htmlFor="search-freshness"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Freshness
                  </label>
                  <select
                    id="search-freshness"
                    value={freshness}
                    onChange={(e) => setFreshness(e.target.value as 'any' | 'fresh' | 'stale')}
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-xs"
                  >
                    <option value="any">All records</option>
                    <option value="fresh">Fresh only</option>
                    <option value="stale">Stale only</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="search-sort-by"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Sort by
                  </label>
                  <select
                    id="search-sort-by"
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(
                        e.target.value as 'relevance' | 'updated_at' | 'last_confirmed' | 'stale_after',
                      )
                    }
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-xs"
                  >
                    <option value="relevance">Relevance score</option>
                    <option value="updated_at">Last updated</option>
                    <option value="last_confirmed">Last confirmed</option>
                    <option value="stale_after">Stale after date</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="search-sort-order"
                    className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400"
                  >
                    Order
                  </label>
                  <select
                    id="search-sort-order"
                    value={sortOrder}
                    disabled={sortBy === 'relevance'}
                    onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
                    className="glass-input h-9 w-full rounded-lg px-2.5 text-xs disabled:opacity-50"
                  >
                    <option value="desc">Newest / highest</option>
                    <option value="asc">Oldest / lowest</option>
                  </select>
                </div>
                <div className="flex flex-col justify-end pb-2 text-xs text-slate-700 dark:text-slate-300">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={explain}
                      onChange={(e) => setExplain(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    Explain ranking
                  </label>
                </div>
              </div>
            </div>
          )}
        </form>

        {searchError && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-4 py-3 text-sm text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
            <span><strong className="font-semibold">Error:</strong> {searchError}</span>
          </div>
        )}
      </div>

      {/* Results Area */}
      <div className="mt-8 space-y-6">
        {isSearching && (
          <div className="space-y-3">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="glass-surface h-32 animate-pulse rounded-2xl"
              />
            ))}
          </div>
        )}

        {!isSearching && activeSearch && (
          <div className="space-y-4 animate-fade-rise">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-900/10 pb-3 text-xs text-slate-600 dark:border-white/[0.08] dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono tabular-nums text-slate-900 dark:text-slate-200">
                  {activeSearch.count}{' '}
                  {activeSearch.count === 1 ? 'result' : 'results'}
                </span>
                <span aria-hidden="true">·</span>
                <span>“{activeSearch.query}”</span>
                {activeSearch.confidence && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-medium capitalize ${
                        activeSearch.confidence === 'high'
                          ? 'text-teal-700 dark:text-teal-300'
                          : activeSearch.confidence === 'low' || activeSearch.low_confidence
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {activeSearch.confidence} confidence
                    </span>
                  </>
                )}
                {retrievalLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-[11px]">{retrievalLabel}</span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {typeof activeSearch.top_score === 'number' && (
                  <span>top {formatScore(activeSearch.top_score)}</span>
                )}
                {typeof activeSearch.score_gap === 'number' && (
                  <span>· gap {formatScore(activeSearch.score_gap)}</span>
                )}
                {typeof activeSearch.min_score === 'number' && (
                  <span>· min {formatScore(activeSearch.min_score)}</span>
                )}
                {typeof activeSearch.suppressed_count === 'number' && activeSearch.suppressed_count > 0 && (
                  <span>· {activeSearch.suppressed_count} suppressed</span>
                )}
              </div>
            </div>

            {(activeSearch.low_confidence || activeSearch.message) && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                <span>
                  {activeSearch.message ||
                    'Low confidence match — try broader phrasing or adjust the minimum match score.'}
                </span>
              </div>
            )}

            {activeSearch.warnings && activeSearch.warnings.length > 0 && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
                {activeSearch.warnings.join(' · ')}
              </div>
            )}

            {activeSearch.results.length === 0 ? (
              <div className="glass-card rounded-2xl p-8 text-center">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-200">
                  No matching sections found
                </p>
                <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                  Try broader wording, lowering the minimum match threshold, or
                  uploading additional documents first.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {activeSearch.results.map((item, idx) => {
                  const linked = memoryMap.get(item.memory_id);
                  const tier = getTierMeta(item.tier);
                  return (
                    <article
                      key={item.chunk_id || `${item.memory_id}-${idx}`}
                      style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                      className="glass-card-list animate-fade-rise rounded-2xl p-5 transition-colors duration-200 hover:border-blue-500/35 dark:hover:border-white/[0.18]"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">
                            {linked
                              ? getDisplayTitle(linked)
                              : item.title || `Memory ${item.memory_id.slice(0, 8)}`}
                          </h3>
                          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                            <span className="text-blue-700 dark:text-blue-300">
                              {formatScore(item.score)} relevance
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className={tier.textClass}>{tier.label}</span>
                            {item.source && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{item.source}</span>
                              </>
                            )}
                            {(item.created_by_agent_name || linked) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {item.created_by_agent_name ||
                                    (linked ? getMemoryAgentName(linked) : 'Unknown agent')}
                                </span>
                              </>
                            )}
                            {item.subject && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{item.subject}</span>
                              </>
                            )}
                            {typeof item.chunk_index === 'number' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Section {item.chunk_index + 1}</span>
                              </>
                            )}
                            {(item.updated_at_eat || item.updated_at || item.created_at_eat || item.created_at) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {item.updated_at || item.updated_at_eat ? 'Updated ' : ''}
                                  {formatDateTime(
                                    item.updated_at || item.created_at,
                                    item.updated_at_eat || item.created_at_eat,
                                  )}
                                </span>
                              </>
                            )}
                            {item.stale && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className="font-semibold text-amber-700 dark:text-amber-300"
                                  title={
                                    item.stale_after_eat || item.stale_after
                                      ? `Stale since ${formatDateTime(item.stale_after, item.stale_after_eat)}`
                                      : 'Marked stale'
                                  }
                                >
                                  Stale
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        {linked && (
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onInspectMemory(linked)}
                              className="glass-btn whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                              Inspect
                            </button>
                            <button
                              type="button"
                              onClick={() => onViewInGraph(linked)}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-blue-500/35 bg-blue-500/10 px-3 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-500/18 dark:border-[#F87171]/40 dark:text-blue-300 dark:hover:bg-[#F87171]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                              Read in book
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-900/[0.08] dark:bg-white/[0.07]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-blue-600 to-teal-500 transition-all duration-500 dark:from-[#F87171] dark:to-teal-300"
                          style={{
                            width: `${Math.min(100, Math.max(4, Math.round(item.score * 100)))}%`,
                          }}
                        />
                      </div>

                      <p className="mt-3.5 whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-200/90">
                        {item.content}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Recent session queries */}
        {history.length > 0 && (
          <section className="border-t border-slate-900/10 pt-6 dark:border-white/[0.08]">
            <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-400">
              Recent queries in this session
            </h3>
            <div className="mt-3 divide-y divide-slate-900/[0.08] dark:divide-white/[0.07]">
              {history.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    setInput(entry.query);
                    onRunSearch(entry.query, buildFilters());
                  }}
                  className="flex w-full items-center justify-between gap-4 py-2.5 text-left transition-colors hover:text-blue-700 dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <span className="truncate text-sm text-slate-800 dark:text-slate-200">
                    {entry.query}
                  </span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-slate-500">
                    {entry.count} {entry.count === 1 ? 'hit' : 'hits'} ·{' '}
                    {formatDateTime(entry.timestamp)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
