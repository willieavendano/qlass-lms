"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type QueueItem = {
  student: { id: string; name: string | null; email: string };
  submission: {
    id: string;
    status: string;
    textResponse: string | null;
    isLate: boolean;
    grade: { points: number | null; feedback: string | null; returnedAt: string | null } | null;
  } | null;
};

export default function GradePage({
  params,
}: {
  params: { id: string; postId: string };
}) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = queue.find((item) => item.student.id === selectedId);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [points, setPoints] = useState("");
  const [feedback, setFeedback] = useState("");
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    const res = await fetch(`/api/assignments/${params.postId}/submissions`);
    if (!res.ok) throw new Error("Submissions unavailable");
    const data = await res.json();
    if (data.post.classId !== params.id) throw new Error("Submissions unavailable");
    setQueue(data.queue);
  }, [params.id, params.postId]);

  useEffect(() => {
    void load().catch(() => setError("Submissions unavailable"));
  }, [load]);

  useEffect(() => {
    setReason("");
    if (selected?.submission?.grade) {
      setPoints(String(selected.submission.grade.points ?? ""));
      setFeedback(selected.submission.grade.feedback ?? "");
    } else {
      setPoints("");
      setFeedback("");
    }
  }, [selected]);

  async function saveGrade(returnToStudent: boolean) {
    if (!selected?.submission) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/grades/${selected.submission.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          points: points ? Number(points) : undefined,
          feedback,
          returnToStudent,
          reason: reason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(typeof data.error === "string" ? data.error : "Check the grade and try again");
        return;
      }
      await load();
    } catch {
      setError("Could not update the grade view");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex gap-6 min-h-[400px]">
      <ul className="w-56 shrink-0 space-y-1 border-r pr-4" aria-label="Students">
        {queue.map((item) => (
          <li key={item.student.id}>
            <button
              type="button"
              onClick={() => setSelectedId(item.student.id)}
              className={`w-full rounded-lg px-3 py-2 text-left text-sm ${
                selected?.student.id === item.student.id
                  ? "bg-teal-100 dark:bg-teal-900/40"
                  : "hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              {item.student.name ?? item.student.email}
              <span className="block text-xs text-slate-500">
                {item.submission?.status ?? "Missing"}
                {item.submission?.isLate && " · Late"}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex-1">
        {error && <p role="alert">{error}</p>}
        {selected ? (
          <div className="space-y-4">
            <h3 className="font-semibold">
              {selected.student.name ?? selected.student.email}
            </h3>
            {selected.submission?.textResponse ? (
              <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-4 text-sm dark:bg-slate-900">
                {selected.submission.textResponse}
              </p>
            ) : (
              <p className="text-slate-500 text-sm">No submission yet.</p>
            )}
            {selected.submission && selected.submission.status !== "ASSIGNED" && (
              <>
                <div>
                  <label className="text-sm font-medium">Points</label>
                  <Input
                    type="number"
                    value={points}
                    onChange={(e) => setPoints(e.target.value)}
                    className="mt-1 w-32"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">Feedback</label>
                  <textarea
                    className="mt-1 w-full rounded-lg border px-3 py-2 text-sm dark:bg-slate-900"
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                  />
                </div>
                {selected.submission.grade?.returnedAt && (
                  <label className="block text-sm font-medium">
                    Reason for the change (teachers only)
                    <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="mt-1" />
                  </label>
                )}
                <div className="flex gap-2">
                  <Button disabled={saving} onClick={() => saveGrade(false)}>Save grade</Button>
                  {selected.submission.grade?.returnedAt && <span className="text-xs self-center">Edits stay private until returned.</span>}
                    <Button disabled={saving} variant="secondary" onClick={() => saveGrade(true)}>
                      {selected.submission.grade?.returnedAt ? "Return changes" : "Return to student"}
                    </Button>
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="text-slate-500">Select a student to grade.</p>
        )}
      </div>
    </div>
  );
}
