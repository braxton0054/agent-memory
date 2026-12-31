import type {
  AgentApiKeyRecord,
  AgentCategory,
  MemoryAgentSummary,
  MemoryRecord,
} from './types';

export interface TierMeta {
  key: string;
  label: string;
  color: string;
  glow: string;
  textClass: string;
}

const TIER_MAP: Record<string, TierMeta> = {
  supabase: {
    key: 'supabase',
    label: 'Primary',
    color: '#14B8A6',
    glow: 'rgba(20, 184, 166, 0.34)',
    textClass: 'text-teal-700 dark:text-teal-300',
  },
  neon: {
    key: 'neon',
    label: 'Secondary',
    color: '#F59E0B',
    glow: 'rgba(245, 158, 11, 0.34)',
    textClass: 'text-amber-700 dark:text-amber-300',
  },
  archive: {
    key: 'archive',
    label: 'Archive',
    color: '#64748B',
    glow: 'rgba(100, 116, 139, 0.28)',
    textClass: 'text-slate-600 dark:text-slate-300',
  },
};

export function getTierMeta(tier: string | undefined | null): TierMeta {
  const normalized = (tier || '').toLowerCase();
  if (TIER_MAP[normalized]) return TIER_MAP[normalized];
  return {
    key: normalized || 'primary',
    label: 'General',
    color: '#DC2626',
    glow: 'rgba(220, 38, 38, 0.34)',
    textClass: 'text-blue-700 dark:text-blue-300',
  };
}

const EAT_TZ = 'Africa/Nairobi';

export function formatShortDate(
  iso: string | null | undefined,
  eatLabel?: string | null,
): string {
  if (eatLabel && eatLabel.trim()) {
    return eatLabel.trim().slice(0, 10);
  }
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, {
    timeZone: EAT_TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(
  iso: string | null | undefined,
  eatLabel?: string | null,
): string {
  if (eatLabel && eatLabel.trim()) {
    return eatLabel.trim();
  }
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const formatted = d.toLocaleString('en-GB', {
    timeZone: EAT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${formatted} EAT`;
}

export function formatDayHeading(iso: string | null | undefined): string {
  if (!iso) return 'Undated';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Undated';
  const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: EAT_TZ });
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const dKey = keyFmt.format(d);
  if (dKey === keyFmt.format(now)) return 'Today';
  if (dKey === keyFmt.format(yesterday)) return 'Yesterday';
  return d.toLocaleDateString(undefined, {
    timeZone: EAT_TZ,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatBytes(bytes: number | undefined | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatScore(score: number | undefined | null): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) return '—';
  return `${(score * 100).toFixed(1)}%`;
}

export function parseTagsInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  );
}

const UUID_FILE_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]+)?$/i;
const STORAGE_URL_RE = /^(s3|https?):\/\//i;

export function getDisplayTitle(memory: MemoryRecord): string {
  const rawTitle = memory.title?.trim() || '';
  const isRawStorageTitle =
    !rawTitle || UUID_FILE_RE.test(rawTitle) || STORAGE_URL_RE.test(rawTitle);

  if (!isRawStorageTitle) {
    return rawTitle;
  }

  if (memory.summary && memory.summary.trim()) {
    const cleaned = memory.summary
      .replace(/\s+/g, ' ')
      .replace(/^\d+\s+/, '')
      .trim();
    if (cleaned) {
      return truncateText(cleaned, 56);
    }
  }

  return memory.type === 'file' ? 'Uploaded document' : `Memory ${memory.memory_id.slice(0, 8)}`;
}

export function truncateText(text: string, maxLength: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength).trimEnd()}…`;
}

export function getMemoryAgentName(memory: MemoryRecord): string {
  const direct = memory.created_by_agent_name?.trim();
  if (direct) return direct;
  const fromAttr = memory.attribution?.agent_name?.trim();
  if (fromAttr) return fromAttr;
  if (memory.created_by_agent_id) {
    return `Agent ${memory.created_by_agent_id.slice(0, 8)}`;
  }
  return 'Admin';
}

export const ADMIN_AGENT_CATEGORY_ID = '__admin__';

/**
 * Groups memories by their creating agent, using the backend's /memory/agents
 * contribution counts as the source of truth and local records as a fallback.
 */
export function buildAgentCategories(
  memories: MemoryRecord[],
  agents: AgentApiKeyRecord[] = [],
  activity: MemoryAgentSummary[] = [],
): AgentCategory[] {
  const map = new Map<string, AgentCategory>();
  const ensure = (
    id: string,
    label: string,
    extra: Partial<AgentCategory> = {},
  ): AgentCategory => {
    const existing = map.get(id);
    if (existing) {
      if (label && (!existing.label || existing.label.startsWith('Agent '))) {
        existing.label = label;
      }
      if (extra.status) existing.status = extra.status;
      if (extra.description !== undefined) existing.description = extra.description;
      if (extra.latestAt) {
        existing.latestAt = extra.latestAt;
        existing.latestAtEat = extra.latestAtEat;
      }
      return existing;
    }
    const created: AgentCategory = {
      id,
      label,
      count: 0,
      sharedCount: 0,
      latestAt: extra.latestAt ?? null,
      latestAtEat: extra.latestAtEat ?? null,
      status: extra.status,
      description: extra.description ?? null,
      isAdmin: extra.isAdmin,
    };
    map.set(id, created);
    return created;
  };

  for (const row of activity) {
    const cat = ensure(row.agent_id, row.name, {
      latestAt: row.latest_memory_at,
      latestAtEat: row.latest_memory_at_eat,
      status: row.status,
      description: row.description,
    });
    cat.count = Math.max(cat.count, Number(row.contributed_count) || 0);
    cat.sharedCount = Math.max(cat.sharedCount, Number(row.shared_count) || 0);
  }

  for (const agent of agents) {
    const cat = ensure(agent.agent_id, agent.name, {
      latestAt: agent.latest_memory_at,
      latestAtEat: agent.latest_memory_at_eat,
      status: agent.status,
      description: agent.description,
    });
    cat.count = Math.max(cat.count, Number(agent.contributed_count) || 0);
    cat.sharedCount = Math.max(cat.sharedCount, Number(agent.shared_count) || 0);
  }

  const localCounts = new Map<string, number>();
  const localShared = new Map<string, number>();
  for (const memory of memories) {
    const agentId = memory.created_by_agent_id || memory.attribution?.agent_id || '';
    const isAdmin = !agentId;
    const id = isAdmin ? ADMIN_AGENT_CATEGORY_ID : agentId;
    const cat = ensure(
      id,
      isAdmin ? 'Admin / unassigned' : getMemoryAgentName(memory),
      { isAdmin },
    );
    localCounts.set(id, (localCounts.get(id) || 0) + 1);
    if ((memory.visibility || '').toLowerCase() === 'shared') {
      localShared.set(id, (localShared.get(id) || 0) + 1);
    }
    const stamp = memory.updated_at || memory.created_at || null;
    if (stamp && (!cat.latestAt || Date.parse(stamp) > Date.parse(cat.latestAt))) {
      cat.latestAt = stamp;
      cat.latestAtEat = memory.updated_at_eat || memory.created_at_eat;
    }
  }

  for (const cat of map.values()) {
    cat.count = Math.max(cat.count, localCounts.get(cat.id) || 0);
    cat.sharedCount = Math.max(cat.sharedCount, localShared.get(cat.id) || 0);
  }

  return Array.from(map.values())
    .filter((cat) => cat.count > 0 || cat.status === 'active' || cat.isAdmin)
    .sort((a, b) => {
      if (a.isAdmin !== b.isAdmin) return a.isAdmin ? 1 : -1;
      return b.count - a.count || a.label.localeCompare(b.label);
    });
}

export function mergeMemories(
  documents: MemoryRecord[] = [],
  memories: MemoryRecord[] = [],
): MemoryRecord[] {
  const map = new Map<string, MemoryRecord>();
  for (const item of [...memories, ...documents]) {
    if (!item || !item.memory_id) continue;
    const prev = map.get(item.memory_id);
    if (!prev) {
      map.set(item.memory_id, item);
    } else {
      map.set(item.memory_id, {
        ...item,
        ...prev,
        created_by_agent_id: prev.created_by_agent_id ?? item.created_by_agent_id,
        created_by_agent_name: prev.created_by_agent_name || item.created_by_agent_name,
        attribution: prev.attribution || item.attribution,
        summary: prev.summary || item.summary,
        tags: prev.tags && prev.tags.length > 0 ? prev.tags : item.tags,
        tier: prev.tier || item.tier,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ta = new Date(a.updated_at || a.created_at || 0).getTime();
    const tb = new Date(b.updated_at || b.created_at || 0).getTime();
    return tb - ta;
  });
}

export interface MemoryEdge {
  source: string;
  target: string;
  reason: 'tag' | 'subject' | 'tier' | 'recall';
  label: string;
  strength: number;
}

/**
 * Computes real edges strictly from genuine shared metadata or live search recall.
 * Never invents fabricated relationships.
 */
export function buildRealEdges(
  memories: MemoryRecord[],
  recalledIds: Set<string>,
): MemoryEdge[] {
  const edges: MemoryEdge[] = [];
  for (let i = 0; i < memories.length; i++) {
    for (let j = i + 1; j < memories.length; j++) {
      const a = memories[i];
      const b = memories[j];

      const aTags = new Set((a.tags || []).map((t) => t.toLowerCase()));
      const sharedTags = (b.tags || []).filter((t) => aTags.has(t.toLowerCase()));

      if (sharedTags.length > 0) {
        edges.push({
          source: a.memory_id,
          target: b.memory_id,
          reason: 'tag',
          label: sharedTags[0],
          strength: Math.min(1, 0.45 + sharedTags.length * 0.2),
        });
        continue;
      }

      if (
        a.subject &&
        b.subject &&
        a.subject.trim().toLowerCase() === b.subject.trim().toLowerCase()
      ) {
        edges.push({
          source: a.memory_id,
          target: b.memory_id,
          reason: 'subject',
          label: a.subject.trim(),
          strength: 0.65,
        });
        continue;
      }

      if (recalledIds.has(a.memory_id) && recalledIds.has(b.memory_id)) {
        edges.push({
          source: a.memory_id,
          target: b.memory_id,
          reason: 'recall',
          label: 'Co-recalled',
          strength: 0.7,
        });
        continue;
      }

      if (a.tier && b.tier && a.tier.toLowerCase() === b.tier.toLowerCase()) {
        edges.push({
          source: a.memory_id,
          target: b.memory_id,
          reason: 'tier',
          label: `${getTierMeta(a.tier).label} tier`,
          strength: 0.22,
        });
      }
    }
  }
  return edges;
}

const NEUTRAL_STEP_LABELS: Record<string, string> = {
  stored_in_file_storage: 'Original file saved',
  text_extracted_and_chunked: 'Text extracted & split into sections',
  embedded_and_saved_to_vector_database: 'Indexed for semantic recall',
  indexed_and_searchable: 'Ready to search',
};

export function getSafePipelineLabel(step: string, fallback = ''): string {
  if (NEUTRAL_STEP_LABELS[step]) return NEUTRAL_STEP_LABELS[step];
  return fallback
    .replace(
      /\b(contabo|supabase|neon|postgres|postgresql|r2|s3|cloudflare|baai|bge-m3|object storage|vector database)\b/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function getProcessingStatusMeta(status: string | undefined): {
  label: string;
  className: string;
} {
  switch ((status || '').toLowerCase()) {
    case 'ready':
    case 'processed':
      return { label: 'Ready', className: 'text-teal-700 dark:text-teal-300' };
    case 'processing':
      return { label: 'Processing', className: 'text-blue-700 dark:text-blue-300' };
    case 'pending':
      return { label: 'Pending', className: 'text-amber-700 dark:text-amber-300' };
    case 'failed':
      return { label: 'Failed', className: 'text-red-700 dark:text-red-300' };
    default:
      return { label: 'Unknown', className: 'text-slate-600 dark:text-slate-400' };
  }
}
