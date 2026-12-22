import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  FolderSync,
  Loader2,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { MAX_UPLOAD_BYTES } from '../api';
import { isDocxFile, isLegacyDocFile } from '../docxExtractor';
import type {
  AgentApiKeyRecord,
  DocumentStatusRecord,
  MemoryRecord,
  MemoryVisibility,
} from '../types';
import {
  formatBytes,
  formatDateTime,
  getDisplayTitle,
  getProcessingStatusMeta,
  getSafePipelineLabel,
  parseTagsInput,
} from '../utils';

interface UploadModalProps {
  isOpen: boolean;
  isUploading: boolean;
  isIngesting: boolean;
  uploadStage: string | null;
  uploadStatus: DocumentStatusRecord | null;
  isVerifyingUpload: boolean;
  error: string | null;
  agents?: AgentApiKeyRecord[];
  onClose: () => void;
  onUpload: (
    file: File,
    options: {
      title: string;
      tags: string;
      visibility: MemoryVisibility;
      allowed_agent_ids?: string[];
      subject: string;
    },
  ) => void;
  onVerifyUploaded: (memoryId: string) => void;
  onResetUpload: () => void;
  onViewUploaded: (memoryId: string) => void;
  onSyncBucket: () => void;
}

function AgentAccessPicker({
  agents,
  selectedIds,
  onChange,
}: {
  agents: AgentApiKeyRecord[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const activeAgents = agents.filter((a) => a.status === 'active');
  const toggle = (agentId: string) => {
    if (selectedIds.includes(agentId)) {
      onChange(selectedIds.filter((id) => id !== agentId));
    } else {
      onChange([...selectedIds, agentId]);
    }
  };
  return (
    <div className="rounded-xl border border-slate-900/10 bg-white/50 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
      <p className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">
        Allowed agents <span className="text-red-600">*</span>
      </p>
      {activeAgents.length === 0 ? (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          No active agents available. Create an API key first or choose Shared / Private.
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {activeAgents.map((agent) => {
            const active = selectedIds.includes(agent.agent_id);
            return (
              <button
                key={agent.agent_id}
                type="button"
                aria-pressed={active}
                onClick={() => toggle(agent.agent_id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-600/12 text-blue-800 dark:border-blue-400 dark:bg-blue-500/20 dark:text-blue-200'
                    : 'glass-surface text-slate-700 dark:text-slate-300'
                }`}
              >
                {agent.name}
              </button>
            );
          })}
        </div>
      )}
      {activeAgents.length > 0 && selectedIds.length === 0 && (
        <p className="mt-1.5 text-[11px] text-red-700 dark:text-red-300">
          Select at least one agent for restricted visibility.
        </p>
      )}
    </div>
  );
}

export function UploadModal({
  isOpen,
  isUploading,
  isIngesting,
  uploadStage,
  uploadStatus,
  isVerifyingUpload,
  error,
  agents = [],
  onClose,
  onUpload,
  onVerifyUploaded,
  onResetUpload,
  onViewUploaded,
  onSyncBucket,
}: UploadModalProps) {
  const [tab, setTab] = useState<'file' | 'sync'>('file');
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [tags, setTags] = useState('');
  const [visibility, setVisibility] = useState<MemoryVisibility>('shared');
  const [allowedAgentIds, setAllowedAgentIds] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [sizeError, setSizeError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setFile(null);
      setTitle('');
      setTags('');
      setVisibility('shared');
      setAllowedAgentIds([]);
      setSubject('');
      setSizeError(null);
      setDragOver(false);
      setTab('file');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleUploadAnother = () => {
    setFile(null);
    setTitle('');
    setTags('');
    setSubject('');
    setSizeError(null);
    onResetUpload();
  };

  const handleFilePick = (picked: File | undefined | null) => {
    if (!picked) return;
    if (picked.size > MAX_UPLOAD_BYTES) {
      setSizeError(
        `This file is ${formatBytes(picked.size)}. Maximum supported upload size is ${formatBytes(MAX_UPLOAD_BYTES)}.`,
      );
      setFile(null);
      return;
    }
    setSizeError(null);
    setFile(picked);
    if (!title) {
      setTitle(picked.name);
    }
  };

  const restrictedMissingAgents =
    visibility === 'restricted' && allowedAgentIds.length === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!file || sizeError || restrictedMissingAgents) return;
    onUpload(file, {
      title,
      tags,
      visibility,
      subject,
      allowed_agent_ids:
        visibility === 'restricted' ? allowedAgentIds : undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      onClick={isUploading ? undefined : onClose}
    >
      <div
        className="glass-modal w-full max-w-lg rounded-3xl p-6 animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="upload-modal-title"
              className="text-xl font-semibold text-slate-900 dark:text-slate-100"
            >
              Ingest documents
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Upload a file directly or index pending files already inside your
              storage bucket.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isUploading}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Segmented Tabs */}
        <div className="glass-surface mt-5 flex items-center gap-1 rounded-xl p-1">
          <button
            type="button"
            onClick={() => setTab('file')}
            className={`flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'file'
                ? 'bg-slate-900/[0.08] text-slate-900 shadow-xs dark:bg-white/[0.12] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Upload file
          </button>
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'sync'
                ? 'bg-slate-900/[0.08] text-slate-900 shadow-xs dark:bg-white/[0.12] dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Sync storage bucket
          </button>
        </div>

        {tab === 'file' ? (
          uploadStatus ? (
            <div className="mt-5 space-y-4">
              {(() => {
                const statusMeta = getProcessingStatusMeta(uploadStatus.status);
                const failed = uploadStatus.status === 'failed';
                return (
                  <div
                    className={`rounded-2xl border p-4 ${
                      failed
                        ? 'border-red-500/35 bg-red-500/[0.06] dark:border-red-400/30 dark:bg-red-500/[0.08]'
                        : 'border-teal-500/35 bg-teal-500/[0.06] dark:border-teal-400/30 dark:bg-teal-400/[0.06]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        {failed ? (
                          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
                        ) : (
                          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-teal-600 dark:text-teal-300" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {uploadStatus.title || file?.name || 'Uploaded file'}
                          </p>
                          <p className={`mt-0.5 font-mono text-xs font-medium ${statusMeta.className}`}>
                            Status: {statusMeta.label}
                          </p>
                        </div>
                      </div>
                      {uploadStatus.memory_id && (
                        <button
                          type="button"
                          onClick={() => onVerifyUploaded(uploadStatus.memory_id)}
                          disabled={isVerifyingUpload}
                          className="glass-btn inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-slate-800 dark:text-slate-100 disabled:opacity-50"
                        >
                          <ShieldCheck
                            className={`h-3 w-3 ${isVerifyingUpload ? 'animate-pulse text-blue-600 dark:text-blue-300' : ''}`}
                          />
                          {isVerifyingUpload ? 'Checking…' : 'Verify file'}
                        </button>
                      )}
                    </div>

                    {(uploadStatus.error || error) && (
                      <div
                        role="alert"
                        className="mt-3 flex items-start gap-2 rounded-xl border border-red-500/30 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-900 dark:border-red-400/30 dark:border-l-red-400 dark:text-red-100"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                        <span><strong className="font-semibold">Error:</strong> {uploadStatus.error || error}</span>
                      </div>
                    )}

                    <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div className="glass-surface rounded-xl px-3 py-2">
                        <p className="text-[11px] text-slate-500">Original file</p>
                        <p className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                          {uploadStatus.file_storage?.verified
                            ? uploadStatus.file_storage.exists_in_storage
                              ? 'Verified saved'
                              : 'Missing'
                            : uploadStatus.file_storage?.saved
                              ? 'Saved'
                              : 'Not saved'}
                        </p>
                      </div>
                      <div className="glass-surface rounded-xl px-3 py-2">
                        <p className="text-[11px] text-slate-500">Indexed sections</p>
                        <p className="mt-0.5 font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                          {uploadStatus.vector_database?.saved
                            ? `${uploadStatus.vector_database.chunks_stored ?? 0}${
                                typeof uploadStatus.vector_database.expected_chunk_count === 'number'
                                  ? ` / ${uploadStatus.vector_database.expected_chunk_count}`
                                  : ''
                              }`
                            : '0'}
                        </p>
                      </div>
                    </div>

                    {Array.isArray(uploadStatus.pipeline) && uploadStatus.pipeline.length > 0 && (
                      <ul className="mt-3 space-y-2 border-t border-slate-900/10 pt-3 dark:border-white/[0.08]">
                        {uploadStatus.pipeline.map((step, idx) => {
                          const done = step.status === 'completed';
                          const stepFailed = step.status === 'failed';
                          return (
                            <li key={step.step || idx} className="flex items-start gap-2">
                              {done ? (
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-600 dark:text-teal-300" />
                              ) : stepFailed ? (
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                              ) : (
                                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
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
                );
              })()}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleUploadAnother}
                  className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Upload another
                </button>
                {uploadStatus.memory_id && (
                  <button
                    type="button"
                    onClick={() => onViewUploaded(uploadStatus.memory_id)}
                    className="btn-primary-glow rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    View details
                  </button>
                )}
              </div>
            </div>
          ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                handleFilePick(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-8 text-center transition-colors ${
                dragOver
                  ? 'border-blue-500 bg-blue-500/10'
                  : 'glass-surface border-slate-400/50 hover:border-blue-500/60 dark:border-white/20 dark:hover:border-blue-400/50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => handleFilePick(e.target.files?.[0])}
              />
              {file ? (
                <>
                  <FileText className="mb-2 h-6 w-6 text-teal-600 dark:text-teal-300" />
                  <p className="max-w-full truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                    {file.name}
                  </p>
                  <p className="mt-1 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-400">
                    {formatBytes(file.size)} · Click to replace
                  </p>
                  {isDocxFile(file) && (
                    <p className="mt-2 text-[11px] text-teal-700 dark:text-teal-300/90">
                      Text and tables will be extracted from this Word document
                      before saving.
                    </p>
                  )}
                  {isLegacyDocFile(file) && (
                    <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                      Legacy .doc format is not supported — save as .docx or PDF.
                    </p>
                  )}
                </>
              ) : (
                <>
                  <Upload className="mb-2 h-6 w-6 text-slate-500 dark:text-slate-400" />
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Drop a document here or click to browse
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    PDF, DOCX, TXT, Markdown, CSV, and JSON files
                  </p>
                </>
              )}
            </div>

            <div>
              <label
                htmlFor="upload-title"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Title (optional)
              </label>
              <input
                id="upload-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="My document"
                className="glass-input h-10 w-full rounded-xl px-3 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
            </div>

            <div>
              <label
                htmlFor="upload-tags"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Tags (comma-separated, optional)
              </label>
              <input
                id="upload-tags"
                type="text"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="research, report, notes"
                className="glass-input h-10 w-full rounded-xl px-3 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="upload-visibility"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Visibility
                </label>
                <select
                  id="upload-visibility"
                  value={visibility}
                  onChange={(e) =>
                    setVisibility(e.target.value as MemoryVisibility)
                  }
                  className="glass-input h-10 w-full rounded-xl px-3 text-sm"
                >
                  <option value="shared">Shared</option>
                  <option value="private">Private</option>
                  <option value="restricted">Restricted (specific agents)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="upload-subject"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Subject (optional)
                </label>
                <input
                  id="upload-subject"
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Topic or course"
                  className="glass-input h-10 w-full rounded-xl px-3 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>
            </div>

            {visibility === 'restricted' && (
              <AgentAccessPicker
                agents={agents}
                selectedIds={allowedAgentIds}
                onChange={setAllowedAgentIds}
              />
            )}

            {isUploading && (
              <div
                role="status"
                className="glass-surface flex items-center gap-3 rounded-xl border border-blue-500/30 bg-blue-500/[0.08] px-3.5 py-3 text-xs text-blue-900 dark:border-blue-400/30 dark:bg-blue-500/[0.1] dark:text-blue-100"
              >
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-300" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {uploadStage || 'Uploading and processing file…'}
                  </p>
                  <p className="mt-0.5 text-[11px] opacity-80">
                    Saving original file, extracting text, and indexing sections.
                  </p>
                </div>
              </div>
            )}

            {(sizeError || error) && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                <span><strong className="font-semibold">Error:</strong> {sizeError || error}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isUploading}
                className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 disabled:opacity-45"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!file || isUploading || restrictedMissingAgents}
                className="btn-primary-glow inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isUploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {isUploading ? 'Processing…' : 'Upload and index'}
              </button>
            </div>
          </form>
          )
        ) : (
          <div className="mt-5 space-y-4">
            <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              Scan your connected storage folder for new files. Already-indexed
              files are skipped automatically; new files are processed and added
              to your memory graph.
            </p>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                <span><strong className="font-semibold">Error:</strong> {error}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onSyncBucket}
                disabled={isIngesting}
                className="btn-primary-glow inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
              >
                <FolderSync
                  className={`h-3.5 w-3.5 ${isIngesting ? 'animate-spin' : ''}`}
                />
                {isIngesting ? 'Scanning bucket…' : 'Scan and ingest'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface AddMemoryModalProps {
  isOpen: boolean;
  isSaving: boolean;
  error: string | null;
  agents?: AgentApiKeyRecord[];
  onClose: () => void;
  onSave: (payload: {
    title: string;
    content: string;
    tags: string[];
    subject: string;
    visibility?: MemoryVisibility;
    allowed_agent_ids?: string[];
  }) => void;
}

export function AddMemoryModal({
  isOpen,
  isSaving,
  error,
  agents = [],
  onClose,
  onSave,
}: AddMemoryModalProps) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [subject, setSubject] = useState('');
  const [visibility, setVisibility] = useState<MemoryVisibility>('shared');
  const [allowedAgentIds, setAllowedAgentIds] = useState<string[]>([]);

  if (!isOpen) return null;

  const restrictedMissingAgents = visibility === 'restricted' && allowedAgentIds.length === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() || restrictedMissingAgents) return;
    onSave({
      title: title.trim(),
      content: content.trim(),
      tags: parseTagsInput(tagsRaw),
      subject: subject.trim(),
      visibility,
      allowed_agent_ids: visibility === 'restricted' ? allowedAgentIds : undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-memory-title"
      onClick={onClose}
    >
      <div
        className="glass-modal w-full max-w-lg rounded-3xl p-6 animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="add-memory-title"
              className="text-xl font-semibold text-slate-900 dark:text-slate-100"
            >
              Add memory
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Save a note or fact directly to your memory.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="add-title"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Title (optional)
            </label>
            <input
              id="add-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Short descriptive title"
              className="glass-input h-10 w-full rounded-xl px-3 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <div>
            <label
              htmlFor="add-content"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Content
            </label>
            <textarea
              id="add-content"
              required
              rows={5}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write the memory, insight, or reference text to embed…"
              className="glass-input w-full resize-y rounded-xl px-3 py-2.5 text-sm leading-relaxed placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="add-tags"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Tags (comma-separated)
              </label>
              <input
                id="add-tags"
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="strategy, research"
                className="glass-input h-10 w-full rounded-xl px-3 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
            </div>

            <div>
              <label
                htmlFor="add-subject"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Subject (optional)
              </label>
              <input
                id="add-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Topic or entity"
                className="glass-input h-10 w-full rounded-xl px-3 text-sm placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="add-visibility"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Visibility
            </label>
            <select
              id="add-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as MemoryVisibility)}
              className="glass-input h-10 w-full rounded-xl px-3 text-sm"
            >
              <option value="shared">Shared</option>
              <option value="private">Private</option>
              <option value="restricted">Restricted (specific agents)</option>
            </select>
          </div>

          {visibility === 'restricted' && (
            <AgentAccessPicker
              agents={agents}
              selectedIds={allowedAgentIds}
              onChange={setAllowedAgentIds}
            />
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
              <span><strong className="font-semibold">Error:</strong> {error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!content.trim() || isSaving || restrictedMissingAgents}
              className="btn-primary-glow rounded-xl px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSaving ? 'Saving…' : 'Save memory'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface EditMemoryModalProps {
  memory: MemoryRecord | null;
  isSaving: boolean;
  error: string | null;
  agents?: AgentApiKeyRecord[];
  onClose: () => void;
  onSave: (payload: {
    id: string;
    title: string;
    summary: string;
    content?: string;
    tags: string[];
    subject: string;
    visibility?: MemoryVisibility;
    allowed_agent_ids?: string[];
  }) => void;
}

export function EditMemoryModal({
  memory,
  isSaving,
  error,
  agents = [],
  onClose,
  onSave,
}: EditMemoryModalProps) {
  const [title, setTitle] = useState(memory?.title || '');
  const [summary, setSummary] = useState(memory?.summary || '');
  const [content, setContent] = useState('');
  const [tagsRaw, setTagsRaw] = useState((memory?.tags || []).join(', '));
  const [subject, setSubject] = useState(memory?.subject || '');
  const [visibility, setVisibility] = useState<MemoryVisibility>(
    memory?.visibility === 'private' || memory?.visibility === 'restricted'
      ? memory.visibility
      : 'shared',
  );
  const [allowedAgentIds, setAllowedAgentIds] = useState<string[]>(
    Array.isArray(memory?.allowed_agent_ids) ? memory.allowed_agent_ids : [],
  );

  if (!memory) return null;

  const titleEmpty = !title.trim();
  const restrictedMissingAgents = visibility === 'restricted' && allowedAgentIds.length === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (titleEmpty || restrictedMissingAgents) return;
    onSave({
      id: memory.memory_id,
      title: title.trim(),
      summary: summary.trim(),
      content: content.trim() || undefined,
      tags: parseTagsInput(tagsRaw),
      subject: subject.trim(),
      visibility,
      allowed_agent_ids: visibility === 'restricted' ? allowedAgentIds : [],
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-memory-title"
      onClick={onClose}
    >
      <div
        className="glass-modal w-full max-w-lg rounded-3xl p-6 animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="edit-memory-title"
              className="text-xl font-semibold text-slate-900 dark:text-slate-100"
            >
              Edit memory
            </h2>
            <p className="mt-1 font-mono text-[11px] text-slate-500">
              {memory.memory_id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/10 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="edit-title"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Title <span className="text-red-600">*</span>
            </label>
            <input
              id="edit-title"
              type="text"
              required
              aria-invalid={titleEmpty}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="glass-input h-10 w-full rounded-xl px-3 text-sm"
            />
            {titleEmpty && (
              <p className="mt-1 text-[11px] text-red-700 dark:text-red-300">
                Title cannot be empty.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-summary"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Summary
            </label>
            <textarea
              id="edit-summary"
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="glass-input w-full resize-y rounded-xl px-3 py-2 text-sm leading-relaxed"
            />
          </div>

          <div>
            <label
              htmlFor="edit-content"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Replace full content (optional)
            </label>
            <textarea
              id="edit-content"
              rows={3}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Leave blank to keep existing embedded content"
              className="glass-input w-full resize-y rounded-xl px-3 py-2 text-sm leading-relaxed placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="edit-tags"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Tags (comma-separated)
              </label>
              <input
                id="edit-tags"
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                className="glass-input h-10 w-full rounded-xl px-3 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="edit-subject"
                className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Subject
              </label>
              <input
                id="edit-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="glass-input h-10 w-full rounded-xl px-3 text-sm"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="edit-visibility"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Visibility
            </label>
            <select
              id="edit-visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as MemoryVisibility)}
              className="glass-input h-10 w-full rounded-xl px-3 text-sm"
            >
              <option value="shared">Shared</option>
              <option value="private">Private</option>
              <option value="restricted">Restricted (specific agents)</option>
            </select>
          </div>

          {visibility === 'restricted' && (
            <AgentAccessPicker
              agents={agents}
              selectedIds={allowedAgentIds}
              onChange={setAllowedAgentIds}
            />
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
              <span><strong className="font-semibold">Error:</strong> {error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || titleEmpty || restrictedMissingAgents}
              className="btn-primary-glow rounded-xl px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSaving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface DeleteModalProps {
  memory: MemoryRecord | null;
  isDeleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function DeleteModal({
  memory,
  isDeleting,
  error,
  onClose,
  onConfirm,
}: DeleteModalProps) {
  if (!memory) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm dark:bg-black/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-modal-title"
      onClick={onClose}
    >
      <div
        className="glass-modal w-full max-w-md rounded-3xl p-6 animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-300">
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="delete-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Delete memory?
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              This will permanently remove{' '}
              <span className="font-medium text-slate-900 dark:text-slate-200">
                “{getDisplayTitle(memory)}”
              </span>{' '}
              from your memory workspace.
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3 py-2 text-xs text-red-900 dark:border-red-400/35 dark:border-l-red-400 dark:text-red-100"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
            <span><strong className="font-semibold">Error:</strong> {error}</span>
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="glass-btn rounded-xl px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-900 bg-red-950 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-900 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-400/60 dark:bg-red-950 dark:text-red-50 dark:hover:bg-red-900"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            {isDeleting ? 'Deleting…' : 'Delete permanently'}
          </button>
        </div>
      </div>
    </div>
  );
}
