import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  BookOpen,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  Globe,
  History,
  Loader2,
  Newspaper,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { fetchWebHistory, fetchWebStatus, runWebSearch } from '../api';
import type {
  WebSearchDomainType,
  WebSearchHistoryEntry,
  WebSearchResponse,
  WebSearchResult,
  WebStatusResponse,
} from '../types';
import { formatDateTime } from '../utils';

interface WebSearchViewProps {
  token: string;
  onUnauthorized: (err: unknown) => boolean;
  onNotify: (tone: 'success' | 'error' | 'info', text: string) => void;
  onSaveToMemory: (
    result: WebSearchResult,
    domainType: WebSearchDomainType,
  ) => Promise<void>;
}

const DOMAIN_TABS: Array<{
  id: WebSearchDomainType;
  label: string;
  icon: typeof Globe;
  placeholder: string;
}> = [
  {
    id: 'web',
    label: 'Web',
    icon: Globe,
    placeholder: 'Search the live web for docs, events, prices, or facts…',
  },
  {
    id: 'news',
    label: 'News',
    icon: Newspaper,
    placeholder: 'Search recent news headlines and updates…',
  },
  {
    id: 'research_paper',
    label: 'Papers',
    icon: BookOpen,
    placeholder: 'Search academic papers, studies, and preprints…',
  },
];

const RECENCY_OPTIONS: Array<{ label: string; value: number | '' }> = [
  { label: 'Any time', value: '' },
  { label: 'Past 24 hours', value: 1440 },
  { label: 'Past 7 days', value: 10080 },
  { label: 'Past 30 days', value: 43200 },
  { label: 'Past year', value: 525600 },
];

const LIMIT_OPTIONS = [5, 10, 20, 30];

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  return /^https?:\/\//i.test(url.trim());
}

function parseDomainList(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function formatResultDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  return formatDateTime(raw);
}

function domainLabel(domain: WebSearchDomainType): string {
  return DOMAIN_TABS.find((tab) => tab.id === domain)?.label || domain;
}

export function WebSearchView({
  token,
  onUnauthorized,
  onNotify,
  onSaveToMemory,
}: WebSearchViewProps) {
  const [status, setStatus] = useState<WebStatusResponse | null>(null);
  const [domainType, setDomainType] = useState<WebSearchDomainType>('web');
  const [query, setQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Shared optional filters
  const [location, setLocation] = useState('');
  const [language, setLanguage] = useState('');
  const [includeDomains, setIncludeDomains] = useState('');
  const [excludeDomains, setExcludeDomains] = useState('');
  const [purpose, setPurpose] = useState('');
  const [limit, setLimit] = useState(10);

  // Web/News time filter (mutually exclusive)
  const [timeMode, setTimeMode] = useState<'recency' | 'dates'>('recency');
  const [recencyMinutes, setRecencyMinutes] = useState<number | ''>('');
  const [afterDate, setAfterDate] = useState('');
  const [beforeDate, setBeforeDate] = useState('');

  // Research paper year filters
  const [pubYearMin, setPubYearMin] = useState('');
  const [pubYearMax, setPubYearMax] = useState('');

  // Search state
  const [response, setResponse] = useState<WebSearchResponse | null>(null);
  const [activeQuery, setActiveQuery] = useState('');
  const [activeDomain, setActiveDomain] = useState<WebSearchDomainType>('web');
  const [page, setPage] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Save-to-memory tracking
  const [savingUrls, setSavingUrls] = useState<Record<string, boolean>>({});
  const [savedUrls, setSavedUrls] = useState<Record<string, boolean>>({});

  // Recent searches persisted as memory records by the backend.
  const [history, setHistory] = useState<WebSearchHistoryEntry[]>([]);

  const refreshHistory = useCallback(async () => {
    try {
      const data = await fetchWebHistory(token, 8);
      setHistory(Array.isArray(data.history) ? data.history : []);
    } catch (err) {
      onUnauthorized(err);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    let cancelled = false;
    fetchWebStatus(token)
      .then((res) => {
        if (!cancelled) setStatus(res);
      })
      .catch((err) => {
        if (!cancelled) onUnauthorized(err);
      });
    fetchWebHistory(token, 8)
      .then((data) => {
        if (!cancelled) setHistory(Array.isArray(data.history) ? data.history : []);
      })
      .catch((err) => {
        if (!cancelled) onUnauthorized(err);
      });
    return () => {
      cancelled = true;
    };
  }, [token, onUnauthorized]);

  const activeFilterCount = (() => {
    let count = 0;
    if (location.trim()) count += 1;
    if (language.trim()) count += 1;
    if (includeDomains.trim()) count += 1;
    if (excludeDomains.trim()) count += 1;
    if (purpose.trim()) count += 1;
    if (domainType === 'research_paper') {
      if (pubYearMin.trim()) count += 1;
      if (pubYearMax.trim()) count += 1;
    } else if (timeMode === 'recency' && recencyMinutes !== '') {
      count += 1;
    } else if (timeMode === 'dates' && (afterDate || beforeDate)) {
      count += 1;
    }
    return count;
  })();

  const clearFilters = () => {
    setLocation('');
    setLanguage('');
    setIncludeDomains('');
    setExcludeDomains('');
    setPurpose('');
    setTimeMode('recency');
    setRecencyMinutes('');
    setAfterDate('');
    setBeforeDate('');
    setPubYearMin('');
    setPubYearMax('');
    setLimit(10);
  };

  const executeSearch = useCallback(
    async (
      targetQuery: string,
      targetDomain: WebSearchDomainType,
      targetPage: number,
    ) => {
      const trimmed = targetQuery.trim();
      if (!trimmed) {
        setError('Enter a search query first.');
        return;
      }

      if (targetDomain === 'research_paper') {
        const minVal = pubYearMin.trim() ? Number(pubYearMin.trim()) : undefined;
        const maxVal = pubYearMax.trim() ? Number(pubYearMax.trim()) : undefined;
        if (
          minVal !== undefined &&
          (!Number.isInteger(minVal) || minVal < 1800 || minVal > 2100)
        ) {
          setError('Start year must be a valid 4-digit year.');
          return;
        }
        if (
          maxVal !== undefined &&
          (!Number.isInteger(maxVal) || maxVal < 1800 || maxVal > 2100)
        ) {
          setError('End year must be a valid 4-digit year.');
          return;
        }
        if (minVal !== undefined && maxVal !== undefined && minVal > maxVal) {
          setError('Start year cannot be greater than end year.');
          return;
        }
      } else if (timeMode === 'dates' && afterDate && beforeDate && afterDate > beforeDate) {
        setError('Start date cannot be after end date.');
        return;
      }

      const loc = location.trim().toUpperCase();
      if (loc && !/^[A-Z]{2}$/.test(loc)) {
        setError('Country code must be 2 letters (for example, KE or US).');
        return;
      }

      setIsSearching(true);
      setError(null);
      try {
        const includeList = parseDomainList(includeDomains);
        const excludeList = parseDomainList(excludeDomains);
        const parsedMin = pubYearMin.trim() ? Number(pubYearMin.trim()) : undefined;
        const parsedMax = pubYearMax.trim() ? Number(pubYearMax.trim()) : undefined;

        const data = await runWebSearch(token, {
          query: trimmed,
          domain_type: targetDomain,
          location: loc || undefined,
          language: language.trim().toLowerCase() || undefined,
          include_domains: includeList.length > 0 ? includeList : undefined,
          exclude_domains: excludeList.length > 0 ? excludeList : undefined,
          recency_minutes:
            targetDomain !== 'research_paper' &&
            timeMode === 'recency' &&
            typeof recencyMinutes === 'number'
              ? recencyMinutes
              : undefined,
          after_date:
            targetDomain !== 'research_paper' && timeMode === 'dates'
              ? afterDate || undefined
              : undefined,
          before_date:
            targetDomain !== 'research_paper' && timeMode === 'dates'
              ? beforeDate || undefined
              : undefined,
          pub_year_min: targetDomain === 'research_paper' ? parsedMin : undefined,
          pub_year_max: targetDomain === 'research_paper' ? parsedMax : undefined,
          purpose: purpose.trim() || undefined,
          page: targetPage,
          limit,
        });

        setResponse(data);
        setActiveQuery(trimmed);
        setActiveDomain(targetDomain);
        setPage(targetPage);
        if (data.history_saved) void refreshHistory();
      } catch (err) {
        if (!onUnauthorized(err)) {
          setError(
            err instanceof Error ? err.message : 'Web search failed. Please try again.',
          );
        }
      } finally {
        setIsSearching(false);
      }
    },
    [
      token,
      location,
      language,
      includeDomains,
      excludeDomains,
      purpose,
      timeMode,
      recencyMinutes,
      afterDate,
      beforeDate,
      pubYearMin,
      pubYearMax,
      limit,
      onUnauthorized,
      refreshHistory,
    ],
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    executeSearch(query, domainType, 0);
  };

  const handleDomainChange = (nextDomain: WebSearchDomainType) => {
    setDomainType(nextDomain);
    setError(null);
    if (activeQuery && activeQuery === query.trim() && nextDomain !== activeDomain) {
      executeSearch(activeQuery, nextDomain, 0);
    }
  };

  const handleSave = async (result: WebSearchResult) => {
    const key = result.url || result.title;
    if (savingUrls[key] || savedUrls[key]) return;
    setSavingUrls((prev) => ({ ...prev, [key]: true }));
    try {
      await onSaveToMemory(result, activeDomain);
      setSavedUrls((prev) => ({ ...prev, [key]: true }));
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          'error',
          err instanceof Error ? err.message : 'Could not save result to memory',
        );
      }
    } finally {
      setSavingUrls((prev) => ({ ...prev, [key]: false }));
    }
  };

  const loadHistoryEntry = (entry: WebSearchHistoryEntry) => {
    const filters = entry.filters ?? {};
    const domainsText = (value: unknown) =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string').join(', ')
        : typeof value === 'string'
          ? value
          : '';
    setQuery(entry.query);
    setDomainType(entry.domain_type || 'web');
    setError(null);
    setLocation(typeof filters.location === 'string' ? filters.location : '');
    setLanguage(typeof filters.language === 'string' ? filters.language : '');
    setIncludeDomains(domainsText(filters.include_domains));
    setExcludeDomains(domainsText(filters.exclude_domains));
    setPurpose(typeof filters.purpose === 'string' ? filters.purpose : '');
    setLimit(
      typeof filters.limit === 'number' && Number.isFinite(filters.limit)
        ? filters.limit
        : 10,
    );
    setRecencyMinutes(
      typeof filters.recency_minutes === 'number' &&
        Number.isFinite(filters.recency_minutes)
        ? filters.recency_minutes
        : '',
    );
    setAfterDate(typeof filters.after_date === 'string' ? filters.after_date : '');
    setBeforeDate(typeof filters.before_date === 'string' ? filters.before_date : '');
    setTimeMode(
      typeof filters.after_date === 'string' || typeof filters.before_date === 'string'
        ? 'dates'
        : 'recency',
    );
    setPubYearMin(
      typeof filters.pub_year_min === 'number' ? String(filters.pub_year_min) : '',
    );
    setPubYearMax(
      typeof filters.pub_year_max === 'number' ? String(filters.pub_year_max) : '',
    );
  };

  const currentTab =
    DOMAIN_TABS.find((tab) => tab.id === domainType) || DOMAIN_TABS[0];

  const isUnavailable = status !== null && !status.configured;
  const canGoNext =
    Boolean(response) &&
    page < 10 &&
    (response!.results.length > 0 &&
      (response!.total_results > response!.count || response!.count >= limit));

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
      <div className="mx-auto w-full max-w-4xl pb-8">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 pb-5">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
              Web search
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Search live web pages, news, and research papers. Every search is saved to memory history, and useful results can be saved individually.
            </p>
          </div>
          {response?.rate_limit && typeof response.rate_limit.remaining === 'number' && (
            <span className="glass-surface inline-flex h-8 items-center rounded-xl px-3 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
              {response.rate_limit.remaining}
              {typeof response.rate_limit.limit === 'number'
                ? ` / ${response.rate_limit.limit}`
                : ''}{' '}
              left
            </span>
          )}
        </div>

        {isUnavailable && (
          <div
            role="status"
            className="mb-5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:border-amber-400/30 dark:text-amber-200"
          >
            Live web search is currently not configured on the server.
          </div>
        )}

        {/* Domain tabs + search bar */}
        <section className="glass-card rounded-2xl p-4 sm:p-5">
          <div
            className="mb-3.5 flex flex-wrap items-center justify-between gap-2"
            role="tablist"
            aria-label="Search category"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {DOMAIN_TABS.map((tab) => {
                const Icon = tab.icon;
                const active = domainType === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleDomainChange(tab.id)}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                        : 'glass-btn text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setFiltersOpen((prev) => !prev)}
              aria-expanded={filtersOpen}
              className={`glass-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                filtersOpen || activeFilterCount > 0
                  ? 'text-blue-700 dark:text-blue-300'
                  : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              Filters
              {activeFilterCount > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-md bg-blue-600 px-1 font-mono text-[10px] font-semibold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={currentTab.placeholder}
                aria-label="Web search query"
                maxLength={2000}
                className="glass-input h-11 w-full rounded-xl pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-100"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear query"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-900/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={isSearching || isUnavailable || !query.trim()}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-medium text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {isSearching ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Search className="h-4 w-4" aria-hidden="true" />
              )}
              {isSearching ? 'Searching…' : 'Search'}
            </button>
          </form>

          {/* Collapsible filters */}
          {filtersOpen && (
            <div className="mt-4 space-y-4 border-t border-slate-900/[0.08] pt-4 dark:border-white/[0.08]">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Country code
                  </span>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value.slice(0, 2))}
                    placeholder="e.g. KE, US"
                    maxLength={2}
                    className="glass-input h-9 w-full rounded-xl px-3 text-xs uppercase text-slate-900 placeholder:normal-case placeholder:text-slate-400 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Language
                  </span>
                  <input
                    type="text"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    placeholder="e.g. en"
                    maxLength={12}
                    className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Results per page
                  </span>
                  <select
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                    className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {LIMIT_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt} results
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Include domains
                  </span>
                  <input
                    type="text"
                    value={includeDomains}
                    onChange={(e) => setIncludeDomains(e.target.value)}
                    placeholder="example.com, docs.site.org"
                    className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Exclude domains
                  </span>
                  <input
                    type="text"
                    value={excludeDomains}
                    onChange={(e) => setExcludeDomains(e.target.value)}
                    placeholder="pinterest.com, spam.example"
                    className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Purpose (optional)
                </span>
                <input
                  type="text"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="Why you're running this search (helps audit logs)"
                  maxLength={300}
                  className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                />
              </label>

              {domainType === 'research_paper' ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Published from year
                    </span>
                    <input
                      type="number"
                      min={1800}
                      max={2100}
                      value={pubYearMin}
                      onChange={(e) => setPubYearMin(e.target.value)}
                      placeholder="e.g. 2022"
                      className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      Published to year
                    </span>
                    <input
                      type="number"
                      min={1800}
                      max={2100}
                      value={pubYearMax}
                      onChange={(e) => setPubYearMax(e.target.value)}
                      placeholder="e.g. 2026"
                      className="glass-input h-9 w-full rounded-xl px-3 font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                    />
                  </label>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-medium text-slate-600 dark:text-slate-400">
                      Time filter:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setTimeMode('recency');
                        setAfterDate('');
                        setBeforeDate('');
                      }}
                      className={`rounded-lg px-2.5 py-1 font-medium transition ${
                        timeMode === 'recency'
                          ? 'bg-blue-600/15 text-blue-700 dark:bg-blue-400/20 dark:text-blue-200'
                          : 'text-slate-600 hover:bg-slate-900/5 dark:text-slate-400 dark:hover:bg-white/5'
                      }`}
                    >
                      Recent window
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTimeMode('dates');
                        setRecencyMinutes('');
                      }}
                      className={`rounded-lg px-2.5 py-1 font-medium transition ${
                        timeMode === 'dates'
                          ? 'bg-blue-600/15 text-blue-700 dark:bg-blue-400/20 dark:text-blue-200'
                          : 'text-slate-600 hover:bg-slate-900/5 dark:text-slate-400 dark:hover:bg-white/5'
                      }`}
                    >
                      Date range
                    </button>
                  </div>

                  {timeMode === 'recency' ? (
                    <select
                      value={recencyMinutes}
                      onChange={(e) =>
                        setRecencyMinutes(
                          e.target.value ? Number(e.target.value) : '',
                        )
                      }
                      aria-label="Recent window"
                      className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 dark:text-slate-100 sm:w-56"
                    >
                      {RECENCY_OPTIONS.map((opt) => (
                        <option key={opt.label} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                          After date
                        </span>
                        <input
                          type="date"
                          value={afterDate}
                          onChange={(e) => setAfterDate(e.target.value)}
                          className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                          Before date
                        </span>
                        <input
                          type="date"
                          value={beforeDate}
                          onChange={(e) => setBeforeDate(e.target.value)}
                          className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={clearFilters}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                >
                  Reset filters
                </button>
              </div>
            </div>
          )}
        </section>

        {history.length > 0 && (
          <section
            aria-label="Recent web searches"
            className="glass-card mt-4 rounded-2xl p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History
                  className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Recent searches
                </h3>
                <span className="rounded-md bg-teal-500/10 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 dark:bg-teal-400/15 dark:text-teal-200">
                  Saved in memory
                </span>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Click one to reuse its query and filters
              </span>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {history.map((entry) => (
                <button
                  key={entry.memory_id}
                  type="button"
                  onClick={() => loadHistoryEntry(entry)}
                  title={`${entry.count} result${entry.count === 1 ? '' : 's'} · ${
                    entry.updated_at_eat || formatDateTime(entry.updated_at)
                  }`}
                  className="glass-btn inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-xl px-3 py-2 text-left text-xs text-slate-800 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="max-w-[18rem] truncate">{entry.query}</span>
                  <span className="shrink-0 rounded-md bg-slate-900/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600 dark:bg-white/10 dark:text-slate-300">
                    {domainLabel(entry.domain_type)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-4 py-3 text-sm text-red-900 dark:border-red-400/30 dark:border-l-red-400 dark:text-red-100"
          >
            <span className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
              <span><strong className="font-semibold">Error:</strong> {error}</span>
            </span>
            {query.trim() && (
              <button
                type="button"
                onClick={() => executeSearch(query, domainType, page)}
                disabled={isSearching}
                className="shrink-0 text-xs font-semibold underline hover:opacity-80 disabled:opacity-50"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* Loading skeleton */}
        {isSearching && (
          <div className="mt-5 space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="glass-card h-28 animate-pulse rounded-2xl p-5"
              />
            ))}
          </div>
        )}

        {/* Results */}
        {!isSearching && response && (
          <div className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span>
                Showing{' '}
                <strong className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                  {response.results.length}
                </strong>{' '}
                {response.total_results > response.results.length
                  ? `of ${response.total_results} on page ${page + 1}`
                  : `result${response.results.length === 1 ? '' : 's'} · page ${page + 1}`}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {response.history_saved === true && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-teal-500/10 px-2 py-1 text-[11px] font-medium text-teal-700 dark:bg-teal-400/15 dark:text-teal-200">
                    <Check className="h-3 w-3" aria-hidden="true" />
                    Saved to memory history
                  </span>
                )}
                {response.history_saved === false && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-800 dark:bg-amber-400/15 dark:text-amber-200">
                    Not saved to memory history
                  </span>
                )}
                <span className="font-mono tabular-nums">
                  {response.searched_at_eat ||
                    (response.searched_at ? formatDateTime(response.searched_at) : '')}
                  {typeof response.latency_ms === 'number'
                    ? ` · ${(response.latency_ms / 1000).toFixed(2)}s`
                    : ''}
                </span>
              </div>
            </div>

            {response.results.length === 0 ? (
              <div className="glass-card rounded-2xl px-6 py-12 text-center">
                <Globe className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-slate-900 dark:text-slate-100">
                  No results found
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Try broader wording or adjust your filters.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {response.results.map((result, idx) => {
                  const safeUrl = isSafeHttpUrl(result.url) ? result.url : null;
                  const safePdf = isSafeHttpUrl(result.pdf_url) ? result.pdf_url : null;
                  const saveKey = result.url || result.title;
                  const isSaving = Boolean(savingUrls[saveKey]);
                  const isSaved = Boolean(savedUrls[saveKey]);
                  const formattedDate = formatResultDate(result.date);

                  return (
                    <article
                      key={`${result.url || result.title}-${idx}`}
                      style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                      className="glass-card-list animate-fade-rise rounded-2xl p-4 transition-colors duration-200 hover:border-blue-500/35 dark:hover:border-white/[0.18] sm:p-5"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                            {result.site_name && (
                              <span className="truncate font-medium text-teal-700 dark:text-teal-300">
                                {result.site_name}
                              </span>
                            )}
                            {result.publisher && result.publisher !== result.site_name && (
                              <span className="truncate">· {result.publisher}</span>
                            )}
                            {formattedDate && (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
                                · <Calendar className="h-3 w-3" aria-hidden="true" />
                                {formattedDate}
                              </span>
                            )}
                            {result.year && !formattedDate && (
                              <span className="font-mono text-[11px] tabular-nums">
                                · {result.year}
                              </span>
                            )}
                          </div>

                          <h3 className="mt-1 text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
                            {safeUrl ? (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-baseline gap-1.5 hover:text-blue-600 focus-visible:outline-none focus-visible:underline dark:hover:text-blue-400"
                              >
                                <span className="break-words">{result.title}</span>
                                <ExternalLink
                                  className="h-3.5 w-3.5 shrink-0 translate-y-0.5 text-slate-400"
                                  aria-hidden="true"
                                />
                              </a>
                            ) : (
                              <span className="break-words">{result.title}</span>
                            )}
                          </h3>

                          {result.snippet && (
                            <p className="mt-1.5 break-words text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                              {result.snippet}
                            </p>
                          )}

                          {/* Paper-specific metadata */}
                          {(result.authors?.length ||
                            result.venue ||
                            typeof result.cited_by_count === 'number' ||
                            safePdf) && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                              {result.authors && result.authors.length > 0 && (
                                <span className="break-words">
                                  {result.authors.slice(0, 4).join(', ')}
                                  {result.authors.length > 4
                                    ? ` +${result.authors.length - 4}`
                                    : ''}
                                </span>
                              )}
                              {result.venue && <span>· {result.venue}</span>}
                              {typeof result.cited_by_count === 'number' && (
                                <span className="font-mono text-[11px] tabular-nums">
                                  · {result.cited_by_count.toLocaleString()} citations
                                </span>
                              )}
                              {safePdf && (
                                <a
                                  href={safePdf}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
                                >
                                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                                  PDF
                                </a>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => handleSave(result)}
                          disabled={isSaving || isSaved}
                          className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            isSaved
                              ? 'bg-teal-500/15 text-teal-700 dark:bg-teal-400/20 dark:text-teal-200'
                              : 'glass-btn text-slate-800 hover:text-blue-700 dark:text-slate-100 dark:hover:text-blue-300'
                          } disabled:cursor-default`}
                        >
                          {isSaving ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : isSaved ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {isSaved ? 'Saved' : isSaving ? 'Saving…' : 'Save to memory'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {/* Pagination */}
            {(page > 0 || canGoNext) && (
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => executeSearch(activeQuery, activeDomain, page - 1)}
                  disabled={page === 0 || isSearching}
                  className="glass-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium text-slate-800 disabled:opacity-40 dark:text-slate-100"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </button>
                <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  Page {page + 1}
                </span>
                <button
                  type="button"
                  onClick={() => executeSearch(activeQuery, activeDomain, page + 1)}
                  disabled={!canGoNext || isSearching}
                  className="glass-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-medium text-slate-800 disabled:opacity-40 dark:text-slate-100"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Empty initial state */}
        {!isSearching && !response && !error && (
          <div className="mt-8 rounded-2xl border border-dashed border-slate-900/10 px-6 py-14 text-center dark:border-white/10">
            <currentTab.icon
              className="mx-auto h-9 w-9 text-slate-400/80"
              aria-hidden="true"
            />
            <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              Search live {currentTab.label.toLowerCase()} results
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              Enter a topic above to pull fresh results from the web. Search history is stored in memory automatically, and anything worth keeping can be saved separately.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
