"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { CODE_LANGUAGES } from "@/lib/code-languages";
import type { BoardKind, CodingTask } from "@/lib/round-two/boards";
import { trpc } from "@/lib/trpc/client";
import { cn } from "@/lib/utils";
import { BookmarkPlus, Loader2, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";

const SELECT = "h-9 rounded-md border bg-background px-2 text-sm";

function LanguageSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className={SELECT} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Language">
      {CODE_LANGUAGES.map((l) => (
        <option key={l.id} value={l.id}>
          {l.label}
        </option>
      ))}
    </select>
  );
}

/** Pick the live coding task: question bank (CODING items), typed by the panel, or AI-written. */
export function CodingTaskDialog({
  roundTwoId,
  kind,
  open,
  onOpenChange,
  onPick,
  busy,
}: {
  roundTwoId: string;
  /** "coding" = editor task (bank / typed / AI), "whiteboard" = drawing task (typed). */
  kind: BoardKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Send the task to the candidate's screen. */
  onPick: (task: CodingTask) => void;
  busy?: boolean;
}) {
  const drawing = kind === "whiteboard";
  const [tab, setTab] = useState(drawing ? "typed" : "bank");
  const bank = trpc.roundTwo.codingTasks.useQuery({ id: roundTwoId }, { enabled: open && !drawing, staleTime: 60_000, refetchOnWindowFocus: false });
  const [picked, setPicked] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [language, setLanguage] = useState("python");
  const [starter, setStarter] = useState("");
  const [hint, setHint] = useState("");
  const [aiTask, setAiTask] = useState<CodingTask | null>(null);
  const generate = trpc.roundTwo.generateCodingTask.useMutation({ onSuccess: (t) => setAiTask(t) });

  const utils = trpc.useUtils();
  const saved = trpc.roundTwo.savedTasks.useQuery({ id: roundTwoId }, { enabled: open, refetchInterval: 10_000 });
  const refreshSaved = () => utils.roundTwo.savedTasks.invalidate({ id: roundTwoId });
  const save = trpc.roundTwo.saveTask.useMutation({ onSuccess: refreshSaved });
  const remove = trpc.roundTwo.removeSavedTask.useMutation({ onSuccess: refreshSaved });
  const [savedId, setSavedId] = useState<string | null>(null);
  const savedList = saved.data?.filter((s) => s.task.kind === kind) ?? [];
  const savedTask = savedList.find((s) => s.savedId === savedId)?.task ?? null;

  const bankTask = bank.data?.find((t) => t.id === picked) ?? null;
  const typedTask: CodingTask | null = prompt.trim()
    ? { id: `typed-${Date.now().toString(36)}`, kind, source: "typed", title: title.trim() || prompt.trim().split("\n")[0].slice(0, 80), prompt: prompt.trim(), language, starter: starter.trim() ? starter : null }
    : null;
  const draft = tab === "bank" ? bankTask : tab === "typed" ? typedTask : aiTask;
  // A saved question picked from the side list wins until the panel touches the tabs again.
  const chosen = savedTask ?? draft;
  const isSaved = !!draft && savedList.some((s) => s.task.prompt === draft.prompt);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-auto">
        <DialogHeader>
          <DialogTitle>{drawing ? "Give a drawing task" : "Give a coding task"}</DialogTitle>
          <DialogDescription>
            {drawing
              ? "The whiteboard opens on the candidate's screen with your question. They draw and submit; you follow live."
              : "The editor opens on the candidate's screen with your question. They write the code and submit; you follow live."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
        <Tabs className="min-w-0" value={tab} onValueChange={(v) => { setTab(v); setSavedId(null); }} onPointerDownCapture={() => setSavedId(null)}>
          {!drawing && (
            <TabsList>
              <TabsTrigger value="bank">Question bank</TabsTrigger>
              <TabsTrigger value="typed">Write one</TabsTrigger>
              <TabsTrigger value="ai">AI</TabsTrigger>
            </TabsList>
          )}
          <TabsContent value="bank" className="max-h-[50vh] space-y-2 overflow-auto">
            {bank.isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            {bank.error && <p className="text-sm text-destructive">{bank.error.message}</p>}
            {bank.data?.length === 0 && <p className="text-sm text-muted-foreground">No CODING questions in your question bank yet.</p>}
            {bank.data?.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPicked(t.id)}
                className={cn("w-full rounded-lg border p-3 text-left text-sm", picked === t.id ? "border-primary bg-primary/5" : "hover:bg-muted/50")}
              >
                <div className="font-medium">{t.title}</div>
                <div className="line-clamp-2 text-xs text-muted-foreground">{t.prompt}</div>
                <div className="mt-1 text-xs text-muted-foreground">{t.language}{t.starter ? " · starter code" : ""}</div>
              </button>
            ))}
          </TabsContent>
          <TabsContent value="typed" className="space-y-2">
            <Input placeholder="Title (optional)" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
            <Textarea placeholder={drawing ? "What should they draw? e.g. the architecture of a URL shortener" : "Problem statement"} rows={5} value={prompt} maxLength={4000} onChange={(e) => setPrompt(e.target.value)} />
            {!drawing && (
              <>
                <LanguageSelect value={language} onChange={setLanguage} />
                <Textarea placeholder="Starter code (optional)" rows={5} className="font-mono text-xs" value={starter} maxLength={20000} onChange={(e) => setStarter(e.target.value)} />
              </>
            )}
          </TabsContent>
          <TabsContent value="ai" className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <Input className="min-w-0 flex-1" placeholder="What to test (optional), e.g. arrays, SQL joins, debouncing" value={hint} maxLength={600} onChange={(e) => setHint(e.target.value)} />
              <LanguageSelect value={language} onChange={setLanguage} />
              <Button type="button" variant="secondary" disabled={generate.isLoading} onClick={() => generate.mutate({ id: roundTwoId, hint, language })}>
                {generate.isLoading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1.5 h-4 w-4" />}
                Generate
              </Button>
            </div>
            {generate.error && <p className="text-sm text-destructive">{generate.error.message}</p>}
            {aiTask && (
              <div className="max-h-[40vh] overflow-auto rounded-lg border p-3 text-sm">
                <div className="font-medium">{aiTask.title}</div>
                <div className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{aiTask.prompt}</div>
                {aiTask.starter && <pre className="mt-2 overflow-auto rounded bg-muted p-2 text-xs">{aiTask.starter}</pre>}
              </div>
            )}
          </TabsContent>
        </Tabs>
          <aside className="min-w-0 space-y-2 border-t pt-3 md:border-l md:border-t-0 md:pl-4 md:pt-0">
            <div className="text-sm font-medium">Saved for later ({savedList.length})</div>
            {saved.error && <p className="text-xs text-destructive">{saved.error.message}</p>}
            {saved.data && !savedList.length && <p className="text-xs text-muted-foreground">Questions you save for this interview show here.</p>}
            <div className="max-h-[50vh] space-y-2 overflow-auto">
              {savedList.map((s) => (
                <div key={s.savedId} className={cn("flex items-start gap-1 rounded-lg border p-2", savedId === s.savedId ? "border-primary bg-primary/5" : "hover:bg-muted/50")}>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setSavedId(savedId === s.savedId ? null : s.savedId)}>
                    <div className="text-sm font-medium">{s.task.title}</div>
                    <div className={cn("whitespace-pre-wrap text-xs text-muted-foreground", savedId !== s.savedId && "line-clamp-2")}>{s.task.prompt}</div>
                  </button>
                  <button type="button" aria-label={`Remove ${s.task.title}`} className="shrink-0 p-1 text-muted-foreground hover:text-destructive" onClick={() => remove.mutate({ id: roundTwoId, savedId: s.savedId })}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </aside>
        </div>
        {(save.error || remove.error) && <p className="text-sm text-destructive">{(save.error ?? remove.error)?.message}</p>}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" variant="secondary" disabled={!draft || isSaved || !!savedTask || save.isLoading} onClick={() => draft && save.mutate({ id: roundTwoId, task: draft })}>
            <BookmarkPlus className="mr-1.5 h-4 w-4" />
            {isSaved ? "Saved" : "Save for later"}
          </Button>
          <Button type="button" disabled={!chosen || busy} onClick={() => {
              if (!chosen) return;
              onPick(chosen);
              setPicked(null);
              setTitle("");
              setPrompt("");
              setStarter("");
              setAiTask(null);
              setSavedId(null);
            }}
          >
            {busy ? "Sending…" : "Send to candidate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
