"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, ClipboardCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import type { InboxItem } from "@/lib/unit-review";
import { timeAgo } from "@/lib/utils";

export default function ReviewsPage() {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await fetch("/api/reviews", { cache: "no-store" });
      if (res.status === 403) {
        setError("Reviews are for teachers and administrators.");
        return;
      }
      if (!res.ok) throw new Error();
      setItems((await res.json()).reviews);
    } catch {
      setError("Could not load your reviews. Check your connection and try again.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = [
    { title: "Waiting for you", items: (items ?? []).filter((i) => i.state === "REQUESTED") },
    { title: "Decided", items: (items ?? []).filter((i) => i.state !== "REQUESTED") },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="mx-auto max-w-3xl animate-fade-in space-y-6 px-4 py-8">
      <div>
        <p className="eyebrow">Colleague review</p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">Reviews</h1>
        <p className="mt-1 text-sm text-slate-500">Units colleagues have asked you to read.</p>
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          <span className="min-w-0 flex-1">{error}</span>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : items === null ? (
        <p className="text-sm text-slate-500">Loading reviews…</p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={ClipboardCheck}
          title="Nothing to review"
          description="When a teacher asks you to review a unit, it will appear here."
        />
      ) : (
        groups.map((group) => (
          <section key={group.title}>
            <h2 className="mb-3 font-display text-lg font-semibold tracking-tight">{group.title}</h2>
            <Card className="overflow-hidden">
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {group.items.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/reviews/${item.id}`}
                      className="group flex items-center gap-3 px-4 py-4 transition-colors hover:bg-slate-50/80 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 dark:hover:bg-slate-800/40 dark:focus-visible:bg-slate-800/40 sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-display font-semibold tracking-tight">{item.title}</p>
                        <p className="mt-0.5 break-words text-xs text-slate-500">
                          {item.requesterName} · {item.className} · asked {timeAgo(item.requestedAt)}
                        </p>
                        <div className="mt-1.5 flex flex-wrap gap-2 empty:hidden">
                          {item.state === "APPROVED" && <Badge>You approved</Badge>}
                          {item.state === "CHANGES_REQUESTED" && <Badge variant="accent">You asked for changes</Badge>}
                          {!item.current && <Badge variant="outline">Teacher has saved a newer version</Badge>}
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 group-hover:text-slate-400" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))
      )}
    </div>
  );
}
