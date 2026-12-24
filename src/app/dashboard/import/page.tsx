"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { signIn } from "next-auth/react";
import { Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  DEFAULT_OPTIONS,
  type CoursePreview,
  type ImportLog,
  type ImportLogSummary,
  type ImportOptions,
} from "@/lib/classroom-import-types";
import { timeAgo } from "@/lib/utils";
import { COURSE_STATUS, ImportLogView } from "./import-log";
import { ImportPreview } from "./import-preview";

// Sensitive Classroom + Drive scopes requested only at connect time (mirrors
// CONNECT_SCOPES in src/lib/google.ts — kept here client-side to avoid importing
// server-only code).
const CONNECT_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.rosters.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.students.readonly",
  "https://www.googleapis.com/auth/classroom.announcements.readonly",
  "https://www.googleapis.com/auth/classroom.topics.readonly",
  "https://www.googleapis.com/auth/classroom.student-submissions.students.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
].join(" ");

type Course = {
  id: string;
  name: string;
  section: string | null;
  descriptionHeading: string | null;
  courseState: string | null;
  alreadyImported: boolean;
  importedClassId: string | null;
};

const OPTION_LABELS: { key: keyof ImportOptions; label: string }[] = [
  { key: "importStudents", label: "Students & roster" },
  { key: "importCoursework", label: "Coursework" },
  { key: "importAnnouncements", label: "Announcements" },
  { key: "importSubmissions", label: "Submissions" },
  { key: "importGrades", label: "Grades" },
  { key: "importAttachments", label: "Attachments (Drive files)" },
];

export default function ImportPage() {
  const [state, setState] = useState<"loading" | "connect" | "ready" | "error">(
    "loading"
  );
  const [courses, setCourses] = useState<Course[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [options, setOptions] = useState<ImportOptions>(DEFAULT_OPTIONS);
  const [busy, setBusy] = useState<"" | "preview" | "import" | "retry" | "open">("");
  const [error, setError] = useState("");
  // The dry run or the log replaces the course list until dismissed.
  const [preview, setPreview] = useState<CoursePreview[] | null>(null);
  const [log, setLog] = useState<ImportLog | null>(null);
  const [history, setHistory] = useState<ImportLogSummary[]>([]);
  const [demo, setDemo] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    const res = await fetch("/api/import/classroom");
    if (res.status === 409) {
      setState("connect");
      return;
    }
    if (!res.ok) {
      setState("error");
      return;
    }
    const data = await res.json();
    setCourses(data.courses ?? []);
    setDemo(Boolean(data.demo));
    setState("ready");
  }, []);

  // The log is kept in Qlass, so it stays readable without a Google link.
  const loadHistory = useCallback(async () => {
    const res = await fetch("/api/import/classroom/runs").catch(() => null);
    if (res?.ok) setHistory((await res.json()).runs ?? []);
  }, []);

  useEffect(() => {
    load().catch(() => setState("error"));
    loadHistory();
  }, [load, loadHistory]);

  function connect() {
    signIn(
      "google",
      { callbackUrl: "/dashboard/import" },
      {
        scope: CONNECT_SCOPES,
        access_type: "offline",
        prompt: "consent",
      }
    );
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function request<T>(kind: typeof busy, path: string, body?: unknown): Promise<T | null> {
    setBusy(kind);
    setError("");
    try {
      const res = await fetch(`/api/import/classroom${path}`, {
        method: kind === "open" ? "GET" : "POST",
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data as T;
      if (data.reason) {
        setPreview(null);
        setLog(null);
        setState("connect");
      } else {
        setError(typeof data.error === "string" ? data.error : "Something went wrong. Try again.");
      }
    } catch {
      setError(
        kind === "import" || kind === "retry"
          ? "The connection dropped. The import may still be running, so check Recent imports before trying again."
          : "Check your connection and try again."
      );
    } finally {
      setBusy("");
    }
    return null;
  }

  async function runPreview() {
    const data = await request<{ courses: CoursePreview[] }>("preview", "/preview", {
      courseIds: Array.from(selected),
      options,
    });
    if (!data) return;
    const names = new Map(courses.map((c) => [c.id, c.name]));
    setPreview(data.courses.map((c) => ({ ...c, name: c.name || names.get(c.courseId) || "Google Classroom course" })));
  }

  const importable = (preview ?? []).filter((c) => c.token);

  async function runImport() {
    const data = await request<{ run: ImportLog }>("import", "/import", {
      courses: importable.map((c) => ({ courseId: c.courseId, name: c.name.slice(0, 200), token: c.token })),
      options,
    });
    loadHistory();
    if (!data) return;
    setPreview(null);
    setSelected(new Set());
    setLog(data.run);
    load().catch(() => setState("error")); // refresh alreadyImported flags
  }

  async function openLog(id: string) {
    const data = await request<{ run: ImportLog }>("open", `/runs/${id}`);
    if (!data) return;
    setPreview(null);
    setLog(data.run);
  }

  async function retry() {
    if (!log) return;
    const data = await request<{ run: ImportLog }>("retry", `/runs/${log.id}/retry`);
    loadHistory();
    if (data) setLog(data.run);
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">
            Import from Google Classroom
          </h1>
          {demo && <Badge variant="accent">Demo data</Badge>}
        </div>
        <Link href="/dashboard" className="text-sm text-teal-700 hover:underline">
          ← Back
        </Link>
      </div>

      {demo && state === "ready" && !preview && !log && (
        <p className="mb-4 text-sm text-slate-500">
          Demo mode is on. These are built-in sample courses. Importing creates
          real classes so you can click through the result.
        </p>
      )}

      {error && (
        <p
          role="alert"
          className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
        >
          {error}
        </p>
      )}

      {log && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold tracking-tight">
              {log.retryOfId ? "Retry" : "Import"} from {timeAgo(log.createdAt)}
            </h2>
            <Button size="sm" variant="outline" onClick={() => setLog(null)}>
              Back to courses
            </Button>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Imported assignments and announcements are hidden drafts. Release them from Classwork and
            Stream. Grades stay private until you return them.
          </p>
          <ImportLogView log={log} retrying={busy === "retry"} onRetry={retry} />
        </div>
      )}

      {preview && !log && (
        <div className="space-y-4">
          <h2 className="font-display text-lg font-semibold tracking-tight">Preview</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Nothing has been written yet. New assignments and announcements arrive as hidden drafts, grades
            stay private, and no one is notified. Listed students and co-teachers are added to the class.
          </p>
          <ImportPreview courses={preview} />
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={runImport} disabled={busy !== "" || importable.length === 0}>
              <Download className="h-4 w-4" aria-hidden />
              {busy === "import"
                ? "Importing…"
                : `Import ${importable.length} course${importable.length === 1 ? "" : "s"}`}
            </Button>
            <Button variant="ghost" onClick={() => setPreview(null)} disabled={busy !== ""}>
              Back
            </Button>
            {busy === "import" && (
              <span className="text-sm text-slate-500">
                This can take a few minutes for large classes with files.
              </span>
            )}
          </div>
        </div>
      )}

      {state === "loading" && !log && (
        <p className="text-slate-500">Loading your Google Classroom courses…</p>
      )}

      {state === "error" && !log && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <p className="text-slate-700 dark:text-slate-300">
              Couldn&apos;t reach Google Classroom. Try again in a moment.
            </p>
            <Button variant="outline" onClick={load}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "connect" && !log && (
        <Card>
          <CardContent className="space-y-4 pt-6">
            <p className="text-slate-700 dark:text-slate-300">
              Connect your Google account to let Qlass read your Classroom
              courses, rosters, coursework, and attachments. You&apos;ll be asked
              to grant read-only access.
            </p>
            <Button onClick={connect}>
              <Download className="h-4 w-4" aria-hidden />
              Connect Google Classroom
            </Button>
          </CardContent>
        </Card>
      )}

      {state === "ready" && !preview && !log && (
        <div className="space-y-6">
          {/* Options */}
          <Card>
            <CardContent className="pt-6">
              <h2 className="mb-3 text-sm font-semibold">What to import</h2>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {OPTION_LABELS.map((o) => (
                  <label
                    key={o.key}
                    className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300"
                  >
                    <input
                      type="checkbox"
                      checked={options[o.key]}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          [o.key]: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                    />
                    {o.label}
                  </label>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Course list */}
          {courses.length === 0 ? (
            <p className="text-slate-500">
              No Google Classroom courses found for your account.
            </p>
          ) : (
            <div className="space-y-2">
              {courses.map((c) => (
                <label
                  key={c.id}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-4 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-900"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(c.id)}
                    onChange={() => toggle(c.id)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                  />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{c.name}</span>
                      {c.alreadyImported && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800 dark:bg-amber-900 dark:text-amber-200">
                          Already imported · preview to see what’s new
                        </span>
                      )}
                    </div>
                    {c.section && (
                      <p className="text-sm text-slate-500">{c.section}</p>
                    )}
                  </div>
                  {c.alreadyImported && c.importedClassId && (
                    <Link
                      href={`/class/${c.importedClassId}/stream`}
                      className="text-xs text-teal-700 hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      Open
                    </Link>
                  )}
                </label>
              ))}
            </div>
          )}

          <Button onClick={runPreview} disabled={selected.size === 0 || busy !== ""}>
            {busy === "preview" ? "Reading Google Classroom…" : "Preview import"}
          </Button>
        </div>
      )}

      {!log && !preview && history.length > 0 && (
        <section className="mt-10" aria-labelledby="recent-imports">
          <h2 id="recent-imports" className="mb-3 text-sm font-semibold">
            Recent imports
          </h2>
          <ul className="space-y-2">
            {history.map((run) => (
              <li key={run.id}>
                <button
                  type="button"
                  onClick={() => openLog(run.id)}
                  disabled={busy !== ""}
                  className="w-full rounded-xl border border-slate-200 p-4 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-800 dark:hover:bg-slate-900"
                >
                  <span className="text-xs text-slate-500">
                    {run.retryOfId ? "Retry, " : ""}
                    {timeAgo(run.createdAt)}
                  </span>
                  {run.courses.map((course, i) => (
                    <span key={i} className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="min-w-0 break-words font-medium">{course.name}</span>
                      <Badge variant={COURSE_STATUS[course.status].variant}>{COURSE_STATUS[course.status].label}</Badge>
                    </span>
                  ))}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
