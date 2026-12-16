"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDueDate } from "@/lib/utils";

export default function AssignmentPage({
  params,
}: {
  params: { id: string; postId: string };
}) {
  const [post, setPost] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [isTeacher, setIsTeacher] = useState(false);
  const [submission, setSubmission] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    fetch(`/api/assignments/${params.postId}`)
      .then((r) => {
        if (!r.ok) throw new Error("Assignment unavailable");
        return r.json();
      })
      .then((d) => {
        if (d.post.classId !== params.id) throw new Error("Assignment unavailable");
        setPost(d.post);
        setIsTeacher(
          d.membership?.role === "OWNER" || d.membership?.role === "TEACHER"
        );
        const sub = d.post?.assignment?.submissions?.[0];
        setSubmission(sub ?? null);
        if (sub?.textResponse) setText(sub.textResponse as string);
      })
      .catch(() => setError("Assignment unavailable"));
  }, [params.id, params.postId]);

  async function release() {
    if (!post || !window.confirm("Post this assignment and notify enrolled students?")) return;
    try {
      const response = await fetch("/api/assignments/" + params.postId, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updatedAt: post.updatedAt, publish: true }),
      });
      if (!response.ok) throw new Error();
      setPost({ ...post, status: "PUBLISHED" });
      setError("");
    } catch {
      setError("Refresh to check this assignment before trying again.");
    }
  }

  async function turnIn(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch(`/api/assignments/${params.postId}/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ textResponse: text }),
    });
    if (!res.ok) {
      setError("Could not turn in your work");
      return;
    }
    setError("");
    const d = await res.json();
    setSubmission(d.submission);
  }

  async function unsubmit() {
    const res = await fetch(`/api/assignments/${params.postId}/submit`, { method: "DELETE" });
    if (!res.ok) {
      setError("Could not unsubmit your work");
      return;
    }
    setError("");
    setSubmission(null);
    setText("");
  }

  if (!post) return <p className="text-slate-500">{error || "Loading…"}</p>;

  const assignment = post.assignment as Record<string, unknown> | undefined;
  const grade = submission?.grade as Record<string, unknown> | undefined;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">{post.title as string}</h2>
        {Boolean(post.dueDate) && (
          <p className="text-sm text-amber-700 dark:text-amber-400">
            Due {formatDueDate(post.dueDate as string)}
          </p>
        )}
        {typeof post.content === "string" && (
          <p className="mt-4 whitespace-pre-wrap">{post.content}</p>
        )}
        {assignment?.instructions ? (
          <p className="mt-4 whitespace-pre-wrap text-slate-700 dark:text-slate-300">
            {assignment.instructions as string}
          </p>
        ) : null}
      </div>

      {isTeacher && error && <p role="alert">{error}</p>}
      {!assignment ? null : isTeacher && post.status === "DRAFT" ? (
        <Button onClick={release}>Review complete · Post assignment</Button>
      ) : isTeacher ? (
        <Link href={`/class/${params.id}/assignments/${params.postId}/grade`}>
          <Button>View submissions & grade</Button>
        </Link>
      ) : (
        <div className="rounded-xl border p-4 space-y-4">
          <h3 className="font-semibold">Your work</h3>
          {error && <p role="alert">{error}</p>}
          {submission?.status === "TURNED_IN" ||
          submission?.status === "GRADED" ||
          submission?.status === "RETURNED" ? (
            <>
              <p className="text-sm text-teal-700">Turned in</p>
              {grade && (
                <p className="text-sm">
                  {grade.points != null && <>Grade: {String(grade.points)} / {String(grade.maxPoints ?? "—")}</>}
                  {typeof grade.feedback === "string" && (
                    <span className="block whitespace-pre-wrap">{grade.feedback}</span>
                  )}
                </p>
              )}
              {submission?.status === "TURNED_IN" && (
                <Button variant="outline" onClick={unsubmit}>
                  Unsubmit
                </Button>
              )}
            </>
          ) : (
            <form onSubmit={turnIn} className="space-y-3">
              <textarea
                className="w-full min-h-[120px] rounded-lg border px-3 py-2 text-sm dark:bg-slate-900"
                placeholder="Type your response…"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <Button type="submit">Turn in</Button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
