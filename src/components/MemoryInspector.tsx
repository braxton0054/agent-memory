import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Pencil,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { fetchDocumentStatus } from '../api';
import type {
  DocumentStatusRecord,
  MemoryDetailResponse,
  MemoryRecord,
  SearchResultItem,
} from '../types';
import {
  formatBytes,
  formatDateTime,
  formatScore,
  getDisplayTitle,
  getProcessingStatusMeta,
  getSafePipelineLabel,
  getTierMeta,
} from '../utils';

interface MemoryInspectorProps {
  token: string;
  memory: MemoryRecord;
  detail: MemoryDetailResponse | null;
  isLoadingDetail: boolean;
  matchedChunks: SearchResultItem[];
  isDownloading: boolean;
  onDownload: (memory: MemoryRecord) => void;
  onUnauthorized: (err: unknown) => boolean;
  onClose: () => void;
  onEdit: (memory: MemoryRecord) => void;
  onDelete: (memory: MemoryRecord) => void;
  onReadInBook?: (memory: MemoryRecord) => void;
}

function formatMimeLabel(mime?: string | null): string | null {
  if (!mime) return null;
  const lower = mime.toLowerCase();
  if (lower.includes('pdf')) return 'PDF';
  if (lower.includes('wordprocessingml') || lower.includes('docx')) return 'DOCX';
  if (lower.includes('markdown')) return 'Markdown';
  if (lower.includes('csv')) return 'CSV';
  if (lower.includes('json')) return 'JSON';
  if (lower.includes('html')) return 'HTML';
  if (lower.includes('xml')) return 'XML';
  if (lower.startsWith('text/')) return 'Text';
  return null;
}

export function MemoryInspector({
  token,
  memory,
  detail,
  isLoadingDetail,
  matchedChunks,
  isDownloading,
  onDownload,
  onUnauthorized,
  onClose,
  onEdit,
  onDelete,
  onReadInBook,
}: MemoryInspectorProps) {
  const [copiedId, setCopiedId] = useState(false);
  const [showAllChunks, setShowAllChunks] = useState(false);
  const [fileStatus, setFileStatus] = useState<DocumentStatusRecord | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const tier = getTierMeta(memory.tier);
  const isFileBacked =
    memory.type === 'file' ||
    Boolean(memory.mime_type) ||
    Boolean(memory.s3_key);

  const loadStatus = useCallback(
    async (verifyStorage: boolean) => {
      if (!isFileBacked) return;
      if (verifyStorage) {
        setIsVerifying(true);
      } else {
        setIsLoadingStatus(true);
      }
      try {
        const res = await fetchDocumentStatus(token, memory.memory_id, {
          verifyStorage,
          includeChunks: false,
        });
        setFileStatus(res);
      } catch (err) {
        onUnauthorized(err);
      } finally {
        setIsLoadingStatus(false);
        setIsVerifying(false);
      }
    },
    [token, memory.memory_id, isFileBacked, onUnauthorized],
  );

  useEffect(() => {
    setFileStatus(null);
    if (isFileBacked) {
      loadStatus(false);
    }
  }, [memory.memory_id, isFileBacked, loadStatus]);

  const chunks = Array.isArray(detail?.chunks) ? detail.chunks : [];
  const fullContent =
    typeof detail?.content === 'string' && detail.content.trim()
      ? detail.content.trim()
      : typeof detail?.memory?.content === 'string' &&
          detail.memory.content.trim()
        ? detail.memory.content.trim()
        : null;
  const visibleChunks = showAllChunks ? chunks : chunks.slice(0, 3);
  const mimeLabel = formatMimeLabel(
    memory.mime_type || detail?.memory?.mime_type || null,
  );
  const sizeBytes =
    typeof memory.size_bytes === 'number'
      ? memory.size_bytes
      : typeof detail?.memory?.size_bytes === 'number'
        ? detail.memory.size_bytes
        : null;

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(memory.memory_id);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <aside
      aria-label="Memory details"
      className="glass-panel flex h-full w-full flex-col border-y-0 border-r-0 lg:w-[395px] xl:w-[425px] shrink-0 animate-panel-in"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-slate-900/10 px-5 py-4 dark:border-white/[0.08]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono text-slate-500 dark:text-slate-400">
            <span className={tier.textClass}>{tier.label}</span>
            <span aria-hidden="true">·</span>
            <span>{mimeLabel || memory.type || 'memory'}</span>
            {memory.visibility && (
              <>
                <span aria-hidden="true">·</span>
                <span>{memory.visibility}</span>
              </>
            )}
          </div>
          <h2 className="mt-1.5 break-words text-lg font-semibold leading-snug text-slate-900 dark:text-slate-50">
            {getDisplayTitle(memory)}
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="shrink-0 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        {/* Matched Recall Snippets */}
        {matchedChunks.length > 0 && (
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-blue-700 dark:text-blue-300">
              Matched recall excerpts ({matchedChunks.length})
            </h3>
            <div className="space-y-3">
              {matchedChunks.map((chunk, idx) => (
                <div
                  key={chunk.chunk_id || `${chunk.memory_id}-${idx}`}
                  className="rounded-xl border border-blue-500/30 bg-blue-500/[0.08] p-3.5 dark:bg-[#F87171]/[0.08]"
                >
                  <div className="mb-1.5 flex items-center gap-2 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    <span className="text-blue-700 dark:text-blue-300">
                      {formatScore(chunk.score)} match
                    </span>
                    {typeof chunk.chunk_index === 'number' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Section {chunk.chunk_index + 1}</span>
                      </>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                    {chunk.content}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Stale warning */}
        {(memory.stale || detail?.memory?.stale) && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <span>
              <strong className="font-semibold">Stale memory</strong>
              {(memory.stale_after || detail?.memory?.stale_after) &&
                ` · past ${formatDateTime(
                  memory.stale_after || detail?.memory?.stale_after,
                  memory.stale_after_eat || detail?.memory?.stale_after_eat,
                )}`}
            </span>
          </div>
        )}

        {/* Summary */}
        <section>
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Summary</h3>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
            {memory.summary || 'No summary text was returned for this entry.'}
          </p>
        </section>

        {/* Processing & Storage Status (for uploaded files) */}
        {isFileBacked && (
          <section className="border-t border-slate-900/10 pt-4 dark:border-white/[0.08]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Processing status
                </h3>
                {fileStatus && (
                  <span
                    className={`font-mono text-[11px] font-medium ${getProcessingStatusMeta(fileStatus.status).className}`}
                  >
                    · {getProcessingStatusMeta(fileStatus.status).label}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => loadStatus(true)}
                disabled={isVerifying || isLoadingStatus}
                className="glass-btn inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50"
              >
                <ShieldCheck
                  className={`h-3 w-3 ${isVerifying ? 'animate-pulse text-blue-600 dark:text-blue-300' : ''}`}
                  aria-hidden="true"
                />
                {isVerifying ? 'Checking…' : 'Verify file'}
              </button>
            </div>

            {isLoadingStatus && !fileStatus ? (
              <div className="mt-3 h-20 animate-pulse rounded-xl bg-slate-900/[0.06] dark:bg-slate-800/45" />
            ) : fileStatus ? (
              <div className="glass-surface mt-3 space-y-3 rounded-xl p-3.5 text-xs">
                {fileStatus.error && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-800 dark:text-red-200">
                    {fileStatus.error}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-slate-900/[0.035] px-2.5 py-2 dark:bg-white/[0.04]">
                    <p className="text-slate-500">Original file</p>
                    <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                      {fileStatus.file_storage?.verified
                        ? fileStatus.file_storage.exists_in_storage
                          ? 'Verified saved'
                          : 'Missing'
                        : fileStatus.file_storage?.saved
                          ? 'Saved'
                          : 'Not saved'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-900/[0.035] px-2.5 py-2 dark:bg-white/[0.04]">
                    <p className="text-slate-500">Indexed sections</p>
                    <p className="mt-0.5 font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {fileStatus.vector_database?.saved
                        ? `${fileStatus.vector_database.chunks_stored ?? 0}${
                            typeof fileStatus.vector_database.expected_chunk_count === 'number'
                              ? ` / ${fileStatus.vector_database.expected_chunk_count}`
                              : ''
                          }`
                        : '0'}
                    </p>
                  </div>
                </div>

                {Array.isArray(fileStatus.pipeline) && fileStatus.pipeline.length > 0 && (
                  <ul className="space-y-2 border-t border-slate-900/[0.07] pt-2.5 dark:border-white/[0.07]">
                    {fileStatus.pipeline.map((step, idx) => {
                      const done = step.status === 'completed';
                      const failed = step.status === 'failed';
                      return (
                        <li key={step.step || idx} className="flex items-start gap-2">
                          {done ? (
                            <CheckCircle2
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-300"
                              aria-hidden="true"
                            />
                          ) : failed ? (
                            <AlertCircle
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400"
                              aria-hidden="true"
                            />
                          ) : (
                            <Clock
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300"
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-medium text-slate-800 dark:text-slate-200">
                              {getSafePipelineLabel(step.step, step.label)}
                            </p>
                            {(step.at_eat || step.at) && (
                              <p className="font-mono text-[10px] tabular-nums text-slate-500">
                                {formatDateTime(step.at, step.at_eat)}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}
          </section>
        )}

        {/* Full Indexed Content / Sections */}
        <section className="border-t border-slate-900/10 pt-4 dark:border-white/[0.08]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Indexed text
              {chunks.length > 0 && (
                <span className="ml-1.5 font-mono font-normal tabular-nums text-slate-500">
                  · {chunks.length} {chunks.length === 1 ? 'section' : 'sections'}
                </span>
              )}
            </h3>
          </div>

          {isLoadingDetail ? (
            <div className="mt-3 space-y-2">
              <div className="h-14 animate-pulse rounded-lg bg-slate-900/[0.06] dark:bg-slate-800/50" />
              <div className="h-14 animate-pulse rounded-lg bg-slate-900/[0.05] dark:bg-slate-800/40" />
            </div>
          ) : chunks.length > 0 ? (
            <div className="mt-3 space-y-2.5">
              {visibleChunks.map((chunk, idx) => (
                <div
                  key={chunk.chunk_id || chunk.id || idx}
                  className="glass-surface rounded-xl p-3"
                >
                  <p className="mb-1 font-mono text-[10.5px] tabular-nums text-slate-500">
                    Section {(chunk.chunk_index ?? idx) + 1}
                  </p>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                    {chunk.content}
                  </p>
                </div>
              ))}
              {chunks.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllChunks((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 transition-colors hover:text-blue-900 dark:text-blue-300 dark:hover:text-white"
                >
                  {showAllChunks ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" />
                      Show fewer sections
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" />
                      Show all {chunks.length} sections
                    </>
                  )}
                </button>
              )}
            </div>
          ) : fullContent ? (
            <p className="glass-surface mt-2.5 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl p-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {fullContent}
            </p>
          ) : (
            <p className="mt-2 text-xs text-slate-500">
              No additional text sections available.
            </p>
          )}
        </section>

        {/* Tags */}
        <section className="border-t border-slate-900/10 pt-4 dark:border-white/[0.08]">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Tags</h3>
          {memory.tags && memory.tags.length > 0 ? (
            <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">
              {memory.tags.join('  ·  ')}
            </p>
          ) : (
            <p className="mt-2 text-xs text-slate-500">No tags assigned</p>
          )}
        </section>

        {/* Structured Details */}
        <section className="border-t border-slate-900/10 pt-4 dark:border-white/[0.08]">
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">Details</h3>
          <dl className="mt-3 space-y-2.5 text-xs">
            <div className="flex items-start justify-between gap-4">
              <dt className="text-slate-500">Memory ID</dt>
              <dd className="flex min-w-0 items-center gap-1.5 font-mono text-slate-800 dark:text-slate-300">
                <span className="truncate max-w-[180px]" title={memory.memory_id}>
                  {memory.memory_id}
                </span>
                <button
                  type="button"
                  onClick={handleCopyId}
                  aria-label="Copy memory ID"
                  className="shrink-0 rounded p-0.5 text-slate-500 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  {copiedId ? (
                    <Check className="h-3.5 w-3.5 text-teal-600 dark:text-teal-300" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </dd>
            </div>
            {sizeBytes !== null && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">File size</dt>
                <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                  {formatBytes(sizeBytes)}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Source</dt>
              <dd className="text-slate-800 dark:text-slate-300">{memory.source || '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Access count</dt>
              <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                {memory.access_count ?? 0}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Subject</dt>
              <dd className="text-slate-800 dark:text-slate-300">{memory.subject || '—'}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Created by</dt>
              <dd className="text-slate-800 dark:text-slate-300">
                {memory.attribution?.agent_name ||
                  memory.created_by_agent_name ||
                  '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Created</dt>
              <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                {formatDateTime(
                  memory.created_at,
                  memory.created_at_eat || detail?.memory?.created_at_eat,
                )}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-slate-500">Updated</dt>
              <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                {formatDateTime(
                  memory.updated_at,
                  memory.updated_at_eat || detail?.memory?.updated_at_eat,
                )}
              </dd>
            </div>
            {(memory.last_accessed_at || memory.last_accessed_at_eat) && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Last accessed</dt>
                <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                  {formatDateTime(
                    memory.last_accessed_at,
                    memory.last_accessed_at_eat,
                  )}
                </dd>
              </div>
            )}
            {(memory.last_updated_by_agent_name || detail?.memory?.last_updated_by_agent_name) && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Last updated by</dt>
                <dd className="text-slate-800 dark:text-slate-300">
                  {memory.last_updated_by_agent_name || detail?.memory?.last_updated_by_agent_name}
                </dd>
              </div>
            )}
            {(memory.last_confirmed || detail?.memory?.last_confirmed) && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Last confirmed</dt>
                <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                  {formatDateTime(
                    memory.last_confirmed || detail?.memory?.last_confirmed,
                    memory.last_confirmed_eat || detail?.memory?.last_confirmed_eat,
                  )}
                </dd>
              </div>
            )}
            {(memory.stale_after || detail?.memory?.stale_after) && (
              <div className="flex items-center justify-between gap-4">
                <dt className="text-slate-500">Stale after</dt>
                <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-300">
                  {formatDateTime(
                    memory.stale_after || detail?.memory?.stale_after,
                    memory.stale_after_eat || detail?.memory?.stale_after_eat,
                  )}
                </dd>
              </div>
            )}
            {(memory.allowed_agent_ids || detail?.memory?.allowed_agent_ids)?.length ? (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-slate-500">Allowed agents</dt>
                <dd className="max-w-[180px] truncate text-right font-mono text-[11px] text-slate-800 dark:text-slate-300">
                  {(memory.allowed_agent_ids || detail?.memory?.allowed_agent_ids)?.length} assigned
                </dd>
              </div>
            ) : null}
            {(memory.archive_path || detail?.memory?.archive_path) && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-slate-500">Archive path</dt>
                <dd
                  className="max-w-[180px] truncate font-mono text-[11px] text-slate-800 dark:text-slate-300"
                  title={(memory.archive_path || detail?.memory?.archive_path) ?? undefined}
                >
                  {memory.archive_path || detail?.memory?.archive_path}
                </dd>
              </div>
            )}
          </dl>
        </section>
      </div>

      {/* Footer Actions */}
      <div className="space-y-2 border-t border-slate-900/10 px-5 py-3.5 dark:border-white/[0.08]">
        {onReadInBook && (
          <button
            type="button"
            onClick={() => onReadInBook(memory)}
            className="btn-primary-glow inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            Read in book
          </button>
        )}
        <div className="flex items-center gap-2">
          {memory.type === 'file' && (
            <button
              type="button"
              onClick={() => onDownload(memory)}
              disabled={isDownloading}
              title="Download original file"
              className="glass-btn inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              {isDownloading ? 'Preparing…' : 'Download'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onEdit(memory)}
            className="glass-btn inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </button>
          <button
            type="button"
            onClick={() => onDelete(memory)}
            className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-700 backdrop-blur-md transition-colors hover:border-red-500/50 hover:bg-red-500/20 dark:border-red-400/35 dark:bg-red-500/12 dark:text-red-100 dark:hover:border-red-300/50 dark:hover:bg-red-500/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Delete
          </button>
        </div>
      </div>
    </aside>
  );
}
