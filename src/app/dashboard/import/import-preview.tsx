import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { CoursePreview } from "@/lib/classroom-import-types";
import { CountTable } from "./count-table";

const ACTION: Record<CoursePreview["action"], { label: string; variant: "default" | "neutral" | "accent" }> = {
  create: { label: "New class", variant: "default" },
  update: { label: "Adds to your class", variant: "neutral" },
  blocked: { label: "Can’t import", variant: "accent" },
  unreadable: { label: "Can’t read", variant: "accent" },
};

/** The dry run, one block per course. */
export function ImportPreview({ courses }: { courses: CoursePreview[] }) {
  return (
    <div className="space-y-4">
      {courses.map((course) => {
        const action = ACTION[course.action];
        return (
          <section
            key={course.courseId}
            aria-label={course.name}
            className="overflow-hidden rounded-xl border border-slate-200 bg-white/70 dark:border-slate-800 dark:bg-slate-900/50"
          >
            <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="min-w-0">
                <h3 className="break-words font-display text-base font-semibold tracking-tight">{course.name}</h3>
                {course.section && <p className="text-xs text-slate-500">{course.section}</p>}
              </div>
              <Badge variant={action.variant}>{action.label}</Badge>
            </header>
            <div className="space-y-3 px-4 py-3">
              {course.reason ? (
                <p className="text-sm text-amber-800 dark:text-amber-300">{course.reason}</p>
              ) : (
                <CountTable counts={course.counts} done={false} />
              )}
              {course.newTeachers.length > 0 && (
                <div className="text-sm text-slate-700 dark:text-slate-300">
                  <p className="font-medium">Will get teacher access to this class:</p>
                  <ul className="mt-1 list-disc break-words pl-5">
                    {course.newTeachers.map((teacher) => (
                      <li key={teacher}>{teacher}</li>
                    ))}
                  </ul>
                </div>
              )}
              {course.warnings.map((warning) => (
                <p key={warning} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  {warning}
                </p>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
