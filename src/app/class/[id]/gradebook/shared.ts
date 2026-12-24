import type { Gradebook, GradebookCell, GradebookItem, GradebookStudentRow } from "@/lib/gradebook-service";

export type { GradebookCell };
/** The same shapes as the service returns, after a trip through JSON. */
export type Item = Omit<GradebookItem, "dueAt"> & { dueAt: string | null };
export type Student = GradebookStudentRow;
export type Book = Omit<Gradebook, "asOf" | "items"> & { asOf: string; items: Item[] };

export const refOf = (item: Item): Record<string, string> =>
  item.assignmentId ? { assignmentId: item.assignmentId } : { itemId: item.id };

export const outOf = (score: { points: string | number | null; maxPoints: string | number | null }) =>
  `${score.points ?? "No score"}${score.maxPoints != null ? `/${score.maxPoints}` : ""}`;

export const selectClass =
  "mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900";
export const labelClass = "block text-xs font-semibold text-slate-600 dark:text-slate-300";

/** Resolves to an error message, or null when the request succeeded. */
export async function send(path: string, method: "POST" | "PATCH", body: unknown): Promise<string | null> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return typeof data.error === "string" ? data.error : "Could not save. Try again.";
  } catch {
    return "Could not save. Check your connection and try again.";
  }
}
