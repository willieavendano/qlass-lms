import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CourseStatus, ImportLog, ImportLogItem, ItemOutcome } from "@/lib/classroom-import-types";
import { CountTable } from "./count-table";

export const COURSE_STATUS: Record<CourseStatus, { label: string; variant: "default" | "neutral" | "accent" }> = {
  PENDING: { label: "Waiting", variant: "neutral" },
  RUNNING: { label: "Importing", variant: "neutral" },
  DONE: { label: "Imported", variant: "default" },
  PARTIAL: { label: "Some items failed", variant: "accent" },
  FAILED: { label: "Failed", variant: "accent" },
  STALE: { label: "Not imported", variant: "accent" },
  BLOCKED: { label: "Not imported", variant: "accent" },
};

const OUTCOME: Record<ItemOutcome, string> = {
  PENDING: "Waiting",
  CREATED: "Imported",
  SKIPPED: "Left alone",
  FAILED: "Failed",
};

function ItemList({ items }: { items: ImportLogItem[] }) {
  return (
    <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
      {items.map((item) => (
        <li key={item.id} className="py-2">
          <div className="flex items-start justify-between gap-4">
            <span className="min-w-0 break-words">{item.label}</span>
            <span
              className={`shrink-0 text-xs font-medium ${
                item.outcome === "FAILED" ? "text-amber-700 dark:text-amber-400" : "text-slate-500"
              }`}
            >
              {OUTCOME[item.outcome]}
            </span>
          </div>
          {item.reason && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{item.reason}</p>}
        </li>
      ))}
    </ul>
  );
}

/** What one import did, with the failures first and everything else on request. */
export function ImportLogView({
  log,
  retrying,
  onRetry,
}: {
  log: ImportLog;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="space-y-4">
      {log.courses.map((course) => {
        const status = COURSE_STATUS[course.status];
        const failed = course.items.filter((item) => item.outcome === "FAILED");
        const rest = course.items.filter((item) => item.outcome !== "FAILED");
        return (
          <section
            key={course.id}
            aria-label={course.name}
            className="overflow-hidden rounded-xl border border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-900/50"
          >
            <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/60">
              <h3 className="min-w-0 break-words font-display text-base font-semibold tracking-tight">{course.name}</h3>
              <Badge variant={status.variant}>{status.label}</Badge>
            </header>
            <div className="space-y-3 px-4 py-3">
              {course.reason && <p className="text-sm text-amber-800 dark:text-amber-300">{course.reason}</p>}
              {course.counts && <CountTable counts={course.counts} done />}
              {failed.length > 0 && (
                <div>
                  <h4 className="text-xs font-semibold text-slate-600 dark:text-slate-300">Failed items</h4>
                  <ItemList items={failed} />
                </div>
              )}
              {rest.length > 0 && (
                <details>
                  <summary className="cursor-pointer rounded text-xs font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-teal-400">
                    Show {rest.length} other {rest.length === 1 ? "item" : "items"}
                  </summary>
                  <ItemList items={rest} />
                </details>
              )}
              {course.moreItems > 0 && <p className="text-xs text-slate-500">{course.moreItems} more not shown.</p>}
              {course.retried && <p className="text-xs text-slate-500">Retried in a later import.</p>}
              {course.classId && (
                <Link
                  href={`/class/${course.classId}/classwork`}
                  className="inline-block text-sm font-medium text-teal-700 hover:underline dark:text-teal-400"
                >
                  Open class
                </Link>
              )}
            </div>
          </section>
        );
      })}
      {log.canRetry && (
        <Button onClick={onRetry} disabled={retrying}>
          <RefreshCw className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} aria-hidden />
          {retrying ? "Retrying…" : "Retry failed items"}
        </Button>
      )}
    </div>
  );
}
