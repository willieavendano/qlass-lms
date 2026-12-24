import Link from "next/link";

/** Shown to every member of every class. Holds no admin controls or class data. */
export function ClassNotice({ alphaMode }: { alphaMode: boolean }) {
  return (
    <p className="mt-4 text-sm text-slate-600 print:hidden dark:text-slate-400">
      {alphaMode && (
        <>
          <strong className="font-semibold text-amber-800 dark:text-amber-300">Alpha test.</strong>{" "}
          The school&apos;s official gradebook is the record that counts.{" "}
        </>
      )}
      <Link href="/privacy" className="text-teal-700 underline underline-offset-2 dark:text-teal-400">
        What Qlass stores and who can see it
      </Link>
    </p>
  );
}
