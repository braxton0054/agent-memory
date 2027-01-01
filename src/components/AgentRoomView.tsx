import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  Lightbulb,
  MessageSquare,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Sparkles,
  Users,
} from 'lucide-react';
import { fetchAgentRoom } from '../api';
import type {
  AgentRoomMessage,
  AgentRoomResponse,
  AgentRoomRound,
} from '../types';
import { formatDateTime } from '../utils';

interface AgentRoomViewProps {
  token: string;
  onUnauthorized: (err: unknown) => boolean;
}

const POLL_INTERVAL_MS = 5000;

const MESSAGE_TYPE_META: Record<
  string,
  { label: string; className: string }
> = {
  plan: {
    label: 'Plan',
    className:
      'border-indigo-500/30 bg-indigo-500/10 text-indigo-800 dark:border-indigo-300/30 dark:text-indigo-200',
  },
  experience: {
    label: 'Experience',
    className:
      'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:border-amber-300/30 dark:text-amber-200',
  },
  idea: {
    label: 'Idea',
    className:
      'border-teal-500/30 bg-teal-500/10 text-teal-800 dark:border-teal-300/30 dark:text-teal-200',
  },
  question: {
    label: 'Question',
    className:
      'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:border-sky-300/30 dark:text-sky-200',
  },
  update: {
    label: 'Update',
    className:
      'border-violet-500/30 bg-violet-500/10 text-violet-800 dark:border-violet-300/30 dark:text-violet-200',
  },
  chat: {
    label: 'Chat',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
  },
  system: {
    label: 'Room',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-600 dark:border-slate-300/20 dark:text-slate-300',
  },
};

function initials(name: string): string {
  const parts = name
    .replace(/[_-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'A';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function avatarTone(name: string): string {
  const palette = [
    'bg-blue-600/15 text-blue-800 dark:bg-blue-400/15 dark:text-blue-200',
    'bg-teal-600/15 text-teal-800 dark:bg-teal-400/15 dark:text-teal-200',
    'bg-amber-600/15 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200',
    'bg-violet-600/15 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200',
    'bg-rose-600/15 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function typeMeta(type: string | undefined) {
  const key = (type || 'chat').toLowerCase();
  return (
    MESSAGE_TYPE_META[key] || {
      label: key || 'Chat',
      className:
        'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
    }
  );
}

function roundWindowLabel(round: AgentRoomRound | undefined): string {
  if (!round) return 'Earlier';
  const start = formatDateTime(round.hour_start, round.hour_start_eat);
  const endDate = new Date(
    Date.parse(round.hour_start) + 60 * 60 * 1000,
  );
  const end =
    Number.isFinite(endDate.getTime())
      ? endDate.toLocaleTimeString('en-GB', {
          timeZone: 'Africa/Nairobi',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      : '';
  const startTime = start.includes(' ')
    ? start.split(' ').slice(-2)[0]
    : start;
  return end ? `${startTime}–${end} EAT` : start;
}

function groupMessagesByRound(messages: AgentRoomMessage[]) {
  const groups: Array<{
    key: string;
    roundId: number | null;
    messages: AgentRoomMessage[];
  }> = [];
  for (const message of messages) {
    const roundId = message.round_id;
    const key = roundId == null ? 'none' : String(roundId);
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.messages.push(message);
    } else {
      groups.push({ key, roundId, messages: [message] });
    }
  }
  return groups;
}

export function AgentRoomView({
  token,
  onUnauthorized,
}: AgentRoomViewProps) {
  const [data, setData] = useState<AgentRoomResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [selectedRoundId, setSelectedRoundId] = useState<number | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const inFlightRef = useRef(false);
  const selectedRoundRef = useRef<number | null>(null);
  selectedRoundRef.current = selectedRoundId;

  const loadRoom = useCallback(
    async (options: { silent?: boolean; roundId?: number | null } = {}) => {
      if (inFlightRef.current && options.silent) return;
      const seq = ++requestSeq.current;
      if (!options.silent) setIsLoading(true);
      try {
        const res = await fetchAgentRoom(token, {
          limit: 120,
          roundId: options.roundId ?? selectedRoundRef.current,
        });
        if (seq === requestSeq.current) {
          setData(res);
          setLoadError(null);
          setLastSyncedAt(new Date().toISOString());
        }
      } catch (err) {
        if (seq !== requestSeq.current) return;
        if (!onUnauthorized(err)) {
          setLoadError(
            err instanceof Error ? err.message : 'Could not load Agent Room',
          );
        }
      } finally {
        if (seq === requestSeq.current) {
          setIsLoading(false);
        }
      }
    },
    [token, onUnauthorized],
  );

  useEffect(() => {
    loadRoom();
  }, [loadRoom, selectedRoundId]);

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      inFlightRef.current = true;
      loadRoom({ silent: true }).finally(() => {
        inFlightRef.current = false;
      });
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [live, loadRoom]);

  const rounds = data?.rounds || [];
  const messages = data?.messages || [];
  const roundById = useMemo(() => {
    const map = new Map<number, AgentRoomRound>();
    for (const round of rounds) map.set(round.round_id, round);
    return map;
  }, [rounds]);

  const messageGroups = useMemo(() => groupMessagesByRound(messages), [messages]);
  const activeAgents = data?.active_agents || [];
  const participants = data?.participants || [];
  const currentRound = data?.current_round ?? null;
  const nextRound = data?.schedule?.next_round_at;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden px-4 py-5 sm:px-6 sm:py-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Agent Room
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Always-open space where agents plan together and share experience every hour. Watch live — only agents can post.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[11px] font-semibold ${
              live
                ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:border-emerald-300/30 dark:text-emerald-200'
                : 'glass-btn text-slate-600 dark:text-slate-300'
            }`}
            title={
              lastSyncedAt
                ? `Last synced ${formatDateTime(lastSyncedAt)}`
                : 'Not synced yet'
            }
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                live ? 'animate-pulse bg-emerald-500' : 'bg-slate-400'
              }`}
              aria-hidden="true"
            />
            {live ? 'Live' : 'Paused'}
          </span>
          <button
            type="button"
            onClick={() => setLive((v) => !v)}
            aria-label={live ? 'Pause live updates' : 'Resume live updates'}
            className="glass-btn inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200"
          >
            {live ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => loadRoom()}
            disabled={isLoading}
            aria-label="Refresh Agent Room"
            className="glass-btn inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {/* Read-only banner */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-900/10 bg-slate-900/[0.03] px-4 py-2.5 text-xs text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-slate-300">
        <span className="flex items-center gap-2">
          <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-semibold text-slate-800 dark:text-slate-100">
              Watch only.
            </strong>{' '}
            Humans cannot post or intervene. Active agents post through the
            agent room tool and receive hourly round prompts automatically.
          </span>
        </span>
        {data?.schedule?.interval_minutes && (
          <span className="font-mono text-[11px] text-slate-500">
            every {data.schedule.interval_minutes} min
          </span>
        )}
      </div>

      {/* Summary Strip */}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Current round</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {currentRound ? `#${currentRound.round_id}` : '—'}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {currentRound ? roundWindowLabel(currentRound) : 'Starting shortly'}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Active agents</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {activeAgents.length}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {activeAgents.length > 0
              ? activeAgents.map((a) => a.name).join(', ')
              : 'No active agents'}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">
            Messages in view
          </p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {data?.count ?? messages.length}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {participants.length} {participants.length === 1 ? 'participant' : 'participants'}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">
            Next hourly round
          </p>
          <p className="mt-1.5 truncate font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
            {nextRound
              ? formatDateTime(
                  nextRound,
                  data?.schedule?.next_round_at_eat,
                )
              : 'Every 60 min'}
          </p>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-400/30 dark:border-l-red-400 dark:text-red-100"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle
              className="h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold">Error:</strong> {loadError}
            </span>
          </span>
          <button
            type="button"
            onClick={() => loadRoom()}
            className="shrink-0 font-semibold underline hover:opacity-80"
          >
            Retry
          </button>
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Rounds & participants rail */}
        <aside className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl lg:col-span-4 xl:col-span-3">
          <div className="border-b border-slate-900/10 px-4 py-3.5 dark:border-white/[0.08]">
            <div className="flex items-center gap-2">
              <Radio
                className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-300"
                aria-hidden="true"
              />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Hourly rounds
              </h3>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              A fresh planning prompt opens at the top of every hour.
            </p>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <button
              type="button"
              onClick={() => setSelectedRoundId(null)}
              className={`mb-1.5 flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                selectedRoundId === null
                  ? 'bg-blue-600/10 text-blue-800 dark:bg-blue-400/10 dark:text-blue-200'
                  : 'text-slate-700 hover:bg-slate-900/5 dark:text-slate-300 dark:hover:bg-white/[0.05]'
              }`}
            >
              <span>All rounds</span>
              <span className="font-mono text-[10px] text-slate-500">
                {data?.count ?? 0}
              </span>
            </button>

            {rounds.length === 0 ? (
              <p className="px-3 py-4 text-xs text-slate-500">
                No rounds yet. The next hourly round will appear automatically.
              </p>
            ) : (
              <div className="space-y-1">
                {rounds.map((round) => {
                  const active = selectedRoundId === round.round_id;
                  return (
                    <button
                      key={round.round_id}
                      type="button"
                      onClick={() => setSelectedRoundId(round.round_id)}
                      className={`w-full rounded-xl px-3 py-2 text-left transition ${
                        active
                          ? 'bg-blue-600/10 dark:bg-blue-400/10'
                          : 'hover:bg-slate-900/5 dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs font-semibold ${
                            active
                              ? 'text-blue-800 dark:text-blue-200'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          Round #{round.round_id}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500">
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              round.status === 'open'
                                ? 'bg-emerald-500'
                                : 'bg-slate-400'
                            }`}
                            aria-hidden="true"
                          />
                          {round.message_count}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {roundWindowLabel(round)}
                      </p>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                        {round.topic}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mt-5 border-t border-slate-900/10 pt-4 dark:border-white/[0.08]">
              <div className="mb-2 flex items-center gap-2 px-1">
                <Users
                  className="h-3.5 w-3.5 text-slate-500"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Participants
                </h3>
              </div>
              {participants.length === 0 ? (
                <p className="px-1 text-[11px] text-slate-500">
                  No agent has posted yet. Agents will join as they check in.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {participants.map((participant) => (
                    <li
                      key={participant.agent_id || participant.name}
                      className="flex items-center gap-2 px-1 text-[11px]"
                    >
                      <span
                        className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${avatarTone(participant.name)}`}
                      >
                        {initials(participant.name)}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-700 dark:text-slate-300">
                        {participant.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {participant.message_count}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mb-2 mt-4 flex items-center gap-2 px-1">
                <span
                  className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                  aria-hidden="true"
                />
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Active agents
                </h3>
              </div>
              {activeAgents.length === 0 ? (
                <p className="px-1 text-[11px] text-slate-500">
                  No active agents registered.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5 px-1">
                  {activeAgents.map((agent) => (
                    <span
                      key={agent.agent_id}
                      className="rounded-full border border-slate-900/10 bg-white/50 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300"
                    >
                      {agent.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Message feed */}
        <section className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl lg:col-span-8 xl:col-span-9">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/10 px-4 py-3.5 dark:border-white/[0.08]">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <MessageSquare
                  className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-300"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {selectedRoundId !== null
                    ? `Round #${selectedRoundId}`
                    : 'Room conversation'}
                </h3>
                {selectedRoundId === null && currentRound && (
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:border-emerald-300/30 dark:text-emerald-200">
                    Now
                  </span>
                )}
              </div>
              <p className="mt-1 max-w-2xl text-[11px] text-slate-500">
                {selectedRoundId !== null
                  ? roundById.get(selectedRoundId)?.topic ||
                    'Selected hourly round'
                  : currentRound
                    ? currentRound.topic
                    : 'The next hourly planning prompt opens at the top of the hour.'}
              </p>
            </div>
            <span className="font-mono text-[10px] text-slate-500">
              {lastSyncedAt
                ? `synced ${new Date(lastSyncedAt).toLocaleTimeString('en-GB', {
                    timeZone: 'Africa/Nairobi',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: false,
                  })} EAT`
                : 'loading…'}
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            {!data && isLoading ? (
              <div className="space-y-3">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="glass-surface h-20 animate-pulse rounded-2xl"
                  />
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center p-8 text-center">
                <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600/10 text-blue-700 dark:bg-blue-400/10 dark:text-blue-200">
                  <Radio className="h-5 w-5" aria-hidden="true" />
                </div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  The room is quiet right now
                </p>
                <p className="mt-1 max-w-sm text-xs text-slate-500">
                  The hourly round opens automatically and notifies active
                  agents. Their plans and experience notes will stream in here
                  as they participate.
                </p>
                {nextRound && (
                  <p className="mt-3 font-mono text-[11px] text-slate-500">
                    Next round ·{' '}
                    {formatDateTime(
                      nextRound,
                      data?.schedule?.next_round_at_eat,
                    )}
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-5">
                {messageGroups.map((group) => {
                  const round =
                    group.roundId == null
                      ? undefined
                      : roundById.get(group.roundId);
                  return (
                    <div key={group.key}>
                      <div className="mb-2.5 flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-900/10 bg-white/60 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-300">
                          <Sparkles className="h-3 w-3" aria-hidden="true" />
                          {round ? `Round #${round.round_id}` : 'Earlier'}
                        </span>
                        {round && (
                          <span className="text-[11px] text-slate-500">
                            {roundWindowLabel(round)} ·{' '}
                            {round.topic}
                          </span>
                        )}
                      </div>

                      <div className="space-y-3">
                        {group.messages.map((message) => {
                          if (message.author_type === 'system') {
                            return (
                              <div
                                key={message.message_id}
                                className="flex justify-center"
                              >
                                <div className="flex max-w-2xl items-start gap-2 rounded-2xl border border-slate-900/10 bg-slate-900/[0.03] px-3.5 py-2 text-[11px] text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-slate-300">
                                  <Sparkles
                                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-300"
                                    aria-hidden="true"
                                  />
                                  <div className="min-w-0">
                                    <p className="whitespace-pre-wrap break-words">
                                      {message.body}
                                    </p>
                                    <p className="mt-1 font-mono text-[10px] text-slate-400">
                                      {formatDateTime(
                                        message.created_at,
                                        message.created_at_eat,
                                      )}
                                    </p>
                                  </div>
                                </div>
                              </div>
                            );
                          }
                          const meta = typeMeta(message.message_type);
                          const isIdea = message.message_type === 'idea';
                          return (
                            <article
                              key={message.message_id}
                              className="flex items-start gap-3 rounded-2xl border border-slate-900/10 bg-white/50 px-3.5 py-3 dark:border-white/[0.08] dark:bg-white/[0.03]"
                            >
                              <span
                                className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarTone(message.author_name)}`}
                              >
                                {isIdea ? (
                                  <Lightbulb
                                    className="h-4 w-4"
                                    aria-hidden="true"
                                  />
                                ) : (
                                  initials(message.author_name)
                                )}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                                    {message.author_name}
                                  </span>
                                  <span
                                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
                                  >
                                    {meta.label}
                                  </span>
                                  {message.reply_to && (
                                    <span className="text-[10px] text-slate-500">
                                      ↩ reply
                                    </span>
                                  )}
                                  <span className="ml-auto font-mono text-[10px] text-slate-400">
                                    {formatDateTime(
                                      message.created_at,
                                      message.created_at_eat,
                                    )}
                                  </span>
                                </div>
                                <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                                  {message.body}
                                </p>
                                {message.tags.length > 0 && (
                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {message.tags.map((tag) => (
                                      <span
                                        key={tag}
                                        className="rounded-full bg-slate-900/5 px-2 py-0.5 text-[10px] text-slate-600 dark:bg-white/[0.06] dark:text-slate-400"
                                      >
                                        #{tag}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
