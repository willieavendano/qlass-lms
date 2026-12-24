"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { labelClass, outOf, refOf, send, type GradebookCell, type Item, type Student } from "./shared";

type Entry = {
  id: string;
  kind: "SCORE" | "EXCUSE" | "UNEXCUSE";
  points: string | null;
  maxPoints: string | null;
  previousPoints: string | null;
  previousMaxPoints: string | null;
  returned: boolean;
  reason: string | null;
  actor: string;
  createdAt: string;
};

function describe(entry: Entry) {
  if (entry.kind === "EXCUSE") return "Excused";
  if (entry.kind === "UNEXCUSE") return "No longer excused";
  const before = entry.previousPoints === null
    ? "" : `${outOf({ points: entry.previousPoints, maxPoints: entry.previousMaxPoints })} → `;
  return `${before}${outOf(entry)} · ${entry.returned ? "returned" : "saved privately"}`;
}

export function ScorePanel({ api, classId, item, student, cell, onSaved, onClose }: {
  api: string; classId: string; item: Item; student: Student; cell: GradebookCell;
  onSaved: () => void; onClose: () => void;
}) {
  const [points, setPoints] = useState(String((cell.draft ?? cell).points ?? ""));
  const pointsInput = useRef<HTMLInputElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [excused, setExcused] = useState(false);

  useEffect(() => {
    let current = true;
    fetch(`${api}/scores?${new URLSearchParams({ ...refOf(item), studentId: student.id })}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: { entries: Entry[] }) => {
        if (!current) return;
        setEntries(d.entries);
        setExcused(d.entries.find((e) => e.kind !== "SCORE")?.kind === "EXCUSE");
      })
      .catch(() => current && setError("Could not load the score history."));
    return () => { current = false; };
  }, [api, item, student.id]);

  async function save(change: object) {
    setSaving(true);
    const failure = await send(`${api}/scores`, "POST", {
      ...refOf(item), studentId: student.id, ...(reason.trim() && { reason }), ...change,
    });
    setSaving(false);
    if (failure) setError(failure);
    else onSaved();
  }
  function saveScore(returned: boolean) {
    // Browsers report unreadable input such as "8e" as an empty value.
    if (pointsInput.current?.validity.badInput) return setError("That isn't a number. Check the points.");
    if (points === "") return setError("Enter a score, or use Clear score to remove one.");
    void save({ action: "SCORE", points: Number(points), returned });
  }
  // A returned score is only cleared by returning the change, with a reason.
  const clearScore = () => save({ action: "SCORE", points: null, returned: cell.points !== null });

  return (
    <div className="space-y-4">
      <h2 className="font-display text-lg font-semibold">
        {student.name ?? student.email} · {item.title}
      </h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Returned score: {cell.points === null ? "none" : outOf(cell)}
        {cell.draft && <> · Waiting to be returned: {outOf(cell.draft)}</>}
      </p>
      <label className={labelClass}>
        Reason (needed to excuse, or to change a returned score)
        <Input className="mt-1" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {cell.fromSubmission ? (
        <p className="text-sm">
          <Link className="text-teal-700 underline dark:text-teal-300"
            href={`/class/${classId}/assignments/${item.postId}/grade`}>
            Change this score on the grading page
          </Link>
        </p>
      ) : (
        <div className="space-y-2">
          <label className={labelClass}>
            Points{item.maxPoints != null && ` out of ${item.maxPoints}`}
            <Input ref={pointsInput} className="mt-1 w-32" type="number" min={0} step="0.01" value={points}
              onChange={(e) => setPoints(e.target.value)} />
          </label>
          <p className="text-xs text-slate-500">
            An empty score is missing, not zero. Only returned scores count. Students can&apos;t see
            scores entered here yet.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={saving} onClick={() => saveScore(true)}>Return score</Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => saveScore(false)}>
              Save privately
            </Button>
            {(cell.points !== null || cell.draft) && (
              <Button size="sm" variant="ghost" disabled={saving} onClick={clearScore}>Clear score</Button>
            )}
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={saving || !entries || !reason.trim()}
          onClick={() => save({ action: excused ? "UNEXCUSE" : "EXCUSE" })}>
          {excused ? "Remove excusal" : "Excuse"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      {entries && (
        <div>
          <h3 className="text-sm font-semibold">History</h3>
          {entries.length === 0 && <p className="text-sm text-slate-500">No recorded changes.</p>}
          <ul className="mt-1 space-y-1 text-sm">
            {entries.map((entry) => (
              <li key={entry.id}>
                {describe(entry)}
                <span className="block text-xs text-slate-500">
                  {entry.actor} · {new Date(entry.createdAt).toLocaleString()}
                  {entry.reason && ` · ${entry.reason}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
