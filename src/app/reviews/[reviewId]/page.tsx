"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import {
  REVIEW_STATE_LABEL,
  REVIEW_TEXT_LIMIT,
  type FieldChange,
  type ReviewAction,
  type ReviewContext,
  type ReviewDetail,
} from "@/lib/unit-review";
import { cn, formatDueDate } from "@/lib/utils";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const EVENT_TEXT: Record<string, string> = {
  REQUESTED: "asked for a review",
  COMMENTED: "commented",
  APPROVED: "approved this version",
  CHANGES_REQUESTED: "asked for changes",
  WITHDRAWN: "withdrew the request",
  ACCESS_ENDED: "ended the reviewer's access",
};

function origin(context: ReviewContext): string {
  if (context.origin === "AI") return "Drafted with AI. The teacher may have edited it since.";
  if (context.origin === "CURRICULUM") return `Imported from the curriculum “${context.curriculumTitle}”.`;
  return "Written by the teacher in the Unit Builder.";
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h2 className="font-display text-lg font-semibold tracking-tight">{children}</h2>;
}

function Change({ change }: { change: FieldChange }) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{change.label}</h3>
      <div className="mt-1 overflow-hidden rounded-lg border border-slate-200 text-sm dark:border-slate-700">
        {change.lines.map((line, i) => {
          if (line.kind === "gap") {
            return (
              <p key={i} className="px-3 py-1 text-xs text-slate-500">
                Unchanged text not shown
              </p>
            );
          }
          const Tag = line.kind === "added" ? "ins" : line.kind === "removed" ? "del" : "p";
          return (
            <Tag
              key={i}
              className={cn(
                "flex gap-2 px-3 py-1 no-underline",
                line.kind === "added" && "bg-teal-50 text-teal-900 dark:bg-teal-950/40 dark:text-teal-200",
                line.kind === "removed" && "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300"
              )}
            >
              <span aria-hidden className="w-3 shrink-0 font-mono">
                {line.kind === "added" ? "+" : line.kind === "removed" ? "−" : ""}
              </span>
              {line.kind !== "same" && <span className="sr-only">{line.kind === "added" ? "Added: " : "Removed: "}</span>}
              <span className="min-w-0 whitespace-pre-wrap break-words">
                {change.format === "date" ? formatDueDate(line.text) : line.text || " "}
              </span>
            </Tag>
          );
        })}
      </div>
    </div>
  );
}

export default function ReviewPage({ params }: { params: { reviewId: string } }) {
  const path = `/api/reviews/${params.reviewId}`;
  const [review, setReview] = useState<ReviewDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  // Kept until a comment is confirmed, so a retry after a lost reply is the same comment.
  const commentKey = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const res = await fetch(path, { cache: "no-store" });
      if (res.status === 404) {
        setReview(null);
        setLoadError("This review is not available. The teacher may have withdrawn it.");
        return;
      }
      if (!res.ok) throw new Error();
      setReview((await res.json()).review);
    } catch {
      setLoadError("Could not load this review. Check your connection and try again.");
    }
  }, [path]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(action: ReviewAction, done: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 404) {
        await load();
        return;
      }
      if (!res.ok) {
        setError(typeof body.error === "string" ? body.error : "That did not work. Your text is still here.");
        return;
      }
      setReview(body.review);
      if (action.action !== "withdraw") {
        setNote("");
        commentKey.current = null;
      }
      setStatus(done);
    } catch {
      setError("Check your connection and try again. Your text is still here.");
    } finally {
      setBusy(false);
    }
  }

  function comment() {
    commentKey.current ??= crypto.randomUUID();
    void act({ action: "comment", key: commentKey.current, body: note.trim() }, "Comment added.");
  }

  if (!review) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-8">
        <p role={loadError ? "alert" : "status"}>{loadError || "Loading review…"}</p>
        <Button asChild variant="outline" size="sm">
          <Link href="/reviews">Back to reviews</Link>
        </Button>
      </div>
    );
  }

  const { context, drafts, previous, can } = review;
  const written = note.trim();
  const back = review.viewer === "teacher" && review.classId ? `/class/${review.classId}/classwork` : "/reviews";

  return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-6 px-4 py-8">
      <div>
        <Link href={back} className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-teal-700 dark:text-slate-300">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          {back === "/reviews" ? "Reviews" : "Classwork"}
        </Link>
        <p className="eyebrow mt-4 flex">Colleague review</p>
        <h1 className="mt-1 break-words font-display text-3xl font-semibold tracking-tight">{context.title}</h1>
        <p className="mt-1 break-words text-sm text-slate-500">
          {review.className} · Requested by {review.requesterName} · Reviewer {review.reviewerName}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge variant={review.state === "APPROVED" ? "default" : review.state === "WITHDRAWN" ? "neutral" : "accent"}>
            {REVIEW_STATE_LABEL[review.state]}
          </Badge>
          <span className="text-xs text-slate-500">Version saved {when(review.version)}</span>
        </div>
      </div>

      {!review.current && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          The teacher has saved a newer version since. This review covers only the version below.
        </p>
      )}
      {review.released && (
        <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800 dark:bg-teal-950/40 dark:text-teal-200">
          The teacher has released this version to students.
        </p>
      )}

      {previous && (
        <Card>
          <CardContent className="space-y-4 p-4 pt-5 sm:p-6">
            <div>
              <Heading>Changes since the last review</Heading>
              <p className="mt-1 text-xs text-slate-500">
                Compared with the version saved {when(previous.version)}. Result then:{" "}
                {previous.state === "APPROVED" ? "approved" : "changes requested"}.
              </p>
            </div>
            {previous.changes.length ? (
              previous.changes.map((change) => <Change key={change.label} change={change} />)
            ) : (
              <p className="text-sm">The content is the same.</p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-4 p-4 pt-5 text-sm sm:p-6">
          <Heading>Objectives and source</Heading>
          {context.objectives.length ? (
            <ul className="list-disc space-y-1 pl-5">
              {context.objectives.map((o, i) => (
                <li key={i} className="break-words">{o}</li>
              ))}
            </ul>
          ) : (
            <p className="text-slate-500">No objectives are recorded for this unit.</p>
          )}
          {context.lessons.length > 0 && (
            <div>
              <h3 className="font-semibold">Lessons</h3>
              <ol className="mt-1 list-decimal space-y-1 pl-5">
                {context.lessons.map((l, i) => (
                  <li key={i} className="break-words">
                    <span className="font-semibold">{l.title}.</span> {l.summary}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_1fr]">
            {context.gradeLevel && (<><dt className="text-slate-500">Grade level</dt><dd>{context.gradeLevel}</dd></>)}
            {context.standards && (<><dt className="text-slate-500">Standards</dt><dd className="break-words">{context.standards}</dd></>)}
            <dt className="text-slate-500">Source</dt>
            <dd className="break-words">{origin(context)}</dd>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-4 pt-5 sm:p-6">
          <p className="text-xs text-slate-500">Material</p>
          <Heading>{drafts.material.title}</Heading>
          <p className="mt-3 whitespace-pre-wrap break-words text-sm">{drafts.material.body}</p>
        </CardContent>
      </Card>

      {drafts.assignments.map((a, i) => (
        <Card key={i}>
          <CardContent className="p-4 pt-5 text-sm sm:p-6">
            <p className="text-xs text-slate-500">
              Assignment {i + 1} · {a.points} points{a.dueDate ? ` · Due ${formatDueDate(a.dueDate)}` : ""}
            </p>
            <Heading>{a.title}</Heading>
            <p className="mt-3 whitespace-pre-wrap break-words">{a.instructions}</p>
            <ol className="mt-3 list-decimal space-y-1 pl-5">
              {a.questions.map((q, j) => (
                <li key={j} className="whitespace-pre-wrap break-words">{q}</li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ))}

      <Card>
        <CardContent className="space-y-5 p-4 pt-5 sm:p-6">
          <Heading>Review history</Heading>
          <ol className="space-y-4">
            {review.events.map((e) => (
              <li key={e.id} className="text-sm">
                <p className="break-words">
                  <span className="font-semibold">{e.actorName}</span> {EVENT_TEXT[e.kind] ?? e.kind}
                  <span className="text-xs text-slate-500"> · {when(e.createdAt)}</span>
                </p>
                {e.body && <p className="mt-1 whitespace-pre-wrap break-words text-slate-600 dark:text-slate-300">{e.body}</p>}
              </li>
            ))}
          </ol>

          {can.comment && (
            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                {can.decide ? "Comment for the teacher" : "Add a comment"}
                <Textarea
                  className="mt-1"
                  value={note}
                  maxLength={REVIEW_TEXT_LIMIT}
                  disabled={busy}
                  onChange={(e) => {
                    setNote(e.target.value);
                    commentKey.current = null;
                  }}
                />
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                {can.decide && (
                  <>
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          { action: "decide", decision: "APPROVED", ...(written ? { body: written } : {}) },
                          "You approved this version. The teacher still decides when to release it."
                        )
                      }
                    >
                      Approve this version
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || !written}
                      onClick={() =>
                        void act({ action: "decide", decision: "CHANGES_REQUESTED", body: written }, "Changes requested.")
                      }
                    >
                      Ask for changes
                    </Button>
                  </>
                )}
                <Button type="button" variant={can.decide ? "ghost" : "outline"} disabled={busy || !written} onClick={comment}>
                  {can.decide ? "Comment only" : "Add comment"}
                </Button>
              </div>
              {can.decide && (
                <p className="text-xs text-slate-500">
                  Approval is advice on this exact version. It does not release anything to students. Asking for changes needs a comment.
                </p>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <p role="status" className={status ? "text-sm text-teal-800 dark:text-teal-300" : "sr-only"}>
            {status}
          </p>

          {can.withdraw && (
            <div className="border-t border-slate-200 pt-4 dark:border-slate-700">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void act({ action: "withdraw" }, "The reviewer can no longer open this version.")}
              >
                {review.state === "REQUESTED" ? "Withdraw request" : "End reviewer's access"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
