import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, ArrowLeft, Lock } from "lucide-react";
import { getSession } from "@/lib/auth";
import { loadPrintableLessonPacket } from "@/lib/lesson-print";
import { LessonPacketView } from "./lesson-packet-view";
import "./print-packet.css";

export const dynamic = "force-dynamic";

type PageProps = {
  params: { id: string; runId: string };
  searchParams?: Record<string, string | string[] | undefined>;
};

const getAuthorizedPacket = cache(
  async (
    classId: string,
    runId: string,
    version?: string | string[],
    date?: string | string[],
    dueDate?: string | string[],
    tz?: string | string[]
  ) => {
    const session = await getSession();
    if (!session?.user?.id) {
      return { authenticated: false as const };
    }

    const result = await loadPrintableLessonPacket({
      userId: session.user.id,
      classId,
      runId,
      searchParams: { version, date, dueDate, tz },
    });

    return { authenticated: true as const, result };
  }
);

export async function generateMetadata({
  params,
  searchParams,
}: PageProps): Promise<Metadata> {
  const loaded = await getAuthorizedPacket(
    params.id,
    params.runId,
    searchParams?.version,
    searchParams?.date,
    searchParams?.dueDate,
    searchParams?.tz
  );

  if (loaded.authenticated && loaded.result.ok) {
    const { unitTitle, className } = loaded.result.packet;
    return {
      title: `${unitTitle} — ${className}`,
      robots: { index: false, follow: false },
    };
  }

  return {
    title: "Lesson Packet",
    robots: { index: false, follow: false },
  };
}

export default async function PrintLessonPacketPage({
  params,
  searchParams,
}: PageProps) {
  const loaded = await getAuthorizedPacket(
    params.id,
    params.runId,
    searchParams?.version,
    searchParams?.date,
    searchParams?.dueDate,
    searchParams?.tz
  );

  if (!loaded.authenticated) {
    redirect("/login");
  }

  const { result } = loaded;
  if (!result.ok) {
    const isForbidden = result.code === "FORBIDDEN";
    const backHref = isForbidden
      ? "/dashboard"
      : `/class/${encodeURIComponent(params.id)}/classwork`;
    const backLabel = isForbidden ? "Return to dashboard" : "Back to Classwork";

    return (
      <div className="mx-auto max-w-xl py-8">
        <div
          role="alert"
          className="rounded-2xl border border-slate-200 bg-white/90 p-6 shadow-soft dark:border-slate-800 dark:bg-slate-900/90"
        >
          <div className="flex items-start gap-3">
            {isForbidden ? (
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            )}
            <div className="min-w-0 flex-1">
              <h1 className="font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {isForbidden
                  ? "Teacher access required"
                  : "Printable lesson revision unavailable"}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {result.message}
              </p>
              <div className="mt-5">
                <Link
                  href={backHref}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden />
                  {backLabel}
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return <LessonPacketView packet={result.packet} meta={result.meta} />;
}
