"use client";

import { useState } from "react";
import { AdminAudioPlayer } from "@/components/admin/admin-audio-player";
import {
  adminFileStreamUrl,
  adminSessionArchiveUrl,
  type MediaFileRecord,
  type SessionMediaGroup,
} from "@/lib/admin-media";
import {
  AlertTriangle,
  Archive,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Eye,
  FileJson,
  FileText,
  FolderGit2,
  Image as ImageIcon,
  Layers,
  Mic,
  Trash2,
  User,
  ZoomIn,
} from "lucide-react";

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || isNaN(bytes)) return "—";
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(dateStr?: string): string {
  if (!dateStr) return "—";
  try {
    return new Date(dateStr).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dateStr;
  }
}

export function SessionMediaCard({
  group,
  onPreviewImage,
  onDeleteAudio,
  onDeleteAllSession,
  onDeleteSingleFile,
  onCopy,
  copiedKey,
  busy,
}: {
  group: SessionMediaGroup;
  onPreviewImage: (item: MediaFileRecord) => void;
  onDeleteAudio: (group: SessionMediaGroup) => void;
  onDeleteAllSession: (group: SessionMediaGroup) => void;
  onDeleteSingleFile: (item: MediaFileRecord) => void;
  onCopy: (text: string) => void;
  copiedKey: string | null;
  busy?: boolean;
}) {
  const [partsOpen, setPartsOpen] = useState(false);

  const allParts = [...group.micParts, ...group.recordingParts];
  const typeTags: string[] = [];
  if (group.primaryAudio) typeTags.push("1 audio");
  if (allParts.length > 0) typeTags.push(`${allParts.length} parts`);
  if (group.images.length > 0) typeTags.push(`${group.images.length} img`);
  if (group.cv.length > 0) typeTags.push(`${group.cv.length} CV`);
  if (group.transcriptBackups.length > 0) typeTags.push(`${group.transcriptBackups.length} backup`);

  return (
    <div className="rounded-xl border border-border/70 bg-card p-5 shadow-sm dark:border-white/[0.08] dark:bg-zinc-950/70 space-y-4">
      {/* Session Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/50 pb-3 dark:border-white/[0.06]">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-foreground truncate">
              {group.candidateName}
            </h3>
            {group.candidateEmail ? (
              <span className="font-mono text-[11px] text-muted-foreground truncate">
                {group.candidateEmail}
              </span>
            ) : null}
            {group.orphan ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-600 dark:text-rose-400"
                title="No matching session or candidate row exists in the database"
              >
                <AlertTriangle className="h-3 w-3" />
                Orphan
              </span>
            ) : null}
            {group.redundantPartKeys.length > 0 ? (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400"
                title="Complete assembled recording exists; chunk parts are safe to clean up"
              >
                <Layers className="h-3 w-3" />
                {group.redundantPartKeys.length} redundant parts ({formatBytes(group.redundantPartBytes)})
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
            {group.interviewTitle ? (
              <span className="flex items-center gap-1 text-foreground/90 font-medium">
                <User className="h-3 w-3 text-muted-foreground" />
                {group.interviewTitle}
              </span>
            ) : null}
            {group.projectName ? (
              <span className="flex items-center gap-1">
                <FolderGit2 className="h-3 w-3" />
                {group.projectName}
              </span>
            ) : null}
            {group.organizationName ? (
              <span className="flex items-center gap-1">
                <Building2 className="h-3 w-3" />
                {group.organizationName}
              </span>
            ) : null}
            {group.sessionId ? (
              <button
                type="button"
                onClick={() => onCopy(group.sessionId!)}
                className="inline-flex items-center gap-1 font-mono text-[10px] rounded bg-muted/50 px-1.5 py-0.5 hover:text-foreground transition-colors"
                title={`Copy session ID: ${group.sessionId}`}
              >
                {copiedKey === group.sessionId ? (
                  <Check className="h-2.5 w-2.5 text-emerald-500" />
                ) : (
                  <Copy className="h-2.5 w-2.5" />
                )}
                <span>session {group.sessionId.slice(0, 8)}</span>
              </button>
            ) : null}
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {formatDate(group.createdAt)}
            </span>
          </div>

          {/* Per-group summary */}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] font-mono text-muted-foreground">
            <span className="rounded bg-muted/50 px-1.5 py-0.5 text-foreground font-semibold">
              {group.totalFiles} {group.totalFiles === 1 ? "file" : "files"} · {formatBytes(group.totalSizeBytes)}
            </span>
            {typeTags.map((tag) => (
              <span key={tag} className="rounded border border-border/60 px-1.5 py-0.5 dark:border-white/[0.08]">
                {tag}
              </span>
            ))}
          </div>
        </div>

        {/* Session-level actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          {group.sessionId ? (
            <a
              href={adminSessionArchiveUrl(group.sessionId)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-background px-2.5 py-1.5 text-[11px] font-semibold text-foreground hover:border-primary/50 hover:text-primary dark:border-white/[0.08] dark:bg-zinc-900 transition-colors"
              title="Download primary audio, images, CVs, and transcript backups as a single ZIP"
            >
              <Archive className="h-3.5 w-3.5" />
              <span>Download All (.zip)</span>
            </a>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={() => onDeleteAllSession(group)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 disabled:opacity-50 transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete All ({group.totalFiles})</span>
          </button>
        </div>
      </div>

      {/* ONE primary audio player */}
      {group.primaryAudio ? (
        <AdminAudioPlayer
          audio={group.primaryAudio}
          onDelete={() => onDeleteAudio(group)}
          deleteDisabled={busy}
        />
      ) : null}

      {/* Collapsed Recording Parts (micpart-* / part-*) */}
      {allParts.length > 0 ? (
        <div className="rounded-lg border border-border/60 bg-muted/20 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setPartsOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <span className="flex items-center gap-2">
              {partsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              <Mic className="h-3.5 w-3.5 text-indigo-400" />
              <span>
                Recording parts ({allParts.length}) —{" "}
                {formatBytes(allParts.reduce((s, p) => s + p.size, 0))}
              </span>
              {group.redundantPartKeys.length > 0 ? (
                <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                  Redundant (complete recording present)
                </span>
              ) : (
                <span className="rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] text-indigo-500">
                  Source chunks for merged audio above
                </span>
              )}
            </span>
            <span className="text-[10px] font-mono">
              {partsOpen ? "Hide chunks" : "Expand"}
            </span>
          </button>

          {partsOpen ? (
            <div className="border-t border-border/50 dark:border-white/[0.06] divide-y divide-border/40 dark:divide-white/[0.04] max-h-64 overflow-y-auto">
              {allParts.map((part) => (
                <div
                  key={part.key}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-medium text-foreground truncate max-w-[300px]" title={part.name}>
                        {part.name}
                      </span>
                      {typeof part.partSeq === "number" ? (
                        <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
                          #{part.partSeq}
                        </span>
                      ) : null}
                      {typeof part.partElapsedSec === "number" ? (
                        <span className="font-mono text-[10px] text-muted-foreground">
                          @{part.partElapsedSec}s
                        </span>
                      ) : null}
                      {typeof part.partSeq === "number" && part.partSeq > 0 ? (
                        <span className="text-[10px] text-muted-foreground italic">
                          chunk (not standalone playable)
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {formatBytes(part.size)}
                    </span>
                    <a
                      href={adminFileStreamUrl(part.key, { download: true, filename: part.name })}
                      download={part.name}
                      className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted/60"
                      title="Download raw chunk"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onDeleteSingleFile(part)}
                      className="rounded p-1 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                      title="Delete chunk"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Secondary Media Grid: Images, CVs, Transcript Backups / Other */}
      {(group.images.length > 0 ||
        group.cv.length > 0 ||
        group.transcriptBackups.length > 0 ||
        group.raw.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {/* Proctoring Images */}
          {group.images.length > 0 ? (
            <div className="rounded-lg border border-border/60 bg-muted/20 p-3 space-y-2 dark:border-white/[0.05]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5 text-emerald-500">
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>Images ({group.images.length})</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {formatBytes(group.images.reduce((s, i) => s + i.size, 0))}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {group.images.slice(0, 9).map((img) => (
                  <div
                    key={img.key}
                    className="relative h-16 rounded-md overflow-hidden border border-border/50 bg-black/40 group/img"
                  >
                    <button
                      type="button"
                      onClick={() => onPreviewImage(img)}
                      className="block h-full w-full"
                      title={`Inspect ${img.name}`}
                    >
                      <img
                        src={img.signedUrl || adminFileStreamUrl(img.key)}
                        alt={img.name}
                        className="h-full w-full object-cover transition-transform group-hover/img:scale-105"
                        loading="lazy"
                      />
                      <span className="absolute inset-0 bg-black/40 opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center justify-center text-white">
                        <ZoomIn className="h-3.5 w-3.5" />
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSingleFile(img);
                      }}
                      className="absolute top-1 right-1 rounded bg-black/70 p-0.5 text-zinc-200 opacity-0 group-hover/img:opacity-100 hover:text-rose-400 transition-opacity"
                      title="Delete image"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
              {group.images.length > 9 ? (
                <p className="text-[10px] text-muted-foreground">
                  +{group.images.length - 9} more images (use Flat Table or Download All .zip)
                </p>
              ) : null}
            </div>
          ) : null}

          {/* CVs / Resumes */}
          {group.cv.length > 0 ? (
            <div className="rounded-lg border border-border/60 bg-muted/20 p-3 space-y-2 dark:border-white/[0.05]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5 text-blue-500">
                  <FileText className="h-3.5 w-3.5" />
                  <span>CV / Resume ({group.cv.length})</span>
                </span>
              </div>
              <div className="space-y-1.5">
                {group.cv.map((doc) => (
                  <div
                    key={doc.key}
                    className="flex items-center justify-between gap-2 rounded border border-border/50 bg-background/70 px-2.5 py-1.5 dark:border-white/[0.06]"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium truncate" title={doc.name}>
                        {doc.name}
                      </p>
                      <p className="text-[10px] font-mono text-muted-foreground">
                        {formatBytes(doc.size)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={adminFileStreamUrl(doc.key)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded p-1 text-primary hover:bg-primary/10"
                        title="Open CV"
                      >
                        <Eye className="h-3.5 w-3.5" />
                      </a>
                      <a
                        href={adminFileStreamUrl(doc.key, { download: true, filename: doc.name })}
                        download={doc.name}
                        className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted/60"
                        title="Download CV"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onDeleteSingleFile(doc)}
                        className="rounded p-1 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10"
                        title="Delete CV"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Transcript Backups (JSON) & Other */}
          {group.transcriptBackups.length > 0 || group.raw.length > 0 ? (
            <div className="rounded-lg border border-border/60 bg-muted/20 p-3 space-y-2 dark:border-white/[0.05]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold flex items-center gap-1.5 text-amber-500">
                  <FileJson className="h-3.5 w-3.5" />
                  <span>
                    Backups & Other ({group.transcriptBackups.length + group.raw.length})
                  </span>
                </span>
              </div>
              <div className="space-y-1.5">
                {[...group.transcriptBackups, ...group.raw].map((f) => (
                  <div
                    key={f.key}
                    className="flex items-center justify-between gap-2 rounded border border-border/50 bg-background/70 px-2.5 py-1.5 dark:border-white/[0.06]"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-medium truncate" title={f.name}>
                        {f.name}
                      </p>
                      <p className="text-[10px] font-mono text-muted-foreground">
                        {f.recordingRole === "transcript_backup" ? "JSON transcript backup" : f.contentType || "file"} · {formatBytes(f.size)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={adminFileStreamUrl(f.key, { download: true, filename: f.name })}
                        download={f.name}
                        className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted/60"
                        title="Download file"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onDeleteSingleFile(f)}
                        className="rounded p-1 text-muted-foreground hover:text-rose-500 hover:bg-rose-500/10"
                        title="Delete file"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
