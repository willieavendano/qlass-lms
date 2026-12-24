"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const teacherOnly = ["gradebook", "settings"];
const tabs = [
  { href: "stream", label: "Stream" },
  { href: "classwork", label: "Classwork" },
  { href: "people", label: "People" },
  { href: "gradebook", label: "Grades" },
  { href: "settings", label: "Settings" },
] as const;

export function ClassNav({ classId, teacher }: { classId: string; teacher: boolean }) {
  const pathname = usePathname();
  return (
    <nav
      className="flex border-b sm:gap-1 border-slate-200 dark:border-slate-800"
      aria-label="Class sections"
    >
      {tabs.filter((tab) => teacher || !teacherOnly.includes(tab.href)).map((tab) => {
        const href = `/class/${classId}/${tab.href}`;
        const active = pathname.includes(`/${tab.href}`);
        return (
          <Link
            key={tab.href}
            href={href}
            className={`-mb-px rounded-t-lg border-b-2 px-2 sm:px-4 py-3 text-sm font-medium transition-colors ${
              active
                ? "border-teal-600 text-teal-800 dark:border-teal-400 dark:text-teal-300"
                : "border-transparent text-slate-500 hover:bg-slate-100/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100"
            }`}
            aria-current={active ? "page" : undefined}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
