"use client";

import Link from "next/link";
import { AlertTriangle, ArrowUpRight, CalendarClock, CheckCircle2 } from "lucide-react";
import {
  UNIT_ACTIONS,
  type ActionCounts,
  type PlacementPlan,
  type PlannedTarget,
  type PlannedUnit,
  type UnitAction,
} from "@/lib/curriculum";
import { cn, formatDueDate } from "@/lib/utils";

const TONE = {
  write: "bg-teal-50 text-teal-800 ring-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:ring-teal-900",
  keep: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:ring-amber-900",
  idle: "bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700",
} as const;

const ACTION: Record<UnitAction, { planned: string; done: string; tone: keyof typeof TONE; note?: string }> = {
  create: { planned: "New hidden draft", done: "Saved as hidden draft", tone: "write" },
  update: {
    planned: "New revision",
    done: "Revision saved",
    tone: "write",
    note: "Placed here before and not edited since. The earlier version stays in its history.",
  },
  unchanged: { planned: "Already in place", done: "Already in place", tone: "idle" },
  edited: {
    planned: "Keeps your edits",
    done: "Kept your edits",
    tone: "keep",
    note: "Someone edited this draft after it was placed, so the import leaves it alone.",
  },
  released: {
    planned: "Already released",
    done: "Already released",
    tone: "idle",
    note: "Students can see this unit. The import never changes released work.",
  },
  skipped: { planned: "Skipped", done: "Skipped", tone: "idle" },
  source: {
    planned: "Source section",
    done: "Source section",
    tone: "idle",
    note: "These saved units came from this section, so nothing is copied back into it.",
  },
};

const COUNT_LABEL: Record<UnitAction, [string, string]> = {
  create: ["new hidden draft", "new hidden drafts"],
  update: ["new revision", "new revisions"],
  unchanged: ["already in place", "already in place"],
  edited: ["kept as edited", "kept as edited"],
  released: ["already released", "already released"],
  skipped: ["skipped", "skipped"],
  source: ["from this section", "from this section"],
};

export function summarizeCounts(counts: ActionCounts): string {
  const parts = UNIT_ACTIONS.filter((action) => counts[action] > 0).map(
    (action) => `${counts[action]} ${COUNT_LABEL[action][counts[action] === 1 ? 0 : 1]}`
  );
  return parts.join(" · ");
}

function UnitRow({ unit, done }: { unit: PlannedUnit; done: boolean }) {
  const meta = ACTION[unit.action];
  const dated = unit.due.filter((d) => d.dueDate).length;
  const active = unit.action === "create" || unit.action === "update";
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0">
          <p className="break-words font-medium">{unit.title}</p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {unit.assignmentCount} {unit.assignmentCount === 1 ? "assignment" : "assignments"}
            {active && ` · ${dated} with a due date`}
            {active && unit.startDate && ` · starts ${unit.startDate}`}
          </p>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
            TONE[meta.tone]
          )}
        >
          {done && active && <CheckCircle2 className="h-3 w-3" aria-hidden />}
          {done ? meta.done : meta.planned}
        </span>
      </div>
      {meta.note && <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{meta.note}</p>}
      {unit.warnings.map((warning) => (
        <p key={warning} className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          {warning}
        </p>
      ))}
      {active && (
        <details className="group mt-2">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded text-xs font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-teal-400 [&::-webkit-details-marker]:hidden">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden />
            <span className="group-open:hidden">Show due dates</span>
            <span className="hidden group-open:inline">Hide due dates</span>
          </summary>
          <ul className="mt-2 space-y-1 border-l-2 border-slate-200 pl-3 text-xs dark:border-slate-700">
            {unit.due.map((due) => (
              <li key={due.key} className="flex flex-wrap justify-between gap-x-4">
                <span className="min-w-0 break-words text-slate-700 dark:text-slate-300">{due.title}</span>
                <span className={due.dueDate ? "font-mono text-slate-600 dark:text-slate-400" : "text-slate-400"}>
                  {due.dueDate ? formatDueDate(due.dueDate) : "No due date"}
                  {due.source === "override" && " · your override"}
                  {due.source === "file" && " · fixed in the file"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function TargetBlock({ target, done }: { target: PlannedTarget; done: boolean }) {
  const conflict = target.status === "conflict";
  const wrote = target.counts.create + target.counts.update > 0;
  return (
    <section
      aria-label={target.section ? `${target.name}, ${target.section}` : target.name}
      className={cn(
        "overflow-hidden rounded-xl border bg-white/70 dark:bg-slate-900/50",
        conflict ? "border-amber-300 dark:border-amber-800" : "border-slate-200 dark:border-slate-800"
      )}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/60">
        <div className="min-w-0">
          <h4 className="break-words font-display text-base font-semibold tracking-tight">{target.name}</h4>
          {target.section && <p className="text-xs text-slate-500 dark:text-slate-400">{target.section}</p>}
        </div>
        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{summarizeCounts(target.counts)}</p>
      </header>
      {conflict && (
        <p role="alert" className="flex items-start gap-2 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          This section changed while saving, so nothing was written to it. Run the preview again to see where it stands.
        </p>
      )}
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {target.units.map((unit) => (
          <UnitRow key={unit.unitKey} unit={unit} done={done && !conflict} />
        ))}
      </ul>
      {done && !conflict && wrote && (
        <footer className="border-t border-slate-200 px-4 py-2.5 dark:border-slate-800">
          <Link
            href={`/class/${target.classId}/classwork`}
            className="inline-flex items-center gap-1 rounded text-sm font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-teal-400"
          >
            Open Classwork for this section
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            The drafts are under Unit Builder → Saved units, ready to review and release.
          </p>
        </footer>
      )}
    </section>
  );
}

/** The dry-run plan, or the same table after confirm with outcomes filled in. */
export function PlacementPlanView({ plan, done }: { plan: PlacementPlan; done: boolean }) {
  return (
    <div className="space-y-4">
      {plan.targets.map((target) => (
        <TargetBlock key={target.classId} target={target} done={done} />
      ))}
    </div>
  );
}
