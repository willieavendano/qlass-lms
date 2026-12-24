import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { listRecentActivity } from "@/lib/audit";
import { getInstanceNotice } from "@/lib/instance-notice";
import { isAdmin } from "@/lib/permissions";
import { Badge } from "@/components/ui/badge";
import { NoticeForm } from "./notice-form";

export const dynamic = "force-dynamic";

export default async function AdminPrivacyPage() {
  const session = await getSession();
  if (!session?.user) redirect("/login");
  if (!isAdmin(session.user.systemRole)) redirect("/dashboard");

  const [notice, activity] = await Promise.all([getInstanceNotice(), listRecentActivity()]);
  const hasContact = Boolean(notice.privacyContactEmail || notice.privacyContactName);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <Link href="/admin" className="text-sm text-teal-700 hover:underline dark:text-teal-400">
        ← Admin
      </Link>
      <h1 className="mt-2 text-2xl font-bold">Privacy &amp; alpha</h1>
      <div className="mt-3 flex flex-wrap gap-2">
        <Badge variant={notice.alphaMode ? "accent" : "neutral"}>
          {notice.alphaMode ? "Alpha mode on" : "Alpha mode off"}
        </Badge>
        <Badge variant={hasContact ? "default" : "accent"}>
          {hasContact ? "Privacy contact set" : "No privacy contact"}
        </Badge>
      </div>

      <NoticeForm notice={notice} />

      <section className="mt-10">
        <h2 className="text-lg font-semibold">Exporting and deleting data</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-400">
          <li>People download their own data from Account settings; teachers export returned grades from Classwork.</li>
          <li>
            To close an account and keep its work, deactivate it from the{" "}
            <Link href="/admin" className="underline">account list</Link>.
          </li>
          <li>
            Removing a class, stored files or backups is a server task. The steps are in
            docs/privacy.md in the Qlass source.
          </li>
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-semibold">Account changes and exports</h2>
        <p className="mt-1 text-sm text-slate-500">The latest 50, in UTC. Edits to school records are logged on each record.</p>
        {activity.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">Nothing logged yet.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b dark:border-slate-800">
                  <th className="py-2 pr-4">When</th>
                  <th className="pr-4">Who</th>
                  <th className="pr-4">Action</th>
                  <th>About</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((entry) => (
                  <tr key={entry.id} className="border-b align-top dark:border-slate-800">
                    <td className="whitespace-nowrap py-2 pr-4">
                      {entry.at.toISOString().slice(0, 16).replace("T", " ")}
                    </td>
                    <td className="py-2 pr-4">{entry.actor}</td>
                    <td className="py-2 pr-4">{entry.action}</td>
                    <td className="py-2">{entry.subject}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
