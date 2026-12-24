"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Loader2, UserCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { REVIEW_STATE_LABEL, REVIEW_TEXT_LIMIT, type UnitReviewRow } from "@/lib/unit-review";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Optional review of one saved version by a named colleague. Separate from the
 * teacher's own review before release: nothing here enables or skips that.
 */
export function ColleagueReviewPanel({
  runsPath,
  runId,
  version,
  canRequest,
}: {
  runsPath: string;
  runId: string;
  /** The saved version on screen. */
  version: string;
  /** False while there are unsaved edits or after release. */
  canRequest: boolean;
}) {
  const path = `${runsPath}/${runId}/reviews`;
  const [reviews, setReviews] = useState<UnitReviewRow[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [form, setForm] = useState({ reviewerEmail: "", message: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(path, { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error();
      setReviews(body.reviews);
    } catch {
      setError("Could not load colleague reviews.");
    }
  }, [path]);

  // Saving makes a new version, which changes what each review covers.
  useEffect(() => {
    setStatus("");
    setError("");
    void load();
  }, [load, version]);

  async function send(url: string, body: unknown, done: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const reply = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof reply.error === "string" ? reply.error : "That did not work. Try again.");
        return;
      }
      setStatus(res.status === 200 && url === path ? "You already asked this colleague about this version." : done);
      setAsking(false);
      setForm({ reviewerEmail: "", message: "" });
      await load();
    } catch {
      setError("Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Colleague review"
      className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="font-display text-base font-semibold tracking-tight">Colleague review</h4>
          <p className="text-xs text-slate-500">
            Optional. A colleague&apos;s approval covers one saved version and never releases it.
          </p>
        </div>
        {!asking && (
          <Button type="button" size="sm" variant="outline" disabled={!canRequest || busy} onClick={() => setAsking(true)}>
            <UserCheck className="h-3.5 w-3.5" aria-hidden />
            Ask a colleague
          </Button>
        )}
      </div>

      {asking && canRequest && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const message = form.message.trim();
            void send(
              path,
              { version, reviewerEmail: form.reviewerEmail.trim(), ...(message ? { message } : {}) },
              "Review requested. Your colleague can open this saved version only."
            );
          }}
        >
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
            Colleague&apos;s email
            <Input
              className="mt-1"
              type="email"
              required
              autoComplete="off"
              value={form.reviewerEmail}
              onChange={(e) => setForm({ ...form, reviewerEmail: e.target.value })}
            />
          </label>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
            What should they look at? (optional)
            <Textarea
              className="mt-1"
              maxLength={REVIEW_TEXT_LIMIT}
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
            />
          </label>
          <p className="text-xs text-slate-500">
            They need a teacher or administrator account. They will not see students, grades or your other drafts.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              Send request
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <p role="status" className={status ? "text-sm text-teal-800 dark:text-teal-300" : "sr-only"}>
        {status}
      </p>

      {reviews && reviews.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {reviews.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-48">
                <p className="break-words text-sm font-semibold">{r.reviewerName}</p>
                <p className="mt-0.5 text-xs text-slate-500">Version saved {when(r.version)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={r.state === "APPROVED" && r.current ? "default" : r.state === "WITHDRAWN" || !r.current ? "neutral" : "accent"}>
                  {REVIEW_STATE_LABEL[r.state]}
                </Badge>
                {!r.current && r.state !== "WITHDRAWN" && <Badge variant="outline">Earlier version</Badge>}
                {/* A new tab, so unsaved edits in the builder stay put. */}
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/reviews/${r.id}`} target="_blank" aria-label={`Open review by ${r.reviewerName} in a new tab`}>
                    Open
                  </Link>
                </Button>
                {r.canWithdraw && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void send(
                        `/api/reviews/${r.id}`,
                        { action: "withdraw" },
                        r.state === "REQUESTED" ? "Request withdrawn." : "Your colleague can no longer open this version."
                      )
                    }
                  >
                    {r.state === "REQUESTED" ? "Withdraw" : "End access"}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
