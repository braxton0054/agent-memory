import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Unplug,
  Wrench,
  X,
} from 'lucide-react';
import {
  connectAppToolkit,
  executeAppTool,
  fetchAppCatalog,
  fetchAppsStatus,
  fetchToolSchemas,
  removeAppConnection,
  renameAppConnection,
  searchAppTools,
  waitAppConnection,
} from '../api';
import type {
  ComposioCatalogApp,
  ConnectedAppAccount,
  ConnectedAppsStatusResponse,
  ConnectedAppToolkit,
  ToolExecuteResponse,
  ToolSchemaDefinition,
  ToolSearchResponse,
} from '../types';
import { formatShortDate } from '../utils';
import { AppBrandIcon } from './AppBrandIcon';

interface AppsViewProps {
  token: string;
  onUnauthorized: (err: unknown) => boolean;
  onNotify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}

interface PendingAuthFlow {
  toolkit: string;
  name: string;
  redirectUrl: string;
  instruction?: string | null;
  accountId?: string | null;
}

type AppsTab = 'apps' | 'tools';

const CATALOG_PAGE_SIZE = 48;

function formatCategoryLabel(category: string): string {
  if (category === 'All') return 'All categories';
  return category.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function isSafeHttpsUrl(value: string | null | undefined): value is string {
  return Boolean(value && /^https:\/\//i.test(value.trim()));
}

function getStatusMeta(status: string | undefined, connected: boolean): {
  label: string;
  dotClass: string;
  textClass: string;
} {
  if (connected || status === 'active') {
    return {
      label: 'Active',
      dotClass: 'bg-teal-500 dark:bg-teal-300',
      textClass: 'text-teal-700 dark:text-teal-300',
    };
  }
  switch ((status || '').toLowerCase()) {
    case 'pending':
    case 'initiated':
      return {
        label: 'Pending',
        dotClass: 'bg-amber-500 dark:bg-amber-300',
        textClass: 'text-amber-700 dark:text-amber-300',
      };
    case 'failed':
      return {
        label: 'Failed',
        dotClass: 'bg-red-500 dark:bg-red-400',
        textClass: 'text-red-700 dark:text-red-300',
      };
    case 'unconfigured':
      return {
        label: 'Unavailable',
        dotClass: 'bg-slate-400 dark:bg-slate-500',
        textClass: 'text-slate-500 dark:text-slate-400',
      };
    default:
      return {
        label: 'Not connected',
        dotClass: 'bg-slate-400 dark:bg-slate-500',
        textClass: 'text-slate-500 dark:text-slate-400',
      };
  }
}

export function AppsView({ token, onUnauthorized, onNotify }: AppsViewProps) {
  const [activeTab, setActiveTab] = useState<AppsTab>('apps');
  const [statusData, setStatusData] = useState<ConnectedAppsStatusResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [customSlugs, setCustomSlugs] = useState<string[]>([]);
  const [customSlugInput, setCustomSlugInput] = useState('');

  // Full Composio catalog directory (paginated server-side)
  const [catalogApps, setCatalogApps] = useState<ComposioCatalogApp[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogCategories, setCatalogCategories] = useState<string[]>(['All']);
  const [catalogPage, setCatalogPage] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogLoadError, setCatalogLoadError] = useState<string | null>(null);
  const [catalogRefreshTick, setCatalogRefreshTick] = useState(0);

  // Connect & account management state
  const [connectingSlug, setConnectingSlug] = useState<string | null>(null);
  const [aliasDraftForSlug, setAliasDraftForSlug] = useState<Record<string, string>>({});
  const [showAliasForSlug, setShowAliasForSlug] = useState<string | null>(null);
  const [expandedSlug, setExpandedSlug] = useState<string | null>(null);
  const [pendingAuth, setPendingAuth] = useState<PendingAuthFlow | null>(null);
  const [isConfirmingWait, setIsConfirmingWait] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [renamingKey, setRenamingKey] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [isSavingRename, setIsSavingRename] = useState(false);

  const [confirmRemoveKey, setConfirmRemoveKey] = useState<string | null>(null);
  const [isRemovingKey, setIsRemovingKey] = useState<string | null>(null);

  // Tools discovery & runner state
  const [toolQuery, setToolQuery] = useState('');
  const [knownFields, setKnownFields] = useState('');
  const [toolSessionId, setToolSessionId] = useState('');
  const [isSearchingTools, setIsSearchingTools] = useState(false);
  const [toolSearchError, setToolSearchError] = useState<string | null>(null);
  const [toolSearchRes, setToolSearchRes] = useState<ToolSearchResponse | null>(null);
  const [loadedSchemas, setLoadedSchemas] = useState<Record<string, ToolSchemaDefinition>>({});

  const [selectedToolSlug, setSelectedToolSlug] = useState<string | null>(null);
  const [isLoadingSchema, setIsLoadingSchema] = useState(false);
  const [toolArgsDraft, setToolArgsDraft] = useState('{}');
  const [toolAccountDraft, setToolAccountDraft] = useState('');
  const [toolThoughtDraft, setToolThoughtDraft] = useState('');
  const [isExecutingTool, setIsExecutingTool] = useState(false);
  const [toolExecError, setToolExecError] = useState<string | null>(null);
  const [toolExecRes, setToolExecRes] = useState<ToolExecuteResponse | null>(null);

  const loadStatus = useCallback(
    async (extra?: string[], forceRefresh = false) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const res = await fetchAppsStatus(token, extra ?? customSlugs, {
          forceRefresh,
        });
        setStatusData(res);
      } catch (err) {
        if (!onUnauthorized(err)) {
          setLoadError(
            err instanceof Error ? err.message : 'Could not load connected apps',
          );
        }
      } finally {
        setIsLoading(false);
      }
    },
    [token, customSlugs, onUnauthorized],
  );

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchTerm(searchTerm.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchTerm]);

  useEffect(() => {
    let active = true;
    setCatalogLoading(true);
    setCatalogLoadError(null);
    fetchAppCatalog(token, {
      query: debouncedSearchTerm,
      category: selectedCategory,
      limit: CATALOG_PAGE_SIZE,
      offset: catalogPage * CATALOG_PAGE_SIZE,
    })
      .then((res) => {
        if (!active) return;
        setCatalogApps(res.toolkits ?? res.apps ?? []);
        setCatalogTotal(res.total);
        setCatalogCategories(['All', ...(res.categories ?? [])]);
      })
      .catch((err) => {
        if (!active) return;
        if (!onUnauthorized(err)) {
          setCatalogLoadError(
            err instanceof Error ? err.message : 'Could not load the app catalog',
          );
        }
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    token,
    debouncedSearchTerm,
    selectedCategory,
    catalogPage,
    catalogRefreshTick,
    onUnauthorized,
  ]);

  const toolkits = useMemo(
    () => statusData?.apps ?? statusData?.toolkits ?? [],
    [statusData],
  );

  const statusBySlug = useMemo(() => {
    const map = new Map<string, ConnectedAppToolkit>();
    for (const tk of toolkits) {
      map.set(tk.slug.toLowerCase(), tk);
    }
    return map;
  }, [toolkits]);

  const visibleApps = useMemo<ConnectedAppToolkit[]>(() => {
    return catalogApps.map((app) => {
      const live = statusBySlug.get(app.slug.toLowerCase());
      if (live) {
        return {
          ...app,
          ...live,
          name: live.name || app.name,
          category: live.category || app.category,
          description: live.description || app.description,
        };
      }
      return {
        ...app,
        connected: false,
        status: 'not_connected',
        accounts: [],
      };
    });
  }, [catalogApps, statusBySlug]);

  const counts = useMemo(() => {
    if (statusData?.summary) {
      return {
        total: statusData.summary.total,
        active: statusData.summary.connected,
        pending: statusData.summary.pending,
      };
    }
    let active = 0;
    let pending = 0;
    for (const tk of toolkits) {
      if (tk.connected || tk.status === 'active') active += 1;
      else if (tk.status === 'pending') pending += 1;
    }
    return {
      total: statusData?.total_toolkits ?? catalogTotal ?? statusData?.count ?? toolkits.length,
      active: statusData?.connected_count ?? active,
      pending,
    };
  }, [toolkits, statusData, catalogTotal]);

  const totalPages = Math.max(1, Math.ceil(catalogTotal / CATALOG_PAGE_SIZE));
  const showingStart = catalogTotal === 0 ? 0 : catalogPage * CATALOG_PAGE_SIZE + 1;
  const showingEnd = Math.min((catalogPage + 1) * CATALOG_PAGE_SIZE, catalogTotal);

  const handleStartConnect = async (slug: string, name?: string, alias?: string) => {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return;
    setConnectingSlug(normalized);
    setCopiedLink(false);
    try {
      const res = await connectAppToolkit(token, normalized, alias);
      if (res.connected || res.status === 'active') {
        onNotify(`${name || normalized} is already active`, 'success');
        await loadStatus(undefined, true);
        return;
      }
      if (isSafeHttpsUrl(res.redirect_url)) {
        setPendingAuth({
          toolkit: normalized,
          name: name || normalized,
          redirectUrl: res.redirect_url,
          instruction: res.instruction,
          accountId: res.account_id,
        });
      } else {
        onNotify(res.message || `Connection started for ${name || normalized}`, 'info');
      }
      setShowAliasForSlug(null);
      setAliasDraftForSlug((prev) => ({ ...prev, [normalized]: '' }));
      await loadStatus(undefined, true);
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : `Could not connect ${name || normalized}`,
          'error',
        );
      }
    } finally {
      setConnectingSlug(null);
    }
  };

  const handleAddCustomApp = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = customSlugInput.trim().toLowerCase();
    if (!slug) return;
    const nextExtra = Array.from(new Set([...customSlugs, slug]));
    setCustomSlugs(nextExtra);
    setCustomSlugInput('');
    await handleStartConnect(slug, slug);
    await loadStatus(nextExtra, true);
  };

  const handleConfirmPendingAuth = async () => {
    if (!pendingAuth) return;
    setIsConfirmingWait(true);
    try {
      const res = await waitAppConnection(token, pendingAuth.toolkit, 'any');
      const entry = res.toolkits?.find(
        (item) => item.toolkit?.toLowerCase() === pendingAuth.toolkit.toLowerCase(),
      );
      if (entry?.connected || entry?.has_active_connection || res.successful) {
        onNotify(`${pendingAuth.name} connected successfully`, 'success');
        setPendingAuth(null);
      } else {
        onNotify(
          res.message || `Still waiting for ${pendingAuth.name} to finish authorizing`,
          'info',
        );
      }
      await loadStatus(undefined, true);
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not confirm connection yet',
          'error',
        );
      }
    } finally {
      setIsConfirmingWait(false);
    }
  };

  const handleCopyRedirectUrl = async () => {
    if (!pendingAuth?.redirectUrl) return;
    try {
      await navigator.clipboard.writeText(pendingAuth.redirectUrl);
      setCopiedLink(true);
      onNotify('Authorization link copied', 'success');
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      onNotify('Could not copy link automatically', 'error');
    }
  };

  const handleSaveRename = async (toolkit: string, accountId: string) => {
    const trimmed = renameDraft.trim();
    if (!trimmed) return;
    setIsSavingRename(true);
    try {
      await renameAppConnection(token, toolkit, accountId, trimmed);
      setRenamingKey(null);
      setRenameDraft('');
      onNotify('Account label updated', 'success');
      await loadStatus(undefined, true);
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not rename account',
          'error',
        );
      }
    } finally {
      setIsSavingRename(false);
    }
  };

  const handleRemoveAccount = async (toolkit: string, accountId: string) => {
    const key = `${toolkit}:${accountId}`;
    setIsRemovingKey(key);
    try {
      await removeAppConnection(token, toolkit, accountId);
      setConfirmRemoveKey(null);
      onNotify('Account disconnected', 'success');
      await loadStatus(undefined, true);
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not disconnect account',
          'error',
        );
      }
    } finally {
      setIsRemovingKey(null);
    }
  };

  const handleSearchTools = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toolQuery.trim()) return;
    setIsSearchingTools(true);
    setToolSearchError(null);
    setToolExecRes(null);
    setToolExecError(null);
    try {
      const res = await searchAppTools(token, toolQuery, {
        knownFields,
        sessionId: toolSessionId || undefined,
      });
      setToolSearchRes(res);
      const nextSession = res.session_id || res.data?.session?.id;
      if (nextSession) setToolSessionId(nextSession);
      if (res.data?.tool_schemas) {
        setLoadedSchemas((prev) => ({ ...prev, ...res.data!.tool_schemas! }));
      }
    } catch (err) {
      if (!onUnauthorized(err)) {
        setToolSearchError(
          err instanceof Error ? err.message : 'Could not search tools',
        );
      }
    } finally {
      setIsSearchingTools(false);
    }
  };

  const handleSelectTool = async (slug: string) => {
    setSelectedToolSlug(slug);
    setToolExecRes(null);
    setToolExecError(null);
    setToolAccountDraft('');

    const existing = loadedSchemas[slug];
    if (existing && existing.input_schema && !existing.schemaRef) {
      setToolArgsDraft('{}');
      return;
    }

    setIsLoadingSchema(true);
    try {
      const res = await fetchToolSchemas(token, [slug], toolSessionId || undefined);
      const nextSession = res.session_id;
      if (nextSession) setToolSessionId(nextSession);
      const map = res.data?.tool_schemas || res.data?.schemas;
      if (map && typeof map === 'object') {
        setLoadedSchemas((prev) => ({ ...prev, ...map }));
      }
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : `Could not load details for ${slug}`,
          'error',
        );
      }
    } finally {
      setIsLoadingSchema(false);
      setToolArgsDraft('{}');
    }
  };

  const handleExecuteTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedToolSlug) return;
    let parsedArgs: Record<string, unknown> = {};
    try {
      const raw = JSON.parse(toolArgsDraft.trim() || '{}');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        setToolExecError('Arguments must be a JSON object (e.g. {}).');
        return;
      }
      parsedArgs = raw as Record<string, unknown>;
    } catch {
      setToolExecError('Arguments contain invalid JSON.');
      return;
    }

    setIsExecutingTool(true);
    setToolExecError(null);
    setToolExecRes(null);
    try {
      const res = await executeAppTool(token, {
        toolSlug: selectedToolSlug,
        argumentsObj: parsedArgs,
        account: toolAccountDraft || undefined,
        sessionId: toolSessionId || undefined,
        thought: toolThoughtDraft || undefined,
      });
      if (res.session_id) setToolSessionId(res.session_id);
      setToolExecRes(res);
      onNotify(`Ran ${selectedToolSlug}`, res.successful ? 'success' : 'error');
    } catch (err) {
      if (!onUnauthorized(err)) {
        setToolExecError(
          err instanceof Error ? err.message : 'Tool execution failed',
        );
      }
    } finally {
      setIsExecutingTool(false);
    }
  };

  const renderAccountRow = (tk: ConnectedAppToolkit, acc: ConnectedAppAccount) => {
    const key = `${tk.slug}:${acc.id}`;
    const isRenaming = renamingKey === key;
    const isConfirmingRemove = confirmRemoveKey === key;
    const displayLabel =
      acc.alias ||
      acc.email ||
      acc.user_info?.email ||
      acc.username ||
      acc.user_info?.username ||
      acc.user_info?.name ||
      acc.id;

    return (
      <div
        key={acc.id}
        className="flex flex-col gap-2 rounded-xl border border-slate-900/10 bg-white/45 p-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.03]"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-medium text-slate-900 dark:text-slate-100">
              {displayLabel}
              {acc.is_default && (
                <span className="ml-1.5 text-[10px] font-normal text-teal-700 dark:text-teal-300">
                  default
                </span>
              )}
            </p>
            <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {acc.id}
              {(acc.created_at_eat || acc.created_at) &&
                ` · ${formatShortDate(acc.created_at, acc.created_at_eat)}`}
            </p>
          </div>
          <span
            className={`shrink-0 text-[10px] font-medium ${
              acc.connected || acc.status?.toLowerCase() === 'active'
                ? 'text-teal-700 dark:text-teal-300'
                : 'text-amber-700 dark:text-amber-300'
            }`}
          >
            {acc.status?.toLowerCase() || (acc.connected ? 'active' : 'pending')}
          </span>
        </div>

        {isRenaming ? (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="e.g. work, personal"
              className="glass-input h-8 flex-1 rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={isSavingRename || !renameDraft.trim()}
              onClick={() => handleSaveRename(tk.slug, acc.id)}
              className="btn-primary-glow inline-flex h-8 items-center rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-45"
            >
              {isSavingRename ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRenamingKey(null);
                setRenameDraft('');
              }}
              aria-label="Cancel rename"
              className="glass-btn inline-flex h-8 w-8 items-center justify-center rounded-lg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : isConfirmingRemove ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-800 dark:border-red-400/30 dark:text-red-100">
            <span>Disconnect this account?</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isRemovingKey === key}
                onClick={() => handleRemoveAccount(tk.slug, acc.id)}
                className="inline-flex items-center gap-1 rounded-md border border-red-900 bg-red-950 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-900 disabled:opacity-50 dark:border-red-400/60 dark:text-red-50"
              >
                <Unplug className="h-3 w-3" aria-hidden="true" />
                {isRemovingKey === key ? 'Removing…' : 'Disconnect'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmRemoveKey(null)}
                className="rounded-md px-2 py-1 text-[10px] hover:bg-slate-900/10 dark:hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => {
                setRenamingKey(key);
                setRenameDraft(acc.alias || '');
              }}
              className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
              <span>Rename</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmRemoveKey(key)}
              className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>Disconnect</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  const activeSchema = selectedToolSlug ? loadedSchemas[selectedToolSlug] : undefined;

  return (
    <div className="flex h-full flex-col overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 pb-10">
        {/* Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('apps')}
              className={`inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-all ${
                activeTab === 'apps'
                  ? 'btn-primary-glow'
                  : 'glass-btn text-slate-700 dark:text-slate-200'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Connected Apps</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('tools')}
              className={`inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-all ${
                activeTab === 'tools'
                  ? 'btn-primary-glow'
                  : 'glass-btn text-slate-700 dark:text-slate-200'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tools</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
            <span className="font-mono tabular-nums">
              <strong className="text-teal-700 dark:text-teal-300">{counts.active}</strong> active
            </span>
            {counts.pending > 0 && (
              <span className="font-mono tabular-nums">
                <strong className="text-amber-700 dark:text-amber-300">{counts.pending}</strong> pending
              </span>
            )}
            <span className="font-mono tabular-nums" title="Total apps in the Composio catalog">
              <strong className="text-slate-900 dark:text-slate-100">
                {counts.total.toLocaleString()}
              </strong>{' '}
              in Composio catalog
            </span>
            <button
              type="button"
              disabled={isLoading || catalogLoading}
              onClick={() => {
                void loadStatus(undefined, true);
                setCatalogRefreshTick((n) => n + 1);
              }}
              className="glass-btn inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-medium disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading || catalogLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Unconfigured / Error Notice */}
        {statusData && !statusData.configured && (
          <div className="glass-surface flex items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:border-amber-400/30 dark:text-amber-100">
            <Unplug className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              App connections are not configured on the server yet. Once enabled, you can authorize and manage your apps here.
            </span>
          </div>
        )}

        {loadError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-2xl border border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-4 py-3 text-xs text-red-900 dark:border-red-400/30 dark:border-l-red-400 dark:text-red-100"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
              <span><strong className="font-semibold">Error:</strong> {loadError}</span>
            </span>
            <button
              type="button"
              onClick={() => loadStatus(undefined, true)}
              className="shrink-0 font-semibold underline hover:opacity-80"
            >
              Retry
            </button>
          </div>
        )}

        {/* TAB 1: Connected Apps Grid */}
        {activeTab === 'apps' && (
          <>
            <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5">
              <div className="relative min-w-[200px] flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCatalogPage(0);
                  }}
                  placeholder="Search all apps by name, category or description…"
                  className="glass-input h-9 w-full rounded-xl pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
                />
              </div>

              <select
                value={selectedCategory}
                onChange={(e) => {
                  setSelectedCategory(e.target.value);
                  setCatalogPage(0);
                }}
                aria-label="Filter by category"
                className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 dark:text-slate-100 sm:w-auto"
              >
                {catalogCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {formatCategoryLabel(cat)}
                  </option>
                ))}
              </select>

              <form onSubmit={handleAddCustomApp} className="flex w-full items-center gap-2 sm:w-auto">
                <input
                  type="text"
                  value={customSlugInput}
                  onChange={(e) => setCustomSlugInput(e.target.value)}
                  placeholder="Add app slug…"
                  className="glass-input h-9 min-w-0 flex-1 rounded-xl px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500 sm:w-36 sm:flex-none"
                />
                <button
                  type="submit"
                  disabled={!customSlugInput.trim() || !statusData?.configured}
                  className="glass-btn inline-flex h-9 items-center gap-1 rounded-xl px-3 text-xs font-medium disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add</span>
                </button>
              </form>
            </div>

            {catalogLoadError && (
              <p
                role="alert"
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-900 dark:border-amber-400/30 dark:text-amber-100"
              >
                Could not load the app directory: {catalogLoadError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="font-mono tabular-nums">
                {catalogTotal === 0
                  ? 'No apps'
                  : `Showing ${showingStart.toLocaleString()}–${showingEnd.toLocaleString()} of ${catalogTotal.toLocaleString()} apps`}
              </span>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={catalogPage <= 0 || catalogLoading}
                    onClick={() => setCatalogPage((p) => Math.max(0, p - 1))}
                    className="glass-btn inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="font-mono tabular-nums">
                    Page {catalogPage + 1} of {totalPages.toLocaleString()}
                  </span>
                  <button
                    type="button"
                    disabled={catalogPage + 1 >= totalPages || catalogLoading}
                    onClick={() => setCatalogPage((p) => p + 1)}
                    className="glass-btn inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>

            {isLoading && toolkits.length === 0 && catalogLoading ? (
              <div
                aria-label="Loading connected apps"
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="glass-card-list h-36 animate-pulse rounded-2xl p-4 sm:p-5"
                  />
                ))}
              </div>
            ) : catalogLoading && catalogApps.length === 0 ? (
              <div className="glass-card rounded-2xl py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                Loading apps…
              </div>
            ) : visibleApps.length === 0 ? (
              <div className="glass-card rounded-2xl py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                No matching apps found.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {visibleApps.map((tk, idx) => {
                  const meta = getStatusMeta(tk.status, tk.connected);
                  const accounts = tk.accounts || [];
                  const isExpanded = expandedSlug === tk.slug;
                  const isConnecting = connectingSlug === tk.slug;
                  const showingAlias = showAliasForSlug === tk.slug;

                  return (
                    <article
                      key={tk.slug}
                      style={{ animationDelay: `${Math.min(idx, 6) * 40}ms` }}
                      className="glass-card-list animate-fade-rise flex flex-col justify-between gap-3.5 rounded-2xl p-4 transition-colors duration-200 hover:border-blue-500/35 dark:hover:border-white/[0.18]"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-3">
                            <AppBrandIcon slug={tk.slug} name={tk.name} size="md" />
                            <div className="min-w-0">
                              <h2 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-50">
                                {tk.name || tk.slug}
                              </h2>
                              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {tk.category || 'App'} ·{' '}
                                <span className="font-mono">{tk.slug}</span>
                              </p>
                            </div>
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium ${meta.textClass}`}
                          >
                            <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                            {meta.label}
                          </span>
                        </div>

                        {tk.description && (
                          <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {tk.description}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2.5 border-t border-slate-900/8 pt-3 dark:border-white/[0.06]">
                        {showingAlias ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={aliasDraftForSlug[tk.slug] || ''}
                              onChange={(e) =>
                                setAliasDraftForSlug((prev) => ({
                                  ...prev,
                                  [tk.slug]: e.target.value,
                                }))
                              }
                              placeholder="Optional label (e.g. work)"
                              className="glass-input h-8 flex-1 rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={isConnecting}
                              onClick={() =>
                                handleStartConnect(
                                  tk.slug,
                                  tk.name,
                                  aliasDraftForSlug[tk.slug],
                                )
                              }
                              className="btn-primary-glow inline-flex h-8 items-center rounded-lg px-3 text-[11px] font-semibold disabled:opacity-45"
                            >
                              {isConnecting ? 'Starting…' : 'Go'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowAliasForSlug(null)}
                              aria-label="Cancel"
                              className="glass-btn inline-flex h-8 w-8 items-center justify-center rounded-lg"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isConnecting || !statusData?.configured}
                                onClick={() => setShowAliasForSlug(tk.slug)}
                                className={`inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold disabled:opacity-45 ${
                                  tk.connected
                                    ? 'glass-btn text-slate-800 dark:text-slate-100'
                                    : 'btn-primary-glow'
                                }`}
                              >
                                {isConnecting ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>{tk.connected ? 'Add account' : 'Connect'}</span>
                              </button>
                            </div>

                            {accounts.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSlug(isExpanded ? null : tk.slug)
                                }
                                className="text-[11px] font-medium text-blue-700 hover:underline dark:text-blue-300"
                              >
                                {isExpanded
                                  ? 'Hide accounts'
                                  : `${accounts.length} ${accounts.length === 1 ? 'account' : 'accounts'}`}
                              </button>
                            )}
                          </div>
                        )}

                        {isExpanded && accounts.length > 0 && (
                          <div className="space-y-2 pt-1 animate-fade-rise">
                            {accounts.map((acc) => renderAccountRow(tk, acc))}
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* TAB 2: Tools Explorer & Runner */}
        {activeTab === 'tools' && (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left: Discover Tools */}
            <section className="space-y-4 lg:col-span-6">
              <form
                onSubmit={handleSearchTools}
                className="glass-card space-y-3 rounded-2xl p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Discover tools
                  </h2>
                  {toolSessionId && (
                    <button
                      type="button"
                      onClick={() => {
                        setToolSessionId('');
                        setToolSearchRes(null);
                        setSelectedToolSlug(null);
                        setToolExecRes(null);
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                    >
                      New workflow
                    </button>
                  )}
                </div>

                <input
                  type="text"
                  required
                  value={toolQuery}
                  onChange={(e) => setToolQuery(e.target.value)}
                  placeholder="e.g. list recent emails, create calendar event"
                  className="glass-input h-10 w-full rounded-xl px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
                />

                <input
                  type="text"
                  value={knownFields}
                  onChange={(e) => setKnownFields(e.target.value)}
                  placeholder="Optional context (e.g. recipient: Jane)"
                  className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
                />

                <button
                  type="submit"
                  disabled={isSearchingTools || !toolQuery.trim() || !statusData?.configured}
                  className="btn-primary-glow inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:opacity-45"
                >
                  {isSearchingTools ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Find tools</span>
                </button>

                {toolSearchError && (
                  <p role="alert" className="flex items-start gap-1.5 text-xs text-red-800 dark:text-red-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                    <span><strong className="font-semibold">Error:</strong> {toolSearchError}</span>
                  </p>
                )}
              </form>

              {toolSearchRes?.data?.toolkit_connection_statuses &&
                toolSearchRes.data.toolkit_connection_statuses.length > 0 && (
                  <div className="glass-card rounded-2xl p-4">
                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Required app connections
                    </h3>
                    <div className="mt-2.5 space-y-2">
                      {toolSearchRes.data.toolkit_connection_statuses.map((st) => (
                        <div
                          key={st.toolkit}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <AppBrandIcon slug={st.toolkit} size="sm" />
                            <span className="font-mono text-slate-800 dark:text-slate-200">
                              {st.toolkit}
                            </span>
                          </div>
                          {st.has_active_connection ? (
                            <span className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-300">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Ready
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartConnect(st.toolkit, st.toolkit)}
                              className="text-blue-700 underline hover:opacity-80 dark:text-blue-300"
                            >
                              Connect first
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {toolSearchRes?.data?.results &&
                toolSearchRes.data.results.map((item, idx) => (
                  <div key={idx} className="glass-card space-y-3 rounded-2xl p-4">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-50">
                      {item.use_case || 'Matched workflow'}
                    </p>
                    {item.execution_guidance && (
                      <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {item.execution_guidance}
                      </p>
                    )}

                    {item.primary_tool_slugs && item.primary_tool_slugs.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Primary tools
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {item.primary_tool_slugs.map((slug) => (
                            <button
                              key={slug}
                              type="button"
                              onClick={() => handleSelectTool(slug)}
                              className={`rounded-xl px-2.5 py-1.5 font-mono text-[11px] transition-colors ${
                                selectedToolSlug === slug
                                  ? 'btn-primary-glow font-semibold'
                                  : 'glass-btn text-slate-800 dark:text-slate-100'
                              }`}
                            >
                              {slug}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {item.related_tool_slugs && item.related_tool_slugs.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Related tools
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {item.related_tool_slugs.map((slug) => (
                            <button
                              key={slug}
                              type="button"
                              onClick={() => handleSelectTool(slug)}
                              className={`rounded-lg px-2 py-1 font-mono text-[10px] ${
                                selectedToolSlug === slug
                                  ? 'btn-primary-glow font-semibold'
                                  : 'glass-btn text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {slug}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
            </section>

            {/* Right: Run Selected Tool */}
            <section className="lg:col-span-6">
              <div className="glass-card sticky top-4 space-y-4 rounded-2xl p-4">
                {!selectedToolSlug ? (
                  <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
                    Search for a workflow on the left and select any tool to inspect its inputs and run it.
                  </div>
                ) : (
                  <form onSubmit={handleExecuteTool} className="space-y-3.5">
                    <div>
                      <p className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-50">
                        {selectedToolSlug}
                      </p>
                      {isLoadingSchema ? (
                        <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          Loading schema…
                        </p>
                      ) : (
                        activeSchema?.description && (
                          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {activeSchema.description}
                          </p>
                        )
                      )}
                    </div>

                    {activeSchema?.input_schema && (
                      <details className="rounded-xl border border-slate-900/10 bg-white/40 p-2.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.03]">
                        <summary className="cursor-pointer font-medium text-slate-700 dark:text-slate-200">
                          Input schema
                        </summary>
                        <pre className="mt-2 max-h-48 overflow-auto font-mono text-[10px] leading-relaxed text-slate-700 dark:text-slate-300">
                          {JSON.stringify(activeSchema.input_schema, null, 2)}
                        </pre>
                      </details>
                    )}

                    <div>
                      <label
                        htmlFor="tool-args-json"
                        className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Arguments (JSON)
                      </label>
                      <textarea
                        id="tool-args-json"
                        rows={5}
                        value={toolArgsDraft}
                        onChange={(e) => setToolArgsDraft(e.target.value)}
                        className="glass-input w-full rounded-xl p-3 font-mono text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="tool-account-input"
                          className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                        >
                          Account alias/id (optional)
                        </label>
                        <input
                          id="tool-account-input"
                          type="text"
                          value={toolAccountDraft}
                          onChange={(e) => setToolAccountDraft(e.target.value)}
                          placeholder="Default account"
                          className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="tool-thought-input"
                          className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                        >
                          Note (optional)
                        </label>
                        <input
                          id="tool-thought-input"
                          type="text"
                          value={toolThoughtDraft}
                          onChange={(e) => setToolThoughtDraft(e.target.value)}
                          placeholder="Reason for running"
                          className="glass-input h-9 w-full rounded-xl px-3 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    {toolExecError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2 rounded-xl border border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/30 dark:border-l-red-400 dark:text-red-100"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                        <span><strong className="font-semibold">Error:</strong> {toolExecError}</span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isExecutingTool}
                      className="btn-primary-glow inline-flex h-9 items-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:opacity-45"
                    >
                      {isExecutingTool ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{isExecutingTool ? 'Running…' : 'Execute tool'}</span>
                    </button>

                    {toolExecRes && (
                      <div className="space-y-1.5 border-t border-slate-900/10 pt-3 dark:border-white/[0.08]">
                        <p
                          className={`text-xs font-semibold ${
                            toolExecRes.successful
                              ? 'text-teal-700 dark:text-teal-300'
                              : 'text-red-700 dark:text-red-300'
                          }`}
                        >
                          {toolExecRes.successful ? 'Completed' : 'Returned error'}
                        </p>
                        <pre className="max-h-72 overflow-auto rounded-xl border border-slate-900/10 bg-white/55 p-3 font-mono text-[10px] leading-relaxed text-slate-800 dark:border-white/[0.08] dark:bg-black/30 dark:text-slate-200">
                          {JSON.stringify(
                            toolExecRes.result?.response ?? toolExecRes.data ?? toolExecRes,
                            null,
                            2,
                          )}
                        </pre>
                      </div>
                    )}
                  </form>
                )}
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Frosted Glass Authorization Modal (no window.open / popup blockers) */}
      {pendingAuth && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45 p-4 backdrop-blur-md sm:items-center dark:bg-black/65"
          role="dialog"
          aria-modal="true"
          aria-label={`Authorize ${pendingAuth.name}`}
        >
          <div className="glass-modal animate-modal-in w-full max-w-md rounded-3xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <AppBrandIcon slug={pendingAuth.toolkit} name={pendingAuth.name} size="lg" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    Authorize {pendingAuth.name}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Open the secure authorization link in a new tab to connect your account, then confirm here once complete.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingAuth(null)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/10 dark:text-slate-400 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {pendingAuth.instruction && (
              <p className="mt-3 rounded-xl border border-slate-900/10 bg-white/50 p-3 text-xs leading-relaxed text-slate-700 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-slate-300">
                {pendingAuth.instruction}
              </p>
            )}

            <div className="mt-5 flex flex-col gap-2.5">
              <a
                href={pendingAuth.redirectUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary-glow inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold"
              >
                <span>Open authorization page</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyRedirectUrl}
                  className="glass-btn inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-medium"
                >
                  {copiedLink ? (
                    <Check className="h-3.5 w-3.5 text-teal-600 dark:text-teal-300" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedLink ? 'Copied' : 'Copy link'}</span>
                </button>
                <button
                  type="button"
                  disabled={isConfirmingWait}
                  onClick={handleConfirmPendingAuth}
                  className="glass-btn inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-teal-700 disabled:opacity-45 dark:text-teal-300"
                >
                  {isConfirmingWait ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{isConfirmingWait ? 'Checking…' : 'Confirm'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
