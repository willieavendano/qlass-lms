"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ItemPanel } from "./item-panel";
import { PolicyPanel } from "./policy-panel";
import { ScorePanel } from "./score-panel";
import { outOf, type Book, type GradebookCell, type Item } from "./shared";

type Panel =
  | { kind: "policy" }
  | { kind: "item"; itemId: string | null }
  | { kind: "score"; itemId: string; studentId: string };

const NOTE_TEXT: Record<GradebookCell["notes"][number], string> = {
  MISSING_MAXIMUM: "No maximum",
  UNCATEGORIZED: "No category",
  ABOVE_MAXIMUM: "Above maximum",
  LATE_PENALTY: "Late deduction",
  EXTRA_CREDIT_NOT_COUNTED: "Extra credit not counted",
  OVERDUE: "Overdue",
};
const ISSUE_TEXT: Record<Item["issues"][number], string> = {
  MISSING_MAXIMUM: "Needs a maximum",
  UNCATEGORIZED: "Needs a category",
  HIDDEN_BUT_COUNTED: "Hidden but counts",
};

function CellText({ cell }: { cell: GradebookCell }) {
  const score = cell.points === null ? null : outOf(cell);
  const main = {
    SCORED: score,
    MISSING: "Missing",
    EXCUSED: "Excused",
    EXCLUDED: score ?? "No score",
    NOT_RETURNED: "Not returned",
    NOT_GRADED: "Not graded",
  }[cell.state];
  const details = [
    ...(cell.state === "EXCLUDED" ? ["Excluded"] : []),
    ...(cell.state === "EXCUSED" && score ? [score] : []),
    ...cell.notes.map((note) => NOTE_TEXT[note]),
    ...(cell.draft ? [`Private: ${outOf(cell.draft)}`] : []),
  ];
  return (
    <>
      <span className={cell.counted ? "font-medium" : "text-slate-500 dark:text-slate-400"}>{main}</span>
      {details.length > 0 && <span className="block text-xs text-slate-500">{details.join(" · ")}</span>}
    </>
  );
}

export default function GradebookPage({ params }: { params: { id: string } }) {
  const api = `/api/classes/${params.id}/gradebook`;
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(api);
      if (res.status === 403) throw new Error("Teacher access required");
      if (!res.ok) throw new Error("Could not load the gradebook.");
      setBook(await res.json());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the gradebook.");
    }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  if (!book) return <p role={error ? "alert" : undefined} className="text-slate-500">{error || "Loading grades…"}</p>;

  const close = () => setPanel(null);
  const saved = () => { close(); void load(); };
  const { policy, items, students } = book;
  const item = panel && panel.kind !== "policy" ? items.find((i) => i.id === panel.itemId) : undefined;
  const student = panel?.kind === "score" ? students.find((s) => s.id === panel.studentId) : undefined;
  const cell = student?.cells.find((c) => c.itemId === item?.id);
  const flagged = items.filter((i) => i.issues.length);
  const head = "border-b border-slate-200 px-3 py-2 text-left align-bottom font-semibold dark:border-slate-800";
  // Kept narrow so it never covers the scores on a phone.
  const nameWidth = "block max-w-[8rem] truncate sm:max-w-[14rem]";
  const sticky = "sticky left-0 z-10 bg-white dark:bg-slate-900";
  const cellButton =
    "w-full rounded px-1 py-0.5 text-left hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:hover:bg-slate-800";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="eyebrow">Grades</h1>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setPanel({ kind: "policy" })}>Grading policy</Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/classes/${params.id}/grades/export`}>
              <Download className="h-4 w-4" aria-hidden /> Export grades
            </a>
          </Button>
          <Button size="sm" onClick={() => setPanel({ kind: "item", itemId: null })}>
            <Plus className="h-4 w-4" aria-hidden /> Add item
          </Button>
        </div>
      </div>

      <p className="text-sm text-slate-600 dark:text-slate-300">
        {policy.version ? `Policy version ${policy.version}.` : "Default policy: all points in one total."}{" "}
        Totals use returned scores only. Your school&apos;s official gradebook remains the record.
      </p>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {flagged.length > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Check these items: {flagged.map((i) =>
            `${i.title} (${i.issues.map((issue) => ISSUE_TEXT[issue].toLowerCase()).join(", ")})`).join("; ")}
        </p>
      )}

      {panel && (
        <Card>
          <CardContent className="p-4 pt-5 sm:p-6">
            {panel.kind === "policy" && (
              <PolicyPanel key={policy.version} api={api} book={book} onSaved={saved} onClose={close} />
            )}
            {panel.kind === "item" && (
              <ItemPanel key={panel.itemId} api={api} book={book} item={item ?? null} onSaved={saved} onClose={close} />
            )}
            {panel.kind === "score" && item && student && cell && (
              <ScorePanel key={`${item.id}:${student.id}`} api={api} classId={params.id} item={item}
                student={student} cell={cell} onSaved={saved} onClose={close} />
            )}
          </CardContent>
        </Card>
      )}

      {students.length === 0 ? (
        <p className="text-sm text-slate-500">No students have joined this class yet.</p>
      ) : (
        <div className="scroll-pl-40 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <table className="w-full whitespace-nowrap text-sm">
            <caption className="sr-only">Returned scores and calculated grades by student</caption>
            <thead>
              <tr>
                <th scope="col" className={`${head} ${sticky}`}>Student</th>
                <th scope="col" className={head}>Overall</th>
                {policy.rules.categories.map((c) => (
                  <th key={c.key} scope="col" className={head}>
                    {c.name}<span className="block text-xs font-normal text-slate-500">{c.weight}%</span>
                  </th>
                ))}
                {items.map((i) => (
                  <th key={i.id} scope="col" className={head}>
                    <button type="button" className={cellButton} onClick={() => setPanel({ kind: "item", itemId: i.id })}>
                      <span className="block max-w-[12rem] truncate">{i.title}</span>
                      <span className="block text-xs font-normal text-slate-500">
                        {[
                          i.maxPoints != null ? `${i.maxPoints} points` : "No maximum",
                          policy.rules.categories.find((c) => c.key === i.categoryKey)?.name,
                          !i.counts && "Excluded",
                          i.extraCredit && "Extra credit",
                          !i.visible && "Hidden",
                        ].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                  <th scope="row" className={`px-3 py-2 text-left font-medium ${sticky}`}>
                    <span className={nameWidth} title={s.name ?? s.email}>{s.name ?? s.email}</span>
                  </th>
                  <td className="px-3 py-2 font-semibold">
                    {s.overall !== null ? `${s.overall}%` : s.withheld.length ? "Withheld" : "—"}
                  </td>
                  {s.categories.filter((c) => c.key !== null).map((c) => (
                    <td key={c.key} className="px-3 py-2">{c.percent !== null ? `${c.percent}%` : "—"}</td>
                  ))}
                  {s.cells.map((c, i) => (
                    <td key={c.itemId} className="px-3 py-2">
                      <button type="button" className={cellButton}
                        aria-label={`${s.name ?? s.email}, ${items[i].title}: ${c.state.toLowerCase().replace("_", " ")}${c.points !== null ? ` ${outOf(c)}` : ""}`}
                        onClick={() => setPanel({ kind: "score", itemId: c.itemId, studentId: s.id })}>
                        <CellText cell={c} />
                      </button>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
