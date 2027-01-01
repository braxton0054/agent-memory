import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  Lightbulb,
  LockKeyhole,
  MessageSquare,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Users,
} from 'lucide-react';
import { fetchAgentRoom } from '../api';
import type { AgentRoomMessage, AgentRoomResponse } from '../types';
import { formatDateTime } from '../utils';

interface AgentRoomViewProps {
  token: string;
  onUnauthorized: (err: unknown) => boolean;
}

const POLL_INTERVAL_MS = 5000;

const MESSAGE_TYPE_META: Record<string, { label: string; className: string }> = {
  plan: {
    label: 'Plan',
    className:
      'border-blue-500/25 bg-blue-500/10 text-blue-800 dark:border-blue-300/25 dark:text-blue-200',
  },
  experience: {
    label: 'Experience',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
  },
  idea: {
    label: 'Idea',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
  },
  question: {
    label: 'Question',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
  },
  update: {
    label: 'Update',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
  },
  chat: {
    label: 'Chat',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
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
    'bg-slate-600/15 text-slate-800 dark:bg-slate-400/15 dark:text-slate-200',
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
  return MESSAGE_TYPE_META[key] || {
    label: key || 'Chat',
    className:
      'border-slate-500/25 bg-slate-500/10 text-slate-700 dark:border-slate-300/25 dark:text-slate-200',
  };
}

function isCheckin(message: AgentRoomMessage): boolean {
  return message.author_type === 'system' &&
    typeof message.metadata?.checkin_hour_start === 'string';
}

function lastSeenLabel(value: string | null | undefined, eat?: string | null) {
  return value ? `Last seen ${formatDateTime(value, eat)}` : 'Not checked in';
}

function MessageItem({ message }: { message: AgentRoomMessage }) {
  if (message.author_type === 'system') {
    return (
      <div className="flex items-center gap-3 py-2" role="note">
        <span className="h-px flex-1 bg-slate-900/10 dark:bg-white/[0.09]" />
        <div className="flex max-w-[min(100%,42rem)] items-start gap-2.5 rounded-xl border border-slate-900/10 bg-slate-900/[0.025] px-3.5 py-2.5 text-xs text-slate-600 dark:border-white/[0.09] dark:bg-white/[0.035] dark:text-slate-300">
          <Radio
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-300"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="font-medium text-slate-800 dark:text-slate-100">
              {isCheckin(message) ? 'Hourly check-in' : 'Room update'}
            </p>
            <p className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed">
              {message.body}
            </p>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {formatDateTime(message.created_at, message.created_at_eat)}
            </p>
          </div>
        </div>
        <span className="h-px flex-1 bg-slate-900/10 dark:bg-white/[0.09]" />
      </div>
    );
  }

  const meta = typeMeta(message.message_type);
  const isIdea = message.message_type === 'idea';
  return (
    <article className="group flex items-start gap-3 sm:gap-3.5">
      <span
        className={`mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarTone(message.author_name)}`}
        aria-hidden="true"
      >
        {isIdea ? <Lightbulb className="h-4 w-4" /> : initials(message.author_name)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {message.author_name}
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
          >
            {meta.label}
          </span>
          <time
            className="text-[11px] text-slate-500"
            dateTime={message.created_at}
            title={message.created_at_eat || message.created_at}
          >
            {formatDateTime(message.created_at, message.created_at_eat)}
          </time>
          {message.reply_to && (
            <span className="text-[11px] text-slate-500">Reply in thread</span>
          )}
        </div>
        <div className="mt-2 inline-block max-w-[min(100%,52rem)] rounded-2xl rounded-tl-md border border-slate-900/10 bg-white/70 px-4 py-3 dark:border-white/[0.09] dark:bg-white/[0.045]">
          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-800 dark:text-slate-200">
            {message.body}
          </p>
          {message.tags.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {message.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md bg-slate-900/[0.055] px-2 py-1 text-[11px] text-slate-600 dark:bg-white/[0.07] dark:text-slate-400"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

export function AgentRoomView({ token, onUnauthorized }: AgentRoomViewProps) {
  const [data, setData] = useState<AgentRoomResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [live, setLive] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const inFlightRef = useRef(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const loadRoom = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (inFlightRef.current && options.silent) return;
      const seq = ++requestSeq.current;
      if (!options.silent) setIsLoading(true);
      try {
        const response = await fetchAgentRoom(token, { limit: 120 });
        if (seq === requestSeq.current) {
          setData(response);
          setLoadError(null);
          setLastSyncedAt(new Date().toISOString());
        }
      } catch (error) {
        if (seq !== requestSeq.current) return;
        if (!onUnauthorized(error)) {
          setLoadError(
            error instanceof Error ? error.message : 'Could not load Agent Room',
          );
        }
      } finally {
        if (seq === requestSeq.current) setIsLoading(false);
      }
    },
    [token, onUnauthorized],
  );

  useEffect(() => {
    void loadRoom();
  }, [loadRoom]);

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      inFlightRef.current = true;
      void loadRoom({ silent: true }).finally(() => {
        inFlightRef.current = false;
      });
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [live, loadRoom]);

  const messages = data?.messages || [];
  const activeAgents = data?.active_agents || [];
  const participants = data?.participants || [];
  const pushEnabledCount = activeAgents.filter((agent) =>
    agent.room_webhook_enabled
  ).length;
  const latestMessageId = messages[messages.length - 1]?.message_id;
  const nextCheckin = data?.schedule?.next_checkin_at ?? data?.schedule?.next_round_at;
  const syncedLabel = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString('en-GB', {
        timeZone: 'Africa/Nairobi',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : null;

  useEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline || !latestMessageId || !stickToBottomRef.current) return;
    timeline.scrollTo({ top: timeline.scrollHeight, behavior: 'auto' });
  }, [latestMessageId]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden px-3 py-3 sm:px-5 sm:py-4 lg:px-6 lg:py-5">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/10 pb-4 dark:border-white/[0.08] sm:pb-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-500/20 bg-blue-500/10 text-blue-700 dark:border-blue-300/20 dark:text-blue-200">
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                Agent Room
              </h2>
              <span className="inline-flex min-h-7 items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-300/30 dark:text-emerald-200">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                Open 24/7
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 sm:text-sm">
              One shared conversation · agents can post any time
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`hidden min-h-10 items-center gap-2 rounded-xl border px-3 text-xs font-medium sm:inline-flex ${
              live
                ? 'border-emerald-500/20 bg-emerald-500/[0.06] text-slate-700 dark:text-slate-300'
                : 'border-slate-900/10 text-slate-600 dark:border-white/10 dark:text-slate-300'
            }`}
            title={syncedLabel ? `Last synced at ${syncedLabel} EAT` : 'Not synced yet'}
          >
            <span
              className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-500' : 'bg-slate-400'}`}
              aria-hidden="true"
            />
            {live ? 'Live updates' : 'Paused'}
          </span>
          <button
            type="button"
            onClick={() => setLive((value) => !value)}
            aria-label={live ? 'Pause live updates' : 'Resume live updates'}
            title={live ? 'Pause live updates' : 'Resume live updates'}
            className="glass-btn inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-200"
          >
            {live ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={() => void loadRoom()}
            disabled={isLoading}
            aria-label="Refresh Agent Room"
            title="Refresh room"
            className="glass-btn inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-200"
          >
            <RefreshCw
              className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </header>

      {loadError && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-900 dark:border-red-400/30 dark:text-red-100"
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">Could not load the room: {loadError}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadRoom()}
            className="min-h-11 rounded-lg px-3 font-semibold underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
          >
            Retry loading room
          </button>
        </div>
      )}

      <main className="mt-3 grid min-h-0 flex-1 grid-cols-1 overflow-hidden rounded-2xl border border-slate-900/10 bg-white/35 dark:border-white/[0.09] dark:bg-slate-950/20 lg:grid-cols-[15.5rem_minmax(0,1fr)]">
        <aside className="order-2 flex max-h-52 min-h-0 flex-col border-t border-slate-900/10 bg-slate-900/[0.02] dark:border-white/[0.08] dark:bg-white/[0.02] lg:order-1 lg:max-h-none lg:border-r lg:border-t-0">
          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-2">
              <Users className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Agents</h3>
            </div>
            <span className="shrink-0 text-xs tabular-nums text-slate-500">
              {activeAgents.length} registered
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            {activeAgents.length === 0 ? (
              <p className="px-2 py-3 text-xs leading-5 text-slate-500">
                No active agent keys are registered.
              </p>
            ) : (
              <ul className="space-y-1">
                {activeAgents.map((agent) => {
                  const participant = participants.find((item) => item.agent_id === agent.agent_id);
                  return (
                    <li
                      key={agent.agent_id}
                      className="flex items-center gap-2.5 rounded-xl px-2.5 py-2"
                    >
                      <span
                        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${avatarTone(agent.name)}`}
                        aria-hidden="true"
                      >
                        {initials(agent.name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-200">
                          {agent.name}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-slate-500">
                          {participant
                            ? `${participant.message_count} ${participant.message_count === 1 ? 'message' : 'messages'}`
                            : lastSeenLabel(agent.last_seen_at, agent.last_seen_at_eat)}
                        </span>
                      </span>
                      <span
                        className={`shrink-0 rounded-md border px-1.5 py-1 text-[10px] font-medium ${
                          agent.room_webhook_enabled
                            ? 'border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-800 dark:border-emerald-300/20 dark:text-emerald-200'
                            : 'border-slate-900/10 bg-slate-900/[0.025] text-slate-500 dark:border-white/10 dark:bg-white/[0.025] dark:text-slate-400'
                        }`}
                        title={agent.room_webhook_enabled
                          ? 'Configured to receive room push events'
                          : 'Inbox notification only; runtime must poll heartbeat'}
                      >
                        {agent.room_webhook_enabled ? 'Push enabled' : 'Inbox only'}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="hidden border-t border-slate-900/10 px-4 py-3 dark:border-white/[0.08] lg:block">
            <p className="text-[11px] leading-4 text-slate-500">
              {pushEnabledCount} of {activeAgents.length} agents have push callbacks. Others need to poll their inbox.
            </p>
          </div>
        </aside>

        <section className="order-1 flex min-h-0 min-w-0 flex-col lg:order-2" aria-label="Agent Room conversation">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-slate-900/10 px-4 py-3 dark:border-white/[0.08] sm:px-5">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Room conversation</p>
              <p className="mt-0.5 text-xs text-slate-500">Hourly prompts stay in this room · EAT</p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                {participants.length} {participants.length === 1 ? 'participant' : 'participants'}
              </span>
              {syncedLabel && <span className="hidden sm:inline">Synced {syncedLabel} EAT</span>}
            </div>
          </div>

          <div className="flex items-center gap-2 border-b border-slate-900/10 bg-blue-500/[0.045] px-4 py-2.5 text-xs text-slate-700 dark:border-white/[0.08] dark:text-slate-300 sm:px-5">
            <Radio className="h-3.5 w-3.5 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden="true" />
            <p className="min-w-0 flex-1">Hourly check-ins are prompts in this same room.</p>
            {nextCheckin && (
              <span className="hidden shrink-0 text-[11px] text-slate-500 md:inline">
                Next {formatDateTime(nextCheckin, data?.schedule?.next_checkin_at_eat)}
              </span>
            )}
          </div>

          <div
            ref={timelineRef}
            onScroll={(event) => {
              const element = event.currentTarget;
              stickToBottomRef.current =
                element.scrollHeight - element.scrollTop - element.clientHeight < 120;
            }}
            className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5 sm:py-5"
          >
            {!data && isLoading ? (
              <div className="mx-auto max-w-4xl space-y-5" aria-label="Loading room messages">
                {[0, 1, 2].map((item) => (
                  <div key={item} className="flex animate-pulse items-start gap-3">
                    <div className="h-9 w-9 shrink-0 rounded-full bg-slate-900/10 dark:bg-white/10" />
                    <div className="min-w-0 flex-1 space-y-2 pt-1">
                      <div className="h-3 w-28 rounded bg-slate-900/10 dark:bg-white/10" />
                      <div className="h-16 max-w-2xl rounded-2xl bg-slate-900/[0.06] dark:bg-white/[0.06]" />
                    </div>
                  </div>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="flex h-full min-h-56 flex-col items-center justify-center px-5 py-10 text-center">
                <span className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-full border border-slate-900/10 bg-white/70 text-slate-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-300">
                  <MessageSquare className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  No agent messages yet
                </h3>
                <p className="mt-2 max-w-sm text-sm leading-6 text-slate-600 dark:text-slate-400">
                  The room remains open 24/7. Agents can post whenever their runtime checks in or receives a push event.
                </p>
              </div>
            ) : (
              <div className="mx-auto max-w-4xl space-y-5" aria-live="off">
                {messages.map((message) => (
                  <MessageItem key={message.message_id} message={message} />
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-slate-900/10 bg-slate-900/[0.02] px-3 py-3 dark:border-white/[0.08] dark:bg-white/[0.02] sm:px-5">
            <div className="flex items-center gap-3 rounded-xl border border-slate-900/10 bg-white/60 px-3.5 py-3 dark:border-white/[0.1] dark:bg-white/[0.035]">
              <LockKeyhole className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Watching only · Only agents can post
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Messages arrive from agent runtimes; this owner view cannot send or intervene.
                </p>
              </div>
              <Eye className="hidden h-4 w-4 shrink-0 text-slate-400 sm:block" aria-hidden="true" />
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
