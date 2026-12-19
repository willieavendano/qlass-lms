"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  ChevronRight,
  ClipboardList,
  Download,
  HelpCircle,
  Plus,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { BuildWithAi } from "@/components/class/build-with-ai";
import { formatDueDate } from "@/lib/utils";

type Post = {
  id: string;
  title: string;
  type?: "ASSIGNMENT" | "QUESTION" | "MATERIAL" | string;
  dueDate: string | null;
  points: number | null;
  status: string;
  aiGenerated?: boolean;
  category: { id: string; name: string } | null;
};

const TYPE_META: Record<string, { label: string; icon: typeof ClipboardList; chip: string }> = {
  ASSIGNMENT: {
    label: "Assignment",
    icon: ClipboardList,
    chip: "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400",
  },
  QUESTION: {
    label: "Question",
    icon: HelpCircle,
    chip: "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400",
  },
  MATERIAL: {
    label: "Material",
    icon: BookOpen,
    chip: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  },
};

export default function ClassworkPage({ params }: { params: { id: string } }) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [isTeacher, setIsTeacher] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: "", instructions: "", points: 100 });
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState("");
  const [status, setStatus] = useState("");

  const load = useCallback(() => {
    fetch(`/api/classes/${params.id}/classwork`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error();
        setPosts(d.posts ?? []);
        setLoadError("");
      })
      .catch(() => {
        setPosts((prev) => prev ?? []);
        setLoadError("Could not load classwork. Check your connection and try again.");
      });
    fetch(`/api/classes/${params.id}`)
      .then((r) => r.json())
      .then((d) =>
        setIsTeacher(d.membership?.role === "OWNER" || d.membership?.role === "TEACHER")
      )
      .catch(() => {});
  }, [params.id]);

  useEffect(() => {
    load();
  }, [load]);

  async function createAssignment(publish: boolean) {
    if (creating) return;
    const title = form.title.trim();
    if (!title) {
      setFormError("Enter an assignment title.");
      return;
    }
    if (!Number.isInteger(form.points) || form.points < 0) {
      setFormError("Points must be a whole number, 0 or more.");
      return;
    }
    setCreating(true);
    setFormError("");
    setStatus("");
    try {
      const res = await fetch("/api/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          classId: params.id,
          title,
          instructions: form.instructions,
          points: form.points,
          publish,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setFormError(
          typeof d.error === "string" ? d.error : "Could not create the assignment. Nothing was posted."
        );
        return;
      }
      setShowForm(false);
      setForm({ title: "", instructions: "", points: 100 });
      setStatus(
        publish
          ? `“${title}” was posted to the class.`
          : `“${title}” was saved as a hidden draft. Students cannot see it.`
      );
      load();
    } catch {
      setFormError("Could not create the assignment. Check your connection and try again.");
    } finally {
      setCreating(false);
    }
  }

  // Hidden drafts are teacher-only; never render them in a student view.
  const visible = (posts ?? []).filter((p) => isTeacher || p.status !== "DRAFT");

  // Group classwork by category for an editorial, sectioned layout.
  const grouped = new Map<string, Post[]>();
  for (const post of visible) {
    const key = post.category?.id ?? "";
    const rows = grouped.get(key) ?? [];
    rows.push(post);
    grouped.set(key, rows);
  }
  const sections = Array.from(grouped);

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="eyebrow">Classwork</p>
        {isTeacher && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              aria-expanded={builderOpen}
              disabled={builderOpen}
              onClick={() => {
                setShowForm(false);
                setBuilderOpen(true);
              }}
            >
              <Sparkles className="h-4 w-4" aria-hidden />
              Unit Builder
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/class/${params.id}/curriculum`}>Import curriculum</Link>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                window.location.href = `/api/classes/${params.id}/grades/export`;
              }}
            >
              <Download className="h-4 w-4" aria-hidden />
              Export grades
            </Button>
            <Button
              size="sm"
              aria-expanded={showForm}
              onClick={() => {
                setFormError("");
                setShowForm(!showForm);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden />
              Create assignment
            </Button>
          </div>
        )}
      </div>

      <p role="status" className={status ? "text-sm text-teal-800 dark:text-teal-300" : "sr-only"}>
        {status}
      </p>

      {isTeacher && (
        <BuildWithAi
          classId={params.id}
          open={builderOpen}
          onClose={() => setBuilderOpen(false)}
          onPublished={load}
        />
      )}

      {isTeacher && showForm && (
        <Card className="animate-slide-up">
          <CardContent className="p-4 pt-5 sm:p-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createAssignment(true);
              }}
              className="space-y-3"
            >
              <p className="font-display text-lg font-semibold tracking-tight">New assignment</p>
              <div className="grid gap-3 sm:grid-cols-[1fr_7.5rem]">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Title
                  <Input
                    className="mt-1"
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                  />
                </label>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Points
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    className="mt-1"
                    value={Number.isNaN(form.points) ? "" : form.points}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        points: e.target.value === "" ? NaN : Number(e.target.value),
                      })
                    }
                  />
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
                Instructions
                <Textarea
                  className="mt-1"
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                />
              </label>
              {formError && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {formError}
                </p>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <Button type="submit" disabled={creating}>
                  {creating ? "Working…" : "Post to class"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={creating}
                  onClick={() => createAssignment(false)}
                >
                  Save hidden draft
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={creating}
                  onClick={() => setShowForm(false)}
                >
                  Cancel
                </Button>
              </div>
              <p className="text-xs text-slate-500">
                Posting notifies students. A hidden draft stays visible to teachers only.
              </p>
            </form>
          </CardContent>
        </Card>
      )}

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
        >
          <span className="min-w-0 flex-1">{loadError}</span>
          <Button size="sm" variant="outline" onClick={load}>
            Try again
          </Button>
        </div>
      )}

      {posts === null ? (
        <p className="text-sm text-slate-500">Loading classwork…</p>
      ) : visible.length === 0 ? (
        !loadError && (
          <EmptyState
            icon={ClipboardList}
            title="No classwork yet"
            description={
              isTeacher
                ? "Create an assignment or build a unit — it'll show up here, grouped by topic."
                : "Classwork your teacher posts will appear here."
            }
            action={
              isTeacher ? (
                <Button
                  onClick={() => {
                    setFormError("");
                    setShowForm(true);
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  Create assignment
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <div className="space-y-8">
          {sections.map(([category, items], sectionIndex) => (
            <section key={category}>
              <h2 className="mb-3 flex items-baseline gap-3 font-display text-lg font-semibold tracking-tight">
                <span
                  className="font-mono text-[11px] font-semibold tracking-[0.12em] text-slate-400"
                  aria-hidden
                >
                  {String(sectionIndex + 1).padStart(2, "0")}
                </span>
                <span className="min-w-0 break-words">{items[0].category?.name ?? "No topic"}</span>
                <span className="font-sans text-xs font-normal text-slate-500">
                  {items.length} item{items.length === 1 ? "" : "s"}
                </span>
              </h2>
              <Card className="overflow-hidden">
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.map((post) => {
                    const meta = TYPE_META[post.type ?? "ASSIGNMENT"] ?? TYPE_META.ASSIGNMENT;
                    const Icon = meta.icon;
                    const hidden = post.status === "DRAFT";
                    return (
                      <li key={post.id}>
                        <Link
                          href={`/class/${params.id}/assignments/${post.id}`}
                          className="group flex items-center gap-3 px-4 py-4 transition-colors hover:bg-slate-50/80 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 dark:hover:bg-slate-800/40 dark:focus-visible:bg-slate-800/40 sm:gap-4 sm:px-5"
                        >
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                              hidden
                                ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                                : meta.chip
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="break-words font-display font-semibold tracking-tight">
                              {post.title}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="text-xs text-slate-500">{meta.label}</span>
                              {post.dueDate && (
                                <Badge variant="accent">Due {formatDueDate(post.dueDate)}</Badge>
                              )}
                              {post.points != null && post.type !== "MATERIAL" && (
                                <Badge variant="neutral">{post.points} pts</Badge>
                              )}
                              {post.aiGenerated && <Badge variant="outline">AI</Badge>}
                            </div>
                          </div>
                          {isTeacher && (
                            <span
                              className={`shrink-0 text-xs font-semibold ${
                                hidden
                                  ? "text-amber-700 dark:text-amber-300"
                                  : "text-teal-700 dark:text-teal-400"
                              }`}
                            >
                              {hidden ? "Hidden" : "Posted"}
                            </span>
                          )}
                          <ChevronRight
                            className="hidden h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-400 sm:block"
                            aria-hidden
                          />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
