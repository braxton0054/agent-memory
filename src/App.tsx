import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Clock,
  Database,
  Globe,
  KeyRound,
  LayoutGrid,
  Link2,
  LogOut,
  Menu,
  MessageSquare,
  MessagesSquare,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import {
  ApiError,
  addMemory,
  clearAppsCache,
  clearUsageCache,
  deleteMemory,
  fetchAllDocumentStatuses,
  fetchAllMemories,
  fetchApiKeys,
  fetchDocumentStatus,
  fetchDocuments,
  fetchHealth,
  fetchHeartbeatStatus,
  fetchMemoryAgents,
  fetchMemoryDetail,
  fetchSession,
  getFileDownloadUrl,
  ingestStorageDocuments,
  login,
  logout,
  searchMemories,
  updateMemory,
  uploadDocument,
} from './api';
import {
  createTextFileFromDocx,
  extractDocxText,
  isDocxFile,
  isLegacyDocFile,
} from './docxExtractor';
import { LibraryView } from './components/LibraryView';
import { HomeScreen } from './components/HomeScreen';
import { LoginScreen } from './components/LoginScreen';
import { MemoryInspector } from './components/MemoryInspector';
import { OfflineIndicator } from './components/OfflineIndicator';
import {
  AddMemoryModal,
  DeleteModal,
  EditMemoryModal,
  UploadModal,
} from './components/Modals';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SearchView } from './components/SearchView';
import { TimelineView } from './components/TimelineView';

const ApiKeysView = lazy(() =>
  import('./components/ApiKeysView').then((m) => ({ default: m.ApiKeysView })),
);
const AppsView = lazy(() =>
  import('./components/AppsView').then((m) => ({ default: m.AppsView })),
);
const MemoryCanvas = lazy(() =>
  import('./components/MemoryCanvas').then((m) => ({ default: m.MemoryCanvas })),
);
const QuestionsView = lazy(() =>
  import('./components/QuestionsView').then((m) => ({ default: m.QuestionsView })),
);
const AgentRoomView = lazy(() =>
  import('./components/AgentRoomView').then((m) => ({ default: m.AgentRoomView })),
);
const UpdatesView = lazy(() =>
  import('./components/UpdatesView').then((m) => ({ default: m.UpdatesView })),
);
const UsageView = lazy(() =>
  import('./components/UsageView').then((m) => ({ default: m.UsageView })),
);
const WebSearchView = lazy(() =>
  import('./components/WebSearchView').then((m) => ({ default: m.WebSearchView })),
);
import type {
  AgentApiKeyRecord,
  AuthUser,
  DocumentStatusRecord,
  HealthInfo,
  MemoryAgentSummary,
  MemoryDetailResponse,
  MemoryRecord,
  MemoryVisibility,
  QueryHistoryEntry,
  RecallPulse,
  SavePulse,
  SearchFilters,
  SearchResponse,
  SessionInfo,
  WorkspaceView,
} from './types';
import {
  buildAgentCategories,
  formatShortDate,
  getTierMeta,
  mergeMemories,
  parseTagsInput,
} from './utils';

interface ToastMessage {
  id: number;
  tone: 'success' | 'error' | 'info';
  text: string;
}

const SESSION_STORAGE_KEY = 'memory-atlas-session';
const SEEN_HOME_STORAGE_KEY = 'memory-atlas-seen-home';

interface SavedSession {
  token: string;
  user: AuthUser;
  expires_at?: string;
}

function readSavedSession(): SavedSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedSession>;
    if (!parsed || typeof parsed.token !== 'string' || !parsed.user) return null;
    if (parsed.expires_at) {
      const expiresMs = Date.parse(parsed.expires_at);
      if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
        return null;
      }
    }
    return {
      token: parsed.token,
      user: parsed.user,
      expires_at: parsed.expires_at,
    };
  } catch {
    return null;
  }
}

function writeSavedSession(data: SavedSession | null) {
  try {
    if (!data) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function hasSeenHomePortal(): boolean {
  try {
    return window.localStorage.getItem(SEEN_HOME_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markHomePortalSeen() {
  try {
    window.localStorage.setItem(SEEN_HOME_STORAGE_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

const VIEW_META: Record<WorkspaceView, { label: string; title: string }> = {
  graph: { label: 'Memories', title: 'All memories' },
  search: { label: 'Hybrid Search', title: 'Hybrid search and recall' },
  web: { label: 'Web Search', title: 'Web search' },
  library: { label: 'Library', title: 'Library' },
  timeline: { label: 'Timeline', title: 'Timeline' },
  questions: { label: 'Questions', title: 'Questions & answers' },
  room: { label: 'Agent Room', title: 'Agent Room' },
  updates: { label: 'Updates', title: 'Updates & inboxes' },
  usage: { label: 'Usage', title: 'Usage & storage' },
  apps: { label: 'Apps', title: 'Connected apps & tools' },
  keys: { label: 'API Keys', title: 'API keys' },
};

export default function App() {
  // Restore remembered login session on this device (agent API keys are never persisted)
  const initialSessionRef = useRef<SavedSession | null | undefined>(undefined);
  if (initialSessionRef.current === undefined) {
    initialSessionRef.current = readSavedSession();
  }
  const initialSession = initialSessionRef.current;

  const [token, setToken] = useState<string | null>(() => initialSession?.token ?? null);
  const [user, setUser] = useState<AuthUser | null>(() => initialSession?.user ?? null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [showHomePortal, setShowHomePortal] = useState<boolean>(
    () => !initialSession && !hasSeenHomePortal(),
  );
  const [pendingView, setPendingView] = useState<WorkspaceView | null>(null);

  // Layer availability metadata (kept internal, never displaying provider/model names)
  const [health, setHealth] = useState<HealthInfo | null>(null);

  // Real data state
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [totalMemories, setTotalMemories] = useState<number>(0);
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceView>('graph');
  const [bookRequest, setBookRequest] = useState<{ memoryId?: string; nonce: number } | null>(null);
  const bookNonceRef = useRef(0);
  const openInBook = useCallback((memory?: MemoryRecord) => {
    bookNonceRef.current += 1;
    if (memory) setSelectedId(memory.memory_id);
    setActiveView('graph');
    setBookRequest({ memoryId: memory?.memory_id, nonce: bookNonceRef.current });
  }, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<MemoryDetailResponse | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  // Agents, document processing statuses, and scheduled update summaries
  const [agents, setAgents] = useState<AgentApiKeyRecord[]>([]);
  const [agentActivity, setAgentActivity] = useState<MemoryAgentSummary[]>([]);
  const [documentStatuses, setDocumentStatuses] = useState<Record<string, DocumentStatusRecord>>({});
  const [agentFilterId, setAgentFilterId] = useState('');
  const [agentFilteredMemories, setAgentFilteredMemories] = useState<MemoryRecord[] | null>(null);
  const [agentFilteredTotal, setAgentFilteredTotal] = useState<number>(0);
  const [isLoadingAgentMemories, setIsLoadingAgentMemories] = useState(false);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [focusedInboxAgentId, setFocusedInboxAgentId] = useState('');

  // UI-only theme preference (auth tokens and secrets are never persisted)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = window.localStorage.getItem('memory-atlas-theme');
      if (saved === 'light' || saved === 'dark') return saved;
      return window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    const color = theme === 'dark' ? '#100C0D' : '#FAF7F7';
    const metaTags = document.querySelectorAll('meta[name="theme-color"]');
    metaTags.forEach((tag) => tag.setAttribute('content', color));
    try {
      window.localStorage.setItem('memory-atlas-theme', theme);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Live recall / search state
  const [activeSearch, setActiveSearch] = useState<SearchResponse | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [queryHistory, setQueryHistory] = useState<QueryHistoryEntry[]>([]);
  const [recallPulse, setRecallPulse] = useState<RecallPulse | null>(null);
  const [savePulse, setSavePulse] = useState<SavePulse | null>(null);
  const pulseCounterRef = useRef(1);

  // Memory categories grouped by creating agent (backend /memory/agents counts + local records)
  const agentCategories = useMemo(
    () => buildAgentCategories(memories, agents, agentActivity),
    [memories, agents, agentActivity],
  );

  // Modals & mutations
  const [uploadOpen, setUploadOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isIngesting, setIsIngesting] = useState(false);
  const [uploadStage, setUploadStage] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState<DocumentStatusRecord | null>(null);
  const [isVerifyingUpload, setIsVerifyingUpload] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [isAdding, setIsAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const [editingMemory, setEditingMemory] = useState<MemoryRecord | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [deletingMemory, setDeletingMemory] = useState<MemoryRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info') => {
      const id = Date.now();
      setToast({ id, text, tone });
      window.setTimeout(() => {
        setToast((current) => (current?.id === id ? null : current));
      }, tone === 'error' ? 8000 : 4200);
    },
    [],
  );

  // Reset session on unauthorized errors
  const handleUnauthorized = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        writeSavedSession(null);
        clearAppsCache();
        clearUsageCache();
        setToken(null);
        setUser(null);
        setSession(null);
        setMemories([]);
        setSelectedId(null);
        setActiveSearch(null);
        setAgents([]);
        setDocumentStatuses({});
        setAgentFilterId('');
        setAgentFilteredMemories(null);
        setUnreadNotifications(0);
        setFocusedInboxAgentId('');
        setLoginError('Your session expired. Please sign in again.');
        setShowHomePortal(false);
        return true;
      }
      return false;
    },
    [],
  );

  // Check active layers on load
  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((info) => {
        if (!active) return;
        setHealth(info);
      })
      .catch(() => {
        // Non-fatal; sign-in remains available
      });
    return () => {
      active = false;
    };
  }, []);

  // Fetch full memory details + sections whenever a node/row is selected
  useEffect(() => {
    if (!token || !selectedId) {
      setSelectedDetail(null);
      setIsLoadingDetail(false);
      return;
    }
    let cancelled = false;
    setIsLoadingDetail(true);
    setSelectedDetail(null);
    fetchMemoryDetail(token, selectedId)
      .then((res) => {
        if (!cancelled) {
          setSelectedDetail(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          handleUnauthorized(err);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingDetail(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, selectedId, handleUnauthorized]);

  // Fetch ALL real memories (including every individual agent's facts, docs, files, private/restricted)
  const refreshDocuments = useCallback(
    async (activeToken: string, highlightNew?: boolean): Promise<MemoryRecord[]> => {
      setIsLoadingDocs(true);
      setDocsError(null);
      try {
        const [docsResult, listResult, agentsResult] = await Promise.allSettled([
          fetchDocuments(activeToken, 200),
          fetchAllMemories(activeToken, undefined, 200),
          fetchMemoryAgents(activeToken),
        ]);
        if (agentsResult.status === 'fulfilled') {
          setAgentActivity(
            Array.isArray(agentsResult.value.agents) ? agentsResult.value.agents : [],
          );
        }

        if (docsResult.status === 'rejected' && listResult.status === 'rejected') {
          throw listResult.reason || docsResult.reason;
        }

        if (docsResult.status === 'rejected') {
          handleUnauthorized(docsResult.reason);
        }
        if (listResult.status === 'rejected') {
          handleUnauthorized(listResult.reason);
        }
        if (docsResult.status === 'rejected' || listResult.status === 'rejected') {
          setDocsError('Some memories could not be loaded.');
        }

        const docItems =
          docsResult.status === 'fulfilled'
            ? [...(docsResult.value.documents || []), ...(docsResult.value.memories || [])]
            : [];
        const allMemoryItems =
          listResult.status === 'fulfilled'
            ? listResult.value.memories || []
            : [];

        const merged = mergeMemories(docItems, allMemoryItems);
        const reportedTotal = Math.max(
          merged.length,
          listResult.status === 'fulfilled' ? listResult.value.total : 0,
        );
        setTotalMemories(reportedTotal);
        setMemories((prev) => {
          if (highlightNew && prev.length < merged.length) {
            const prevIds = new Set(prev.map((p) => p.memory_id));
            const newest = merged.find((m) => !prevIds.has(m.memory_id));
            if (newest) {
              pulseCounterRef.current += 1;
              setSavePulse({
                id: pulseCounterRef.current,
                memoryId: newest.memory_id,
                createdAt: performance.now(),
              });
            }
          }
          return merged;
        });
        return merged;
      } catch (err) {
        if (!handleUnauthorized(err)) {
          setDocsError(
            err instanceof Error ? err.message : 'Failed to load memories',
          );
        }
        return [];
      } finally {
        setIsLoadingDocs(false);
      }
    },
    [handleUnauthorized],
  );

  // Hydrate workspace metadata & documents for an authenticated token
  const hydrateWorkspace = useCallback(
    async (activeToken: string) => {
      fetchSession(activeToken)
        .then((me) => setSession(me))
        .catch((err) => {
          handleUnauthorized(err);
        });
      fetchApiKeys(activeToken, 'all')
        .then((keysRes) =>
          setAgents(Array.isArray(keysRes.agents) ? keysRes.agents : []),
        )
        .catch(() => {
          // Non-fatal
        });
      fetchMemoryAgents(activeToken)
        .then((res) =>
          setAgentActivity(Array.isArray(res.agents) ? res.agents : []),
        )
        .catch(() => {
          // Non-fatal
        });
      fetchAllDocumentStatuses(activeToken, { pageSize: 200 })
        .then((statusRes) => {
          const map: Record<string, DocumentStatusRecord> = {};
          for (const d of statusRes.documents || []) {
            if (d.memory_id) map[d.memory_id] = d;
          }
          setDocumentStatuses(map);
        })
        .catch(() => {
          // Non-fatal
        });
      fetchHeartbeatStatus(activeToken, 5)
        .then((hb) => setUnreadNotifications(hb.unread_notifications ?? 0))
        .catch(() => {
          // Non-fatal
        });
      await refreshDocuments(activeToken);
    },
    [handleUnauthorized, refreshDocuments],
  );

  // Restore saved session on first load (runs once)
  const restoredOnceRef = useRef(false);
  useEffect(() => {
    if (restoredOnceRef.current) return;
    restoredOnceRef.current = true;
    const saved = initialSessionRef.current;
    if (!saved) return;
    hydrateWorkspace(saved.token);
  }, [hydrateWorkspace]);

  const handleLogin = async (username: string, password: string) => {
    setLoginLoading(true);
    setLoginError(null);
    try {
      const res = await login(username, password);
      writeSavedSession({
        token: res.token,
        user: res.user,
        expires_at: res.expires_at,
      });
      markHomePortalSeen();
      setToken(res.token);
      setUser(res.user);
      setLoginError(null);
      if (pendingView) {
        setActiveView(pendingView);
        setPendingView(null);
      }

      await hydrateWorkspace(res.token);
    } catch (err) {
      setLoginError(
        err instanceof Error ? err.message : 'Unable to sign in right now.',
      );
    } finally {
      setLoginLoading(false);
    }
  };

  // Load filtered memories whenever user selects an agent in Library
  useEffect(() => {
    if (!token || !agentFilterId) {
      setAgentFilteredMemories(null);
      setIsLoadingAgentMemories(false);
      return;
    }
    if (agentFilterId === '__admin__') {
      setIsLoadingAgentMemories(false);
      return;
    }
    let cancelled = false;
    setIsLoadingAgentMemories(true);
    fetchAllMemories(token, agentFilterId, 200)
      .then((res) => {
        if (!cancelled) {
          setAgentFilteredMemories(Array.isArray(res.memories) ? res.memories : []);
          setAgentFilteredTotal(res.total);
        }
      })
      .catch((err) => {
        if (!cancelled && !handleUnauthorized(err)) {
          showToast(
            err instanceof Error ? err.message : 'Could not filter agent memories',
            'error',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingAgentMemories(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, agentFilterId, handleUnauthorized, showToast]);

  useEffect(() => {
    if (agentFilterId !== '__admin__') return;
    const adminMemories = memories.filter(
      (m) => !m.created_by_agent_id && !m.attribution?.agent_id,
    );
    setAgentFilteredMemories(adminMemories);
    setAgentFilteredTotal(adminMemories.length);
  }, [agentFilterId, memories]);

  const handleLogout = async () => {
    const activeToken = token;
    writeSavedSession(null);
    clearAppsCache();
    clearUsageCache();
    setToken(null);
    setUser(null);
    setSession(null);
    setMemories([]);
    setTotalMemories(0);
    setAgentActivity([]);
    setAgentFilterId('');
    setAgentFilteredMemories(null);
    setAgentFilteredTotal(0);
    setSelectedId(null);
    setActiveSearch(null);
    setQueryHistory([]);
    setRecallPulse(null);
    setSavePulse(null);
    setAgents([]);
    setDocumentStatuses({});
    setAgentFilterId('');
    setAgentFilteredMemories(null);
    setAgentFilteredTotal(0);
    setUnreadNotifications(0);
    setFocusedInboxAgentId('');
    setPendingView(null);
    setShowHomePortal(false);
    if (activeToken) {
      try {
        await logout(activeToken);
      } catch {
        // Ignore network errors while clearing client session
      }
    }
  };

  const handleRunSearch = useCallback(
    async (query: string, filters?: SearchFilters) => {
      if (!token) return;
      setIsSearching(true);
      setSearchError(null);
      try {
        const res = await searchMemories(token, query, filters);
        setActiveSearch(res);

        const targetIds = Array.from(
          new Set(res.results.map((r) => r.memory_id).filter(Boolean)),
        );
        const scores: Record<string, number> = {};
        let topScore: number | null = null;
        for (const r of res.results) {
          if (scores[r.memory_id] === undefined || r.score > scores[r.memory_id]) {
            scores[r.memory_id] = r.score;
          }
          if (topScore === null || r.score > topScore) {
            topScore = r.score;
          }
        }

        pulseCounterRef.current += 1;
        setRecallPulse({
          id: pulseCounterRef.current,
          query: res.query,
          targetIds,
          scores,
          createdAt: performance.now(),
        });

        setQueryHistory((prev) => [
          {
            id: `${Date.now()}`,
            query: res.query,
            count: res.count,
            tiersSearched: res.tiers_searched || [],
            timestamp: new Date().toISOString(),
            topScore,
          },
          ...prev.filter((item) => item.query !== res.query),
        ].slice(0, 12));
      } catch (err) {
        if (!handleUnauthorized(err)) {
          const msg = err instanceof Error ? err.message : 'Search failed';
          setSearchError(msg);
          showToast(msg, 'error');
        }
      } finally {
        setIsSearching(false);
      }
    },
    [token, handleUnauthorized, showToast],
  );

  const handleClearSearch = useCallback(() => {
    setActiveSearch(null);
    setRecallPulse(null);
    setSearchError(null);
  }, []);

  const refreshDocumentStatuses = useCallback(
    async (activeToken: string) => {
      try {
        const statusRes = await fetchAllDocumentStatuses(activeToken, { pageSize: 200 });
        const map: Record<string, DocumentStatusRecord> = {};
        for (const d of statusRes.documents || []) {
          if (d.memory_id) map[d.memory_id] = d;
        }
        setDocumentStatuses(map);
      } catch {
        // Non-fatal
      }
    },
    [],
  );

  const handleUpload = async (
    file: File,
    options: {
      title: string;
      tags: string;
      visibility: MemoryVisibility;
      allowed_agent_ids?: string[];
      subject: string;
    },
  ) => {
    if (!token) return;
    setIsUploading(true);
    setUploadError(null);
    setUploadStatus(null);
    setUploadStage('Uploading file & extracting text…');
    const displayTitle = options.title.trim() || file.name;
    try {
      if (isLegacyDocFile(file)) {
        setUploadError(
          'Legacy .doc files cannot be read directly. Please save the file as .docx or PDF and try again.',
        );
        return;
      }

      let newId: string | null = null;
      let returnedStatus: DocumentStatusRecord | null = null;
      let returnedChunks = 0;

      try {
        // Attempt native upload first so original file is stored and indexed directly
        const res = await uploadDocument(token, file, {
          title: displayTitle,
          tags: options.tags,
          visibility: options.visibility,
          allowed_agent_ids: options.allowed_agent_ids,
          subject: options.subject,
        });
        newId =
          (typeof res.memory_id === 'string' && res.memory_id) ||
          (typeof res.id === 'string' && res.id) ||
          null;
        returnedChunks = typeof res.chunks === 'number' ? res.chunks : 0;
        if (res.processing_status && typeof res.processing_status === 'object') {
          returnedStatus = res.processing_status;
        }
      } catch (uploadErr) {
        // Preserve failed 422 status card if backend stored raw file for inspection
        const errData = uploadErr instanceof ApiError ? uploadErr.data : null;
        const failedMemoryId =
          errData && typeof errData.memory_id === 'string' ? errData.memory_id : null;
        const failedStatusObj =
          errData &&
          errData.processing_status &&
          typeof errData.processing_status === 'object'
            ? (errData.processing_status as DocumentStatusRecord)
            : null;

        // Smart recovery: if server returns 422 on a .docx file, extract text + tables in browser and retry
        const isUnextractableDocx =
          isDocxFile(file) &&
          uploadErr instanceof ApiError &&
          uploadErr.status === 422;

        if (isUnextractableDocx) {
          setUploadStage('Reading Word document text & tables…');
          const extractedText = await extractDocxText(file);
          if (!extractedText) {
            if (failedStatusObj) {
              setUploadStatus(failedStatusObj);
            } else if (failedMemoryId) {
              try {
                const fetched = await fetchDocumentStatus(token, failedMemoryId, {
                  verifyStorage: false,
                  includeChunks: false,
                });
                setUploadStatus(fetched);
              } catch {
                // Fall back to error banner
              }
            }
            setUploadError(
              'No readable text was found inside this Word document (it may be empty or contain only scanned images).',
            );
            return;
          }
          setUploadStage('Indexing extracted Word content…');
          const textFile = createTextFileFromDocx(file, extractedText);
          try {
            const retryRes = await uploadDocument(token, textFile, {
              title: displayTitle,
              tags: options.tags,
              visibility: options.visibility,
              allowed_agent_ids: options.allowed_agent_ids,
              subject: options.subject,
            });
            newId =
              (typeof retryRes.memory_id === 'string' && retryRes.memory_id) ||
              (typeof retryRes.id === 'string' && retryRes.id) ||
              null;
            returnedChunks = typeof retryRes.chunks === 'number' ? retryRes.chunks : 0;
            if (retryRes.processing_status && typeof retryRes.processing_status === 'object') {
              returnedStatus = retryRes.processing_status;
            }
          } catch (retryErr) {
            if (!handleUnauthorized(retryErr)) {
              const fallbackRes = await addMemory(token, {
                content: extractedText,
                title: displayTitle,
                tags: parseTagsInput(options.tags),
                type: 'file',
                visibility: options.visibility,
                allowed_agent_ids: options.allowed_agent_ids,
                subject: options.subject,
              });
              newId =
                (typeof fallbackRes.memory_id === 'string' && fallbackRes.memory_id) ||
                (typeof fallbackRes.id === 'string' && fallbackRes.id) ||
                null;
            } else {
              throw retryErr;
            }
          }
        } else if (failedStatusObj || failedMemoryId) {
          // Non-DOCX 422 (e.g., scanned PDF): show real processing status card inside modal
          setUploadStage('Checking saved file status…');
          let statusToShow = failedStatusObj;
          if (!statusToShow && failedMemoryId) {
            try {
              statusToShow = await fetchDocumentStatus(token, failedMemoryId, {
                verifyStorage: false,
                includeChunks: false,
              });
            } catch {
              // Ignore secondary lookup error
            }
          }
          if (statusToShow) {
            setUploadStatus(statusToShow);
            setDocumentStatuses((prev) => ({
              ...prev,
              [statusToShow!.memory_id]: statusToShow!,
            }));
          }
          setUploadError(
            uploadErr instanceof Error ? uploadErr.message : 'Could not extract text from file',
          );
          await Promise.all([refreshDocuments(token, false), refreshDocumentStatuses(token)]);
          return;
        } else {
          throw uploadErr;
        }
      }

      setUploadStage('Refreshing library & processing status…');
      await Promise.all([refreshDocuments(token, true), refreshDocumentStatuses(token)]);

      // Fetch live processing status so the user sees every completed step immediately inside the modal
      let finalStatus: DocumentStatusRecord | null = returnedStatus;
      if (!finalStatus && newId) {
        try {
          finalStatus = await fetchDocumentStatus(token, newId, {
            verifyStorage: false,
            includeChunks: false,
          });
        } catch {
          // Build concise fallback status from upload response if /documents/status is unavailable
          finalStatus = {
            memory_id: newId,
            title: displayTitle,
            type: 'file',
            status: 'ready',
            error: null,
            file_storage: { saved: true },
            vector_database: { saved: true, chunks_stored: returnedChunks },
            pipeline: [
              { step: 'stored_in_file_storage', label: 'Original file saved', status: 'completed' },
              { step: 'text_extracted_and_chunked', label: 'Text extracted & split into sections', status: 'completed' },
              { step: 'embedded_and_saved_to_vector_database', label: 'Indexed for semantic recall', status: 'completed' },
              { step: 'indexed_and_searchable', label: 'Ready to search', status: 'completed' },
            ],
          };
        }
      }

      if (finalStatus) {
        setUploadStatus(finalStatus);
        if (finalStatus.memory_id) {
          setDocumentStatuses((prev) => ({
            ...prev,
            [finalStatus!.memory_id]: finalStatus!,
          }));
        }
      } else {
        setUploadOpen(false);
      }

      if (newId) {
        pulseCounterRef.current += 1;
        setSavePulse({
          id: pulseCounterRef.current,
          memoryId: newId,
          createdAt: performance.now(),
        });
      }
      showToast(`Uploaded and indexed "${displayTitle}"`, 'success');
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setUploadError(
          err instanceof Error ? err.message : 'Document upload failed',
        );
      }
    } finally {
      setIsUploading(false);
      setUploadStage(null);
    }
  };

  const handleVerifyUploaded = async (memoryId: string) => {
    if (!token || !memoryId) return;
    setIsVerifyingUpload(true);
    try {
      const verified = await fetchDocumentStatus(token, memoryId, {
        verifyStorage: true,
        includeChunks: false,
      });
      setUploadStatus(verified);
      setDocumentStatuses((prev) => ({
        ...prev,
        [memoryId]: verified,
      }));
      showToast(
        verified.file_storage?.exists_in_storage
          ? 'File verified in storage'
          : 'Storage verification completed',
        verified.file_storage?.exists_in_storage ? 'success' : 'info',
      );
    } catch (err) {
      if (!handleUnauthorized(err)) {
        showToast(
          err instanceof Error ? err.message : 'Could not verify file',
          'error',
        );
      }
    } finally {
      setIsVerifyingUpload(false);
    }
  };

  const handleViewUploaded = (memoryId: string) => {
    setUploadOpen(false);
    setUploadStatus(null);
    setUploadError(null);
    if (
      activeView === 'keys' ||
      activeView === 'questions' ||
      activeView === 'room' ||
      activeView === 'updates' ||
      activeView === 'apps'
    ) {
      setActiveView('library');
    }
    setSelectedId(memoryId);
  };

  const handleDownloadFile = async (memory: MemoryRecord) => {
    if (!token) return;
    setIsDownloading(true);
    try {
      const res = await getFileDownloadUrl(token, memory.memory_id, 300);
      const rawUrl = res.download_url;
      if (!rawUrl || !/^https:\/\//i.test(rawUrl)) {
        showToast('Download is not available for this file.', 'error');
        return;
      }
      const link = document.createElement('a');
      link.href = rawUrl;
      link.download = memory.title || 'document';
      link.rel = 'noopener noreferrer';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      if (!handleUnauthorized(err)) {
        showToast(
          err instanceof Error ? err.message : 'Could not prepare download',
          'error',
        );
      }
    } finally {
      setIsDownloading(false);
    }
  };

  const handleSyncBucket = async () => {
    if (!token) return;
    setIsIngesting(true);
    setUploadError(null);
    try {
      const res = await ingestStorageDocuments(token);
      setUploadOpen(false);
      await Promise.all([refreshDocuments(token, true), refreshDocumentStatuses(token)]);
      showToast(
        `Scanned ${res.scanned} · Processed ${res.processed} · Skipped ${res.skipped}${
          res.failed > 0 ? ` · Failed ${res.failed}` : ''
        }`,
        res.failed > 0 ? 'error' : 'success',
      );
    } catch (err) {
      if (!handleUnauthorized(err)) {
        const msg = err instanceof Error ? err.message : 'Bucket sync failed';
        setUploadError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setIsIngesting(false);
    }
  };

  const handleAddMemory = async (payload: {
    title: string;
    content: string;
    tags: string[];
    subject: string;
    visibility?: MemoryVisibility;
    allowed_agent_ids?: string[];
  }) => {
    if (!token) return;
    setIsAdding(true);
    setAddError(null);
    try {
      const res = await addMemory(token, payload);
      setAddOpen(false);
      await refreshDocuments(token, true);
      const createdId =
        (typeof res.memory_id === 'string' && res.memory_id) ||
        (typeof res.id === 'string' && res.id) ||
        null;
      if (createdId) {
        setSelectedId(createdId);
        pulseCounterRef.current += 1;
        setSavePulse({
          id: pulseCounterRef.current,
          memoryId: createdId,
          createdAt: performance.now(),
        });
      }
      showToast('Memory saved', 'success');
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setAddError(err instanceof Error ? err.message : 'Could not save memory');
      }
    } finally {
      setIsAdding(false);
    }
  };

  const handleUpdateMemory = async (payload: {
    id: string;
    title: string;
    summary: string;
    content?: string;
    tags: string[];
    subject: string;
    visibility?: MemoryVisibility;
    allowed_agent_ids?: string[];
  }) => {
    if (!token) return;
    setIsEditing(true);
    setEditError(null);
    try {
      await updateMemory(token, payload);
      setEditingMemory(null);
      await refreshDocuments(token, false);
      showToast('Memory updated', 'success');
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setEditError(
          err instanceof Error ? err.message : 'Could not update memory',
        );
      }
    } finally {
      setIsEditing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!token || !deletingMemory) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await deleteMemory(token, deletingMemory.memory_id);
      if (selectedId === deletingMemory.memory_id) {
        setSelectedId(null);
      }
      setDeletingMemory(null);
      await refreshDocuments(token, false);
      showToast('Memory deleted', 'success');
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setDeleteError(
          err instanceof Error ? err.message : 'Could not delete memory',
        );
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const selectedMemory = useMemo(
    () => memories.find((m) => m.memory_id === selectedId) || null,
    [memories, selectedId],
  );

  const selectedMatchedChunks = useMemo(() => {
    if (!selectedMemory || !activeSearch) return [];
    return activeSearch.results.filter(
      (r) => r.memory_id === selectedMemory.memory_id,
    );
  }, [selectedMemory, activeSearch]);

  const tierSummary = useMemo(() => {
    const keys = new Set<string>(
      health?.tiers ? Object.keys(health.tiers) : ['supabase', 'neon', 'archive'],
    );
    const counts: Record<string, number> = {};
    for (const m of memories) {
      const k = (m.tier || 'supabase').toLowerCase();
      keys.add(k);
      counts[k] = (counts[k] || 0) + 1;
    }
    return Array.from(keys).map((k) => ({
      meta: getTierMeta(k),
      count: counts[k] || 0,
      enabled: health?.tiers ? Boolean(health.tiers[k]) : true,
    }));
  }, [health, memories]);

  if (!token || !user) {
    if (showHomePortal) {
      return (
        <HomeScreen
          theme={theme}
          onToggleTheme={toggleTheme}
          onEnter={(targetView) => {
            markHomePortalSeen();
            if (targetView) {
              setPendingView(targetView);
            }
            setShowHomePortal(false);
          }}
          recentMemories={memories}
        />
      );
    }
    return (
      <LoginScreen
        theme={theme}
        onToggleTheme={toggleTheme}
        isSubmitting={loginLoading}
        error={loginError}
        onLogin={handleLogin}
        onBackHome={() => setShowHomePortal(true)}
        pendingViewLabel={pendingView ? VIEW_META[pendingView].label : null}
      />
    );
  }

  const navItems: Array<{
    id: WorkspaceView;
    label: string;
    icon: typeof Network;
    badge?: number;
  }> = [
    { id: 'graph', label: 'Memories', icon: LayoutGrid },
    { id: 'search', label: 'Search & Recall', icon: Search },
    { id: 'web', label: 'Web Search', icon: Globe },
    { id: 'library', label: 'Library', icon: Database },
    { id: 'timeline', label: 'Timeline', icon: Clock },
    { id: 'questions', label: 'Questions', icon: MessageSquare },
    { id: 'room', label: 'Agent Room', icon: MessagesSquare },
    {
      id: 'updates',
      label: 'Updates',
      icon: Bell,
      badge: unreadNotifications > 0 ? unreadNotifications : undefined,
    },
    { id: 'usage', label: 'Usage', icon: BarChart3 },
    { id: 'apps', label: 'Apps', icon: Link2 },
    { id: 'keys', label: 'API Keys', icon: KeyRound },
  ];

  const activeNavIndex = Math.max(
    0,
    navItems.findIndex((item) => item.id === activeView),
  );

  const handleSelectNav = (view: WorkspaceView) => {
    setActiveView(view);
    if (
      view === 'keys' ||
      view === 'questions' ||
      view === 'room' ||
      view === 'updates' ||
      view === 'usage' ||
      view === 'apps' ||
      view === 'web'
    ) {
      setSelectedId(null);
    }
    setMobileNavOpen(false);
  };

  const hideInspector =
    activeView === 'keys' ||
    activeView === 'questions' ||
    activeView === 'room' ||
    activeView === 'updates' ||
    activeView === 'usage' ||
    activeView === 'apps' ||
    activeView === 'web';

  const renderSidebarContent = (collapsed: boolean, isMobile = false) => (
    <div className="flex h-full flex-col justify-between overflow-hidden px-3 py-4">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Brand + Collapse Toggle */}
        <div
          className={`flex items-center pb-6 ${
            collapsed && !isMobile
              ? 'justify-center px-0'
              : 'justify-between px-2'
          }`}
        >
          {(!collapsed || isMobile) && (
            <span className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap overflow-hidden transition-opacity duration-200">
              Memory Atlas
            </span>
          )}
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation"
              className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        {/* Navigation with smooth sliding active glass indicator */}
        <nav aria-label="Workspace navigation" className="relative">
          <div
            aria-hidden="true"
            className="nav-indicator-transition pointer-events-none absolute inset-x-0 top-0 h-10 rounded-xl border border-blue-500/25 bg-gradient-to-r from-blue-500/16 via-blue-400/10 to-transparent shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:border-white/[0.11] dark:from-[#F87171]/22 dark:via-white/[0.08] dark:to-white/[0.03] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]"
            style={{
              transform: `translateY(${activeNavIndex * 44}px)`,
            }}
          />
          <div className="relative space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  title={collapsed && !isMobile ? item.label : undefined}
                  aria-label={item.label}
                  onClick={() => handleSelectNav(item.id)}
                  className={`relative flex h-10 w-full items-center whitespace-nowrap rounded-xl text-sm font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    collapsed && !isMobile
                      ? 'justify-center px-0'
                      : 'gap-3 px-3'
                  } ${
                    active
                      ? 'text-blue-900 dark:text-white'
                      : 'text-slate-600 hover:bg-slate-900/[0.05] hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                      active ? 'scale-105 text-blue-600 dark:text-[#FCA5A5]' : ''
                    }`}
                    aria-hidden="true"
                  />
                  {collapsed && !isMobile && !!item.badge && (
                    <span
                      aria-hidden="true"
                      className="absolute right-4 top-2 h-2 w-2 rounded-full bg-amber-500"
                    />
                  )}
                  {(!collapsed || isMobile) && (
                    <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
                      <span className="truncate">{item.label}</span>
                      {typeof item.badge === 'number' && item.badge > 0 && (
                        <span className="font-mono text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                          {item.badge}
                        </span>
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Memory Layers Breakdown */}
        {(!collapsed || isMobile) && (
          <div className="glass-surface mt-7 rounded-2xl p-3.5 animate-fade-rise">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Memory layers
            </p>
            <ul className="mt-2.5 space-y-2 text-xs">
              {tierSummary.map(({ meta, count, enabled }) => (
                <li
                  key={meta.key}
                  className="flex items-center justify-between gap-2"
                >
                  <span className={enabled ? meta.textClass : 'text-slate-400 dark:text-slate-500'}>
                    {meta.label}
                    {!enabled && ' (off)'}
                  </span>
                  <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {count}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Session Footer */}
      <div
        className={`glass-surface mt-3 shrink-0 rounded-2xl p-2.5 ${
          collapsed && !isMobile
            ? 'flex flex-col items-center gap-2'
            : 'flex items-center justify-between gap-2'
        }`}
      >
        {(!collapsed || isMobile) && (
          <div className="min-w-0 pl-1">
            <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
              {user.username}
            </p>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {user.role}
              {(session?.expires_at_eat || session?.expires_at) &&
                ` · Exp ${formatShortDate(session.expires_at, session.expires_at_eat)}`}
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          title="Sign out"
          aria-label="Sign out"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-900/10 hover:text-slate-950 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white sm:h-8 sm:w-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="ambient-canvas-bg relative flex h-[100dvh] w-full overflow-hidden text-slate-900 dark:text-slate-100">
      {/* Subtle drifting ambient light washes behind glass panes */}
      <div
        aria-hidden="true"
        className="animate-aurora-1 pointer-events-none absolute -left-32 -top-24 h-[420px] w-[420px] rounded-full bg-red-500/[0.07] blur-[120px] dark:bg-red-500/[0.08]"
      />
      <div
        aria-hidden="true"
        className="animate-aurora-2 pointer-events-none absolute -right-24 bottom-0 h-[460px] w-[460px] rounded-full bg-red-500/[0.06] blur-[130px] dark:bg-red-600/[0.08]"
      />

      {/* Desktop Animated Collapsible Glass Sidebar */}
      <aside
        className={`sidebar-transition glass-panel relative z-20 hidden h-full shrink-0 border-y-0 border-l-0 lg:block ${
          sidebarCollapsed ? 'w-[76px]' : 'w-[260px]'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed, false)}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
        >
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-md transition-opacity dark:bg-black/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="glass-modal animate-drawer-in relative z-10 h-full w-[min(276px,84vw)] border-y-0 border-l-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
            {renderSidebarContent(false, true)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        {/* Frosted Glass Top Bar */}
        <header className="glass-panel flex min-h-14 shrink-0 items-center justify-between gap-2 border-x-0 border-t-0 px-3 pt-[env(safe-area-inset-top)] sm:gap-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-slate-900/10 dark:text-slate-300 dark:hover:bg-white/10 sm:h-9 sm:w-9 lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1
              key={activeView}
              className="animate-fade-rise truncate text-sm font-semibold text-slate-900 dark:text-slate-50 sm:text-base whitespace-nowrap"
            >
              {VIEW_META[activeView].title}
            </h1>
            {memories.length > 0 && (
              <span className="hidden font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 sm:inline whitespace-nowrap">
                {totalMemories > memories.length
                  ? `· showing ${memories.length.toLocaleString()} of ${totalMemories.toLocaleString()}`
                  : `· ${memories.length.toLocaleString()} ${memories.length === 1 ? 'record' : 'records'}`}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <PWAInstallButton />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="glass-btn inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 sm:h-9 sm:w-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 text-indigo-600" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              aria-label="Upload file"
              title="Upload file"
              onClick={() => {
                setUploadError(null);
                setUploadStatus(null);
                setUploadStage(null);
                setUploadOpen(true);
              }}
              className="glass-btn inline-flex h-11 w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 sm:h-9 sm:w-auto sm:px-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Upload</span>
            </button>
            <button
              type="button"
              aria-label="Add memory"
              title="Add memory"
              onClick={() => {
                setAddError(null);
                setAddOpen(true);
              }}
              className="btn-primary-glow inline-flex h-11 w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl text-xs font-semibold sm:h-9 sm:w-auto sm:px-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Add memory</span>
            </button>
          </div>
        </header>

        {/* Inline error notice if fetching documents failed */}
        {docsError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-4 border-b border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-6 py-2.5 text-xs text-red-900 backdrop-blur-md dark:border-red-400/30 dark:border-l-red-400 dark:bg-red-500/12 dark:text-red-100"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
              <span><strong className="font-semibold">Error:</strong> {docsError}</span>
            </span>
            <button
              type="button"
              onClick={() => refreshDocuments(token)}
              className="shrink-0 font-semibold underline hover:opacity-80 whitespace-nowrap"
            >
              Retry
            </button>
          </div>
        )}

        {/* Active View + Right Inspector Panel */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <main className="min-w-0 flex-1 overflow-hidden">
            <div key={activeView} className="h-full animate-fade-rise">
            <Suspense
              fallback={
                <div className="flex h-full w-full items-center justify-center p-8">
                  <div className="glass-surface h-24 w-full max-w-md animate-pulse rounded-2xl" />
                </div>
              }
            >
            {activeView === 'graph' && (
              <MemoryCanvas
                theme={theme}
                token={token}
                onUnauthorized={handleUnauthorized}
                memories={memories}
                agents={agents}
                agentCategories={agentCategories}
                selectedId={selectedId}
                onSelectMemory={(m) => setSelectedId(m ? m.memory_id : null)}
                recallPulse={recallPulse}
                savePulse={savePulse}
                activeSearch={activeSearch}
                isSearching={isSearching}
                onRunSearch={handleRunSearch}
                onClearSearch={handleClearSearch}
                onOpenAdd={() => {
                  setAddError(null);
                  setAddOpen(true);
                }}
                onOpenUpload={() => {
                  setUploadError(null);
                  setUploadOpen(true);
                }}
                isLoading={isLoadingDocs}
                bookRequest={bookRequest}
              />
            )}

            {activeView === 'search' && (
              <SearchView
                memories={memories}
                agentCategories={agentCategories}
                activeSearch={activeSearch}
                isSearching={isSearching}
                searchError={searchError}
                history={queryHistory}
                onRunSearch={handleRunSearch}
                onClearSearch={handleClearSearch}
                onInspectMemory={(m) => setSelectedId(m.memory_id)}
                onViewInGraph={(m) => openInBook(m)}
              />
            )}

            {activeView === 'library' && (
              <LibraryView
                memories={
                  agentFilterId && agentFilteredMemories !== null
                    ? agentFilteredMemories
                    : memories
                }
                totalCount={
                  agentFilterId && agentFilteredMemories !== null
                    ? agentFilteredTotal
                    : totalMemories
                }
                agents={agents}
                agentCategories={agentCategories}
                agentFilterId={agentFilterId}
                onChangeAgentFilter={setAgentFilterId}
                documentStatuses={documentStatuses}
                selectedId={selectedId}
                isLoading={isLoadingDocs || isLoadingAgentMemories}
                isIngesting={isIngesting}
                onSelectMemory={(m) => setSelectedId(m.memory_id)}
                onRefresh={() => {
                  refreshDocuments(token);
                  if (agentFilterId && agentFilterId !== '__admin__') {
                    setIsLoadingAgentMemories(true);
                    fetchAllMemories(token, agentFilterId, 200)
                      .then((res) => {
                        setAgentFilteredMemories(
                          Array.isArray(res.memories) ? res.memories : [],
                        );
                        setAgentFilteredTotal(res.total);
                      })
                      .catch((err) => {
                        handleUnauthorized(err);
                      })
                      .finally(() => setIsLoadingAgentMemories(false));
                  }
                  fetchAllDocumentStatuses(token, { pageSize: 200 })
                    .then((statusRes) => {
                      const map: Record<string, DocumentStatusRecord> = {};
                      for (const d of statusRes.documents || []) {
                        if (d.memory_id) map[d.memory_id] = d;
                      }
                      setDocumentStatuses(map);
                    })
                    .catch(() => {});
                }}
                onSyncBucket={handleSyncBucket}
                onOpenAdd={() => {
                  setAddError(null);
                  setAddOpen(true);
                }}
                onOpenUpload={() => {
                  setUploadError(null);
                  setUploadOpen(true);
                }}
              />
            )}

            {activeView === 'timeline' && (
              <TimelineView
                memories={memories}
                agentCategories={agentCategories}
                selectedId={selectedId}
                onSelectMemory={(m) => setSelectedId(m.memory_id)}
                onViewInGraph={(m) => openInBook(m)}
                onOpenAdd={() => {
                  setAddError(null);
                  setAddOpen(true);
                }}
              />
            )}

            {activeView === 'questions' && (
              <QuestionsView
                token={token}
                agents={agents}
                onUnauthorized={handleUnauthorized}
                onNotify={showToast}
              />
            )}

            {activeView === 'room' && (
              <AgentRoomView
                token={token}
                onUnauthorized={handleUnauthorized}
              />
            )}

            {activeView === 'updates' && (
              <UpdatesView
                token={token}
                agents={agents}
                initialAgentId={focusedInboxAgentId}
                onUnauthorized={handleUnauthorized}
                onNotify={showToast}
                onSummaryUpdated={setUnreadNotifications}
              />
            )}

            {activeView === 'usage' && (
              <UsageView
                token={token}
                agents={agents}
                onUnauthorized={handleUnauthorized}
                onViewAgentMemories={(agentId) => {
                  setAgentFilterId(agentId);
                  setActiveView('library');
                }}
              />
            )}

            {activeView === 'web' && (
              <WebSearchView
                token={token}
                onUnauthorized={handleUnauthorized}
                onNotify={(tone, text) => showToast(text, tone)}
                onSaveToMemory={async (result, domainType) => {
                  const lines: string[] = [];
                  if (result.snippet) lines.push(result.snippet);
                  if (result.authors?.length) {
                    lines.push(`Authors: ${result.authors.join(', ')}`);
                  }
                  if (result.venue) lines.push(`Venue: ${result.venue}`);
                  if (result.publisher) lines.push(`Publisher: ${result.publisher}`);
                  if (result.date) lines.push(`Date: ${result.date}`);
                  else if (result.year) lines.push(`Year: ${result.year}`);
                  if (result.url) lines.push(`Source URL: ${result.url}`);
                  if (result.pdf_url) lines.push(`PDF: ${result.pdf_url}`);

                  await addMemory(token, {
                    title: result.title,
                    content: lines.join('\n\n') || result.title,
                    type: domainType === 'research_paper' ? 'document' : 'fact',
                    tags: ['web', domainType === 'research_paper' ? 'paper' : domainType],
                    visibility: 'shared',
                  });
                  await refreshDocuments(token, true);
                  showToast(`Saved "${result.title}" to memory`, 'success');
                }}
              />
            )}

            {activeView === 'apps' && (
              <AppsView
                token={token}
                onUnauthorized={handleUnauthorized}
                onNotify={showToast}
              />
            )}

            {activeView === 'keys' && (
              <ApiKeysView
                token={token}
                onUnauthorized={handleUnauthorized}
                onNotify={showToast}
                onAgentsChanged={setAgents}
                onViewAgentMemories={(agentId) => {
                  setAgentFilterId(agentId);
                  setActiveView('library');
                }}
                onViewAgentInbox={(agentId) => {
                  setFocusedInboxAgentId(agentId);
                  setActiveView('updates');
                }}
              />
            )}
            </Suspense>
            </div>
          </main>

          {/* Desktop Inspector */}
          {selectedMemory && !hideInspector && (
            <div className="hidden h-full lg:block">
              <MemoryInspector
                token={token}
                memory={selectedMemory}
                detail={selectedDetail}
                isLoadingDetail={isLoadingDetail}
                matchedChunks={selectedMatchedChunks}
                isDownloading={isDownloading}
                onDownload={handleDownloadFile}
                onUnauthorized={handleUnauthorized}
                onClose={() => setSelectedId(null)}
                onEdit={(m) => {
                  setEditError(null);
                  setEditingMemory(m);
                }}
                onDelete={(m) => {
                  setDeleteError(null);
                  setDeletingMemory(m);
                }}
                onReadInBook={(m) => openInBook(m)}
              />
            </div>
          )}

          {/* Mobile Inspector Drawer */}
          {selectedMemory && !hideInspector && (
            <div className="fixed inset-0 z-30 flex justify-end bg-slate-900/40 backdrop-blur-sm dark:bg-black/60 lg:hidden">
              <div className="h-full w-full max-w-md">
                <MemoryInspector
                  token={token}
                  memory={selectedMemory}
                  detail={selectedDetail}
                  isLoadingDetail={isLoadingDetail}
                  matchedChunks={selectedMatchedChunks}
                  isDownloading={isDownloading}
                  onDownload={handleDownloadFile}
                  onUnauthorized={handleUnauthorized}
                  onClose={() => setSelectedId(null)}
                  onEdit={(m) => {
                    setEditError(null);
                    setEditingMemory(m);
                  }}
                  onDelete={(m) => {
                    setDeleteError(null);
                    setDeletingMemory(m);
                  }}
                  onReadInBook={(m) => openInBook(m)}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      <UploadModal
        isOpen={uploadOpen}
        isUploading={isUploading}
        isIngesting={isIngesting}
        uploadStage={uploadStage}
        uploadStatus={uploadStatus}
        isVerifyingUpload={isVerifyingUpload}
        error={uploadError}
        agents={agents}
        onClose={() => {
          setUploadOpen(false);
          setUploadStatus(null);
          setUploadStage(null);
        }}
        onUpload={handleUpload}
        onVerifyUploaded={handleVerifyUploaded}
        onResetUpload={() => {
          setUploadStatus(null);
          setUploadError(null);
          setUploadStage(null);
        }}
        onViewUploaded={handleViewUploaded}
        onSyncBucket={handleSyncBucket}
      />

      <AddMemoryModal
        isOpen={addOpen}
        isSaving={isAdding}
        error={addError}
        agents={agents}
        onClose={() => setAddOpen(false)}
        onSave={handleAddMemory}
      />

      <EditMemoryModal
        key={editingMemory?.memory_id || 'none'}
        memory={editingMemory}
        isSaving={isEditing}
        error={editError}
        agents={agents}
        onClose={() => setEditingMemory(null)}
        onSave={handleUpdateMemory}
      />

      <DeleteModal
        memory={deletingMemory}
        isDeleting={isDeleting}
        error={deleteError}
        onClose={() => setDeletingMemory(null)}
        onConfirm={handleConfirmDelete}
      />

      {/* Toast Feedback */}
      {toast && (
        <div
          role={toast.tone === 'error' ? 'alert' : 'status'}
          className={`fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-medium shadow-2xl backdrop-blur-xl animate-fade-rise ${
            toast.tone === 'error'
              ? 'border-red-500/40 border-l-4 border-l-red-700 bg-red-50/95 text-red-900 dark:border-red-400/40 dark:border-l-red-400 dark:bg-red-950/90 dark:text-red-100'
              : toast.tone === 'success'
                ? 'border-teal-500/40 bg-teal-50/92 text-teal-900 dark:border-teal-400/35 dark:bg-[#0C2120]/85 dark:text-teal-100'
                : 'border-slate-900/12 bg-white/92 text-slate-900 dark:border-white/15 dark:bg-[#1B1516]/90 dark:text-slate-100'
          }`}
        >
          {toast.tone === 'error' && (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
          )}
          <span>
            {toast.tone === 'error' && <strong className="font-semibold">Error: </strong>}
            {toast.text}
          </span>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
