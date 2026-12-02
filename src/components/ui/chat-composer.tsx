"use client";

import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUp,
  AtSign,
  Check,
  ChevronDown,
  FileText,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  Smile,
  Square,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface ComposerAttachmentItem {
  id: string;
  name: string;
  sizeBytes: number;
  subtitle?: string;
}

export interface ComposerModelItem {
  id: string;
  provider: string | null;
  model: string | null;
  label: string;
  description: string;
  level: 1 | 2 | 3;
}

export interface ComposerMentionItem {
  handle: string;
  name: string;
  hint?: string;
}

export interface ChatComposerProps {
  attachments?: ComposerAttachmentItem[];
  onRemoveAttachment?: (id: string) => void;
  onAttachFiles?: (files: File[]) => void;
  uploadingFiles?: boolean;
  mentions?: ComposerMentionItem[];
  models: ComposerModelItem[];
  selectedModelId: string;
  onSelectModel?: (item: ComposerModelItem) => void;
  sending?: boolean;
  onStop?: () => void;
  onSend: (text: string) => void;
  maxLength?: number;
  placeholder?: string;
  className?: string;
}

function LevelBars({ level, className }: { level: 1 | 2 | 3; className?: string }) {
  return (
    <span aria-hidden className={cn("flex h-3 items-end gap-[2px]", className)}>
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className={cn(
            "w-[3px] rounded-full",
            i === 1 ? "h-1.5" : i === 2 ? "h-2.5" : "h-3",
            i <= level ? "bg-zinc-800 dark:bg-zinc-100" : "bg-zinc-300 dark:bg-zinc-600",
          )}
        />
      ))}
    </span>
  );
}

const EMOJIS = ["👍", "🎉", "🙏", "🔥", "✨", "👀", "🚀", "💡"];

const formatSize = (b: number) =>
  b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / (1024 * 1024)).toFixed(1)} MB`;
const isImage = (n: string) => /\.(png|jpe?g|gif|webp|svg|avif|heic)$/i.test(n);

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const popoverMotion = {
  initial: { opacity: 0, y: 6, scale: 0.97 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 6, scale: 0.97 },
  transition: { duration: 0.15 },
};

const POPOVER =
  "absolute bottom-full z-40 mb-2 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg shadow-zinc-200/50 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/40";

const TOOL_BTN =
  "grid h-8 w-8 place-items-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/60 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200";

export function ChatComposer({
  attachments = [],
  onRemoveAttachment,
  onAttachFiles,
  uploadingFiles = false,
  mentions = [],
  models,
  selectedModelId,
  onSelectModel,
  sending = false,
  onStop,
  onSend,
  maxLength = 4000,
  placeholder = "Ask anything, drop CVs, or @mention a workspace scope…",
  className,
}: ChatComposerProps) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const emoji = usePopover();
  const modelPop = usePopover();
  const uid = useId();

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);

  const before = text.slice(0, caret);
  const mentionMatch = /(^|\s)@([\w-]*)$/.exec(before);
  const mentionQuery = mentionMatch ? mentionMatch[2].toLowerCase() : null;
  const mentionOptions =
    mentionQuery !== null
      ? mentions.filter((m) => m.handle.startsWith(mentionQuery) || m.name.toLowerCase().includes(mentionQuery))
      : [];
  const mentionOpen = mentionQuery !== null && !mentionDismissed && mentionOptions.length > 0;
  const activeMention = Math.min(mentionIndex, Math.max(0, mentionOptions.length - 1));

  const insertAt = (insert: string, replaceFrom = caret) => {
    const next = (text.slice(0, replaceFrom) + insert + text.slice(caret)).slice(0, maxLength);
    const pos = Math.min(replaceFrom + insert.length, next.length);
    setText(next);
    setCaret(pos);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const pickMention = (m: ComposerMentionItem) => {
    const start = caret - (mentionQuery?.length ?? 0) - 1;
    insertAt(`@${m.handle} `, start);
    setMentionIndex(0);
  };

  const submit = () => {
    const body = text.trim();
    if ((!body && !attachments.length) || sending || uploadingFiles) return;
    const messageText = body || `Analyze the ${attachments.length} attached file(s) and suggest next actions.`;
    setText("");
    setCaret(0);
    onSend(messageText);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const d = e.key === "ArrowDown" ? 1 : -1;
        setMentionIndex((activeMention + d + mentionOptions.length) % mentionOptions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickMention(mentionOptions[activeMention]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionDismissed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  const currentModel = models.find((m) => m.id === selectedModelId) ?? models[0];
  const canSend = (text.trim().length > 0 || attachments.length > 0) && !sending && !uploadingFiles;
  const nearLimit = text.length > maxLength * 0.9;
  const showCounter = text.length >= maxLength * 0.75;

  return (
    <div className={cn("w-full", className)}>
      <div
        className={cn(
          "relative rounded-2xl border bg-zinc-50/80 transition-colors",
          "focus-within:border-zinc-300 focus-within:bg-white focus-within:ring-4 focus-within:ring-zinc-900/[0.04]",
          "dark:bg-zinc-800/45 dark:focus-within:border-zinc-600 dark:focus-within:bg-zinc-900 dark:focus-within:ring-white/[0.04]",
          "border-zinc-200 dark:border-zinc-700",
        )}
      >
        <AnimatePresence>
          {mentionOpen && (
            <motion.ul
              {...popoverMotion}
              id={`${uid}-mentions`}
              role="listbox"
              aria-label="Mention a scope"
              className={cn(POPOVER, "left-2 w-60")}
            >
              {mentionOptions.map((m, i) => (
                <li key={m.handle} role="option" aria-selected={i === activeMention}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setMentionIndex(i)}
                    onClick={() => pickMention(m)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                      i === activeMention ? "bg-zinc-100 dark:bg-zinc-800" : "hover:bg-zinc-50 dark:hover:bg-zinc-800/60",
                    )}
                  >
                    <span className="grid h-6 w-6 place-items-center rounded-md bg-primary/10 text-[11px] font-semibold text-primary">
                      @
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">{m.name}</span>
                      {m.hint ? <span className="block truncate text-[10px] text-zinc-400">{m.hint}</span> : null}
                    </span>
                    <span className="text-[11px] text-zinc-400 dark:text-zinc-500">@{m.handle}</span>
                  </button>
                </li>
              ))}
            </motion.ul>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {attachments.length > 0 && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="flex flex-wrap gap-1.5 px-2.5 pt-2.5">
                <AnimatePresence initial={false}>
                  {attachments.map((a) => {
                    const Icon = isImage(a.name) ? ImageIcon : FileText;
                    return (
                      <motion.span
                        key={a.id}
                        layout
                        initial={{ opacity: 0, scale: 0.85 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.12 } }}
                        className="flex h-8 items-center gap-2 rounded-xl border border-zinc-200 bg-white pl-1 pr-1 text-xs dark:border-zinc-700 dark:bg-zinc-900"
                      >
                        <span
                          className={cn(
                            "grid h-6 w-6 place-items-center rounded-lg",
                            isImage(a.name)
                              ? "bg-violet-50 text-violet-600 dark:bg-violet-500/10 dark:text-violet-400"
                              : "bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-400",
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="max-w-[130px] truncate font-medium text-zinc-700 dark:text-zinc-200">
                          {a.subtitle ? `${a.subtitle} (${a.name})` : a.name}
                        </span>
                        <span className="text-[11px] text-zinc-400 dark:text-zinc-500">{formatSize(a.sizeBytes)}</span>
                        {onRemoveAttachment ? (
                          <button
                            type="button"
                            aria-label={`Remove ${a.name}`}
                            onClick={() => onRemoveAttachment(a.id)}
                            className="grid h-5 w-5 place-items-center rounded-md text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        ) : null}
                      </motion.span>
                    );
                  })}
                </AnimatePresence>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <label htmlFor={`${uid}-input`} className="sr-only">
          Message
        </label>
        <textarea
          ref={textareaRef}
          id={`${uid}-input`}
          rows={1}
          value={text}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-autocomplete="list"
          aria-controls={mentionOpen ? `${uid}-mentions` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setMentionDismissed(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          className="block max-h-[120px] min-h-[44px] w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-sm leading-relaxed text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-50 dark:placeholder:text-zinc-500"
        />

        <div className="flex items-center gap-0.5 px-1.5 pb-1.5">
          {onAttachFiles ? (
            <>
              <button
                type="button"
                aria-label="Attach CV or document files"
                title="Upload CV / JD / Doc (PDF, DOCX)"
                disabled={uploadingFiles}
                onClick={() => fileRef.current?.click()}
                className={TOOL_BTN}
              >
                {uploadingFiles ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".pdf,.docx,.doc,.txt,.md,.csv"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(e) => {
                  const list = Array.from(e.target.files ?? []);
                  if (list.length) onAttachFiles(list);
                  e.target.value = "";
                  textareaRef.current?.focus();
                }}
              />
            </>
          ) : null}

          <div ref={emoji.ref} className="relative">
            <button
              type="button"
              aria-label="Insert emoji"
              aria-expanded={emoji.open}
              onClick={() => emoji.setOpen((o) => !o)}
              className={cn(TOOL_BTN, emoji.open && "bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200")}
            >
              <Smile className="h-4 w-4" />
            </button>
            <AnimatePresence>
              {emoji.open && (
                <motion.div {...popoverMotion} className={cn(POPOVER, "left-0 grid w-[168px] grid-cols-4 gap-0.5")}>
                  {EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      aria-label={`Insert ${em}`}
                      onClick={() => {
                        insertAt(em);
                        emoji.setOpen(false);
                      }}
                      className="grid h-9 w-9 place-items-center rounded-lg text-lg transition-transform hover:scale-110 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      {em}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {mentions.length > 0 ? (
            <button
              type="button"
              aria-label="Mention workspace scope"
              title="Target a scope (@batches, @sessions, @docs)"
              onClick={() => {
                const needsSpace = caret > 0 && !/\s/.test(text[caret - 1] ?? "");
                insertAt(needsSpace ? " @" : "@");
                setMentionDismissed(false);
              }}
              className={TOOL_BTN}
            >
              <AtSign className="h-4 w-4" />
            </button>
          ) : null}

          {models.length > 0 && currentModel ? (
            <div ref={modelPop.ref} className="relative ml-0.5 min-w-0">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={modelPop.open}
                aria-label={`Model: ${currentModel.label}`}
                onClick={() => modelPop.setOpen((o) => !o)}
                className="flex h-8 max-w-[180px] items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <LevelBars level={currentModel.level} />
                <span className="truncate">{currentModel.label}</span>
                <ChevronDown className={cn("h-3 w-3 shrink-0 text-zinc-400 transition-transform", modelPop.open && "rotate-180")} />
              </button>
              <AnimatePresence>
                {modelPop.open && (
                  <motion.div
                    {...popoverMotion}
                    role="listbox"
                    aria-label="Choose BYOK model"
                    className={cn(POPOVER, "left-0 max-h-80 w-72 overflow-y-auto")}
                  >
                    {models.map((m, idx) => (
                      <Fragment key={m.id}>
                        {m.provider && m.provider !== models[idx - 1]?.provider ? (
                          <div className="sticky top-0 z-10 -mx-1 bg-white/95 px-3 pb-1 dark:bg-zinc-900/95 pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-400 backdrop-blur dark:text-zinc-500">
                            {m.label.split(" · ")[0]}
                          </div>
                        ) : null}
                        <button
                          type="button"
                          role="option"
                          aria-selected={m.id === currentModel.id}
                          onClick={() => {
                            onSelectModel?.(m);
                            modelPop.setOpen(false);
                            textareaRef.current?.focus();
                          }}
                          className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <LevelBars level={m.level} className="mt-1 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium text-zinc-800 dark:text-zinc-100">
                              {m.provider ? (m.model ?? m.label) : m.label}
                            </span>
                            <span className="block truncate text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">{m.description}</span>
                          </span>
                          {m.id === currentModel.id && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />}
                        </button>
                      </Fragment>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ) : null}

          <span
            className={cn(
              "ml-auto mr-1.5 hidden text-[11px] tabular-nums transition-colors sm:inline",
              nearLimit ? "text-amber-500 dark:text-amber-400" : "text-zinc-400 dark:text-zinc-500",
            )}
            aria-live="polite"
            aria-label={showCounter ? `${text.length} of ${maxLength} characters` : undefined}
          >
            {showCounter ? `${text.length}/${maxLength}` : null}
          </span>

          <motion.button
            type="button"
            onClick={sending ? onStop : submit}
            disabled={!sending && !canSend}
            aria-label={sending ? "Stop generating" : "Send message"}
            whileTap={{ scale: 0.92 }}
            animate={{ borderRadius: sending ? 10 : 999 }}
            transition={{ type: "spring", stiffness: 500, damping: 30 }}
            className={cn(
              "relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden transition-colors",
              sending
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : canSend
                  ? "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                  : "cursor-not-allowed bg-zinc-200 text-zinc-400 dark:bg-zinc-800 dark:text-zinc-500",
            )}
          >
            {sending && (
              <motion.span
                aria-hidden
                className="absolute inset-0 rounded-[inherit] border-2 border-transparent border-t-white/70 dark:border-t-zinc-900/60"
                animate={{ rotate: 360 }}
                transition={{ duration: 0.9, repeat: Infinity, ease: "linear" }}
              />
            )}
            <AnimatePresence mode="popLayout" initial={false}>
              {sending ? (
                <motion.span
                  key="stop"
                  initial={{ scale: 0, rotate: -90 }}
                  animate={{ scale: 1, rotate: 0 }}
                  exit={{ scale: 0 }}
                  transition={{ type: "spring", stiffness: 500, damping: 24 }}
                >
                  <Square className="h-3 w-3 fill-current" />
                </motion.span>
              ) : (
                <motion.span
                  key="send"
                  initial={{ scale: 0, y: 6 }}
                  animate={{ scale: 1, y: 0 }}
                  exit={{ scale: 0, y: -6 }}
                  transition={{ type: "spring", stiffness: 500, damping: 24 }}
                >
                  <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        </div>
      </div>
      <p className="mt-1.5 text-center text-[11px] text-zinc-400 dark:text-zinc-500">
        <kbd className="font-sans font-medium text-zinc-500 dark:text-zinc-400">Enter</kbd> send ·{" "}
        <kbd className="font-sans font-medium text-zinc-500 dark:text-zinc-400">Ctrl+/</kbd> or{" "}
        <kbd className="font-sans font-medium text-zinc-500 dark:text-zinc-400">Alt+A</kbd> toggle ·{" "}
        <kbd className="font-sans font-medium text-zinc-500 dark:text-zinc-400">Ctrl+K</kbd> commands
      </p>
    </div>
  );
}

export default ChatComposer;
