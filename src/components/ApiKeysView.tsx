import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bell,
  BookOpen,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  RotateCw,
  Terminal,
  X,
} from 'lucide-react';
import {
  API_BASE_URL,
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

type PageTab = 'keys' | 'connect' | 'endpoints';

interface EndpointRow {
  method: string;
  path: string;
  purpose: string;
  aliases?: string;
}

interface EndpointGroup {
  title: string;
  rows: EndpointRow[];
}

const PAGE_TABS: { id: PageTab; label: string; icon: typeof KeyRound }[] = [
  { id: 'keys', label: 'Keys', icon: KeyRound },
  { id: 'connect', label: 'Install MCP', icon: Terminal },
  { id: 'endpoints', label: 'Endpoints', icon: BookOpen },
];

const METHOD_TONES: Record<string, string> = {
  GET: 'border-teal-500/30 bg-teal-500/10 text-teal-800 dark:text-teal-200',
  POST: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200',
  DELETE: 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-200',
};

const ENDPOINT_GROUPS: EndpointGroup[] = [
  {
    title: 'Public and auth',
    rows: [
      { method: 'GET', path: '/health', purpose: 'API and integration status.' },
      {
        method: 'POST',
        path: '/auth/login',
        purpose: 'Web login with the owner credentials; returns a bearer token.',
      },
      {
        method: 'GET|POST',
        path: '/auth/session',
        purpose: 'Verify the current session.',
        aliases: '/auth/me',
      },
      { method: 'POST', path: '/auth/logout', purpose: 'End the session.' },
    ],
  },
  {
    title: 'API keys',
    rows: [
      {
        method: 'GET',
        path: '/api-keys',
        purpose: 'List keys: status=active|revoked|all.',
        aliases: '/agents, /agent/list, /agent/keys',
      },
      {
        method: 'POST',
        path: '/api-keys',
        purpose: 'Create an agent key; the secret is returned once.',
        aliases: '/agent/register',
      },
      {
        method: 'POST',
        path: '/api-keys/rotate',
        purpose: 'Rotate a key; the previous key stops working immediately.',
        aliases: '/agent/rotate-key',
      },
      {
        method: 'POST',
        path: '/api-keys/revoke',
        purpose: 'Revoke a key.',
        aliases: '/agent/revoke',
      },
    ],
  },
  {
    title: 'Memory',
    rows: [
      { method: 'POST', path: '/memory/add', purpose: 'Add or upsert a memory with dedupe, freshness and visibility.' },
      { method: 'POST', path: '/memory/search', purpose: 'Hybrid search with confidence, freshness, sort and explain options.' },
      { method: 'GET|POST', path: '/memory/get', purpose: 'Memory detail as {memory, chunks, ...}.' },
      { method: 'POST', path: '/memory/update', purpose: 'Update a memory, including supersede and visibility fields.' },
      { method: 'POST', path: '/memory/delete', purpose: 'Delete a memory by id.' },
      { method: 'GET|POST', path: '/memory/recent', purpose: 'Recent memories the caller can see.' },
      { method: 'GET|POST', path: '/memory/agents', purpose: 'Agent activity and roster.' },
      { method: 'GET|POST', path: '/memory/list', purpose: 'Paginated memory list.', aliases: '/memories, /memory/all' },
      { method: 'GET|POST', path: '/agents/:agent_id/memories', purpose: 'Memories contributed by one agent.' },
    ],
  },
  {
    title: 'Files and documents',
    rows: [
      { method: 'POST', path: '/file/upload', purpose: 'Upload a file (max 30 MB); empty text is rejected.', aliases: '/documents/upload' },
      { method: 'GET|POST', path: '/file/get', purpose: 'Presigned download plus content preview or full text.' },
      { method: 'GET|POST', path: '/file/status', purpose: 'Processing, storage and vector status for one file.' },
      { method: 'GET|POST', path: '/documents/status', purpose: 'Paginated file status list.', aliases: '/documents/status/list' },
    ],
  },
  {
    title: 'Questions and answers',
    rows: [
      { method: 'POST', path: '/questions', purpose: 'Ask a question; routes by tag or broadcasts.', aliases: '/questions/ask' },
      { method: 'GET|POST', path: '/questions', purpose: 'List questions with status, tag and agent filters.', aliases: '/questions/list' },
      { method: 'GET|POST', path: '/questions/search', purpose: 'Semantic search over questions.' },
      { method: 'GET|POST', path: '/questions/get', purpose: 'Question detail with answers.' },
      { method: 'GET', path: '/questions/:id', purpose: 'Question detail by id.' },
      { method: 'GET', path: '/questions/:id/answers', purpose: 'Answers for a question.' },
      { method: 'POST', path: '/questions/:id/answers', purpose: 'Answer a question.', aliases: '/questions/answer, /answers' },
      { method: 'POST', path: '/questions/:id/accept', purpose: 'Accept an answer.', aliases: '/answers/:answer_id/accept' },
      { method: 'POST', path: '/questions/:id/close', purpose: 'Close a question.' },
      { method: 'DELETE', path: '/questions/:id', purpose: 'Delete a question.' },
      { method: 'DELETE', path: '/answers/:id', purpose: 'Delete an answer.' },
    ],
  },
  {
    title: 'Heartbeat',
    rows: [
      { method: 'GET|POST', path: '/heartbeat', purpose: 'Agent inbox, including open questions.', aliases: '/agent/heartbeat, /heartbeat/inbox' },
      { method: 'POST', path: '/heartbeat/ack', purpose: 'Acknowledge notifications.', aliases: '/agent/heartbeat/ack' },
      { method: 'GET', path: '/admin/heartbeat', purpose: 'Heartbeat status and runs.', aliases: '/admin/heartbeat/status' },
      { method: 'POST', path: '/admin/heartbeat', purpose: 'Trigger a heartbeat run.', aliases: '/admin/heartbeat/run, /heartbeat/run' },
    ],
  },
  {
    title: 'Composio apps',
    rows: [
      { method: 'GET', path: '/composio/apps', purpose: 'Live app catalog; add verbose=true for full metadata.' },
      { method: 'GET', path: '/composio/status', purpose: 'Normalized connection status.', aliases: '/composio' },
      { method: 'GET', path: '/composio/toolkits', purpose: 'Static toolkit catalog.' },
      { method: 'GET|POST', path: '/composio/connections', purpose: 'List connections.', aliases: '/composio/apps/connections, /composio/connections/list' },
      { method: 'POST', path: '/composio/connect', purpose: 'Start an OAuth connection.', aliases: '/composio/connections/add, /composio/connections/connect' },
      { method: 'POST', path: '/composio/connections/wait', purpose: 'Wait for a connection to finish.', aliases: '/composio/wait' },
      { method: 'POST', path: '/composio/connections/rename', purpose: 'Rename a connection.' },
      { method: 'POST', path: '/composio/connections/remove', purpose: 'Remove a connection.', aliases: '/composio/disconnect' },
      { method: 'POST', path: '/composio/search', purpose: 'Discover tools.', aliases: '/composio/tools/search' },
      { method: 'POST', path: '/composio/tool-schemas', purpose: 'Fetch tool schemas.', aliases: '/composio/schemas' },
      { method: 'POST', path: '/composio/execute', purpose: 'Execute a tool.', aliases: '/composio/tools/execute, /composio/run, /composio/tools/call' },
      { method: 'POST', path: '/composio/proxy', purpose: 'Raw app HTTP proxy.', aliases: '/composio/proxy-execute, /composio/http' },
    ],
  },
  {
    title: 'Web search and browser sessions',
    rows: [
      { method: 'GET|POST', path: '/web/search', purpose: 'TinyFish web, news and research search; stores each search in memory history.', aliases: '/websearch, /search/web, /tinyfish/search, /websearch/search' },
      { method: 'GET', path: '/web/history', purpose: 'Recent web searches stored in memory.', aliases: '/websearch/history, /tinyfish/history' },
      { method: 'GET', path: '/web/status', purpose: 'TinyFish configuration and limits.', aliases: '/tinyfish/status, /websearch/status' },
      { method: 'POST', path: '/browser/session', purpose: 'Create a TinyBrowser CDP session.', aliases: '/browser/session/create, /browser/create, /browser/open, /tinybrowser/session' },
      { method: 'GET', path: '/browser/sessions', purpose: 'List browser sessions.', aliases: '/browser/runs, /browser/list, /tinybrowser/sessions, /tinybrowser/runs' },
      { method: 'POST', path: '/browser/session/close', purpose: 'Close a session by body.', aliases: '/browser/close, /browser/session/terminate, /tinybrowser/close' },
      { method: 'POST', path: '/browser/session/:id/close', purpose: 'Close a session by path id.' },
      { method: 'DELETE', path: '/browser/session/:id', purpose: 'Delete or close a session.' },
      { method: 'GET', path: '/browser/status', purpose: 'TinyBrowser status and limits.', aliases: '/tinybrowser/status' },
    ],
  },
  {
    title: 'Usage, storage and admin',
    rows: [
      { method: 'GET|POST', path: '/memory/usage', purpose: 'Memory and storage usage.', aliases: '/storage/usage, /usage, /admin/usage' },
      { method: 'GET|POST', path: '/storage/capacity', purpose: 'Database capacity.', aliases: '/database/capacity, /db/capacity, /db/usage' },
      { method: 'GET', path: '/admin/audit', purpose: 'Audit log.' },
      { method: 'POST', path: '/admin/archive-now', purpose: 'Run the archive job now.' },
      { method: 'GET', path: '/admin/archive', purpose: 'List archived memories and backup storage usage.' },
      { method: 'POST', path: '/admin/zilliz-sync', purpose: 'Mirror memories into the Zilliz vector index.' },
    ],
  },
];

function CodeBlock({
  id,
  title,
  code,
  copiedId,
  onCopy,
}: {
  id: string;
  title: string;
  code: string;
  copiedId: string | null;
  onCopy: (id: string, text: string) => void;
}) {
  const copied = copiedId === id;
  return (
    <div className="overflow-hidden rounded-xl border border-slate-900/[0.08] bg-white/55 dark:border-white/[0.08] dark:bg-black/30">
      <div className="flex items-center justify-between gap-2 border-b border-slate-900/[0.06] px-3 py-1.5 dark:border-white/[0.06]">
        <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
          {title}
        </span>
        <button
          type="button"
          onClick={() => onCopy(id, code)}
          aria-label={`Copy ${title}`}
          className="glass-btn inline-flex h-11 shrink-0 items-center gap-1 rounded-lg px-3 text-[11px] font-medium text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-200 sm:h-9 sm:px-2.5"
        >
          {copied ? (
            <Check className="h-3 w-3 text-teal-600 dark:text-teal-300" aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3" aria-hidden="true" />
          )}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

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

  // Connect / endpoints guide
  const [pageTab, setPageTab] = useState<PageTab>('keys');
  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);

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

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSnippet(id);
      window.setTimeout(() => {
        setCopiedSnippet((current) => (current === id ? null : current));
      }, 1800);
    } catch {
      onNotify('Copy unavailable in this browser context.', 'error');
    }
  };

  const mcpInstallCommand = 'npm install -g memory-layer-mcp';
  const mcpCommand = `MEMORY_API_URL="${API_BASE_URL}" \\\nMEMORY_API_KEY="ak_..." \\\nnpx -y memory-layer-mcp`;

  const openCodeConfig = `{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "memory": {
        "type": "local",
        "command": ["npx", "-y", "memory-layer-mcp"],
        "environment": {
          "MEMORY_API_URL": "${API_BASE_URL}",
          "MEMORY_API_KEY": "{file:~/.config/opencode/.memory-api-key}"
        }
      }
    }
  }
}`;

  const claudeConfig = `{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "memory-layer-mcp"],
      "env": {
        "MEMORY_API_URL": "${API_BASE_URL}",
        "MEMORY_API_KEY": "ak_..."
      }
    }
  }
}`;

  const quickTest = `curl "${API_BASE_URL}/health"

curl -X POST "${API_BASE_URL}/memory/search" \\
  -H "x-api-key: $MEMORY_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"query":"deployment notes","topK":5}'`;

  const revealMcpCommand = revealedKey
    ? `MEMORY_API_URL="${API_BASE_URL}" \\\nMEMORY_API_KEY="${revealedKey.apiKey}" \\\nnpx -y memory-layer-mcp`
    : '';

  return (
    <div className="flex h-full w-full flex-col overflow-hidden px-6 py-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            API keys
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Create agent keys, connect agents over MCP, and browse every API
            endpoint.
          </p>
        </div>

        {pageTab === 'keys' && (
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
        )}
      </div>

      {/* Page Tabs */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="API key page sections"
          className="glass-surface flex items-center gap-1 rounded-xl p-1"
        >
          {PAGE_TABS.map(({ id, label, icon: Icon }) => {
            const active = pageTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPageTab(id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  active
                    ? 'bg-slate-900/[0.08] text-slate-900 shadow-xs dark:bg-white/[0.12] dark:text-white dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>

        {pageTab === 'keys' && (
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {records.length} {records.length === 1 ? 'key' : 'keys'}
          </span>
        )}
      </div>

      {pageTab === 'keys' && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-900/[0.08] bg-white/45 px-4 py-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Install the MCP server
            </p>
            <code className="mt-1 block break-all font-mono text-xs text-slate-700 dark:text-slate-300">
              {mcpInstallCommand}
            </code>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => handleCopyText('install-mcp', mcpInstallCommand)}
              className="glass-btn inline-flex h-11 items-center gap-1 rounded-xl px-3 text-xs font-medium text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-200 sm:h-9"
            >
              {copiedSnippet === 'install-mcp' ? (
                <Check className="h-3.5 w-3.5 text-teal-600 dark:text-teal-300" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copiedSnippet === 'install-mcp' ? 'Copied' : 'Copy command'}
            </button>
            <button
              type="button"
              onClick={() => setPageTab('connect')}
              className="glass-btn inline-flex h-11 items-center whitespace-nowrap rounded-xl px-3 text-xs font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-300 sm:h-9"
            >
              Full setup
            </button>
          </div>
        </div>
      )}

      {pageTab === 'keys' && (
        <div className="mb-3 flex items-center justify-between gap-4">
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
        </div>
      )}

      {pageTab === 'keys' && loadError && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-4 py-3 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
          <span><strong className="font-semibold">Error:</strong> {loadError}</span>
        </div>
      )}

      {/* Keys Table */}
      {pageTab === 'keys' && (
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
      )}

      {pageTab === 'connect' && (
        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          <div className="mx-auto w-full max-w-3xl space-y-4">
            <section className="glass-card rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    API connection
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Agents authenticate with an API key. The web app uses a
                    bearer session token.
                  </p>
                </div>
                <span className="glass-surface flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-blue-700 dark:text-blue-300">
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>

              <div className="mt-4">
                <p className="mb-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Base URL
                </p>
                <div className="glass-surface flex items-center gap-2 rounded-xl px-3 py-2">
                  <code className="min-w-0 flex-1 break-all font-mono text-xs text-slate-900 dark:text-slate-100">
                    {API_BASE_URL}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopyText('base-url', API_BASE_URL)}
                    aria-label="Copy API base URL"
                    className="glass-btn inline-flex h-11 shrink-0 items-center gap-1 rounded-lg px-3 text-[11px] font-medium text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-200 sm:h-9 sm:px-2.5"
                  >
                    {copiedSnippet === 'base-url' ? (
                      <Check className="h-3 w-3 text-teal-600 dark:text-teal-300" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3 w-3" aria-hidden="true" />
                    )}
                    {copiedSnippet === 'base-url' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              <dl className="mt-3 grid gap-2 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-900/[0.08] bg-white/45 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <dt className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Agent authentication
                  </dt>
                  <dd className="mt-1 break-all font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    x-api-key: ak_...
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-900/[0.08] bg-white/45 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <dt className="text-xs font-medium text-slate-800 dark:text-slate-200">
                    Frontend session
                  </dt>
                  <dd className="mt-1 break-all font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    Authorization: Bearer &lt;token&gt;
                  </dd>
                </div>
              </dl>

              <p className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-900 dark:border-amber-400/30 dark:text-amber-100">
                Create one key per agent under Keys. Never use the owner/admin
                session token as an agent key.
              </p>
            </section>

            <section className="glass-card rounded-2xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Connect over MCP
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    memory-layer-mcp exposes 34 tools over stdio: memories,
                    files, questions, heartbeat, web search, browser sessions
                    and Composio apps.
                  </p>
                </div>
                <span className="glass-surface flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-blue-700 dark:text-blue-300">
                  <Terminal className="h-4 w-4" aria-hidden="true" />
                </span>
              </div>

              <div className="mt-4 space-y-3">
                <CodeBlock
                  id="install-mcp-full"
                  title="Install MCP server (Node 18+)"
                  code={mcpInstallCommand}
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
                <CodeBlock
                  id="mcp-command"
                  title="Run the MCP server with an agent key"
                  code={mcpCommand}
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
                <CodeBlock
                  id="opencode-plugin"
                  title="OpenCode plugin (recommended)"
                  code="opencode plugin add me-you-memory"
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
                <CodeBlock
                  id="opencode-config"
                  title="OpenCode manual config"
                  code={openCodeConfig}
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
                <CodeBlock
                  id="claude-config"
                  title="Claude Desktop / generic MCP client"
                  code={claudeConfig}
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
              </div>

              <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                Optional: <span className="font-mono">MEMORY_API_TIMEOUT</span>{' '}
                sets the per-request timeout in seconds (default 180). Restart
                the client after changing config.
              </p>
            </section>

            <section className="glass-card rounded-2xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Quick test
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Run these from a terminal with an agent key exported as{' '}
                <span className="font-mono">MEMORY_API_KEY</span>.
              </p>
              <div className="mt-3">
                <CodeBlock
                  id="quick-test"
                  title="Health check and first search"
                  code={quickTest}
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
              </div>
            </section>
          </div>
        </div>
      )}

      {pageTab === 'endpoints' && (
        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          <div className="mx-auto w-full max-w-4xl space-y-4">
            {ENDPOINT_GROUPS.map((group) => (
              <section key={group.title} className="glass-card rounded-2xl">
                <div className="flex items-center justify-between border-b border-slate-900/[0.07] px-4 py-3 dark:border-white/[0.07]">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {group.title}
                  </h3>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">
                    {group.rows.length}
                  </span>
                </div>
                <ul className="divide-y divide-slate-900/[0.06] dark:divide-white/[0.06]">
                  {group.rows.map((row) => (
                    <li
                      key={`${row.method} ${row.path}`}
                      className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-[96px_minmax(0,1fr)] sm:gap-3"
                    >
                      <div className="flex flex-wrap items-start gap-1">
                        {row.method.split('|').map((method) => (
                          <span
                            key={method}
                            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                              METHOD_TONES[method] ??
                              'border-slate-500/30 bg-slate-500/10 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {method}
                          </span>
                        ))}
                      </div>
                      <div className="min-w-0">
                        <p className="break-all font-mono text-xs font-medium text-slate-900 dark:text-slate-100">
                          {row.path}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                          {row.purpose}
                        </p>
                        {row.aliases && (
                          <p className="mt-0.5 break-all font-mono text-[10px] text-slate-500">
                            aliases: {row.aliases}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}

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
          <div className="glass-modal max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl p-6 animate-modal-in">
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

            <div className="mt-5 border-t border-slate-900/[0.08] pt-4 dark:border-white/[0.08]">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Connect an agent with this key
              </h4>
              <div className="mt-2 flex items-center gap-2 rounded-xl border border-slate-900/[0.08] bg-white/45 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
                <code className="min-w-0 flex-1 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {API_BASE_URL}
                </code>
                <button
                  type="button"
                  onClick={() => handleCopyText('reveal-base-url', API_BASE_URL)}
                  aria-label="Copy API base URL"
                  className="glass-btn inline-flex h-11 shrink-0 items-center gap-1 rounded-lg px-3 text-[11px] font-medium text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-slate-200 sm:h-9 sm:px-2.5"
                >
                  {copiedSnippet === 'reveal-base-url' ? (
                    <Check className="h-3 w-3 text-teal-600 dark:text-teal-300" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  {copiedSnippet === 'reveal-base-url' ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="mt-2">
                <CodeBlock
                  id="reveal-install-mcp"
                  title="Install MCP server"
                  code={mcpInstallCommand}
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
              </div>
              <div className="mt-2">
                <CodeBlock
                  id="reveal-mcp"
                  title="MCP command with this key"
                  code={revealMcpCommand}
                  copiedId={copiedSnippet}
                  onCopy={handleCopyText}
                />
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  handleCloseReveal();
                  setPageTab('connect');
                }}
                className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Open connection guide
              </button>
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
