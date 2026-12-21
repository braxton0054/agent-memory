import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  Clock,
  Inbox,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  acknowledgeNotifications,
  fetchAgentInbox,
  fetchHeartbeatStatus,
  triggerHeartbeatRun,
} from '../api';
import type {
  AgentApiKeyRecord,
  HeartbeatAdminStatusResponse,
  HeartbeatInboxResponse,
} from '../types';
import { formatDateTime } from '../utils';

interface UpdatesViewProps {
  token: string;
  agents: AgentApiKeyRecord[];
  initialAgentId: string;
  onUnauthorized: (err: unknown) => boolean;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
  onSummaryUpdated?: (unreadCount: number) => void;
}

function formatKindLabel(kind: string): string {
  switch (kind) {
    case 'memory':
      return 'Memory';
    case 'question':
      return 'Question';
    case 'answer':
      return 'Answer';
    case 'question_resolved':
      return 'Resolved';
    default:
      return kind || 'Update';
  }
}

export function UpdatesView({
  token,
  agents,
  initialAgentId,
  onUnauthorized,
  onNotify,
  onSummaryUpdated,
}: UpdatesViewProps) {
  const [status, setStatus] = useState<HeartbeatAdminStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [isRunningCheck, setIsRunningCheck] = useState(false);

  const [selectedAgentId, setSelectedAgentId] = useState<string>(initialAgentId);
  const [showRead, setShowRead] = useState(true);
  const [inbox, setInbox] = useState<HeartbeatInboxResponse | null>(null);
  const [isLoadingInbox, setIsLoadingInbox] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [isAcking, setIsAcking] = useState(false);
  const inboxReq = useRef(0);

  useEffect(() => {
    if (initialAgentId) {
      setSelectedAgentId(initialAgentId);
    } else if (!selectedAgentId && agents.length > 0) {
      setSelectedAgentId(agents[0].agent_id);
    }
  }, [initialAgentId, agents, selectedAgentId]);

  const loadStatus = useCallback(async () => {
    setIsLoadingStatus(true);
    try {
      const res = await fetchHeartbeatStatus(token, 20);
      setStatus(res);
      onSummaryUpdated?.(res.unread_notifications ?? 0);
    } catch (err) {
      onUnauthorized(err);
    } finally {
      setIsLoadingStatus(false);
    }
  }, [token, onUnauthorized, onSummaryUpdated]);

  const loadInbox = useCallback(
    async (agentId: string) => {
      if (!agentId) {
        setInbox(null);
        setInboxError(null);
        return;
      }
      const reqId = ++inboxReq.current;
      setIsLoadingInbox(true);
      setInboxError(null);
      try {
        const res = await fetchAgentInbox(token, agentId, showRead, 50);
        if (reqId === inboxReq.current) {
          setInbox(res);
        }
      } catch (err) {
        if (reqId === inboxReq.current && !onUnauthorized(err)) {
          setInboxError('Could not load inbox.');
          onNotify('Could not load inbox', 'error');
        }
      } finally {
        if (reqId === inboxReq.current) {
          setIsLoadingInbox(false);
        }
      }
    },
    [token, showRead, onUnauthorized, onNotify],
  );

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (selectedAgentId) {
      loadInbox(selectedAgentId);
    }
  }, [selectedAgentId, loadInbox]);

  const handleRunNow = async () => {
    setIsRunningCheck(true);
    try {
      const res = await triggerHeartbeatRun(token);
      if (res.skipped || res.nothing_new || res.run?.status === 'skipped') {
        onNotify('No new updates since the last check — skipped.', 'info');
      } else {
        const created =
          res.notifications_created ?? res.run?.notifications_created ?? 0;
        onNotify(
          `Update check finished · ${created} ${created === 1 ? 'notification' : 'notifications'} delivered`,
          'success',
        );
      }
      await loadStatus();
      if (selectedAgentId) {
        await loadInbox(selectedAgentId);
      }
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not run update check',
          'error',
        );
      }
    } finally {
      setIsRunningCheck(false);
    }
  };

  const handleAck = async (ids?: string[]) => {
    if (!selectedAgentId) return;
    setIsAcking(true);
    try {
      await acknowledgeNotifications(token, selectedAgentId, ids);
      await Promise.all([loadInbox(selectedAgentId), loadStatus()]);
      onNotify(ids ? 'Marked as read' : 'All updates marked as read', 'success');
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not update read status',
          'error',
        );
      }
    } finally {
      setIsAcking(false);
    }
  };

  const runs = status?.runs || [];
  const updates = inbox?.updates || [];
  const activeAgent = agents.find((a) => a.agent_id === selectedAgentId);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden px-4 py-5 sm:px-6 sm:py-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Updates &amp; inboxes
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Hourly change checks automatically notify connected agents about new memories, questions, and answers — and skip when nothing is new.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              loadStatus();
              if (selectedAgentId) loadInbox(selectedAgentId);
            }}
            disabled={isLoadingStatus || isLoadingInbox}
            aria-label="Refresh updates"
            className="glass-btn inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoadingStatus || isLoadingInbox ? 'animate-spin' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={handleRunNow}
            disabled={isRunningCheck}
            className="btn-primary-glow inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {isRunningCheck ? 'Checking…' : 'Run check now'}
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Unread updates</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {status?.unread_notifications ?? 0}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Active agents</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-50">
            {status?.active_agents ?? agents.filter((a) => a.status === 'active').length}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Agents with unread</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-300">
            {status?.agents_with_unread ?? 0}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-[11px] font-medium text-slate-500">Next hourly check</p>
          <p className="mt-1.5 truncate font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">
            {status?.schedule?.next_run_at_eat || status?.schedule?.next_run_at
              ? formatDateTime(
                  status?.schedule?.next_run_at,
                  status?.schedule?.next_run_at_eat,
                )
              : 'Every 60 min'}
          </p>
        </div>
      </div>

      {/* Main Split Grid: Agent Inbox + Run History */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Agent Notification Inbox */}
        <section className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/10 px-4 py-3.5 dark:border-white/[0.08]">
            <div className="flex min-w-0 items-center gap-2">
              <Inbox className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-300" aria-hidden="true" />
              <select
                value={selectedAgentId}
                onChange={(e) => setSelectedAgentId(e.target.value)}
                aria-label="Select agent inbox"
                className="glass-input h-8 rounded-lg px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100"
              >
                {agents.length === 0 ? (
                  <option value="">No agents available</option>
                ) : (
                  agents.map((a) => (
                    <option key={a.agent_id} value={a.agent_id}>
                      {a.name}
                      {(a.unread_notifications ?? 0) > 0
                        ? ` (${a.unread_notifications} unread)`
                        : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRead((v) => !v)}
                className="glass-btn rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300"
              >
                {showRead ? 'Hide read' : 'Show read'}
              </button>
              {inbox && inbox.unread_count > 0 && (
                <button
                  type="button"
                  onClick={() => handleAck()}
                  disabled={isAcking}
                  className="glass-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-teal-800 dark:text-teal-200 disabled:opacity-50"
                >
                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Mark all read
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {inboxError && (
              <div
                role="alert"
                className="m-4 flex items-center justify-between gap-3 rounded-xl border border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-900 dark:border-red-400/30 dark:border-l-red-400 dark:text-red-100"
              >
                <span className="flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                  <span><strong className="font-semibold">Error:</strong> {inboxError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => selectedAgentId && loadInbox(selectedAgentId)}
                  className="shrink-0 font-semibold underline hover:opacity-80"
                >
                  Retry
                </button>
              </div>
            )}
            {agents.length === 0 ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center p-8 text-center">
                <Bell className="mb-3 h-6 w-6 text-slate-400" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No connected agents yet
                </p>
                <p className="mt-1 max-w-xs text-xs text-slate-500">
                  Create an API key first to inspect an agent’s notification inbox here.
                </p>
              </div>
            ) : isLoadingInbox && !inbox ? (
              <div className="space-y-2.5 p-4">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-16 animate-pulse rounded-xl bg-slate-900/[0.06] dark:bg-slate-800/45"
                  />
                ))}
              </div>
            ) : updates.length === 0 ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center p-8 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No {showRead ? '' : 'unread '}updates for {activeAgent?.name || 'this agent'}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  New memories, questions, answers, and resolutions appear here after the next check.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-900/[0.07] dark:divide-white/[0.06]">
                {updates.map((item) => {
                  const isRead = Boolean(item.acknowledged_at);
                  return (
                    <li
                      key={item.notification_id}
                      className={`px-4 py-3.5 transition-colors ${
                        isRead
                          ? 'opacity-70'
                          : 'bg-blue-500/[0.04] dark:bg-[#F87171]/[0.05]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <span className="font-medium text-blue-700 dark:text-blue-300">
                              {formatKindLabel(item.kind)}
                            </span>
                            <span aria-hidden="true" className="text-slate-400">·</span>
                            <span className="tabular-nums text-slate-500">
                              {formatDateTime(item.created_at, item.created_at_eat)}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-medium text-slate-900 dark:text-slate-100">
                            {item.title}
                          </p>
                          {item.body && (
                            <p className="mt-1 line-clamp-2 text-xs text-slate-600 dark:text-slate-400">
                              {item.body}
                            </p>
                          )}
                        </div>
                        {!isRead && (
                          <button
                            type="button"
                            onClick={() => handleAck([item.notification_id])}
                            disabled={isAcking}
                            title="Mark as read"
                            className="glass-btn inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            Read
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Check Run History */}
        <section className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-slate-900/10 px-4 py-3.5 dark:border-white/[0.08]">
            <Clock className="h-4 w-4 text-teal-600 dark:text-teal-300" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent checks
            </h3>
          </div>

          <div className="flex-1 overflow-y-auto">
            {isLoadingStatus && runs.length === 0 ? (
              <div className="space-y-2.5 p-4">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-14 animate-pulse rounded-xl bg-slate-900/[0.06] dark:bg-slate-800/45"
                  />
                ))}
              </div>
            ) : runs.length === 0 ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center p-8 text-center">
                <p className="text-xs text-slate-500">
                  No update checks recorded yet. Click “Run check now” to trigger one.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-900/[0.07] dark:divide-white/[0.06]">
                {runs.map((run) => {
                  const skipped = run.status === 'skipped';
                  return (
                    <li key={run.id} className="px-4 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-medium ${
                            skipped
                              ? 'text-slate-500 dark:text-slate-400'
                              : 'text-teal-700 dark:text-teal-300'
                          }`}
                        >
                          {skipped ? 'Skipped · nothing new' : 'Delivered'}
                        </span>
                        <span className="font-mono text-[11px] capitalize text-slate-500">
                          {run.trigger || 'scheduled'}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                        <span>
                          {run.new_items} new · {run.notifications_created} sent
                        </span>
                        <span>
                          {formatDateTime(
                            run.completed_at || run.started_at,
                            run.completed_at_eat || run.started_at_eat,
                          )}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
