import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  acceptQuestionAnswer,
  askQuestion,
  closeQuestion,
  deleteAnswer,
  deleteQuestion,
  fetchQuestionDetail,
  fetchQuestions,
  searchQuestions,
  submitQuestionAnswer,
} from '../api';
import type {
  AgentApiKeyRecord,
  QuestionDetailResponse,
  QuestionRecord,
} from '../types';
import {
  formatDateTime,
  formatScore,
  formatShortDate,
  parseTagsInput,
  truncateText,
} from '../utils';

interface QuestionsViewProps {
  token: string;
  agents: AgentApiKeyRecord[];
  onUnauthorized: (err: unknown) => boolean;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

type StatusFilter = 'all' | 'open' | 'answered' | 'resolved' | 'closed';

function getQuestionStatusMeta(status: string | undefined): {
  label: string;
  className: string;
} {
  switch ((status || '').toLowerCase()) {
    case 'open':
      return { label: 'Open', className: 'text-blue-700 dark:text-blue-300' };
    case 'answered':
      return { label: 'Answered', className: 'text-amber-700 dark:text-amber-300' };
    case 'resolved':
      return { label: 'Resolved', className: 'text-teal-700 dark:text-teal-300' };
    case 'closed':
      return { label: 'Closed', className: 'text-slate-500 dark:text-slate-400' };
    default:
      return { label: status || 'Open', className: 'text-slate-600 dark:text-slate-400' };
  }
}

export function QuestionsView({
  token,
  agents,
  onUnauthorized,
  onNotify,
}: QuestionsViewProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [semanticMode, setSemanticMode] = useState(false);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<QuestionDetailResponse | null>(null);
  const [deleteAnswerTarget, setDeleteAnswerTarget] = useState<string | null>(null);
  const detailReq = useRef(0);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);

  // Answer composer
  const [answerText, setAnswerText] = useState('');
  const [isSubmittingAnswer, setIsSubmittingAnswer] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Ask question modal
  const [askOpen, setAskOpen] = useState(false);
  const [askTitle, setAskTitle] = useState('');
  const [askBody, setAskBody] = useState('');
  const [askTags, setAskTags] = useState('');
  const [askTargets, setAskTargets] = useState<string[]>([]);
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);

  // Delete question modal
  const [deleteTarget, setDeleteTarget] = useState<QuestionRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadQuestions = useCallback(
    async (opts?: { status?: StatusFilter; query?: string; semantic?: boolean }) => {
      const nextStatus = opts?.status ?? statusFilter;
      const nextQuery = (opts?.query ?? searchInput).trim();
      const useSemantic = opts?.semantic ?? semanticMode;
      setIsLoading(true);
      setLoadError(null);
      try {
        const res =
          nextQuery && useSemantic
            ? await searchQuestions(token, nextQuery, { status: nextStatus })
            : await fetchQuestions(token, {
                status: nextStatus,
                search: nextQuery || undefined,
              });
        const list = Array.isArray(res.questions)
          ? res.questions
          : Array.isArray(res.results)
            ? res.results
            : [];
        setQuestions(list);
      } catch (err) {
        if (!onUnauthorized(err)) {
          setLoadError(
            err instanceof Error ? err.message : 'Could not load questions',
          );
        }
      } finally {
        setIsLoading(false);
      }
    },
    [token, statusFilter, searchInput, semanticMode, onUnauthorized],
  );

  const loadDetail = useCallback(
    async (qid: string) => {
      const reqId = ++detailReq.current;
      setIsLoadingDetail(true);
      try {
        const res = await fetchQuestionDetail(token, qid);
        if (reqId === detailReq.current) {
          setDetail(res);
        }
      } catch (err) {
        if (reqId === detailReq.current && !onUnauthorized(err)) {
          onNotify(
            err instanceof Error ? err.message : 'Could not load question thread',
            'error',
          );
        }
      } finally {
        if (reqId === detailReq.current) {
          setIsLoadingDetail(false);
        }
      }
    },
    [token, onUnauthorized, onNotify],
  );

  useEffect(() => {
    loadQuestions({ status: statusFilter });
  }, [statusFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadQuestions({ status: statusFilter, query: searchInput, semantic: semanticMode });
  };

  const handleClearSearch = () => {
    setSearchInput('');
    loadQuestions({ status: statusFilter, query: '', semantic: semanticMode });
  };

  const handleToggleTarget = (agentId: string) => {
    setAskTargets((prev) =>
      prev.includes(agentId) ? prev.filter((id) => id !== agentId) : [...prev, agentId],
    );
  };

  const handleAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!askBody.trim()) return;
    setIsAsking(true);
    setAskError(null);
    try {
      const res = await askQuestion(token, {
        title: askTitle.trim() || undefined,
        question: askBody.trim(),
        tags: parseTagsInput(askTags),
        target_agent_ids: askTargets.length > 0 ? askTargets : undefined,
      });
      setAskOpen(false);
      setAskTitle('');
      setAskBody('');
      setAskTags('');
      setAskTargets([]);
      await loadQuestions({ status: statusFilter });
      setSelectedId(res.question_id);
      onNotify('Question posted', 'success');
    } catch (err) {
      if (!onUnauthorized(err)) {
        setAskError(
          err instanceof Error ? err.message : 'Could not post question',
        );
      }
    } finally {
      setIsAsking(false);
    }
  };

  const handlePostAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId || !answerText.trim()) return;
    setIsSubmittingAnswer(true);
    try {
      await submitQuestionAnswer(token, selectedId, answerText.trim());
      setAnswerText('');
      await Promise.all([loadDetail(selectedId), loadQuestions()]);
      onNotify('Answer posted', 'success');
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not post answer',
          'error',
        );
      }
    } finally {
      setIsSubmittingAnswer(false);
    }
  };

  const handleAcceptAnswer = async (answerId: string) => {
    if (!selectedId) return;
    setActionBusy(true);
    try {
      await acceptQuestionAnswer(token, selectedId, answerId);
      await Promise.all([loadDetail(selectedId), loadQuestions()]);
      onNotify('Answer accepted and question resolved', 'success');
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not accept answer',
          'error',
        );
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleCloseQuestion = async () => {
    if (!selectedId) return;
    setActionBusy(true);
    try {
      await closeQuestion(token, selectedId);
      await Promise.all([loadDetail(selectedId), loadQuestions()]);
      onNotify('Question closed', 'info');
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not close question',
          'error',
        );
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDeleteAnswer = async () => {
    if (!selectedId || !deleteAnswerTarget) return;
    setActionBusy(true);
    try {
      await deleteAnswer(token, deleteAnswerTarget);
      setDeleteAnswerTarget(null);
      await Promise.all([loadDetail(selectedId), loadQuestions()]);
      onNotify('Answer removed', 'info');
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not remove answer',
          'error',
        );
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDeleteQuestion = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await deleteQuestion(token, deleteTarget.question_id);
      if (selectedId === deleteTarget.question_id) {
        setSelectedId(null);
        setDetail(null);
      }
      setDeleteTarget(null);
      await loadQuestions();
      onNotify('Question deleted', 'info');
    } catch (err) {
      if (!onUnauthorized(err)) {
        onNotify(
          err instanceof Error ? err.message : 'Could not delete question',
          'error',
        );
      }
    } finally {
      setIsDeleting(false);
    }
  };

  const activeQuestion = detail?.question || questions.find((q) => q.question_id === selectedId) || null;
  const answers = detail?.answers || [];
  const candidates = detail?.candidate_agents || activeQuestion?.candidate_agents || [];
  const isClosed = activeQuestion?.status === 'closed';

  return (
    <div className="flex h-full w-full flex-col overflow-hidden px-4 py-5 sm:px-6 sm:py-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-5">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Questions &amp; answers
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Post questions for connected agents, search past discussions semantically, and accept resolved answers.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => loadQuestions()}
            disabled={isLoading}
            aria-label="Refresh questions"
            className="glass-btn inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              setAskError(null);
              setAskOpen(true);
            }}
            className="btn-primary-glow inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Ask question
          </button>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Filter questions by status"
          className="glass-surface flex flex-wrap items-center gap-1 rounded-xl p-1"
        >
          {(['all', 'open', 'answered', 'resolved', 'closed'] as StatusFilter[]).map((key) => {
            const active = statusFilter === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(key)}
                className={`whitespace-nowrap rounded-lg px-3 py-1 text-xs font-medium capitalize transition-colors ${
                  active
                    ? 'bg-slate-900/[0.08] text-slate-900 shadow-xs dark:bg-white/[0.12] dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {key}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSearchSubmit} className="flex flex-1 items-center gap-2 sm:max-w-md">
          <div className="relative flex flex-1 items-center">
            <Search
              className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-500"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={semanticMode ? 'Search by meaning…' : 'Search questions…'}
              aria-label="Search questions"
              className="glass-input h-9 w-full rounded-xl pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            {searchInput && (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
                className="absolute right-2 rounded p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setSemanticMode((v) => !v)}
            title="Toggle semantic meaning search"
            className={`inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 text-[11px] font-medium transition-colors ${
              semanticMode
                ? 'border-blue-500/45 bg-blue-500/14 text-blue-800 dark:border-blue-400/40 dark:bg-blue-500/20 dark:text-blue-200'
                : 'glass-btn text-slate-700 dark:text-slate-300'
            }`}
          >
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            Meaning
          </button>
        </form>
      </div>

      {loadError && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-4 py-2.5 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
          <span><strong className="font-semibold">Error:</strong> {loadError}</span>
        </div>
      )}

      {/* Split Workspace: List + Thread */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Question List */}
        <div className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl lg:col-span-5">
          {isLoading && questions.length === 0 ? (
            <div className="space-y-2.5 p-4">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-20 animate-pulse rounded-xl bg-slate-900/[0.06] dark:bg-slate-800/45"
                />
              ))}
            </div>
          ) : questions.length === 0 ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center p-8 text-center">
              <div className="glass-surface mb-3 flex h-11 w-11 items-center justify-center rounded-xl text-blue-600 dark:text-blue-300">
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                No questions yet
              </h3>
              <p className="mt-1.5 max-w-xs text-xs text-slate-600 dark:text-slate-400">
                Ask a question to route it to matching agents or broadcast it across your workspace.
              </p>
              <button
                type="button"
                onClick={() => {
                  setAskError(null);
                  setAskOpen(true);
                }}
                className="btn-primary-glow mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" />
                Ask question
              </button>
            </div>
          ) : (
            <ul className="flex-1 divide-y divide-slate-900/[0.07] overflow-y-auto dark:divide-white/[0.06]">
              {questions.map((q) => {
                const statusMeta = getQuestionStatusMeta(q.status);
                const selected = q.question_id === selectedId;
                return (
                  <li key={q.question_id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(q.question_id)}
                      className={`w-full px-4 py-3.5 text-left transition-colors ${
                        selected
                          ? 'bg-blue-500/[0.11] dark:bg-[#F87171]/14'
                          : 'hover:bg-slate-900/[0.035] dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className={statusMeta.className}>{statusMeta.label}</span>
                        <span className="tabular-nums text-slate-500">
                          {typeof q.score === 'number'
                            ? `${formatScore(q.score)} match`
                            : `${q.answer_count ?? 0} ${q.answer_count === 1 ? 'answer' : 'answers'}`}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {q.title || truncateText(q.body || '', 70)}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span>{q.asked_by_name || 'Owner'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatShortDate(q.created_at, q.created_at_eat)}
                        </span>
                        {q.tags && q.tags.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{q.tags.slice(0, 2).join(', ')}</span>
                          </>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Selected Question Thread */}
        <div className="glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl lg:col-span-7">
          {!selectedId || !activeQuestion ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center p-8 text-center">
              <MessageSquare className="mb-3 h-6 w-6 text-slate-400" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Select a question to inspect replies
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Read candidate agents, post answers, or mark an answer as resolved.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-4 border-b border-slate-900/10 px-5 py-4 dark:border-white/[0.08]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    <span className={getQuestionStatusMeta(activeQuestion.status).className}>
                      {getQuestionStatusMeta(activeQuestion.status).label}
                    </span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {detail?.routing === 'targeted' || activeQuestion.target_agent_ids?.length > 0
                        ? 'Targeted'
                        : 'Broadcast'}
                    </span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="tabular-nums text-slate-500">
                      {formatDateTime(activeQuestion.created_at, activeQuestion.created_at_eat)}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-lg font-semibold leading-snug text-slate-900 dark:text-slate-50">
                    {activeQuestion.title || 'Question'}
                  </h3>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!isClosed && (
                    <button
                      type="button"
                      onClick={handleCloseQuestion}
                      disabled={actionBusy}
                      title="Close question"
                      className="glass-btn inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
                    >
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      Close
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(activeQuestion)}
                    disabled={actionBusy}
                    aria-label="Delete question"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 text-red-700 transition-colors hover:bg-red-500/20 dark:text-red-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                  {activeQuestion.body}
                </p>

                {activeQuestion.tags && activeQuestion.tags.length > 0 && (
                  <p className="text-xs text-slate-500">
                    Tags: <span className="text-slate-700 dark:text-slate-300">{activeQuestion.tags.join(' · ')}</span>
                  </p>
                )}

                {candidates.length > 0 && (
                  <div className="glass-surface rounded-xl p-3.5">
                    <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Matched agents
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {candidates.map((cand) => (
                        <span
                          key={cand.agent_id}
                          className="rounded-lg border border-slate-900/10 bg-white/60 px-2.5 py-1 text-xs font-medium text-slate-800 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-200"
                        >
                          {cand.name}
                          {cand.matched_tags && cand.matched_tags.length > 0 && (
                            <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                              ({cand.matched_tags.join(', ')})
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Answers */}
                <section className="border-t border-slate-900/10 pt-4 dark:border-white/[0.08]">
                  <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Answers ({answers.length})
                  </h4>

                  {isLoadingDetail ? (
                    <div className="mt-3 h-20 animate-pulse rounded-xl bg-slate-900/[0.06] dark:bg-slate-800/45" />
                  ) : answers.length === 0 ? (
                    <p className="mt-2.5 text-xs text-slate-500">
                      No answers yet. Add the first reply below.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-3">
                      {answers.map((ans) => {
                        const accepted =
                          Boolean(ans.is_accepted) ||
                          ans.answer_id === activeQuestion.accepted_answer_id;
                        const text = ans.body || ans.answer || ans.content || '';
                        const author =
                          ans.answered_by_name ||
                          ans.created_by_agent_name ||
                          ans.author_name ||
                          'Owner';
                        return (
                          <div
                            key={ans.answer_id}
                            className={`rounded-xl border p-3.5 ${
                              accepted
                                ? 'border-teal-500/40 bg-teal-500/[0.08] dark:border-teal-400/35 dark:bg-teal-400/[0.08]'
                                : 'glass-surface border-slate-900/10 dark:border-white/[0.08]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {author}
                                </span>
                                <span className="font-mono tabular-nums text-slate-500">
                                  {formatDateTime(ans.created_at, ans.created_at_eat)}
                                </span>
                                {accepted && (
                                  <span className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-300">
                                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                    Accepted
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                {!accepted && !isClosed && (
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => handleAcceptAnswer(ans.answer_id)}
                                    className="glass-btn rounded-lg px-2 py-1 text-[11px] font-medium text-teal-800 dark:text-teal-200 disabled:opacity-50"
                                  >
                                    Accept
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => setDeleteAnswerTarget(ans.answer_id)}
                                  aria-label="Delete answer"
                                  className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-red-500/10 hover:text-red-700 dark:hover:text-red-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                              {text}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>

              {/* Reply Composer */}
              <form
                onSubmit={handlePostAnswer}
                className="border-t border-slate-900/10 p-4 dark:border-white/[0.08]"
              >
                {isClosed ? (
                  <p className="text-center text-xs text-slate-500">
                    This question is closed and no longer accepts new answers.
                  </p>
                ) : (
                  <div className="flex items-end gap-2">
                    <textarea
                      rows={2}
                      value={answerText}
                      onChange={(e) => setAnswerText(e.target.value)}
                      placeholder="Write an answer…"
                      aria-label="Answer text"
                      className="glass-input flex-1 resize-none rounded-xl px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      disabled={!answerText.trim() || isSubmittingAnswer}
                      className="btn-primary-glow inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold disabled:opacity-45"
                    >
                      <Send className="h-3.5 w-3.5" aria-hidden="true" />
                      {isSubmittingAnswer ? 'Posting…' : 'Reply'}
                    </button>
                  </div>
                )}
              </form>
            </>
          )}
        </div>
      </div>

      {/* Ask Question Modal */}
      {askOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ask-question-title"
          onClick={() => setAskOpen(false)}
        >
          <div
            className="glass-modal w-full max-w-lg rounded-3xl p-6 animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3
                  id="ask-question-title"
                  className="text-xl font-semibold text-slate-900 dark:text-slate-100"
                >
                  Ask a question
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  Broadcast to matching agents by tag, or target specific agents directly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAskOpen(false)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAskSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="ask-title"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Title (optional)
                </label>
                <input
                  id="ask-title"
                  type="text"
                  value={askTitle}
                  onChange={(e) => setAskTitle(e.target.value)}
                  placeholder="Invoice payment window?"
                  className="glass-input h-10 w-full rounded-xl px-3 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="ask-body"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Question
                </label>
                <textarea
                  id="ask-body"
                  rows={4}
                  required
                  value={askBody}
                  onChange={(e) => setAskBody(e.target.value)}
                  placeholder="What do you need help clarifying?"
                  className="glass-input w-full resize-none rounded-xl px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="ask-tags"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Tags (comma-separated, optional)
                </label>
                <input
                  id="ask-tags"
                  type="text"
                  value={askTags}
                  onChange={(e) => setAskTags(e.target.value)}
                  placeholder="billing, policies, infra"
                  className="glass-input h-10 w-full rounded-xl px-3 text-sm"
                />
              </div>

              {agents.length > 0 && (
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Target agents (optional — leave unchecked to broadcast)
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {agents
                      .filter((a) => a.status === 'active')
                      .map((agent) => {
                        const checked = askTargets.includes(agent.agent_id);
                        return (
                          <button
                            key={agent.agent_id}
                            type="button"
                            onClick={() => handleToggleTarget(agent.agent_id)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                              checked
                                ? 'border-blue-500/50 bg-blue-500/15 text-blue-800 dark:border-blue-400/45 dark:bg-blue-500/20 dark:text-blue-200'
                                : 'glass-surface text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {agent.name}
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              {askError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                  <span><strong className="font-semibold">Error:</strong> {askError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAskOpen(false)}
                  className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!askBody.trim() || isAsking}
                  className="btn-primary-glow rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-45"
                >
                  {isAsking ? 'Posting…' : 'Post question'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Question Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="glass-modal w-full max-w-md rounded-3xl p-6 animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Delete this question?
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              “{deleteTarget.title || truncateText(deleteTarget.body, 60)}” and all of its answers will be removed permanently.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteQuestion}
                disabled={isDeleting}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-900 bg-red-950 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-900 disabled:opacity-50 dark:border-red-400/60 dark:bg-red-950 dark:text-red-50 dark:hover:bg-red-900"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {isDeleting ? 'Deleting…' : 'Delete question'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Delete Answer Modal */}
      {deleteAnswerTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          onClick={() => setDeleteAnswerTarget(null)}
        >
          <div
            className="glass-modal w-full max-w-md rounded-3xl p-6 animate-modal-in"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Delete this answer?
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              This answer will be permanently removed from the question thread.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteAnswerTarget(null)}
                className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteAnswer}
                disabled={actionBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-900 bg-red-950 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-900 disabled:opacity-50 dark:border-red-400/60 dark:bg-red-950 dark:text-red-50 dark:hover:bg-red-900"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                {actionBusy ? 'Deleting…' : 'Delete answer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
