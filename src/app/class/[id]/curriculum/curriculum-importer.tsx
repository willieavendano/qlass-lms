"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  EyeOff,
  FileJson,
  Layers,
  Loader2,
  Lock,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Textarea } from "@/components/ui/textarea";
import {
  CURRICULUM_LIMITS,
  SAMPLE_CURRICULUM,
  parseCurriculumText,
  type CurriculumIssue,
  type PlacementPlan,
  type PlacementResult,
} from "@/lib/curriculum";
import { cn } from "@/lib/utils";
import { PlacementPlanView, summarizeCounts } from "./placement-plan";
import {
  SectionRow,
  blankSection,
  toTargets,
  type SectionSettings,
  type TargetOption,
} from "./section-settings";

type ImportSummary = { id: string; curriculumKey: string; title: string; unitCount: number; createdAt: string };
type Access = "loading" | "ready" | "forbidden" | "error";
type Busy = null | "source" | "preview" | "confirm";
type Notice = { kind: "ok" | "error" | "warn"; text: string };

const SAMPLE_TEXT = JSON.stringify(SAMPLE_CURRICULUM, null, 2);

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function Step({
  number,
  title,
  hint,
  children,
}: {
  number: string;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardContent className="space-y-4 p-4 pt-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="mt-0.5 font-mono text-xs font-semibold tracking-widest text-teal-700 dark:text-teal-400"
          >
            {number}
          </span>
          <div className="min-w-0">
            <h3 className="font-display text-lg font-semibold tracking-tight">{title}</h3>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{hint}</p>
          </div>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function IssueList({ title, issues }: { title: string; issues: CurriculumIssue[] }) {
  const shown = issues.slice(0, 8);
  return (
    <div role="alert" className="rounded-lg bg-red-50 px-3 py-2.5 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
      <p className="font-medium">{title}</p>
      <ul className="mt-1 space-y-0.5">
        {shown.map((issue, i) => (
          <li key={i} className="break-words">
            {issue.path && <code className="mr-1.5 font-mono text-xs">{issue.path}</code>}
            {issue.message}
          </li>
        ))}
      </ul>
      {issues.length > shown.length && (
        <p className="mt-1 text-xs">and {issues.length - shown.length} more.</p>
      )}
    </div>
  );
}

const NOTICE_STYLE: Record<Notice["kind"], string> = {
  ok: "bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-200",
  warn: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
  error: "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300",
};

/**
 * Curriculum import. Teacher-only: the first request is refused for anyone
 * who does not teach this class, and each later request is checked again.
 *
 * Nothing here is visible to students. Confirming creates hidden Unit Builder
 * drafts; releasing a unit remains a separate step in Classwork.
 */
export function CurriculumImporter({ classId }: { classId: string }) {
  const base = `/api/classes/${classId}/curriculum`;
  const [access, setAccess] = useState<Access>("loading");
  const [options, setOptions] = useState<TargetOption[]>([]);
  const [imports, setImports] = useState<ImportSummary[]>([]);
  const [sections, setSections] = useState<Record<string, SectionSettings>>({});
  const [text, setText] = useState("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [typed, setTyped] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [sourceNotice, setSourceNotice] = useState<Notice | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [serverIssues, setServerIssues] = useState<CurriculumIssue[]>([]);
  const [plan, setPlan] = useState<{ plan: PlacementPlan; signature: string } | null>(null);
  const [result, setResult] = useState<PlacementResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const planHeading = useRef<HTMLHeadingElement>(null);

  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const load = useCallback(async () => {
    setAccess("loading");
    try {
      const res = await fetch(base);
      if (res.status === 401 || res.status === 403) return setAccess("forbidden");
      if (!res.ok) return setAccess("error");
      const body = await readJson(res);
      const targets = (body.targets as TargetOption[] | undefined) ?? [];
      setOptions(targets);
      setImports((body.imports as ImportSummary[] | undefined) ?? []);
      setSections((prev) =>
        Object.fromEntries(targets.map((t) => [t.id, prev[t.id] ?? blankSection(t.current)]))
      );
      setAccess("ready");
    } catch {
      setAccess("error");
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  const parsed = useMemo(() => (text.trim() ? parseCurriculumText(text) : null), [text]);
  const document = parsed?.ok ? parsed.document : null;
  const targets = useMemo(() => toTargets(options, sections, document), [options, sections, document]);
  const signature = useMemo(() => `${JSON.stringify(targets)}\u0000${text}`, [targets, text]);
  const current = plan && plan.signature === signature ? plan.plan : null;
  const stale = Boolean(plan && !current && !result);
  const work = current ? current.totals.create + current.totals.update : 0;

  function replaceText(next: string, label: string) {
    if (typed && text.trim() && text !== next) {
      if (!window.confirm("Replace the curriculum you have typed or edited here?")) return;
    }
    setText(next);
    setSourceLabel(label);
    setTyped(false);
    setSourceNotice(null);
    setResult(null);
  }

  async function readFile(file: File | undefined) {
    if (!file) return;
    if (file.size > CURRICULUM_LIMITS.documentChars * 4) {
      setSourceNotice({ kind: "error", text: "That file is too large to be a curriculum." });
      return;
    }
    try {
      replaceText(await file.text(), file.name);
    } catch {
      setSourceNotice({ kind: "error", text: "Could not read that file." });
    }
  }

  async function loadRemote(url: string, label: string, missing: string) {
    if (busy) return;
    setBusy("source");
    setSourceNotice(null);
    try {
      const res = await fetch(url);
      const body = await readJson(res);
      if (!res.ok || !body.document) {
        setSourceNotice({
          kind: res.status === 404 ? "warn" : "error",
          text: res.status === 404 ? missing : "Could not load that. Check your connection and try again.",
        });
        return;
      }
      replaceText(JSON.stringify(body.document, null, 2), label);
    } catch {
      setSourceNotice({ kind: "error", text: "Could not load that. Check your connection and try again." });
    } finally {
      setBusy(null);
    }
  }

  function downloadSample() {
    const url = URL.createObjectURL(new Blob([SAMPLE_TEXT], { type: "application/json" }));
    const link = window.document.createElement("a");
    link.href = url;
    link.download = "qlass-curriculum-sample.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function send(mode: "preview" | "confirm") {
    if (busy || !document || targets.length === 0) return;
    if (mode === "confirm" && !current) return;
    setBusy(mode);
    setNotice(null);
    setServerIssues([]);
    try {
      const res = await fetch(`${base}/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          document,
          timeZone,
          targets,
          ...(mode === "confirm" ? { token: current!.token } : {}),
        }),
      });
      const body = await readJson(res);
      if (!res.ok) {
        if (res.status === 409) setPlan(null);
        if (Array.isArray(body.issues)) setServerIssues(body.issues as CurriculumIssue[]);
        setNotice({
          kind: res.status === 409 ? "warn" : "error",
          text:
            typeof body.error === "string" && body.error
              ? body.error
              : mode === "confirm"
                ? "Could not save. Run the preview again to see what, if anything, was written."
                : "The preview failed. Nothing was changed.",
        });
        return;
      }
      if (mode === "preview") {
        setResult(null);
        setPlan({ plan: body.plan as PlacementPlan, signature });
      } else {
        const saved = body.result as PlacementResult;
        setResult(saved);
        setPlan(null);
        const conflicts = saved.targets.filter((t) => t.status === "conflict").length;
        setNotice(
          conflicts
            ? {
                kind: "warn",
                text: `${conflicts} ${conflicts === 1 ? "section was" : "sections were"} not written because something changed while saving. The rest are saved as hidden drafts.`,
              }
            : {
                kind: "ok",
                text: "Saved as hidden drafts. Students cannot see them and no notices were sent.",
              }
        );
        void load();
      }
      requestAnimationFrame(() => planHeading.current?.focus());
    } catch {
      setNotice({
        kind: "error",
        text:
          mode === "confirm"
            ? "The request did not finish. Run the preview again: it shows exactly what was saved, and confirming twice never duplicates a unit."
            : "The preview did not finish. Check your connection and try again.",
      });
    } finally {
      setBusy(null);
    }
  }

  if (access === "loading") {
    return <p className="text-sm text-slate-500">Loading…</p>;
  }
  if (access === "forbidden") {
    return (
      <EmptyState
        icon={Lock}
        title="Teachers only"
        description="Importing a curriculum is limited to teachers of this class."
        action={
          <Button asChild variant="outline">
            <Link href={`/class/${classId}/classwork`}>Back to Classwork</Link>
          </Button>
        }
      />
    );
  }
  if (access === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
        <span className="min-w-0 flex-1">Could not load the curriculum importer. Check your connection and try again.</span>
        <Button size="sm" variant="outline" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }

  const shown = result ?? current;
  const assignmentCount = document?.units.reduce((n, unit) => n + unit.assignments.length, 0) ?? 0;
  const blocker = !document
    ? "Add a valid curriculum file first."
    : targets.length === 0
      ? "Choose at least one section."
      : "";

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <Link
          href={`/class/${classId}/classwork`}
          className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-slate-400 dark:hover:text-slate-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Classwork
        </Link>
        <div>
          <p className="eyebrow">Curriculum</p>
          <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight">Import a curriculum</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600 dark:text-slate-400">
            Bring a whole course in as units, place it in every section you teach, and give each
            section its own dates.
          </p>
        </div>
        <p className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white/60 px-3 py-2.5 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
          <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" aria-hidden />
          <span>
            Everything lands as a <strong className="font-semibold">hidden draft</strong> in Unit Builder.
            Students see nothing, no notices are sent and no grades change until you review and release
            a unit yourself.
          </span>
        </p>
      </header>

      <Step
        number="01"
        title="Curriculum file"
        hint="Upload a .json file, paste it below, or start from something you already have."
      >
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              void readFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
            <Upload className="h-3.5 w-3.5" aria-hidden />
            Upload a file
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => replaceText(SAMPLE_TEXT, "Sample")}>
            <FileJson className="h-3.5 w-3.5" aria-hidden />
            Load the sample
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy === "source"}
            onClick={() =>
              void loadRemote(
                `${base}/saved`,
                "This class's saved units",
                "This class has no saved units yet. Build one in Classwork first."
              )
            }
          >
            <Layers className="h-3.5 w-3.5" aria-hidden />
            Use this class&rsquo;s saved units
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={downloadSample}>
            <Download className="h-3.5 w-3.5" aria-hidden />
            Download the sample
          </Button>
        </div>

        {imports.length > 0 && (
          <div>
            <p className="text-xs font-medium text-slate-600 dark:text-slate-400">Placed before</p>
            <ul className="mt-1.5 flex flex-wrap gap-2">
              {imports.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={busy === "source"}
                    onClick={() =>
                      void loadRemote(`${base}/imports/${item.id}`, item.title, "That import is no longer available.")
                    }
                    className="rounded-full border border-slate-300 bg-white/70 px-3 py-1 text-left text-xs transition-colors hover:border-teal-600 hover:bg-teal-50/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900/50 dark:hover:border-teal-400"
                  >
                    <span className="font-medium">{item.title}</span>
                    <span className="ml-1.5 text-slate-500">
                      {item.unitCount} {item.unitCount === 1 ? "unit" : "units"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {sourceNotice && (
          <p role="status" className={cn("rounded-lg px-3 py-2 text-sm", NOTICE_STYLE[sourceNotice.kind])}>
            {sourceNotice.text}
          </p>
        )}

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void readFile(e.dataTransfer.files?.[0]);
          }}
          className={cn("rounded-lg transition-shadow", dragging && "ring-2 ring-teal-600 ring-offset-2")}
        >
          <label htmlFor="curriculum-json" className="flex flex-wrap items-baseline justify-between gap-2 text-xs font-medium text-slate-600 dark:text-slate-400">
            <span>Curriculum JSON{sourceLabel && !typed ? ` · ${sourceLabel}` : ""}</span>
            <span className="font-normal text-slate-400">You can also drop a file here</span>
          </label>
          <Textarea
            id="curriculum-json"
            value={text}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder={'{\n  "format": "qlass.curriculum",\n  "version": 1,\n  …\n}'}
            aria-describedby="curriculum-status"
            onChange={(e) => {
              setText(e.target.value);
              setTyped(true);
              setResult(null);
            }}
            className="mt-1 min-h-[220px] font-mono text-xs leading-relaxed"
          />
        </div>

        <div id="curriculum-status" aria-live="polite">
          {!parsed ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              New to the format? Load the sample and edit it. Nothing is sent anywhere until you run the
              preview.
            </p>
          ) : parsed.ok ? (
            <div className="rounded-lg border border-teal-200 bg-teal-50/60 px-3 py-2.5 dark:border-teal-900 dark:bg-teal-950/30">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-teal-900 dark:text-teal-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{parsed.document.title}</span>
                <code className="font-mono text-xs font-normal text-teal-700 dark:text-teal-400">
                  {parsed.document.id}
                </code>
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-teal-800/80 dark:text-teal-300/80">
                {parsed.document.units.length} {parsed.document.units.length === 1 ? "unit" : "units"} ·{" "}
                {assignmentCount} {assignmentCount === 1 ? "assignment" : "assignments"} · format v
                {parsed.document.version}
              </p>
              <ol className="mt-2 space-y-0.5 text-sm text-slate-700 dark:text-slate-300">
                {parsed.document.units.map((unit, index) => (
                  <li key={unit.key} className="flex gap-2">
                    <span aria-hidden className="w-5 shrink-0 text-right font-mono text-xs leading-5 text-slate-400">
                      {index + 1}
                    </span>
                    <span className="min-w-0 break-words">
                      {unit.title}
                      <span className="ml-1.5 text-xs text-slate-500">
                        {unit.assignments.length} {unit.assignments.length === 1 ? "assignment" : "assignments"}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <IssueList title="This file cannot be imported yet." issues={parsed.issues} />
          )}
        </div>
      </Step>

      <Step
        number="02"
        title="Sections and dates"
        hint="Only active classes you teach are listed. Each section keeps its own start date and adjustments."
      >
        <ul className="space-y-2">
          {options.map((option) => (
            <SectionRow
              key={option.id}
              option={option}
              section={sections[option.id] ?? blankSection()}
              document={document}
              onChange={(next) => setSections((prev) => ({ ...prev, [option.id]: next }))}
            />
          ))}
        </ul>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Dates and times use your time zone, <span className="font-mono">{timeZone}</span>. Relative due
          dates in the file are counted from each unit&rsquo;s start in that section.
        </p>
      </Step>

      <Step
        number="03"
        title="Dry run, then confirm"
        hint="The preview writes nothing. It shows exactly what confirming would create in each section."
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant={current ? "outline" : "default"}
            disabled={Boolean(blocker) || busy !== null}
            onClick={() => void send("preview")}
          >
            {busy === "preview" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {current || result ? "Preview again" : "Preview placement"}
          </Button>
          {blocker && <p className="text-sm text-slate-500 dark:text-slate-400">{blocker}</p>}
          {stale && !blocker && (
            <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" aria-hidden />
              You changed something. Preview again before confirming.
            </p>
          )}
        </div>

        <div aria-live="polite" className="space-y-3">
          {notice && (
            <p role={notice.kind === "error" ? "alert" : "status"} className={cn("rounded-lg px-3 py-2 text-sm", NOTICE_STYLE[notice.kind])}>
              {notice.text}
            </p>
          )}
          {serverIssues.length > 0 && <IssueList title="Details" issues={serverIssues} />}
        </div>

        {shown && (
          <div className="space-y-4">
            <div>
              <h4
                ref={planHeading}
                tabIndex={-1}
                className="font-display text-base font-semibold tracking-tight outline-none"
              >
                {result ? "What was saved" : "What confirming will do"}
              </h4>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {summarizeCounts(shown.totals) || "Nothing to place"}
              </p>
            </div>
            <PlacementPlanView plan={shown} done={Boolean(result)} />

            {current && !result && (
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {work > 0
                    ? "Confirming saves hidden drafts only. It posts nothing, notifies no one and changes no grades."
                    : "Everything in this plan is already in place, so there is nothing to save."}
                </p>
                <Button
                  type="button"
                  className="shrink-0"
                  disabled={work === 0 || busy !== null}
                  onClick={() => void send("confirm")}
                >
                  {busy === "confirm" ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <EyeOff className="h-4 w-4" aria-hidden />
                  )}
                  {work > 0 ? `Save ${work} hidden ${work === 1 ? "draft" : "drafts"}` : "Nothing to save"}
                </Button>
              </div>
            )}
          </div>
        )}
      </Step>
    </div>
  );
}
