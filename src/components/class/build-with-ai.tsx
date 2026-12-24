"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  EyeOff,
  FilePlus2,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ColleagueReviewPanel } from "@/components/class/colleague-review-panel";
import {
  UnitDraftEditor,
  blankDrafts,
  toDrafts,
  validateDrafts,
  type DraftErrors,
  type UnitDrafts,
} from "@/components/class/unit-draft-editor";
import { reviewSummaryLabel, type ReviewSummary } from "@/lib/unit-review";

type Outline = {
  title: string;
  objectives: string[];
  lessons: { title: string; summary: string }[];
};
type Review = {
  summary: string;
  clarityScore: number;
  gradeLevelFit: "below" | "on_level" | "above";
  sourceSafety: "pass" | "flagged";
  findings: { target: string; severity: "info" | "warn" | "fix"; issue: string; suggestion?: string }[];
};
type Run = {
  kind: string;
  id: string;
  status: string;
  input?: { topic?: string } | null;
  outline?: Outline | null;
  drafts?: unknown;
  /** The AI reviewer's advisory notes. */
  review?: Review | null;
  /** A colleague's review; present in the saved units list only. */
  colleagueReview?: ReviewSummary | null;
  error?: string | null;
  createdAt?: string;
  updatedAt: string;
};
type Notice = { kind: "ok" | "error" | "conflict"; text: string };
type View = "home" | "generate" | "running" | "editor";

const GRADE_FIT_LABEL: Record<Review["gradeLevelFit"], string> = {
  below: "Below grade level",
  on_level: "On grade level",
  above: "Above grade level",
};
const SEVERITY_STYLE: Record<Review["findings"][number]["severity"], string> = {
  fix: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300",
  warn: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
  info: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
};

function runTitle(run: Pick<Run, "outline" | "input" | "drafts">): string {
  const drafts = toDrafts(run.drafts);
  return (
    run.outline?.title?.trim() ||
    drafts?.material.title.trim() ||
    run.input?.topic?.trim() ||
    drafts?.assignments[0]?.title.trim() ||
    "Untitled unit"
  );
}

function formatWhen(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function errorText(body: Record<string, unknown>, fallback: string): string {
  const err = body.error;
  if (typeof err === "string" && err) return err;
  if (Array.isArray(err)) {
    const messages = err
      .map((e) => (e && typeof e === "object" && "message" in e ? String(e.message) : ""))
      .filter(Boolean);
    if (messages.length) return messages.join("; ");
  }
  const run = body.run as { error?: unknown } | undefined;
  if (run && typeof run.error === "string" && run.error) return run.error;
  return fallback;
}

const progress: Record<string, string> = {
  PENDING: "Queued for generation",
  PLANNING: "1 of 3 · Planning lessons",
  AUTHORING: "2 of 3 · Writing assignments and materials",
  REVIEWING: "3 of 3 · Checking drafts",
};

function StatusFlag({ status }: { status: string }) {
  if (status === "PUBLISHED") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-400">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
        Released
      </span>
    );
  }
  if (status === "REVIEW") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300">
        <EyeOff className="h-3.5 w-3.5" aria-hidden />
        Hidden draft
      </span>
    );
  }
  if (status === "FAILED") {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
        Failed
      </span>
    );
  }
  return <span className="text-xs font-semibold text-slate-500">In progress</span>;
}

/**
 * Unit Builder panel. Teacher-only: the page renders it only for class
 * teachers and every endpoint it calls re-checks the membership role.
 *
 * Drafts stay hidden from students until the teacher saves and then
 * explicitly releases that exact saved version.
 */
export function BuildWithAi({
  classId,
  open,
  onClose,
  onPublished,
}: {
  classId: string;
  open: boolean;
  onClose: () => void;
  onPublished: () => void;
}) {
  const base = `/api/classes/${classId}/agent/runs`;

  const [view, setView] = useState<View>("home");
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [runsError, setRunsError] = useState("");
  const [form, setForm] = useState({ topic: "", gradeLevel: "", standards: "", assignmentCount: 3 });
  const [formError, setFormError] = useState("");

  // The unit open in the editor. `run` is null for a manual unit not yet saved.
  const [run, setRun] = useState<Run | null>(null);
  const [drafts, setDrafts] = useState<UnitDrafts | null>(null);
  const [savedJson, setSavedJson] = useState("");
  const [errors, setErrors] = useState<DraftErrors>({});
  const [busy, setBusy] = useState<null | "saving" | "releasing" | "reloading">(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reviewed, setReviewed] = useState(false);

  const headingRef = useRef<HTMLHeadingElement>(null);

  const published = run?.status === "PUBLISHED";
  const dirty = drafts !== null && !published && JSON.stringify(drafts) !== savedJson;

  const loadRuns = useCallback(async (after?: string) => {
    setLoadingRuns(true);
    setRunsError("");
    try {
      const res = await fetch(after ? base + "?cursor=" + encodeURIComponent(after) : base);
      const body = await readJson(res);
      if (!res.ok) {
        setRunsError(errorText(body, "Could not load saved units."));
        return;
      }
      const page = Array.isArray(body.runs) ? (body.runs as Run[]) : [];
      setRuns(previous => {
        if (!after || !previous) return page;
        const seen = new Set(previous.map(r => r.id));
        return [...previous, ...page.filter(r => !seen.has(r.id))];
      });
      setCursor(typeof body.nextCursor === "string" ? body.nextCursor : null);
    } catch {
      setRunsError("Could not load saved units. Check your connection.");
    } finally {
      setLoadingRuns(false);
    }
  }, [base]);

  useEffect(() => {
    if (open) loadRuns();
  }, [open, loadRuns]);

  useEffect(() => {
    if (open) headingRef.current?.focus();
  }, [open, view]);

  // Warn before a tab close or reload throws away unsaved edits.
  useEffect(() => {
    if (!open || !dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [open, dirty]);

  const activeId = open && view === "running" && run?.status !== "FAILED" ? run?.id : null;
  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    let timer: number;
    async function poll() {
      try {
        const res = await fetch(`${base}/${activeId}`, { signal: controller.signal, cache: "no-store" });
        const next = (await readJson(res)).run as Run | undefined;
        if (controller.signal.aborted) return;
        if (!res.ok || !next) {
          if (res.status >= 500) throw new Error();
          setNotice({ kind: "error", text: "This build is no longer available." });
          return;
        }
        setRun(next);
        setNotice(null);
        if (next.status === "REVIEW" || next.status === "PUBLISHED") {
          const content = toDrafts(next.drafts);
          if (!content) {
            setNotice({ kind: "error", text: "The saved draft could not be read." });
            return;
          }
          setDrafts(content);
          setSavedJson(JSON.stringify(content));
          setErrors({});
          setView("editor");
          return;
        }
        if (next.status === "FAILED") return;
      } catch {
        if (controller.signal.aborted) return;
        setNotice({ kind: "error", text: "Connection lost. Checking again shortly…" });
      }
      timer = window.setTimeout(poll, 2500);
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [activeId, base]);

  if (!open) return null;

  async function retryBuild() {
    if (!run || busy) return;
    setBusy("reloading");
    setNotice(null);
    try {
      const res = await fetch(`${base}/${run.id}/retry`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const body = await readJson(res);
      if (!res.ok || !body.run) {
        setNotice({ kind: "error", text: errorText(body, "Could not restart this build.") });
        return;
      }
      setRun(body.run as Run);
    } catch {
      setNotice({ kind: "error", text: "Check Saved units before trying again." });
    } finally {
      setBusy(null);
    }
  }

  function resetReleaseConfirm() {
    setConfirming(false);
    setReviewed(false);
  }

  function openEditor(next: Run | null, nextDrafts: UnitDrafts, saved: boolean) {
    setRun(next);
    setDrafts(nextDrafts);
    setSavedJson(saved ? JSON.stringify(nextDrafts) : "");
    setErrors({});
    setNotice(null);
    resetReleaseConfirm();
    setView("editor");
  }

  /** Adopt a run returned by the API as the new saved baseline. */
  function adoptRun(next: Run, fallback: UnitDrafts) {
    const nextDrafts = toDrafts(next.drafts) ?? fallback;
    setRun(next);
    setDrafts(nextDrafts);
    setSavedJson(JSON.stringify(nextDrafts));
  }

  function confirmDiscard(): boolean {
    return !dirty || window.confirm("Discard your unsaved edits to this unit?");
  }

  function backToHome() {
    if (!confirmDiscard()) return;
    setRun(null);
    setDrafts(null);
    setNotice(null);
    resetReleaseConfirm();
    setView("home");
    loadRuns();
  }

  function close() {
    if (!confirmDiscard()) return;
    setRun(null);
    setDrafts(null);
    setNotice(null);
    resetReleaseConfirm();
    setView("home");
    onClose();
  }

  function updateDrafts(next: UnitDrafts) {
    setDrafts(next);
    resetReleaseConfirm();
    if (notice?.kind === "ok") setNotice(null);
    // Once errors are showing, keep them live so they clear as fields are fixed.
    if (Object.keys(errors).length > 0) setErrors(validateDrafts(next));
  }

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    setView("running");
    try {
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: form.topic.trim(),
          ...(form.gradeLevel.trim() ? { gradeLevel: form.gradeLevel.trim() } : {}),
          ...(form.standards.trim() ? { standards: form.standards.trim() } : {}),
          assignmentCount: form.assignmentCount,
        }),
      });
      const body = await readJson(res);
      const created = body.run as Run | undefined;
      if (!res.ok || !created) {
        setFormError(errorText(body, "The build failed. Nothing was posted to the class."));
        setView("generate");
        return;
      }
      setRun(created);
    } catch {
      setFormError(
        "The build did not finish. Check your connection, then look under Saved units before trying again."
      );
      setView("generate");
    }
  }

  async function save() {
    if (!drafts || published || busy) return;
    const found = validateDrafts(drafts);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setNotice({ kind: "error", text: "Fix the highlighted fields, then save again." });
      return;
    }
    setBusy("saving");
    setNotice(null);
    try {
      const res = run
        ? await fetch(`${base}/${run.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ drafts, updatedAt: run.updatedAt }),
          })
        : await fetch(base, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ drafts }),
          });
      const body = await readJson(res);
      if (res.status === 409) {
        setNotice({
          kind: "conflict",
          text: "This unit was changed somewhere else since you opened it. Your edits are not saved.",
        });
        return;
      }
      const saved = body.run as Run | undefined;
      if (!res.ok || !saved) {
        setNotice({ kind: "error", text: errorText(body, "Could not save. Your edits are still here.") });
        return;
      }
      adoptRun(saved, drafts);
      setNotice({ kind: "ok", text: "Saved as a hidden draft. Students cannot see it and no notices were sent." });
    } catch {
      setNotice({ kind: "error", text: "Could not save. Check your connection; your edits are still here." });
    } finally {
      setBusy(null);
    }
  }

  async function release() {
    if (!run || !drafts || dirty || published || busy || !reviewed) return;
    setBusy("releasing");
    setNotice(null);
    try {
      const res = await fetch(`${base}/${run.id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updatedAt: run.updatedAt }),
      });
      const body = await readJson(res);
      if (res.status === 409) {
        resetReleaseConfirm();
        setNotice({
          kind: "conflict",
          text: "Nothing was released: this unit was changed or released somewhere else. Reload it and review again.",
        });
        return;
      }
      if (!res.ok) {
        setNotice({ kind: "error", text: errorText(body, "Release failed. Nothing was posted.") });
        return;
      }
      const released = (body.run as Run | undefined) ?? { ...run, status: "PUBLISHED" };
      adoptRun(released, drafts);
      resetReleaseConfirm();
      setNotice({ kind: "ok", text: "Released. The unit is now posted in Classwork for students." });
      onPublished();
    } catch {
      setNotice({
        kind: "error",
        text: "The release request did not finish. Reload this unit to check whether it was posted before trying again.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function reload() {
    if (!run || busy) return;
    if (dirty && !window.confirm("Reloading replaces your unsaved edits with the saved version. Continue?")) {
      return;
    }
    setBusy("reloading");
    try {
      const res = await fetch(`${base}/${run.id}`);
      const body = await readJson(res);
      const fresh = body.run as Run | undefined;
      const freshDrafts = toDrafts(fresh?.drafts);
      if (!res.ok || !fresh || !freshDrafts) {
        setNotice({ kind: "error", text: errorText(body, "Could not reload this unit.") });
        return;
      }
      openEditor(fresh, freshDrafts, true);
      setNotice({ kind: "ok", text: "Loaded the latest saved version." });
    } catch {
      setNotice({ kind: "error", text: "Could not reload this unit. Check your connection." });
    } finally {
      setBusy(null);
    }
  }

  const outline = run?.outline ?? null;
  const review = run?.review ?? null;

  return (
    <Card className="animate-slide-up" role="region" aria-label="Unit Builder">
      <CardContent className="space-y-5 p-4 pt-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow">Unit Builder</p>
            <h3
              ref={headingRef}
              tabIndex={-1}
              className="mt-1 break-words font-display text-xl font-semibold tracking-tight outline-none"
            >
              {view === "editor" && drafts
                ? run
                  ? runTitle({ ...run, drafts })
                  : "New unit"
                : view === "generate" || view === "running"
                  ? "Generate a unit with AI"
                  : "Build a unit"}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {view !== "home" && (view !== "running" || (run && !busy)) && (
              <Button type="button" size="sm" variant="outline" onClick={backToHome}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                Saved units
              </Button>
            )}
            {(view !== "running" || (run && !busy)) && (
              <Button type="button" size="sm" variant="ghost" onClick={close}>
                <X className="h-3.5 w-3.5" aria-hidden />
                Close
              </Button>
            )}
          </div>
        </div>

        {view === "home" && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setFormError("");
                  setView("generate");
                }}
                className="rounded-xl border border-slate-200 bg-white/70 p-4 text-left transition-colors hover:border-teal-600 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-700 dark:bg-slate-900/50 dark:hover:border-teal-400 dark:hover:bg-teal-950/30"
              >
                <Sparkles className="h-5 w-5 text-teal-700 dark:text-teal-400" aria-hidden />
                <p className="mt-2 font-display font-semibold tracking-tight">Generate with AI</p>
                <p className="mt-1 text-sm text-slate-500">
                  Drafts an outline, assignments and a reading from a topic. You review everything first.
                </p>
              </button>
              <button
                type="button"
                onClick={() => openEditor(null, blankDrafts(), false)}
                className="rounded-xl border border-slate-200 bg-white/70 p-4 text-left transition-colors hover:border-teal-600 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-700 dark:bg-slate-900/50 dark:hover:border-teal-400 dark:hover:bg-teal-950/30"
              >
                <FilePlus2 className="h-5 w-5 text-teal-700 dark:text-teal-400" aria-hidden />
                <p className="mt-2 font-display font-semibold tracking-tight">Start from blank</p>
                <p className="mt-1 text-sm text-slate-500">
                  Write the assignments and reading yourself. No AI involved.
                </p>
              </button>
            </div>

            <section aria-label="Saved units">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h4 className="font-display text-base font-semibold tracking-tight">Saved units</h4>
                <Button type="button" size="sm" variant="ghost" onClick={() => loadRuns()} disabled={loadingRuns}>
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                  Refresh
                </Button>
              </div>
              {runsError ? (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {runsError}
                </p>
              ) : runs === null ? (
                <p className="text-sm text-slate-500">Loading saved units…</p>
              ) : runs.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500 dark:border-slate-700">
                  No saved units yet. Units you generate or save appear here so you can reopen them.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
                  {runs.map((r) => {
                    const rDrafts = toDrafts(r.drafts);
                    const reopenable =
                      rDrafts !== null && (r.status === "REVIEW" || r.status === "PUBLISHED");
                    const meta = [
                      rDrafts
                        ? `${rDrafts.assignments.length} assignment${rDrafts.assignments.length === 1 ? "" : "s"}`
                        : null,
                      formatWhen(r.updatedAt) ? `Saved ${formatWhen(r.updatedAt)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                    const body = (
                      <>
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-semibold">{runTitle(r)}</p>
                          <p className="mt-0.5 text-xs text-slate-500">{meta}</p>
                          {r.status === "FAILED" && r.error && (
                            <p className="mt-0.5 break-words text-xs text-red-600 dark:text-red-400">
                              {r.error}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                          <StatusFlag status={r.status} />
                          {r.colleagueReview && (
                            <span className="max-w-36 text-xs text-slate-500 sm:max-w-none">
                              {reviewSummaryLabel(r.colleagueReview)}
                            </span>
                          )}
                        </div>
                      </>
                    );
                    return (
                      <li key={r.id}>
                        {reopenable || (r.kind === "UNIT_BUILD" && (progress[r.status] || r.status === "FAILED")) ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (reopenable && rDrafts) openEditor(r, rDrafts, true);
                              else { setRun(r); setView("running"); }
                            }}
                            className="group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50/80 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 dark:hover:bg-slate-800/40"
                          >
                            {body}
                            <ChevronRight
                              className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-slate-400"
                              aria-hidden
                            />
                          </button>
                        ) : (
                          <div className="flex items-center gap-3 px-4 py-3">{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {!runsError && cursor && (
                <Button className="mt-2" variant="outline" size="sm" type="button"
                  disabled={loadingRuns} onClick={() => loadRuns(cursor)}>
                  {loadingRuns ? "Loading…" : "Show older units"}
                </Button>
              )}
            </section>
          </div>
        )}

        {view === "generate" && (
          <form onSubmit={generate} className="space-y-3">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Topic
              <Input
                className="mt-1"
                placeholder="e.g. AP Statistics: Sampling Distributions"
                required
                value={form.topic}
                onChange={(e) => setForm({ ...form, topic: e.target.value })}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Grade level (optional)
                <Input
                  className="mt-1"
                  value={form.gradeLevel}
                  onChange={(e) => setForm({ ...form, gradeLevel: e.target.value })}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Standards / framework (optional)
                <Input
                  className="mt-1"
                  value={form.standards}
                  onChange={(e) => setForm({ ...form, standards: e.target.value })}
                />
              </label>
            </div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
              Number of assignments (1–8)
              <Input
                type="number"
                inputMode="numeric"
                className="mt-1 w-28"
                min={1}
                max={8}
                step={1}
                required
                value={Number.isNaN(form.assignmentCount) ? "" : form.assignmentCount}
                onChange={(e) =>
                  setForm({
                    ...form,
                    assignmentCount: e.target.value === "" ? NaN : Number(e.target.value),
                  })
                }
              />
            </label>
            {formError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {formError}
              </p>
            )}
            <p className="text-xs text-slate-500">
              Generated drafts are saved hidden. Nothing reaches students until you review and release it.
            </p>
            <Button type="submit">
              <Sparkles className="h-4 w-4" aria-hidden />
              Generate drafts
            </Button>
          </form>
        )}

        {view === "running" && (
          <div className="space-y-3 text-sm">
            <div role="status" className="flex items-center gap-2 font-semibold">
              {run?.status === "FAILED" ? (
                <><AlertTriangle className="h-4 w-4" aria-hidden />Generation stopped</>
              ) : (
                <><Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  {run ? progress[run.status] : "Saving your request…"}</>
              )}
            </div>
            {run && <p className="break-words">{runTitle(run)}</p>}
            {run?.status === "FAILED" ? (
              <>
                <p>{run.error || "Try again from the last saved step."}</p>
                <Button type="button" disabled={!!busy} onClick={retryBuild}>Retry from checkpoint</Button>
              </>
            ) : run && (
              <p>You can close this panel and return to Saved units. Drafts stay hidden until you release them.</p>
            )}
            {notice && <p role="alert">{notice.text}</p>}
          </div>
        )}

        {view === "editor" && drafts && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center gap-2">
              {run ? (
                <StatusFlag status={run.status} />
              ) : (
                <span className="text-xs font-semibold text-slate-500">Not saved yet</span>
              )}
              {run && formatWhen(run.updatedAt) && (
                <span className="text-xs text-slate-500">· Last saved {formatWhen(run.updatedAt)}</span>
              )}
              {dirty && <Badge variant="accent">Unsaved changes</Badge>}
              {run?.kind === "UNIT_BUILD" && (outline || review) && <Badge variant="outline">AI-generated — review before use</Badge>}
            </div>

            {published && (
              <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800 dark:bg-teal-950/40 dark:text-teal-200">
                This unit has been released and is read-only here. Edit the individual posts from
                Classwork.
              </p>
            )}

            {run && !dirty && !busy && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline">
                    <a href={`/class/${classId}/print/${run.id}?version=${encodeURIComponent(run.updatedAt)}&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`} target="_blank" rel="noopener noreferrer">
                      Print lesson
                    </a>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <a href={`${base}/${run.id}/openmaic?version=${encodeURIComponent(run.updatedAt)}`} download>
                      Download for OpenMAIC
                    </a>
                  </Button>
                </div>
                <p className="text-xs text-slate-500">The Markdown download stays on your device. Review the text before sharing it with a model.</p>
              </div>
            )}

            {run && (
              <ColleagueReviewPanel
                key={run.id}
                runsPath={base}
                runId={run.id}
                version={run.updatedAt}
                canRequest={!dirty && !published && busy === null}
              />
            )}

            {outline && (
              <details className="group rounded-xl border border-slate-200 dark:border-slate-700">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-semibold hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:hover:bg-slate-800/40 [&::-webkit-details-marker]:hidden">
                  <span>
                    Unit outline{" "}
                    <span className="font-normal text-slate-500">
                      · {outline.lessons?.length ?? 0} lessons
                    </span>
                  </span>
                  <ChevronRight
                    className="h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-90"
                    aria-hidden
                  />
                </summary>
                <div className="space-y-3 border-t border-slate-200 px-4 py-3 text-sm dark:border-slate-700">
                  {outline.objectives?.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Objectives
                      </p>
                      <ul className="mt-1 list-disc space-y-1 pl-5">
                        {outline.objectives.map((o, i) => (
                          <li key={i}>{o}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {outline.lessons?.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Lessons
                      </p>
                      <ol className="mt-1 space-y-2">
                        {outline.lessons.map((l, i) => (
                          <li key={i} className="flex gap-3">
                            <span className="font-mono text-xs leading-5 text-slate-400" aria-hidden>
                              {String(i + 1).padStart(2, "0")}
                            </span>
                            <div className="min-w-0">
                              <p className="font-semibold">{l.title}</p>
                              <p className="text-slate-600 dark:text-slate-300">{l.summary}</p>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                  <p className="text-xs text-slate-500">
                    The outline is for reference. Only the assignments and material
                    below are posted.
                  </p>
                </div>
              </details>
            )}

            {review && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  AI reviewer · advisory, based on the generated version
                </p>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <span className="rounded bg-slate-100 px-2 py-1 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    Clarity {review.clarityScore}/5
                  </span>
                  <span
                    className={`rounded px-2 py-1 ${
                      review.gradeLevelFit === "on_level"
                        ? "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300"
                        : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                    }`}
                  >
                    {GRADE_FIT_LABEL[review.gradeLevelFit] ?? review.gradeLevelFit}
                  </span>
                  <span
                    className={`rounded px-2 py-1 ${
                      review.sourceSafety === "pass"
                        ? "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300"
                        : "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                    }`}
                  >
                    {review.sourceSafety === "pass" ? "Sources OK" : "Sources flagged"}
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{review.summary}</p>
                {review.findings?.length > 0 && (
                  <ul className="mt-2 space-y-1.5">
                    {review.findings.map((f, i) => (
                      <li key={i} className="break-words text-sm">
                        <span
                          className={`mr-2 rounded px-1.5 py-0.5 text-xs uppercase ${SEVERITY_STYLE[f.severity] ?? SEVERITY_STYLE.info}`}
                        >
                          {f.severity}
                        </span>
                        <span className="text-slate-500">{f.target}:</span> {f.issue}
                        {f.suggestion && (
                          <span className="block pl-2 text-xs text-slate-500">
                            Suggestion: {f.suggestion}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <UnitDraftEditor
              drafts={drafts}
              onChange={updateDrafts}
              errors={errors}
              readOnly={published || busy !== null}
            />

            <div aria-live="polite">
              {notice && (
                <div
                  role={notice.kind === "ok" ? "status" : "alert"}
                  className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-3 py-2 text-sm ${
                    notice.kind === "ok"
                      ? "bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-200"
                      : "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
                  }`}
                >
                  <span className="min-w-0 flex-1">{notice.text}</span>
                  {notice.kind === "conflict" && (
                    <Button type="button" size="sm" variant="outline" onClick={reload} disabled={busy !== null}>
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden />
                      Reload saved version
                    </Button>
                  )}
                </div>
              )}
            </div>

            {!published && (
              <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700">
                {confirming && run && !dirty ? (
                  <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/70 p-4 dark:border-amber-700 dark:bg-amber-950/30">
                    <p className="text-sm font-semibold">
                      Release {drafts.assignments.length} assignment
                      {drafts.assignments.length === 1 ? "" : "s"} and 1 material to students?
                    </p>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      This posts the saved version to Classwork and notifies students. It cannot be
                      undone from the Unit Builder.
                    </p>
                    <label className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 rounded border-slate-400 accent-teal-700"
                        checked={reviewed}
                        onChange={(e) => setReviewed(e.target.checked)}
                      />
                      <span>I have reviewed every assignment, question and the material.</span>
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" onClick={release} disabled={!reviewed || busy !== null}>
                        {busy === "releasing" ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <Send className="h-4 w-4" aria-hidden />
                        )}
                        {busy === "releasing" ? "Releasing…" : "Release now"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={resetReleaseConfirm}
                        disabled={busy !== null}
                      >
                        Keep hidden
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                      <Button type="button" onClick={save} disabled={busy !== null || (!dirty && run !== null)}>
                        {busy === "saving" ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        ) : (
                          <EyeOff className="h-4 w-4" aria-hidden />
                        )}
                        {busy === "saving" ? "Saving…" : "Save hidden draft"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setConfirming(true)}
                        disabled={busy !== null || !run || dirty}
                      >
                        <Send className="h-4 w-4" aria-hidden />
                        Review &amp; release…
                      </Button>
                    </div>
                    <p className="text-xs text-slate-500">
                      {!run || dirty
                        ? "Save first — only a saved version can be released. Saving never notifies students."
                        : "Saved and hidden from students. Release is a separate step you confirm."}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
