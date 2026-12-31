import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  LayoutGrid,
  LayoutList,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { fetchMemoryDetail } from '../api';
import type {
  AgentApiKeyRecord,
  AgentCategory,
  MemoryRecord,
  RecallPulse,
  SavePulse,
  SearchResponse,
} from '../types';
import {
  formatScore,
  formatShortDate,
  getDisplayTitle,
  getMemoryAgentName,
  getTierMeta,
} from '../utils';

interface MemoryCanvasProps {
  memories: MemoryRecord[];
  agents?: AgentApiKeyRecord[];
  agentCategories?: AgentCategory[];
  selectedId: string | null;
  onSelectMemory: (memory: MemoryRecord | null) => void;
  recallPulse: RecallPulse | null;
  savePulse: SavePulse | null;
  activeSearch: SearchResponse | null;
  isSearching: boolean;
  onRunSearch: (query: string) => void;
  onClearSearch: () => void;
  onOpenAdd: () => void;
  onOpenUpload: () => void;
  isLoading: boolean;
  theme: 'light' | 'dark';
  token?: string;
  onUnauthorized?: (err: unknown) => boolean;
  bookRequest?: { memoryId?: string; nonce: number } | null;
}

type SortMode = 'newest' | 'oldest' | 'title' | 'popular';
type TypeFilter = 'all' | 'file' | 'document' | 'fact';
type ViewMode = 'spread' | 'single';

type BookPageSlot =
  | { kind: 'cover' }
  | { kind: 'memory'; memory: MemoryRecord; pageNumber: number }
  | { kind: 'end' };

interface FlipState {
  direction: 'forward' | 'backward';
  fromSpread: number;
  toSpread: number;
  duration: number;
  key: number;
}

const TURN_DURATION_MS = 680;
const RAPID_TURN_DURATION_MS = 350;
const BOOKMARK_STORAGE_KEY = 'memory-atlas-book-bookmark';
const DISPLAY_MODE_STORAGE_KEY = 'memory-atlas-display-mode';
const BROWSER_PAGE_SIZE = 48;

function readDisplayMode(): 'grid' | 'list' {
  try {
    return window.localStorage.getItem(DISPLAY_MODE_STORAGE_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function saveDisplayMode(mode: 'grid' | 'list') {
  try {
    window.localStorage.setItem(DISPLAY_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

function readBookmark(): string | null {
  try {
    return window.localStorage.getItem(BOOKMARK_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveBookmark(memoryId: string | null) {
  try {
    if (memoryId) {
      window.localStorage.setItem(BOOKMARK_STORAGE_KEY, memoryId);
    } else {
      window.localStorage.removeItem(BOOKMARK_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function formatTypeLabel(type: string | undefined): string {
  const lower = (type || 'document').toLowerCase();
  if (lower === 'file') return 'File';
  if (lower === 'fact') return 'Fact';
  return 'Document';
}

function formatVisibilityLabel(visibility: string | undefined): string {
  const lower = (visibility || 'shared').toLowerCase();
  if (lower === 'private') return 'Private';
  if (lower === 'restricted') return 'Restricted';
  return 'Shared';
}

function estimateReadTime(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words < 90) return 'Quick read';
  const mins = Math.max(1, Math.round(words / 210));
  return `${mins} min read`;
}

function cleanParagraphs(raw: string): string[] {
  return raw
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function MemoryCanvas({
  memories,
  agents = [],
  agentCategories,
  selectedId,
  onSelectMemory,
  recallPulse,
  savePulse,
  activeSearch,
  isSearching,
  onRunSearch,
  onClearSearch,
  onOpenAdd,
  onOpenUpload,
  isLoading,
  token,
  onUnauthorized,
  bookRequest,
}: MemoryCanvasProps) {
  const [isBookOpen, setIsBookOpen] = useState(false);
  const [displayMode, setDisplayMode] = useState<'grid' | 'list'>(() => readDisplayMode());
  const [visibleCount, setVisibleCount] = useState(BROWSER_PAGE_SIZE);
  const [queryInput, setQueryInput] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [tocQuery, setTocQuery] = useState('');
  const [autoRead, setAutoRead] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('spread');
  const [bookmarkedId, setBookmarkedId] = useState<string | null>(() => readBookmark());
  const lastHandledBookRequestRef = useRef<number | null>(null);

  // Full-text hydration cache (keyed by memory_id)
  const fullTextCacheRef = useRef<Map<string, string>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());
  const [fullTextVersion, setFullTextVersion] = useState(0);
  const [loadingTextIds, setLoadingTextIds] = useState<Set<string>>(new Set());

  // Close filters popover when clicking outside
  const filterWrapRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!filtersOpen) return;
    const onPointer = (e: MouseEvent) => {
      if (filterWrapRef.current && !filterWrapRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointer);
    return () => window.removeEventListener('mousedown', onPointer);
  }, [filtersOpen]);

  // Responsive breakpoint: open two-page spread on lg+ (>= 1024px)
  const [isLargeScreen, setIsLargeScreen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsLargeScreen(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const isSpreadMode = isLargeScreen && viewMode === 'spread';

  // Full-screen reader state (works inside iframes even if native Fullscreen API is blocked)
  const bookRootRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(true);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      try {
        if (next && !document.fullscreenElement) {
          bookRootRef.current?.requestFullscreen?.().catch(() => {});
        } else if (!next && document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
      } catch {
        // Fallback CSS full-viewport mode still works seamlessly
      }
      return next;
    });
  }, []);

  const closeBook = useCallback(() => {
    setAutoRead(false);
    setTocOpen(false);
    setFiltersOpen(false);
    setIsBookOpen(false);
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [isFullscreen]);

  // Reading positions
  const [spreadIndex, setSpreadIndex] = useState(0);
  const [singlePageIndex, setSinglePageIndex] = useState(0);
  const [singleAnimDir, setSingleAnimDir] = useState<'next' | 'prev' | null>(null);
  const [flip, setFlip] = useState<FlipState | null>(null);
  const flipTimerRef = useRef<number | null>(null);
  const flipKeyRef = useRef(0);
  const lastHandledRecallRef = useRef<number | null>(null);
  const lastHandledSaveRef = useRef<number | null>(null);
  const lastExternalSelectedRef = useRef<string | null>(null);

  // Live mouse/pointer drag-to-turn state
  const [dragLeaf, setDragLeaf] = useState<{
    direction: 'forward' | 'backward';
    fromSpread: number;
    toSpread: number;
    progress: number;
    duration: number;
    settling: boolean;
  } | null>(null);
  const [singleDragX, setSingleDragX] = useState<{
    dx: number;
    settling: boolean;
  } | null>(null);
  const dragSessionRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    width: number;
    active: boolean;
    direction: 'forward' | 'backward' | null;
    fromSpread: number;
    toSpread: number;
    progress: number;
    isSingle: boolean;
  } | null>(null);
  const dragSettleTimerRef = useRef<number | null>(null);
  const wheelCooldownRef = useRef(0);
  const spreadStageRef = useRef<HTMLDivElement | null>(null);

  // Recall search results map
  const recalledMap = useMemo(() => {
    const map = new Map<string, { score: number; snippet?: string }>();
    if (activeSearch) {
      for (const hit of activeSearch.results) {
        const existing = map.get(hit.memory_id);
        if (!existing || hit.score > existing.score) {
          map.set(hit.memory_id, { score: hit.score, snippet: hit.content });
        }
      }
    }
    return map;
  }, [activeSearch]);

  // Agent categories: backend /memory/agents counts when available, local records as fallback
  const agentOptions = useMemo(() => {
    if (agentCategories && agentCategories.length > 0) {
      return agentCategories.map((c) => ({
        id: c.id,
        label: c.label,
        count: c.count,
        sharedCount: c.sharedCount,
      }));
    }
    const map = new Map<
      string,
      { id: string; label: string; count: number; sharedCount: number }
    >();
    for (const a of agents) {
      map.set(a.agent_id, {
        id: a.agent_id,
        label: a.name,
        count: 0,
        sharedCount: 0,
      });
    }
    let adminCount = 0;
    for (const m of memories) {
      const aid = m.created_by_agent_id || m.attribution?.agent_id || '';
      if (!aid) {
        adminCount += 1;
        continue;
      }
      const existing = map.get(aid);
      if (existing) {
        existing.count += 1;
        if ((m.visibility || '').toLowerCase() === 'shared') existing.sharedCount += 1;
      } else {
        map.set(aid, {
          id: aid,
          label: getMemoryAgentName(m),
          count: 1,
          sharedCount: (m.visibility || '').toLowerCase() === 'shared' ? 1 : 0,
        });
      }
    }
    const list = Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label),
    );
    if (adminCount > 0) {
      list.push({
        id: '__admin__',
        label: 'Admin / unassigned',
        count: adminCount,
        sharedCount: 0,
      });
    }
    return list;
  }, [agentCategories, agents, memories]);

  useEffect(() => {
    if (agentFilter !== 'all' && !agentOptions.some((a) => a.id === agentFilter)) {
      setAgentFilter('all');
    }
  }, [agentFilter, agentOptions]);

  // Active filter count
  const activeFilterCount =
    (typeFilter !== 'all' ? 1 : 0) +
    (agentFilter !== 'all' ? 1 : 0) +
    (sortMode !== 'newest' ? 1 : 0);

  // Filtered and ordered memories
  const orderedMemories = useMemo(() => {
    const filtered = memories.filter((m) => {
      if (typeFilter !== 'all' && (m.type || 'document').toLowerCase() !== typeFilter) {
        return false;
      }
      if (agentFilter !== 'all') {
        const aid = m.created_by_agent_id || m.attribution?.agent_id || '';
        if (agentFilter === '__admin__') {
          if (aid) return false;
        } else if (aid !== agentFilter) {
          return false;
        }
      }
      if (activeSearch && recalledMap.size > 0 && !recalledMap.has(m.memory_id)) {
        return false;
      }
      if (!activeSearch && queryInput.trim()) {
        const q = queryInput.trim().toLowerCase();
        const hay = [
          m.title,
          m.summary,
          m.content,
          m.type,
          m.source,
          m.subject || '',
          getMemoryAgentName(m),
          ...(m.tags || []),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (activeSearch && recalledMap.size > 0) {
        const sa = recalledMap.get(a.memory_id)?.score ?? -1;
        const sb = recalledMap.get(b.memory_id)?.score ?? -1;
        if (sb !== sa) return sb - sa;
      }
      if (sortMode === 'oldest') {
        return (
          (Date.parse(a.created_at || a.updated_at || '') || 0) -
          (Date.parse(b.created_at || b.updated_at || '') || 0)
        );
      }
      if (sortMode === 'title') {
        return getDisplayTitle(a).localeCompare(getDisplayTitle(b));
      }
      if (sortMode === 'popular') {
        return (b.access_count || 0) - (a.access_count || 0);
      }
      return (
        (Date.parse(b.updated_at || b.created_at || '') || 0) -
        (Date.parse(a.updated_at || a.created_at || '') || 0)
      );
    });
  }, [memories, typeFilter, agentFilter, sortMode, activeSearch, recalledMap, queryInput]);

  // Reset pagination window whenever the filtered result set changes
  useEffect(() => {
    setVisibleCount(BROWSER_PAGE_SIZE);
  }, [typeFilter, agentFilter, sortMode, queryInput, activeSearch]);

  // Real volume breakdown counts
  const typeCounts = useMemo(() => {
    let files = 0;
    let docs = 0;
    let facts = 0;
    let stale = 0;
    for (const m of memories) {
      const t = (m.type || 'document').toLowerCase();
      if (t === 'file') files += 1;
      else if (t === 'fact') facts += 1;
      else docs += 1;
      if (m.stale) stale += 1;
    }
    return { files, docs, facts, stale };
  }, [memories]);

  const totalMemoryPages = orderedMemories.length;
  const maxSinglePage = totalMemoryPages;
  const totalSpreads = Math.max(1, Math.ceil((totalMemoryPages + 1) / 2));
  const maxSpread = totalSpreads - 1;

  const getSpreadSlots = useCallback(
    (spread: number): [BookPageSlot, BookPageSlot] => {
      const leftIdx = spread * 2;
      const rightIdx = spread * 2 + 1;
      const toSlot = (idx: number): BookPageSlot => {
        if (idx === 0) return { kind: 'cover' };
        const mem = orderedMemories[idx - 1];
        if (!mem) return { kind: 'end' };
        return { kind: 'memory', memory: mem, pageNumber: idx };
      };
      return [toSlot(leftIdx), toSlot(rightIdx)];
    },
    [orderedMemories],
  );

  // Clamp indices when filters change
  useEffect(() => {
    if (spreadIndex > maxSpread) setSpreadIndex(maxSpread);
  }, [spreadIndex, maxSpread]);

  useEffect(() => {
    if (singlePageIndex > maxSinglePage) setSinglePageIndex(maxSinglePage);
  }, [singlePageIndex, maxSinglePage]);

  // Keep refs in sync when switching between Spread & Single modes
  const switchViewMode = (nextMode: ViewMode) => {
    if (nextMode === viewMode) return;
    setFlip(null);
    if (nextMode === 'single') {
      const currentPageNum = spreadIndex === 0 ? (orderedMemories.length > 0 ? 1 : 0) : spreadIndex * 2;
      setSinglePageIndex(Math.min(maxSinglePage, currentPageNum));
    } else {
      setSpreadIndex(Math.min(maxSpread, Math.floor(singlePageIndex / 2)));
    }
    setViewMode(nextMode);
  };

  useEffect(() => {
    return () => {
      if (flipTimerRef.current !== null) {
        window.clearTimeout(flipTimerRef.current);
      }
    };
  }, []);

  const prefersReducedMotion = useCallback(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const goToSpread = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(maxSpread, target));
      const activeFrom = flip ? flip.toSpread : spreadIndex;
      if (clamped === activeFrom) return;

      if (prefersReducedMotion()) {
        setFlip(null);
        setSpreadIndex(clamped);
        return;
      }

      if (flipTimerRef.current !== null) {
        window.clearTimeout(flipTimerRef.current);
      }

      const direction = clamped > activeFrom ? 'forward' : 'backward';
      const duration = flip ? RAPID_TURN_DURATION_MS : TURN_DURATION_MS;
      flipKeyRef.current += 1;
      setFlip({
        direction,
        fromSpread: activeFrom,
        toSpread: clamped,
        duration,
        key: flipKeyRef.current,
      });

      flipTimerRef.current = window.setTimeout(() => {
        setSpreadIndex(clamped);
        setFlip(null);
        flipTimerRef.current = null;
      }, duration);
    },
    [spreadIndex, maxSpread, flip, prefersReducedMotion],
  );

  const goToSinglePage = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(maxSinglePage, target));
      if (clamped === singlePageIndex) return;
      setSingleAnimDir(clamped > singlePageIndex ? 'next' : 'prev');
      setSinglePageIndex(clamped);
    },
    [singlePageIndex, maxSinglePage],
  );

  const jumpToMemoryPage = useCallback(
    (memoryId: string) => {
      const idx = orderedMemories.findIndex((m) => m.memory_id === memoryId);
      if (idx === -1) return;
      const pageNum = idx + 1;
      if (isSpreadMode) {
        goToSpread(Math.floor(pageNum / 2));
      } else {
        goToSinglePage(pageNum);
      }
      setTocOpen(false);
    },
    [orderedMemories, isSpreadMode, goToSpread, goToSinglePage],
  );

  const handleTurnPrev = useCallback(() => {
    setAutoRead(false);
    if (isSpreadMode) goToSpread((flip ? flip.toSpread : spreadIndex) - 1);
    else goToSinglePage(singlePageIndex - 1);
  }, [isSpreadMode, flip, spreadIndex, singlePageIndex, goToSpread, goToSinglePage]);

  const handleTurnNext = useCallback(() => {
    setAutoRead(false);
    if (isSpreadMode) goToSpread((flip ? flip.toSpread : spreadIndex) + 1);
    else goToSinglePage(singlePageIndex + 1);
  }, [isSpreadMode, flip, spreadIndex, singlePageIndex, goToSpread, goToSinglePage]);

  // Hydrate real full text for visible pages (plus gentle prefetch of next page)
  const displayedSpread = flip ? flip.toSpread : spreadIndex;
  const visibleMemoryIds = useMemo(() => {
    const ids: string[] = [];
    if (isSpreadMode) {
      const start = displayedSpread * 2 - 1;
      for (let i = start; i <= start + 3; i++) {
        if (i >= 0 && i < orderedMemories.length) {
          ids.push(orderedMemories[i].memory_id);
        }
      }
    } else {
      const start = singlePageIndex - 1;
      for (let i = start; i <= start + 1; i++) {
        if (i >= 0 && i < orderedMemories.length) {
          ids.push(orderedMemories[i].memory_id);
        }
      }
    }
    return ids;
  }, [isSpreadMode, displayedSpread, singlePageIndex, orderedMemories]);

  useEffect(() => {
    if (!isBookOpen || !token || visibleMemoryIds.length === 0) return;
    let cancelled = false;

    for (const id of visibleMemoryIds) {
      if (fullTextCacheRef.current.has(id) || inFlightRef.current.has(id)) {
        continue;
      }
      const base = memories.find((m) => m.memory_id === id);
      if (base?.content && base.content.trim().length > 180) {
        fullTextCacheRef.current.set(id, base.content.trim());
        continue;
      }
      inFlightRef.current.add(id);
      setLoadingTextIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });

      fetchMemoryDetail(token, id)
        .then((detail) => {
          if (cancelled) return;
          const chunkText = (detail.chunks || [])
            .map((c) => c.content?.trim())
            .filter(Boolean)
            .join('\n\n');
          const resolved = (
            detail.content?.trim() ||
            detail.memory?.content?.trim() ||
            chunkText ||
            detail.memory?.summary?.trim() ||
            base?.summary?.trim() ||
            ''
          ).trim();
          fullTextCacheRef.current.set(id, resolved);
          setFullTextVersion((v) => v + 1);
        })
        .catch((err) => {
          if (cancelled) return;
          onUnauthorized?.(err);
          // Mark as attempted so we don't spam retries on transient failures
          fullTextCacheRef.current.set(id, base?.summary?.trim() || '');
        })
        .finally(() => {
          inFlightRef.current.delete(id);
          if (!cancelled) {
            setLoadingTextIds((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }
        });
    }

    return () => {
      cancelled = true;
    };
  }, [isBookOpen, token, visibleMemoryIds, memories, onUnauthorized]);

  // Auto-read timer (reads latest page from refs)
  const displayedSpreadRef = useRef(0);
  displayedSpreadRef.current = displayedSpread;
  const singlePageRef = useRef(0);
  singlePageRef.current = singlePageIndex;

  useEffect(() => {
    if (!autoRead || orderedMemories.length === 0) return;
    const timer = window.setInterval(() => {
      if (isSpreadMode) {
        const curr = displayedSpreadRef.current;
        if (curr >= maxSpread) {
          setAutoRead(false);
          return;
        }
        goToSpread(curr + 1);
      } else {
        const curr = singlePageRef.current;
        if (curr >= maxSinglePage) {
          setAutoRead(false);
          return;
        }
        setSingleAnimDir('next');
        setSinglePageIndex(curr + 1);
      }
    }, 6500);
    return () => window.clearInterval(timer);
  }, [autoRead, orderedMemories.length, isSpreadMode, maxSpread, maxSinglePage, goToSpread]);

  // Auto-turn on recall search
  useEffect(() => {
    if (!recallPulse || recallPulse.createdAt === lastHandledRecallRef.current) return;
    lastHandledRecallRef.current = recallPulse.createdAt;
    setAutoRead(false);
    if (isSpreadMode) goToSpread(0);
    else goToSinglePage(orderedMemories.length > 0 ? 1 : 0);
  }, [recallPulse, isSpreadMode, orderedMemories.length, goToSpread, goToSinglePage]);

  // Auto-turn on newly saved memory
  useEffect(() => {
    if (!savePulse || savePulse.createdAt === lastHandledSaveRef.current) return;
    lastHandledSaveRef.current = savePulse.createdAt;
    jumpToMemoryPage(savePulse.memoryId);
  }, [savePulse, jumpToMemoryPage]);

  // Auto-turn when selected externally
  useEffect(() => {
    if (!selectedId || selectedId === lastExternalSelectedRef.current) return;
    lastExternalSelectedRef.current = selectedId;
    jumpToMemoryPage(selectedId);
  }, [selectedId, jumpToMemoryPage]);

  const openBookAtMemory = useCallback(
    (memoryId?: string) => {
      setIsFullscreen(true);
      setIsBookOpen(true);
      if (memoryId) {
        const idx = orderedMemories.findIndex((m) => m.memory_id === memoryId);
        if (idx !== -1) {
          const pageNum = idx + 1;
          if (isSpreadMode) setSpreadIndex(Math.floor(pageNum / 2));
          else setSinglePageIndex(pageNum);
          setFlip(null);
          return;
        }
        // Reset filters so the requested memory is guaranteed reachable in the book
        const allIdx = memories.findIndex((m) => m.memory_id === memoryId);
        if (allIdx !== -1) {
          setTypeFilter('all');
          setAgentFilter('all');
          setQueryInput('');
          setFlip(null);
          window.setTimeout(() => jumpToMemoryPage(memoryId), 0);
        }
      }
    },
    [orderedMemories, memories, isSpreadMode, jumpToMemoryPage],
  );

  // Respond to external "Read in book" requests (SearchView, TimelineView, Inspector)
  useEffect(() => {
    if (!bookRequest || bookRequest.nonce === lastHandledBookRequestRef.current) return;
    lastHandledBookRequestRef.current = bookRequest.nonce;
    openBookAtMemory(bookRequest.memoryId);
  }, [bookRequest, openBookAtMemory]);

  // Keyboard navigation (active only while book reader is open)
  useEffect(() => {
    if (!isBookOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (tocOpen) {
          setTocOpen(false);
          return;
        }
        if (filtersOpen) {
          setFiltersOpen(false);
          return;
        }
        if (isFullscreen) {
          setIsFullscreen(false);
          try {
            if (document.fullscreenElement) {
              document.exitFullscreen?.().catch(() => {});
            }
          } catch {
            // Ignore
          }
        }
        closeBook();
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        handleTurnNext();
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        handleTurnPrev();
      } else if (e.key === 'Home') {
        e.preventDefault();
        setAutoRead(false);
        if (isSpreadMode) goToSpread(0);
        else goToSinglePage(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setAutoRead(false);
        if (isSpreadMode) goToSpread(maxSpread);
        else goToSinglePage(maxSinglePage);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isBookOpen,
    closeBook,
    handleTurnNext,
    handleTurnPrev,
    tocOpen,
    filtersOpen,
    isFullscreen,
    isSpreadMode,
    goToSpread,
    goToSinglePage,
    maxSpread,
    maxSinglePage,
  ]);

  // Clean up drag settle timer on unmount
  useEffect(() => {
    return () => {
      if (dragSettleTimerRef.current !== null) {
        window.clearTimeout(dragSettleTimerRef.current);
      }
    };
  }, []);

  // Mouse/pointer drag-to-turn handlers (works on both desktop spread and single page)
  const shouldIgnoreDragStart = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('button, a, input, select, textarea, label'));
  };

  const handleBookPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (flip || dragLeaf?.settling || singleDragX?.settling) return;
    if (shouldIgnoreDragStart(e.target)) return;
    const width = Math.max(260, e.currentTarget.clientWidth);
    const activeFrom = spreadIndex;
    dragSessionRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      width,
      active: false,
      direction: null,
      fromSpread: activeFrom,
      toSpread: activeFrom,
      progress: 0,
      isSingle: !isSpreadMode,
    };
  };

  const handleBookPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || e.pointerId !== sess.pointerId) return;

    const dx = e.clientX - sess.startX;
    const dy = e.clientY - sess.startY;
    const now = performance.now();

    if (!sess.active) {
      if (Math.abs(dx) < 10) return;
      if (Math.abs(dx) <= Math.abs(dy) * 1.15) {
        // User is scrolling vertically; release drag session so text scrolling stays smooth
        dragSessionRef.current = null;
        return;
      }

      if (sess.isSingle) {
        if ((dx < 0 && singlePageIndex >= maxSinglePage) || (dx > 0 && singlePageIndex <= 0)) {
          return;
        }
        sess.active = true;
        sess.direction = dx < 0 ? 'forward' : 'backward';
      } else {
        const direction = dx < 0 ? 'forward' : 'backward';
        if (direction === 'forward' && sess.fromSpread >= maxSpread) return;
        if (direction === 'backward' && sess.fromSpread <= 0) return;
        sess.active = true;
        sess.direction = direction;
        sess.toSpread = direction === 'forward' ? sess.fromSpread + 1 : sess.fromSpread - 1;
      }

      setAutoRead(false);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported
      }
      window.getSelection()?.removeAllRanges();
    }

    if (sess.isSingle) {
      setSingleDragX({ dx, settling: false });
      sess.lastX = e.clientX;
      sess.lastTime = now;
      return;
    }

    if (!sess.direction) return;
    const signed = sess.direction === 'forward' ? -dx : dx;
    const progress = Math.max(0, Math.min(1, signed / Math.max(180, sess.width * 0.42)));
    sess.progress = progress;
    sess.lastX = e.clientX;
    sess.lastTime = now;
    setDragLeaf({
      direction: sess.direction,
      fromSpread: sess.fromSpread,
      toSpread: sess.toSpread,
      progress,
      duration: 0,
      settling: false,
    });
  };

  const handleBookPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || e.pointerId !== sess.pointerId) return;
    dragSessionRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (!sess.active || !sess.direction) return;

    const now = performance.now();
    const dt = Math.max(1, now - sess.lastTime);
    const vx = (e.clientX - sess.lastX) / dt;
    const dx = e.clientX - sess.startX;

    const forward = sess.direction === 'forward';
    const flickOn = forward ? vx < -0.45 : vx > 0.45;
    const flickBack = forward ? vx > 0.45 : vx < -0.45;

    if (sess.isSingle) {
      const draggedEnough = forward ? dx < -60 : dx > 60;
      const commit = !flickBack && (draggedEnough || flickOn);
      if (commit) {
        setSingleDragX(null);
        goToSinglePage(forward ? singlePageIndex + 1 : singlePageIndex - 1);
      } else {
        setSingleDragX({ dx: 0, settling: true });
        if (dragSettleTimerRef.current !== null) window.clearTimeout(dragSettleTimerRef.current);
        dragSettleTimerRef.current = window.setTimeout(() => {
          setSingleDragX(null);
          dragSettleTimerRef.current = null;
        }, 260);
      }
      return;
    }

    const commit = !flickBack && (sess.progress >= 0.22 || flickOn);
    const targetProgress = commit ? 1 : 0;
    const targetSpread = sess.toSpread;
    const duration = Math.round(Math.max(160, 420 * Math.abs(targetProgress - sess.progress)));

    setDragLeaf({
      direction: sess.direction,
      fromSpread: sess.fromSpread,
      toSpread: targetSpread,
      progress: targetProgress,
      duration,
      settling: true,
    });

    if (dragSettleTimerRef.current !== null) window.clearTimeout(dragSettleTimerRef.current);
    dragSettleTimerRef.current = window.setTimeout(() => {
      if (commit) {
        setSpreadIndex(targetSpread);
      }
      setDragLeaf(null);
      dragSettleTimerRef.current = null;
    }, duration);
  };

  // Mouse scroll-wheel page turning (respects internal vertical page scrolling)
  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (tocOpen || filtersOpen || flip || dragLeaf) return;
    const now = performance.now();
    if (now < wheelCooldownRef.current) return;

    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);
    const isHorizontal = absX > absY && absX > 18;
    const isVertical = absY > 24 && absY >= absX;
    if (!isHorizontal && !isVertical) return;

    // If scrolling vertically inside a page body that still has room to scroll, let it scroll naturally
    if (isVertical && e.target instanceof Element) {
      const scrollable = e.target.closest('.book-scroll-mask') as HTMLElement | null;
      if (scrollable && scrollable.scrollHeight > scrollable.clientHeight + 4) {
        const atTop = scrollable.scrollTop <= 1;
        const atBottom =
          scrollable.scrollTop + scrollable.clientHeight >= scrollable.scrollHeight - 2;
        if ((e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom)) {
          return;
        }
      }
    }

    const delta = isHorizontal ? e.deltaX : e.deltaY;
    if (delta > 0 && canNext) {
      wheelCooldownRef.current = now + 420;
      handleTurnNext();
    } else if (delta < 0 && canPrev) {
      wheelCooldownRef.current = now + 420;
      handleTurnPrev();
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = queryInput.trim();
    if (q) onRunSearch(q);
    else onClearSearch();
  };

  // Current visible memory id for silk ribbon bookmark toggle
  const primaryVisibleMemory = useMemo<MemoryRecord | null>(() => {
    if (isSpreadMode) {
      const idx = displayedSpread === 0 ? 0 : displayedSpread * 2 - 1;
      return orderedMemories[idx] || null;
    }
    return singlePageIndex > 0 ? orderedMemories[singlePageIndex - 1] || null : null;
  }, [isSpreadMode, displayedSpread, singlePageIndex, orderedMemories]);

  const isCurrentBookmarked =
    Boolean(primaryVisibleMemory) && bookmarkedId === primaryVisibleMemory?.memory_id;

  const bookmarkedPageInfo = useMemo(() => {
    if (!bookmarkedId) return null;
    const idx = orderedMemories.findIndex((m) => m.memory_id === bookmarkedId);
    if (idx === -1) return null;
    return { memory: orderedMemories[idx], pageNumber: idx + 1 };
  }, [bookmarkedId, orderedMemories]);

  const handleToggleBookmark = (targetId?: string) => {
    const id = targetId || primaryVisibleMemory?.memory_id;
    if (!id) return;
    if (bookmarkedId === id) {
      setBookmarkedId(null);
      saveBookmark(null);
    } else {
      setBookmarkedId(id);
      saveBookmark(id);
    }
  };

  // Dynamic paper edge stack thickness proportional to progress
  const progressRatio = isSpreadMode
    ? maxSpread > 0
      ? displayedSpread / maxSpread
      : 0
    : maxSinglePage > 0
      ? singlePageIndex / maxSinglePage
      : 0;
  const leftStackPx = Math.round(5 + progressRatio * 14);
  const rightStackPx = Math.round(5 + (1 - progressRatio) * 14);

  const canPrev = isSpreadMode ? displayedSpread > 0 : singlePageIndex > 0;
  const canNext = isSpreadMode ? displayedSpread < maxSpread : singlePageIndex < maxSinglePage;

  // Filtered Table of Contents
  const tocItems = useMemo(() => {
    const q = tocQuery.trim().toLowerCase();
    return orderedMemories
      .map((m, idx) => ({ memory: m, pageNumber: idx + 1 }))
      .filter(({ memory }) => {
        if (!q) return true;
        return (
          getDisplayTitle(memory).toLowerCase().includes(q) ||
          getMemoryAgentName(memory).toLowerCase().includes(q) ||
          (memory.summary || '').toLowerCase().includes(q) ||
          (memory.tags || []).some((t) => t.toLowerCase().includes(q))
        );
      });
  }, [orderedMemories, tocQuery]);

  // Render a single page face
  const renderPageSlot = (slot: BookPageSlot, side: 'left' | 'right' | 'single') => {
    if (slot.kind === 'cover') {
      return (
        <div className="book-paper-grain relative flex h-full flex-col p-5 sm:p-7">
          {/* Engraved double-rule frontispiece border */}
          <div className="flex h-full flex-col justify-between rounded-sm border border-[var(--book-rule-strong)] px-6 py-7 sm:px-8 sm:py-8">
            <div className="flex flex-col items-center text-center">
              <span
                className="text-sm tracking-[0.35em] text-[var(--book-accent)]"
                aria-hidden="true"
              >
                ✦
              </span>
              <p className="mt-3 text-[11px] font-medium uppercase tracking-[0.24em] text-[var(--book-ink-muted)]">
                Archive Edition
              </p>
              <h2 className="font-book mt-3 text-3xl font-semibold tracking-tight text-[var(--book-ink)] sm:text-[2.35rem]">
                Memory Atlas
              </h2>
              <div className="my-4 h-px w-16 bg-[var(--book-rule-strong)]" />
              <p className="font-book max-w-xs text-[13.5px] italic leading-relaxed text-[var(--book-ink-soft)]">
                Notes, documents, and collected facts bound together to read one page at a time.
              </p>
            </div>

            {/* Quiet volume index */}
            <div className="my-4">
              <div className="mb-3 flex items-baseline justify-center gap-2 text-xs text-[var(--book-ink-muted)]">
                <span className="font-mono font-medium tabular-nums text-[var(--book-ink)]">
                  {orderedMemories.length}
                </span>
                <span>pages</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-medium tabular-nums text-[var(--book-ink)]">
                  {agentOptions.filter((a) => a.count > 0).length}
                </span>
                <span>contributors</span>
              </div>

              <div className="divide-y divide-[var(--book-rule)] border-y border-[var(--book-rule)]">
                {(['all', 'document', 'file', 'fact'] as TypeFilter[]).map((key) => {
                  const label =
                    key === 'all'
                      ? 'Complete volume'
                      : key === 'document'
                        ? 'Documents & notes'
                        : key === 'file'
                          ? 'Uploaded files'
                          : 'Saved facts';
                  const count =
                    key === 'all'
                      ? memories.length
                      : key === 'document'
                        ? typeCounts.docs
                        : key === 'file'
                          ? typeCounts.files
                          : typeCounts.facts;
                  const active = typeFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setTypeFilter(key);
                        if (isSpreadMode) goToSpread(0);
                        else goToSinglePage(count > 0 ? 1 : 0);
                      }}
                      className={`flex w-full items-center justify-between py-2 text-left text-xs transition-colors ${
                        active
                          ? 'font-semibold text-[var(--book-accent)]'
                          : 'text-[var(--book-ink-soft)] hover:text-[var(--book-ink)]'
                      }`}
                    >
                      <span className="font-book">{label}</span>
                      <span className="font-mono tabular-nums text-[var(--book-ink-muted)]">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bottom frontispiece links */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs">
              <div className="flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => setTocOpen(true)}
                  className="inline-flex items-center gap-1.5 font-medium text-[var(--book-ink)] underline-offset-4 hover:underline"
                >
                  <List className="h-3.5 w-3.5" aria-hidden="true" />
                  Contents
                </button>
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="inline-flex items-center gap-1 text-[var(--book-ink-muted)] underline-offset-4 hover:text-[var(--book-ink)] hover:underline"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  Upload
                </button>
              </div>

              {bookmarkedPageInfo ? (
                <button
                  type="button"
                  onClick={() => jumpToMemoryPage(bookmarkedPageInfo.memory.memory_id)}
                  className="inline-flex items-center gap-1 font-medium text-[var(--book-accent)] underline-offset-4 hover:underline"
                >
                  <Bookmark className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Resume p.{bookmarkedPageInfo.pageNumber}
                </button>
              ) : orderedMemories.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (isSpreadMode) goToSpread(1);
                    else goToSinglePage(1);
                  }}
                  className="inline-flex items-center gap-1 font-medium text-[var(--book-accent)] underline-offset-4 hover:underline"
                >
                  Start reading
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      );
    }

    if (slot.kind === 'end') {
      return (
        <div className="book-paper-grain flex h-full flex-col items-center justify-center px-10 py-12 text-center">
          <span
            className="text-base text-[var(--book-accent)]"
            aria-hidden="true"
          >
            ✦
          </span>
          <p className="font-book mt-4 text-2xl font-medium text-[var(--book-ink)]">
            Finis
          </p>
          <p className="font-book mt-2 max-w-xs text-xs italic leading-relaxed text-[var(--book-ink-muted)]">
            You have reached the closing page of this collection.
          </p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (isSpreadMode) goToSpread(0);
                else goToSinglePage(0);
              }}
              className="rounded-lg border border-[var(--book-rule-strong)] px-4 py-2 text-xs font-medium text-[var(--book-ink)] transition hover:bg-black/5 dark:hover:bg-white/5"
            >
              Return to front
            </button>
            <button
              type="button"
              onClick={onOpenAdd}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
            >
              Write a page
            </button>
          </div>
        </div>
      );
    }

    const { memory, pageNumber } = slot;
    const tier = getTierMeta(memory.tier);
    const agentName = getMemoryAgentName(memory);
    const isSelected = selectedId === memory.memory_id;
    const isBookmarked = bookmarkedId === memory.memory_id;
    const matchInfo = recalledMap.get(memory.memory_id);

    // Depend on fullTextVersion so hydrated text renders immediately
    void fullTextVersion;
    const cachedFull = fullTextCacheRef.current.get(memory.memory_id);
    const isHydrating = loadingTextIds.has(memory.memory_id);
    const bodyText =
      (activeSearch && matchInfo?.snippet) ||
      cachedFull ||
      memory.content ||
      memory.summary ||
      'No readable text is stored for this entry yet. Open details to inspect the file or metadata.';
    const paragraphs = cleanParagraphs(bodyText);
    const readTime = estimateReadTime(bodyText);
    const displayDate = formatShortDate(
      memory.updated_at || memory.created_at,
      memory.updated_at_eat || memory.created_at_eat,
    );

    const alignClass =
      side === 'left'
        ? 'pl-7 pr-8 sm:pl-10 sm:pr-11'
        : side === 'right'
          ? 'pl-8 pr-7 sm:pl-11 sm:pr-10'
          : 'px-6 sm:px-10';

    return (
      <article
        className={`book-paper-grain relative flex h-full flex-col justify-between py-6 sm:py-7 ${alignClass} ${
          isSelected ? 'ring-1 ring-inset ring-blue-500/40 dark:ring-blue-400/40' : ''
        }`}
      >
        {/* Tiny folded bookmark mark on bookmarked pages */}
        {isBookmarked && (
          <div
            className="absolute right-6 top-0 h-5 w-3"
            style={{
              background: 'var(--book-ribbon)',
              clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%)',
            }}
            aria-label="Bookmarked page"
          />
        )}

        {/* Running page header */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--book-rule)] pb-2.5 text-[11px] text-[var(--book-ink-muted)]">
          <span className="truncate font-book italic">
            {tier.label}
            {matchInfo ? ` · Match ${formatScore(matchInfo.score)}` : ''}
          </span>
          <span className="shrink-0 font-mono text-[10.5px] tabular-nums">
            {displayDate}
          </span>
        </header>

        {/* Chapter heading & byline */}
        <div className="shrink-0 pt-5 pb-3">
          <h3 className="font-book text-[1.32rem] font-semibold leading-[1.28] tracking-tight text-[var(--book-ink)] sm:text-[1.52rem]">
            {getDisplayTitle(memory)}
          </h3>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--book-ink-muted)]">
            <span>{formatTypeLabel(memory.type)}</span>
            <span aria-hidden="true">·</span>
            <span>{agentName}</span>
            <span aria-hidden="true">·</span>
            <span>{formatVisibilityLabel(memory.visibility)}</span>
          </p>
        </div>

        {/* Full readable body text */}
        <div className="book-scroll-mask font-book min-h-0 flex-1 overflow-y-auto py-2 pr-2 text-[14.5px] leading-[1.82] text-[var(--book-ink-soft)] sm:text-[15.2px]">
          {(paragraphs.length > 0 ? paragraphs : [bodyText]).map((para, idx) => (
            <p
              key={idx}
              className={`${idx > 0 ? 'mt-4' : ''} ${
                idx === 0 && para.length > 48
                  ? 'first-letter:float-left first-letter:mr-2.5 first-letter:mt-1 first-letter:text-[2.6rem] first-letter:font-semibold first-letter:leading-[0.88] first-letter:text-[var(--book-ink)]'
                  : ''
              } whitespace-pre-wrap break-words`}
            >
              {para}
            </p>
          ))}
          {isHydrating && !cachedFull && (
            <p className="mt-3 inline-flex items-center gap-1.5 font-sans text-[11px] text-[var(--book-ink-muted)]">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              Loading full text…
            </p>
          )}
        </div>

        {/* Footer folio */}
        <footer className="mt-2 flex shrink-0 items-center justify-between gap-3 border-t border-[var(--book-rule)] pt-3 text-[11px]">
          <div className="flex min-w-0 items-center gap-2 text-[var(--book-ink-muted)]">
            <span className="font-mono shrink-0 font-medium tabular-nums text-[var(--book-ink)]">
              {pageNumber}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">{readTime}</span>
            {memory.tags && memory.tags.length > 0 && (
              <>
                <span className="hidden sm:inline" aria-hidden="true">
                  ·
                </span>
                <span className="hidden truncate sm:inline">
                  {memory.tags.slice(0, 2).join(', ')}
                </span>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => handleToggleBookmark(memory.memory_id)}
              title={isBookmarked ? 'Remove bookmark' : 'Bookmark this page'}
              aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark this page'}
              className={`inline-flex items-center transition ${
                isBookmarked
                  ? 'text-[var(--book-accent)]'
                  : 'text-[var(--book-ink-muted)] hover:text-[var(--book-ink)]'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                closeBook();
                onSelectMemory(memory);
              }}
              title="Edit, download, or delete this memory"
              className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-[var(--book-ink-muted)] underline-offset-4 transition hover:text-[var(--book-accent)] hover:underline"
            >
              Manage
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </footer>
      </article>
    );
  };

  // Compute desktop spread faces
  const activeSpread = flip ? flip.fromSpread : spreadIndex;
  const [currLeft, currRight] = getSpreadSlots(activeSpread);
  const [targetLeft, targetRight] = flip
    ? getSpreadSlots(flip.toSpread)
    : [currLeft, currRight];

  const baseLeftSlot =
    flip && flip.direction === 'backward' ? targetLeft : currLeft;
  const baseRightSlot =
    flip && flip.direction === 'forward' ? targetRight : currRight;

  const singleSlot: BookPageSlot =
    singlePageIndex === 0
      ? { kind: 'cover' }
      : orderedMemories[singlePageIndex - 1]
        ? {
            kind: 'memory',
            memory: orderedMemories[singlePageIndex - 1],
            pageNumber: singlePageIndex,
          }
        : { kind: 'end' };

  const currentRangeLabel = isSpreadMode
    ? (() => {
        const leftNum = displayedSpread * 2;
        const rightNum = displayedSpread * 2 + 1;
        if (leftNum === 0) {
          return totalMemoryPages === 0
            ? 'Contents'
            : `Cover & 1 of ${totalMemoryPages}`;
        }
        const shownEnd = Math.min(totalMemoryPages, rightNum);
        return leftNum === shownEnd
          ? `Page ${leftNum} of ${totalMemoryPages}`
          : `Pages ${leftNum}–${shownEnd} of ${totalMemoryPages}`;
      })()
    : singlePageIndex === 0
      ? `Cover · ${totalMemoryPages} pages`
      : `Page ${singlePageIndex} of ${totalMemoryPages}`;

  // Compute desktop spread faces (supports both button flip and live mouse drag leaf)
  const activeTransition = flip
    ? {
        direction: flip.direction,
        fromSpread: flip.fromSpread,
        toSpread: flip.toSpread,
        isDrag: false,
        key: `flip-${flip.key}`,
        progress: 0,
        duration: flip.duration,
        settling: false,
      }
    : dragLeaf
      ? {
          direction: dragLeaf.direction,
          fromSpread: dragLeaf.fromSpread,
          toSpread: dragLeaf.toSpread,
          isDrag: true,
          key: 'drag-leaf',
          progress: dragLeaf.progress,
          duration: dragLeaf.duration,
          settling: dragLeaf.settling,
        }
      : null;

  const activeSpreadForFaces = activeTransition ? activeTransition.fromSpread : spreadIndex;
  const [currLeftFace, currRightFace] = getSpreadSlots(activeSpreadForFaces);
  const [targetLeftFace, targetRightFace] = activeTransition
    ? getSpreadSlots(activeTransition.toSpread)
    : [currLeftFace, currRightFace];

  const renderBaseLeft =
    activeTransition && activeTransition.direction === 'backward'
      ? targetLeftFace
      : currLeftFace;
  const renderBaseRight =
    activeTransition && activeTransition.direction === 'forward'
      ? targetRightFace
      : currRightFace;

  if (!isBookOpen) {
    const displayedMemories = orderedMemories.slice(0, visibleCount);
    const remainingCount = Math.max(0, orderedMemories.length - displayedMemories.length);
    const hasAnyFilter = Boolean(queryInput.trim() || activeSearch || activeFilterCount > 0);
    const typeTabs: Array<{ id: TypeFilter; label: string; count: number }> = [
      { id: 'all', label: 'All', count: memories.length },
      { id: 'document', label: 'Documents', count: typeCounts.docs },
      { id: 'file', label: 'Files', count: typeCounts.files },
      { id: 'fact', label: 'Facts', count: typeCounts.facts },
    ];

    return (
      <div className="flex h-full w-full flex-col overflow-hidden">
        {/* Clean workspace toolbar */}
        <div className="shrink-0 border-b border-slate-900/[0.08] px-4 py-4 dark:border-white/[0.08] sm:px-6">
          <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-3">
            {/* Row 1: Search + primary Read in book CTA + Upload/Add */}
            <div className="flex flex-wrap items-center gap-2.5">
              <form
                onSubmit={handleSearchSubmit}
                className="relative flex min-w-[200px] flex-1 items-center sm:max-w-md"
              >
                <Search
                  className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={queryInput}
                  onChange={(e) => {
                    setQueryInput(e.target.value);
                    if (!e.target.value.trim() && activeSearch) {
                      onClearSearch();
                    }
                  }}
                  placeholder="Filter memories or press Enter to search…"
                  aria-label="Filter or search memories"
                  className="glass-input h-10 w-full rounded-xl pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                />
                {(queryInput || activeSearch) && (
                  <button
                    type="button"
                    onClick={() => {
                      setQueryInput('');
                      onClearSearch();
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 rounded-lg p-1 text-slate-400 transition-colors hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </form>

              <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Display layout"
                  className="inline-flex items-center rounded-xl border border-slate-900/[0.09] bg-slate-900/[0.03] p-0.5 dark:border-white/[0.09] dark:bg-white/[0.04]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setDisplayMode('grid');
                      saveDisplayMode('grid');
                    }}
                    aria-pressed={displayMode === 'grid'}
                    aria-label="Grid view"
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors ${
                      displayMode === 'grid'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-white/15 dark:text-white'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDisplayMode('list');
                      saveDisplayMode('list');
                    }}
                    aria-pressed={displayMode === 'list'}
                    aria-label="List view"
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors ${
                      displayMode === 'list'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-white/15 dark:text-white'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                    }`}
                  >
                    <LayoutList className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => openBookAtMemory(selectedId || undefined)}
                  disabled={orderedMemories.length === 0}
                  className="btn-primary-glow inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-xl px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  Read in book
                </button>
              </div>
            </div>

            {/* Row 2: Segmented type tabs + contributor + sort */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div
                role="tablist"
                aria-label="Memory type"
                className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-900/[0.08] bg-slate-900/[0.03] p-1 dark:border-white/[0.08] dark:bg-white/[0.035]"
              >
                {typeTabs.map((tab) => {
                  const active = typeFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTypeFilter(tab.id)}
                      className={`inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-white/15 dark:text-white'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-400">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {agentOptions.length > 0 && (
                  <select
                    aria-label="Filter by contributor"
                    value={agentFilter}
                    onChange={(e) => setAgentFilter(e.target.value)}
                    className="glass-input h-9 rounded-xl px-3 text-xs text-slate-800 dark:text-slate-200"
                  >
                    <option value="all">All contributors</option>
                    {agentOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.count})
                      </option>
                    ))}
                  </select>
                )}

                <select
                  aria-label="Sort memories"
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as SortMode)}
                  className="glass-input h-9 rounded-xl px-3 text-xs text-slate-800 dark:text-slate-200"
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="popular">Most viewed</option>
                  <option value="title">Title A–Z</option>
                </select>

                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="glass-btn inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Upload</span>
                </button>

                <button
                  type="button"
                  onClick={onOpenAdd}
                  className="glass-btn inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-medium text-slate-800 dark:text-slate-100"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            {/* Row 3: Agent categories */}
            {agentOptions.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                <span className="shrink-0 text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  By agent
                </span>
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
                  All memories
                  <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    {memories.length}
                  </span>
                </button>
                {agentOptions.map((option) => {
                  const active = agentFilter === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setAgentFilter(active ? 'all' : option.id)}
                      className={`inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? 'border-blue-600/45 bg-blue-500/10 text-blue-800 dark:border-blue-400/50 dark:bg-blue-400/10 dark:text-blue-200'
                          : 'border-slate-900/[0.09] text-slate-700 hover:border-slate-900/20 dark:border-white/[0.09] dark:text-slate-200 dark:hover:border-white/20'
                      }`}
                    >
                      {option.label}
                      <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {option.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Scrollable memories workspace */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6">
          <div className="mx-auto w-full max-w-[1380px]">
            {/* Unboxed quiet summary line */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  Showing{' '}
                  <strong className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {displayedMemories.length}
                  </strong>{' '}
                  of{' '}
                  <strong className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                    {orderedMemories.length}
                  </strong>{' '}
                  {orderedMemories.length === 1 ? 'memory' : 'memories'}
                </span>
                {activeSearch && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-blue-700 dark:text-blue-300">
                      {isSearching ? 'Searching…' : `Matching “${activeSearch.query}”`}
                    </span>
                  </>
                )}
                {typeCounts.stale > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
                      {typeCounts.stale} stale
                    </span>
                  </>
                )}
              </div>

              {hasAnyFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setTypeFilter('all');
                    setAgentFilter('all');
                    setSortMode('newest');
                    setQueryInput('');
                    onClearSearch();
                  }}
                  className="font-medium text-blue-700 underline-offset-4 hover:underline dark:text-blue-300"
                >
                  Clear filters
                </button>
              )}
            </div>

            {isLoading && memories.length === 0 ? (
              <div
                className={
                  displayMode === 'grid'
                    ? 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3'
                    : 'divide-y divide-slate-900/[0.07] rounded-xl border border-slate-900/[0.08] bg-[var(--glass-card-bg)] dark:divide-white/[0.07] dark:border-white/[0.08]'
                }
              >
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className={
                      displayMode === 'grid'
                        ? 'h-44 animate-pulse rounded-xl border border-slate-900/[0.06] bg-[var(--glass-card-bg)] dark:border-white/[0.07]'
                        : 'h-16 animate-pulse'
                    }
                  />
                ))}
              </div>
            ) : orderedMemories.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-900/15 px-6 py-16 text-center dark:border-white/15">
                <BookOpen className="h-8 w-8 text-slate-400" aria-hidden="true" />
                <h3 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
                  {memories.length === 0 ? 'No memories yet' : 'No matching memories'}
                </h3>
                <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {memories.length === 0
                    ? 'Add a note or upload a document to start building your knowledge base.'
                    : 'Try adjusting your search query, contributor, or type filter.'}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  {hasAnyFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setTypeFilter('all');
                        setAgentFilter('all');
                        setSortMode('newest');
                        setQueryInput('');
                        onClearSearch();
                      }}
                      className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      Clear filters
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenAdd}
                    className="btn-primary-glow rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    Add memory
                  </button>
                </div>
              </div>
            ) : displayMode === 'grid' ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {displayedMemories.map((memory) => {
                  const tier = getTierMeta(memory.tier);
                  const isSelected = selectedId === memory.memory_id;
                  const matchInfo = recalledMap.get(memory.memory_id);
                  const excerpt = (
                    (activeSearch && matchInfo?.snippet) ||
                    memory.summary ||
                    memory.content ||
                    ''
                  )
                    .replace(/\s+/g, ' ')
                    .trim();
                  const agentName = getMemoryAgentName(memory);
                  const dateLabel = formatShortDate(
                    memory.updated_at || memory.created_at,
                    memory.updated_at_eat || memory.created_at_eat,
                  );
                  const isBookmarked = bookmarkedId === memory.memory_id;

                  return (
                    <article
                      key={memory.memory_id}
                      className={`group flex h-full flex-col rounded-xl border p-5 transition-colors duration-150 ${
                        isSelected
                          ? 'border-blue-600/60 bg-blue-50/40 dark:border-blue-400/60 dark:bg-blue-400/[0.08]'
                          : 'border-slate-900/[0.09] bg-[var(--glass-card-bg)] hover:border-slate-900/20 dark:border-white/[0.09] dark:hover:border-white/20'
                      }`}
                    >
                      {/* Quiet unboxed metadata kicker */}
                      <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-500 dark:text-slate-400">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className={`font-medium ${tier.textClass}`}>{tier.label}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatTypeLabel(memory.type)}</span>
                          {matchInfo && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-blue-700 dark:text-blue-300">
                                {formatScore(matchInfo.score)} match
                              </span>
                            </>
                          )}
                          {memory.stale && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                                <AlertCircle className="h-3 w-3" aria-hidden="true" />
                                Stale
                              </span>
                            </>
                          )}
                        </div>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums">
                          {dateLabel}
                        </span>
                      </div>

                      {/* Title (keyboard-accessible button) */}
                      <h3 className="mt-2.5 text-[15px] font-semibold leading-snug text-slate-900 dark:text-slate-100">
                        <button
                          type="button"
                          onClick={() => onSelectMemory(memory)}
                          className="line-clamp-2 w-full text-left transition-colors hover:text-blue-700 focus-visible:outline-none focus-visible:underline dark:hover:text-blue-300"
                        >
                          {getDisplayTitle(memory)}
                        </button>
                      </h3>

                      {/* Clean excerpt */}
                      <p className="mt-2 line-clamp-3 flex-1 text-[13px] leading-relaxed text-slate-600 dark:text-slate-400">
                        {excerpt || 'No preview text available. Open details to inspect this entry.'}
                      </p>

                      {/* Hairline footer with contributor + Read in book */}
                      <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-900/[0.07] pt-3 text-xs dark:border-white/[0.08]">
                        <div className="flex min-w-0 items-center gap-1.5 text-slate-500 dark:text-slate-400">
                          {isBookmarked && (
                            <Bookmark
                              className="h-3 w-3 shrink-0 fill-current text-blue-600 dark:text-blue-400"
                              aria-label="Bookmarked"
                            />
                          )}
                          <span className="truncate">{agentName}</span>
                          {memory.tags && memory.tags.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate text-[11.5px]">
                                {memory.tags.slice(0, 2).join(', ')}
                              </span>
                            </>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => openBookAtMemory(memory.memory_id)}
                          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-400/15"
                        >
                          <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          Read in book
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              /* High-density scannable List view */
              <div className="overflow-hidden rounded-xl border border-slate-900/[0.09] bg-[var(--glass-card-bg)] dark:border-white/[0.09]">
                <div className="hidden grid-cols-[minmax(0,2fr)_120px_140px_110px_124px] items-center gap-4 border-b border-slate-900/[0.08] px-4 py-2.5 text-[11.5px] font-medium text-slate-500 dark:border-white/[0.08] dark:text-slate-400 md:grid">
                  <span>Title</span>
                  <span>Type</span>
                  <span>Contributor</span>
                  <span className="text-right">Updated</span>
                  <span className="text-right">Action</span>
                </div>
                <div className="divide-y divide-slate-900/[0.07] dark:divide-white/[0.07]">
                  {displayedMemories.map((memory) => {
                    const tier = getTierMeta(memory.tier);
                    const isSelected = selectedId === memory.memory_id;
                    const matchInfo = recalledMap.get(memory.memory_id);
                    const excerpt = (
                      (activeSearch && matchInfo?.snippet) ||
                      memory.summary ||
                      memory.content ||
                      ''
                    )
                      .replace(/\s+/g, ' ')
                      .trim();
                    const agentName = getMemoryAgentName(memory);
                    const dateLabel = formatShortDate(
                      memory.updated_at || memory.created_at,
                      memory.updated_at_eat || memory.created_at_eat,
                    );

                    return (
                      <div
                        key={memory.memory_id}
                        className={`flex flex-col gap-2 px-4 py-3 transition-colors md:grid md:grid-cols-[minmax(0,2fr)_120px_140px_110px_124px] md:items-center md:gap-4 ${
                          isSelected
                            ? 'bg-blue-50/60 dark:bg-blue-400/[0.1]'
                            : 'hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onSelectMemory(memory)}
                            className="flex w-full items-center gap-2 truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-700 focus-visible:outline-none focus-visible:underline dark:text-slate-100 dark:hover:text-blue-300"
                          >
                            <span className="truncate">{getDisplayTitle(memory)}</span>
                            {memory.stale && (
                              <span className="shrink-0 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                Stale
                              </span>
                            )}
                          </button>
                          {excerpt && (
                            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                              {excerpt}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 md:block">
                          <span className={`font-medium ${tier.textClass}`}>{tier.label}</span>
                          <span className="md:hidden" aria-hidden="true">·</span>
                          <span className="md:block md:text-[11px] md:text-slate-500">
                            {formatTypeLabel(memory.type)}
                          </span>
                        </div>

                        <div className="truncate text-xs text-slate-600 dark:text-slate-400">
                          {agentName}
                        </div>

                        <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 md:text-right">
                          {dateLabel}
                        </div>

                        <div className="flex md:justify-end">
                          <button
                            type="button"
                            onClick={() => openBookAtMemory(memory.memory_id)}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-300 dark:hover:bg-blue-400/15"
                          >
                            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                            Read in book
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Progressive load more button */}
            {remainingCount > 0 && (
              <div className="mt-6 flex justify-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + BROWSER_PAGE_SIZE)}
                  className="glass-btn inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-100"
                >
                  Show more ({remainingCount} remaining)
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={bookRootRef}
      className="book-desk fixed inset-0 z-50 flex h-[100dvh] w-[100vw] flex-col overflow-hidden bg-[var(--app-bg)]"
    >
      {/* Slim minimalist reading toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2.5 border-b border-slate-900/[0.07] px-4 py-2.5 dark:border-white/[0.07] sm:px-6">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <button
            type="button"
            onClick={closeBook}
            className="glass-btn inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-xs font-medium text-slate-800 dark:text-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to memories</span>
          </button>

          <form
            onSubmit={handleSearchSubmit}
            className="relative flex min-w-0 flex-1 items-center sm:max-w-xs"
          >
            <Search
              className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="Search book…"
            aria-label="Search memories in book"
            className="glass-input h-8 w-full rounded-xl pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
          />
          {(queryInput || activeSearch) && (
            <button
              type="button"
              onClick={() => {
                setQueryInput('');
                onClearSearch();
              }}
              aria-label="Clear search"
              className="absolute right-2 rounded-lg p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          </form>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Collapsible Filters popover */}
          <div className="relative" ref={filterWrapRef}>
            <button
              type="button"
              onClick={() => setFiltersOpen((prev) => !prev)}
              aria-expanded={filtersOpen}
              className={`glass-btn inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-medium ${
                activeFilterCount > 0
                  ? 'text-blue-700 dark:text-blue-300'
                  : 'text-slate-700 dark:text-slate-200'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Filter</span>
              {activeFilterCount > 0 && (
                <span className="font-mono text-[10px] font-semibold">
                  ({activeFilterCount})
                </span>
              )}
            </button>

            {filtersOpen && (
              <div className="glass-modal animate-fade-rise absolute right-0 top-10 z-50 w-64 space-y-3 rounded-2xl p-4">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Chapter
                  </span>
                  <select
                    value={typeFilter}
                    onChange={(e) => {
                      setTypeFilter(e.target.value as TypeFilter);
                      if (isSpreadMode) goToSpread(0);
                      else goToSinglePage(0);
                    }}
                    className="glass-input h-8 w-full rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All types</option>
                    <option value="document">Documents</option>
                    <option value="file">Files</option>
                    <option value="fact">Facts</option>
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Contributor
                  </span>
                  <select
                    value={agentFilter}
                    onChange={(e) => {
                      setAgentFilter(e.target.value);
                      if (isSpreadMode) goToSpread(0);
                      else goToSinglePage(0);
                    }}
                    className="glass-input h-8 w-full rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">All agents</option>
                    {agentOptions.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label} ({a.count})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Order
                  </span>
                  <select
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    className="glass-input h-8 w-full rounded-lg px-2.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="popular">Most read</option>
                    <option value="title">Title A–Z</option>
                  </select>
                </label>

                <div className="flex items-center justify-between border-t border-slate-900/[0.08] pt-2.5 dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenUpload();
                      setFiltersOpen(false);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    Upload file
                  </button>
                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setTypeFilter('all');
                        setAgentFilter('all');
                        setSortMode('newest');
                      }}
                      className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setTocOpen(true)}
            className="glass-btn inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Contents</span>
          </button>

          {isLargeScreen && (
            <button
              type="button"
              onClick={() => switchViewMode(viewMode === 'spread' ? 'single' : 'spread')}
              title={viewMode === 'spread' ? 'Single page focus' : 'Two-page spread'}
              aria-label={viewMode === 'spread' ? 'Switch to single page view' : 'Switch to two-page spread view'}
              className="glass-btn inline-flex h-8 w-8 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
            >
              {viewMode === 'spread' ? (
                <FileText className="h-3.5 w-3.5" />
              ) : (
                <Columns2 className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit full screen (Esc)' : 'Open book full screen'}
            aria-label={isFullscreen ? 'Exit full screen' : 'Open book full screen'}
            className="glass-btn inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden md:inline">
              {isFullscreen ? 'Exit' : 'Full screen'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenAdd}
            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-xl bg-slate-900 px-3 text-xs font-medium text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Add</span>
          </button>
        </div>
      </div>

      {/* Active search strip */}
      {activeSearch && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-blue-500/20 bg-blue-500/[0.06] px-4 py-1.5 text-xs text-blue-900 dark:bg-blue-400/10 dark:text-blue-200 sm:px-6">
          <span className="truncate">
            {isSearching
              ? 'Finding matching pages…'
              : `${orderedMemories.length} matching page${orderedMemories.length === 1 ? '' : 's'} for “${activeSearch.query}”`}
          </span>
          <button
            type="button"
            onClick={() => {
              setQueryInput('');
              onClearSearch();
            }}
            className="shrink-0 font-medium underline hover:opacity-80"
          >
            Full book
          </button>
        </div>
      )}

      {/* Main Book Stage (supports mouse scroll-wheel & click-drag page turning) */}
      <div
        onWheel={handleStageWheel}
        className={`book-stage relative flex min-h-0 flex-1 items-center justify-center overflow-hidden ${
          isFullscreen ? 'px-2.5 py-2 sm:px-5 sm:py-3' : 'px-3 py-3 sm:px-6 sm:py-4'
        }`}
      >
        {isLoading && memories.length === 0 ? (
          <div className="book-shell flex h-full max-h-[600px] w-full max-w-4xl items-center justify-center rounded-2xl p-3">
            <div className="book-page-single flex h-full w-full flex-col items-center justify-center rounded-xl text-center">
              <BookOpen className="h-8 w-8 animate-pulse text-[var(--book-ink-muted)]" />
              <p className="font-book mt-3 text-sm italic text-[var(--book-ink-soft)]">
                Opening volume…
              </p>
            </div>
          </div>
        ) : orderedMemories.length === 0 ? (
          <div className="book-shell flex h-full max-h-[480px] w-full max-w-xl items-center justify-center rounded-2xl p-3">
            <div className="book-page-single book-paper-grain flex h-full w-full flex-col items-center justify-center rounded-xl px-8 text-center">
              <BookOpen className="h-9 w-9 text-[var(--book-ink-muted)]" />
              <h3 className="font-book mt-4 text-2xl font-semibold text-[var(--book-ink)]">
                Blank pages ahead
              </h3>
              <p className="mt-2 max-w-sm text-xs leading-relaxed text-[var(--book-ink-muted)]">
                {memories.length === 0
                  ? 'Add a note or upload a document to write the opening page of your book.'
                  : 'No memories match the current filter or search.'}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                {(activeSearch || activeFilterCount > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setTypeFilter('all');
                      setAgentFilter('all');
                      setSortMode('newest');
                      setQueryInput('');
                      onClearSearch();
                    }}
                    className="rounded-lg border border-[var(--book-rule-strong)] px-4 py-2 text-xs font-medium text-[var(--book-ink)] hover:bg-black/5 dark:hover:bg-white/5"
                  >
                    Clear filters
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenAdd}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
                >
                  Write a memory
                </button>
              </div>
            </div>
          </div>
        ) : isSpreadMode ? (
          /* Desktop Hardcover Two-Page Open Book (drag anywhere on pages or scroll wheel to turn) */
          <div
            className={`relative flex h-full w-full items-center justify-center ${
              isFullscreen ? 'max-w-[1640px]' : 'max-w-[1320px]'
            }`}
          >
            <button
              type="button"
              onClick={handleTurnPrev}
              disabled={!canPrev}
              aria-label="Previous spread"
              className="glass-btn z-40 mr-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-800 transition hover:scale-105 disabled:pointer-events-none disabled:opacity-20 dark:text-slate-100 sm:mr-3"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>

            <div
              ref={spreadStageRef}
              onPointerDown={handleBookPointerDown}
              onPointerMove={handleBookPointerMove}
              onPointerUp={handleBookPointerUp}
              onPointerCancel={handleBookPointerUp}
              className={`book-shell relative flex h-full w-full min-w-0 flex-1 touch-pan-y items-stretch rounded-[14px] p-[10px] sm:p-[13px] ${
                isFullscreen ? 'max-h-[calc(100dvh-108px)]' : 'max-h-[820px]'
              } ${dragLeaf && !dragLeaf.settling ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
            >
              {/* Top & bottom stitched spine headbands */}
              <div
                className="book-headband pointer-events-none absolute left-1/2 top-[3px] z-40 h-[7px] w-9 -translate-x-1/2 rounded-sm opacity-90"
                aria-hidden="true"
              />
              <div
                className="book-headband pointer-events-none absolute bottom-[3px] left-1/2 z-40 h-[7px] w-9 -translate-x-1/2 rounded-sm opacity-90"
                aria-hidden="true"
              />

              {/* Silk hanging bookmark ribbon at top spine */}
              <button
                type="button"
                onClick={() => handleToggleBookmark()}
                disabled={!primaryVisibleMemory}
                title={
                  isCurrentBookmarked
                    ? 'Remove ribbon bookmark'
                    : 'Place ribbon bookmark on this spread'
                }
                aria-label="Toggle bookmark ribbon"
                className={`book-ribbon absolute left-[calc(50%-9px)] top-0 z-40 w-[18px] cursor-pointer disabled:cursor-default ${
                  isCurrentBookmarked ? 'h-16 opacity-100' : 'h-11 opacity-75 hover:opacity-100'
                }`}
              />

              {/* Dynamic left page stack */}
              <div
                className="book-page-stack-left shrink-0 rounded-l-[5px] transition-[width] duration-300"
                style={{ width: `${leftStackPx}px` }}
                aria-hidden="true"
              />

              {/* Open spread pages */}
              <div className="book-spread relative grid h-full min-w-0 flex-1 grid-cols-2 rounded-[4px]">
                {/* Base left page */}
                <div className="book-page-left relative h-full overflow-hidden rounded-l-[4px] border-y border-l">
                  {renderPageSlot(renderBaseLeft, 'left')}

                  {/* Cast shadow landing on left page during forward flip/drag */}
                  {activeTransition && activeTransition.direction === 'forward' && (
                    <div
                      key={`csl-${activeTransition.key}`}
                      className={`pointer-events-none absolute inset-0 z-20 bg-gradient-to-l from-black/50 via-black/18 to-transparent ${
                        activeTransition.isDrag ? '' : 'animate-cast-shadow-left'
                      }`}
                      style={
                        activeTransition.isDrag
                          ? {
                              opacity: Math.max(0, (activeTransition.progress - 0.35) * 0.58),
                              transition: activeTransition.settling
                                ? `opacity ${activeTransition.duration}ms ease`
                                : 'none',
                            }
                          : { animationDuration: `${activeTransition.duration}ms` }
                      }
                    />
                  )}

                  {/* Interactive bottom-left page curl */}
                  {canPrev && !activeTransition && (
                    <button
                      type="button"
                      onClick={handleTurnPrev}
                      aria-label="Turn to previous pages"
                      className="group absolute bottom-0 left-0 z-20 h-16 w-16 cursor-pointer focus-visible:outline-none"
                    >
                      <span className="book-curl-left absolute bottom-0 left-0 h-5 w-5 rounded-tr-sm opacity-60 group-hover:h-11 group-hover:w-11 group-hover:opacity-100" />
                    </button>
                  )}
                </div>

                {/* Base right page */}
                <div className="book-page-right relative h-full overflow-hidden rounded-r-[4px] border-y border-r">
                  {renderPageSlot(renderBaseRight, 'right')}

                  {/* Cast shadow landing on right page during backward flip/drag */}
                  {activeTransition && activeTransition.direction === 'backward' && (
                    <div
                      key={`csr-${activeTransition.key}`}
                      className={`pointer-events-none absolute inset-0 z-20 bg-gradient-to-r from-black/50 via-black/18 to-transparent ${
                        activeTransition.isDrag ? '' : 'animate-cast-shadow-right'
                      }`}
                      style={
                        activeTransition.isDrag
                          ? {
                              opacity: Math.max(0, (0.65 - activeTransition.progress) * 0.58),
                              transition: activeTransition.settling
                                ? `opacity ${activeTransition.duration}ms ease`
                                : 'none',
                            }
                          : { animationDuration: `${activeTransition.duration}ms` }
                      }
                    />
                  )}

                  {/* Interactive bottom-right page curl */}
                  {canNext && !activeTransition && (
                    <button
                      type="button"
                      onClick={handleTurnNext}
                      aria-label="Turn to next pages"
                      className="group absolute bottom-0 right-0 z-20 h-16 w-16 cursor-pointer focus-visible:outline-none"
                    >
                      <span className="book-curl-right absolute bottom-0 right-0 h-5 w-5 rounded-tl-sm opacity-60 group-hover:h-11 group-hover:w-11 group-hover:opacity-100" />
                    </button>
                  )}
                </div>

                {/* Center gutter valley */}
                <div
                  className="book-spine-gutter pointer-events-none absolute inset-y-0 left-1/2 z-20 w-12 -translate-x-1/2"
                  aria-hidden="true"
                />

                {/* Active 3D turning leaf (supports live mouse drag AND animated clicks) */}
                {activeTransition && (
                  <div
                    key={activeTransition.key}
                    className={`book-leaf ${
                      activeTransition.direction === 'forward'
                        ? activeTransition.isDrag
                          ? 'book-leaf-forward'
                          : 'book-leaf-forward animate-turn-forward'
                        : activeTransition.isDrag
                          ? 'book-leaf-backward'
                          : 'book-leaf-backward animate-turn-backward'
                    }`}
                    style={
                      activeTransition.isDrag
                        ? {
                            transform: `rotateY(${
                              activeTransition.direction === 'forward'
                                ? -activeTransition.progress * 180
                                : activeTransition.progress * 180
                            }deg) scaleY(${1 + Math.sin(activeTransition.progress * Math.PI) * 0.018})`,
                            transition: activeTransition.settling
                              ? `transform ${activeTransition.duration}ms cubic-bezier(0.22, 1, 0.36, 1)`
                              : 'none',
                          }
                        : { animationDuration: `${activeTransition.duration}ms` }
                    }
                  >
                    {/* Front face */}
                    <div
                      className={`book-leaf-face border-y ${
                        activeTransition.direction === 'forward'
                          ? 'book-page-right rounded-r-[4px] border-r'
                          : 'book-page-left rounded-l-[4px] border-l'
                      }`}
                    >
                      {activeTransition.direction === 'forward'
                        ? renderPageSlot(currRightFace, 'right')
                        : renderPageSlot(currLeftFace, 'left')}
                      <div
                        className={`pointer-events-none absolute inset-0 bg-gradient-to-r from-black/30 via-transparent to-black/20 ${
                          activeTransition.isDrag ? '' : 'animate-leaf-shade'
                        }`}
                        style={
                          activeTransition.isDrag
                            ? {
                                opacity: Math.sin(activeTransition.progress * Math.PI) * 0.38,
                                transition: activeTransition.settling
                                  ? `opacity ${activeTransition.duration}ms ease`
                                  : 'none',
                              }
                            : { animationDuration: `${activeTransition.duration}ms` }
                        }
                      />
                      <div
                        className={`pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent ${
                          activeTransition.isDrag ? '' : 'animate-leaf-glint'
                        }`}
                        style={
                          activeTransition.isDrag
                            ? {
                                opacity: Math.sin(activeTransition.progress * Math.PI) * 0.24,
                                transition: activeTransition.settling
                                  ? `opacity ${activeTransition.duration}ms ease`
                                  : 'none',
                              }
                            : { animationDuration: `${activeTransition.duration}ms` }
                        }
                      />
                    </div>

                    {/* Back face */}
                    <div
                      className={`book-leaf-face book-leaf-back border-y ${
                        activeTransition.direction === 'forward'
                          ? 'book-page-left rounded-l-[4px] border-l'
                          : 'book-page-right rounded-r-[4px] border-r'
                      }`}
                    >
                      {activeTransition.direction === 'forward'
                        ? renderPageSlot(targetLeftFace, 'left')
                        : renderPageSlot(targetRightFace, 'right')}
                      <div
                        className={`pointer-events-none absolute inset-0 bg-gradient-to-l from-black/30 via-transparent to-black/20 ${
                          activeTransition.isDrag ? '' : 'animate-leaf-shade'
                        }`}
                        style={
                          activeTransition.isDrag
                            ? {
                                opacity: Math.sin(activeTransition.progress * Math.PI) * 0.38,
                                transition: activeTransition.settling
                                  ? `opacity ${activeTransition.duration}ms ease`
                                  : 'none',
                              }
                            : { animationDuration: `${activeTransition.duration}ms` }
                        }
                      />
                      <div
                        className={`pointer-events-none absolute inset-0 bg-gradient-to-l from-transparent via-white/40 to-transparent ${
                          activeTransition.isDrag ? '' : 'animate-leaf-glint'
                        }`}
                        style={
                          activeTransition.isDrag
                            ? {
                                opacity: Math.sin(activeTransition.progress * Math.PI) * 0.24,
                                transition: activeTransition.settling
                                  ? `opacity ${activeTransition.duration}ms ease`
                                  : 'none',
                              }
                            : { animationDuration: `${activeTransition.duration}ms` }
                        }
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Dynamic right page stack */}
              <div
                className="book-page-stack-right shrink-0 rounded-r-[5px] transition-[width] duration-300"
                style={{ width: `${rightStackPx}px` }}
                aria-hidden="true"
              />
            </div>

            <button
              type="button"
              onClick={handleTurnNext}
              disabled={!canNext}
              aria-label="Next spread"
              className="glass-btn z-40 ml-2.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-800 transition hover:scale-105 disabled:pointer-events-none disabled:opacity-20 dark:text-slate-100 sm:ml-3"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        ) : (
          /* Single-page focus / Mobile swipeable & mouse-draggable book */
          <div
            className={`book-shell relative flex h-full w-full touch-pan-y items-stretch rounded-[14px] p-2.5 ${
              isFullscreen
                ? 'max-h-[calc(100dvh-108px)] max-w-4xl'
                : 'max-h-[800px] max-w-2xl'
            } ${singleDragX && !singleDragX.settling ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
            onPointerDown={handleBookPointerDown}
            onPointerMove={handleBookPointerMove}
            onPointerUp={handleBookPointerUp}
            onPointerCancel={handleBookPointerUp}
          >
            <div
              key={singlePageIndex}
              className={`book-page-single relative h-full w-full overflow-hidden rounded-[6px] border ${
                !singleDragX
                  ? singleAnimDir === 'next'
                    ? 'animate-mobile-page-next'
                    : singleAnimDir === 'prev'
                      ? 'animate-mobile-page-prev'
                      : ''
                  : ''
              }`}
              style={
                singleDragX
                  ? {
                      transform: `translate3d(${singleDragX.dx}px, 0, 0) rotateY(${Math.max(-14, Math.min(14, -singleDragX.dx * 0.04))}deg)`,
                      transition: singleDragX.settling
                        ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)'
                        : 'none',
                    }
                  : undefined
              }
            >
              {renderPageSlot(singleSlot, 'single')}
            </div>
          </div>
        )}
      </div>

      {/* Slim bottom folio & page scrubber */}
      {orderedMemories.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-900/[0.07] px-4 py-2.5 dark:border-white/[0.07] sm:px-6">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleTurnPrev}
              disabled={!canPrev}
              className="glass-btn inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-slate-800 disabled:opacity-35 dark:text-slate-100"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Previous page</span>
            </button>
            <button
              type="button"
              onClick={handleTurnNext}
              disabled={!canNext}
              className="glass-btn inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-slate-800 disabled:opacity-35 dark:text-slate-100"
            >
              <span className="hidden sm:inline">Next page</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex min-w-[140px] flex-1 items-center gap-3 sm:max-w-md">
            <input
              type="range"
              min={0}
              max={isSpreadMode ? maxSpread : maxSinglePage}
              value={isSpreadMode ? displayedSpread : singlePageIndex}
              onChange={(e) => {
                setAutoRead(false);
                const val = Number(e.target.value);
                if (isSpreadMode) goToSpread(val);
                else goToSinglePage(val);
              }}
              aria-label="Turn to page"
              className="h-1 w-full cursor-pointer appearance-none rounded-full bg-slate-900/15 accent-slate-800 dark:bg-white/15 dark:accent-slate-200"
            />
            <span className="font-mono shrink-0 text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
              {currentRangeLabel}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setAutoRead((prev) => !prev)}
            className={`glass-btn inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-xl px-2.5 text-xs font-medium ${
              autoRead
                ? 'text-blue-700 dark:text-blue-300'
                : 'text-slate-700 dark:text-slate-200'
            }`}
          >
            {autoRead ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">
              {autoRead ? 'Pause' : 'Auto'}
            </span>
          </button>
        </div>
      )}

      {/* Slide-over Table of Contents */}
      {tocOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-start bg-black/35 backdrop-blur-[2px]"
          onClick={() => setTocOpen(false)}
        >
          <aside
            role="dialog"
            aria-label="Table of contents"
            onClick={(e) => e.stopPropagation()}
            className="glass-modal animate-drawer-in flex h-full w-full max-w-sm flex-col border-r"
          >
            <div className="flex items-center justify-between border-b border-slate-900/[0.08] px-5 py-4 dark:border-white/[0.08]">
              <div>
                <h3 className="font-book text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Contents
                </h3>
                <p className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                  {orderedMemories.length} pages
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTocOpen(false)}
                aria-label="Close contents"
                className="glass-btn flex h-8 w-8 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-slate-900/[0.06] px-4 py-3 dark:border-white/[0.06]">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={tocQuery}
                  onChange={(e) => setTocQuery(e.target.value)}
                  placeholder="Jump to title, agent, or tag…"
                  className="glass-input h-8 w-full rounded-xl pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              <button
                type="button"
                onClick={() => {
                  if (isSpreadMode) goToSpread(0);
                  else goToSinglePage(0);
                  setTocOpen(false);
                }}
                className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-900/[0.04] dark:text-slate-200 dark:hover:bg-white/[0.05]"
              >
                <span className="font-book">Title page &amp; overview</span>
                <span className="font-mono text-[11px] text-slate-400">—</span>
              </button>

              {tocItems.map(({ memory, pageNumber }) => {
                const isActive = isSpreadMode
                  ? Math.floor(pageNumber / 2) === displayedSpread
                  : singlePageIndex === pageNumber;
                const isSavedBookmark = bookmarkedId === memory.memory_id;
                return (
                  <button
                    key={memory.memory_id}
                    type="button"
                    onClick={() => jumpToMemoryPage(memory.memory_id)}
                    className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition ${
                      isActive
                        ? 'bg-blue-500/10 text-blue-800 dark:bg-blue-400/15 dark:text-blue-200'
                        : 'text-slate-800 hover:bg-slate-900/[0.04] dark:text-slate-200 dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-book flex items-center gap-1.5 truncate text-xs font-medium">
                        {isSavedBookmark && (
                          <Bookmark
                            className="h-3 w-3 shrink-0 fill-current text-[var(--book-accent)]"
                            aria-label="Bookmarked"
                          />
                        )}
                        <span className="truncate">{getDisplayTitle(memory)}</span>
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {formatTypeLabel(memory.type)} · {getMemoryAgentName(memory)}
                      </p>
                    </div>
                    <span className="font-mono shrink-0 text-[11px] tabular-nums text-slate-400">
                      p.{pageNumber}
                    </span>
                  </button>
                );
              })}

              {tocItems.length === 0 && (
                <p className="px-3 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No pages match “{tocQuery}”.
                </p>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
