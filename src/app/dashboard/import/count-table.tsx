import { COUNT_KINDS, type CountKind, type ImportCounts } from "@/lib/classroom-import-types";

const LABELS: Record<CountKind, string> = {
  topics: "Topics",
  teachers: "Co-teachers",
  students: "Students",
  assignments: "Assignments",
  announcements: "Announcements",
  submissions: "Submissions",
  grades: "Grades",
  attachments: "Files",
};

/** What an import would do, or did, per kind of item. */
export function CountTable({ counts, done }: { counts: ImportCounts; done: boolean }) {
  const rows = COUNT_KINDS.filter((kind) => Object.values(counts[kind]).some((n) => n > 0));
  if (!rows.length) return <p className="text-sm text-slate-500">No items in this course.</p>;
  const showFailed = rows.some((kind) => counts[kind].failed > 0);
  const cell = (n: number, tone = "") => (
    <td className={`py-1.5 pl-3 text-right font-mono text-xs ${n ? tone : "text-slate-400"}`}>{n}</td>
  );
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-xs text-slate-500 dark:text-slate-400">
          <th scope="col" className="py-1 text-left font-medium">
            <span className="sr-only">Item</span>
          </th>
          <th scope="col" className="py-1 pl-3 text-right font-medium">{done ? "Added" : "New"}</th>
          <th scope="col" className="py-1 pl-3 text-right font-medium">{done ? "Updated" : "Update"}</th>
          <th scope="col" className="py-1 pl-3 text-right font-medium">{done ? "Left alone" : "Leave alone"}</th>
          {showFailed && (
            <th scope="col" className="py-1 pl-3 text-right font-medium">{done ? "Failed" : "Can’t import"}</th>
          )}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((kind) => (
          <tr key={kind}>
            <th scope="row" className="py-1.5 text-left font-normal text-slate-700 dark:text-slate-300">
              {LABELS[kind]}
            </th>
            {cell(counts[kind].created, "font-semibold text-teal-700 dark:text-teal-400")}
            {cell(counts[kind].updated, "font-semibold text-teal-700 dark:text-teal-400")}
            {cell(counts[kind].skipped, "text-slate-600 dark:text-slate-300")}
            {showFailed && cell(counts[kind].failed, "font-semibold text-amber-700 dark:text-amber-400")}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
