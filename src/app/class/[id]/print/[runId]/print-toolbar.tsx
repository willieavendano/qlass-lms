"use client";

import Link from "next/link";
import { ArrowLeft, CheckCircle2, EyeOff, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PrintablePacketMeta } from "@/lib/lesson-print";

export function PrintToolbar({ meta, saved }: { meta: PrintablePacketMeta; saved: string }) {
  const isPublished = meta.status === "PUBLISHED";

  return (
    <div
      className="packet-no-print mb-6 rounded-2xl border border-slate-200/90 bg-white/90 p-4 shadow-soft backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/90"
      role="region"
      aria-label="Print controls"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={`/class/${encodeURIComponent(meta.classId)}/classwork`}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Back to Classwork
          </Link>
          <span className="hidden h-4 w-px bg-slate-200 sm:inline-block dark:bg-slate-700" aria-hidden />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {isPublished ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 font-semibold text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                Released
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                <EyeOff className="h-3.5 w-3.5" aria-hidden />
                Hidden draft
              </span>
            )}
            <span className="text-slate-500 dark:text-slate-400">
              Saved {saved}
            </span>
          </div>
        </div>

        <Button type="button" onClick={() => window.print()}>
          <Printer className="h-4 w-4" aria-hidden />
          Print / Save PDF
        </Button>
      </div>
      <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
        Student-facing packet preview — AI review, planning notes, and class access details are excluded from this printout.
      </p>
    </div>
  );
}
