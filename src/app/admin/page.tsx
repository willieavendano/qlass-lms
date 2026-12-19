"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";

type User = {
  id: string;
  name: string | null;
  email: string;
  systemRole: string;
  suspended: boolean;
  createdAt: string;
};

export default function AdminPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [stats, setStats] = useState<Record<string, number>>({});

  useEffect(() => {
    fetch("/api/admin/users")
      .then((r) => r.json())
      .then((d) => setUsers(d.users ?? []));
    fetch("/api/admin/stats")
      .then((r) => r.json())
      .then((d) => setStats(d.stats ?? {}));
  }, []);

  const { data: session } = useSession();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function updateAccount(user: User, change: Partial<Pick<User, "systemRole" | "suspended">>) {
    const action = change.systemRole ? "Change role to " + change.systemRole : change.suspended ? "Suspend access" : "Restore access";
    if (!window.confirm(action + " for " + user.email + "?")) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/admin/users/" + user.id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      if (!res.ok) throw new Error();
      const result = await res.json();
      setUsers((current) => current.map((u) => u.id === user.id ? result.user : u));
    } catch {
      setError("Could not save this change. Refresh and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="text-2xl font-bold mb-2">Qlass Admin</h1>
      <p className="text-slate-600 dark:text-slate-400 mb-8">
        System-wide management
      </p>

      <Link
        href="/admin/records"
        className="mb-8 block rounded-xl border p-4 hover:border-teal-600 dark:border-slate-800"
      >
        <p className="font-semibold">Student &amp; staff records →</p>
        <p className="text-sm text-slate-500">
          School records with stable IDs, dated status history and an audit trail.
        </p>
      </Link>

      <div className="mb-8 grid gap-4 sm:grid-cols-4">
        {Object.entries(stats).map(([key, value]) => (
          <div
            key={key}
            className="rounded-xl border p-4 dark:border-slate-800"
          >
            <p className="text-2xl font-bold">{value}</p>
            <p className="text-sm text-slate-500 capitalize">{key}</p>
          </div>
        ))}
      </div>

      {error && <p role="alert">{error}</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left dark:border-slate-800">
            <th className="py-2">Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className="border-b dark:border-slate-800">
              <td className="py-3">{u.name ?? "—"}</td>
              <td>{u.email}</td>
              <td>
                <select
                  aria-label={"Role for " + u.email}
                  className="bg-transparent p-2"
                  disabled={saving || u.id === session?.user.id}
                  value={u.systemRole}
                  onChange={(e) => updateAccount(u, { systemRole: e.target.value })}
                >
                  {["STUDENT", "GUARDIAN", "TEACHER", "ADMIN"].map((role) => (
                    <option key={role}>{role}</option>
                  ))}
                </select>
              </td>
              <td>{u.suspended ? "Suspended" : "Active"}</td>
              <td>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={saving || u.id === session?.user.id}
                  onClick={() => updateAccount(u, { suspended: !u.suspended })}
                >
                  {u.suspended ? "Restore" : "Suspend"}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
