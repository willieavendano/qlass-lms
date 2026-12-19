"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  STAFF_STATUSES,
  STUDENT_STATUSES,
  isCurrentStatus,
  todayDateOnly,
  type DetailView,
  type FieldChange,
} from "@/lib/records";
import { apiError, statusLabel } from "../shared";

type Detail = {
  person: DetailView;
  statusHistory: {
    id: string;
    kind: "STUDENT" | "STAFF";
    fromStatus: string | null;
    toStatus: string;
    effectiveOn: string;
    reason: string | null;
    actor: string;
    recordedAt: string;
  }[];
  audit: { id: string; action: string; changes: FieldChange[]; actor: string; at: string }[];
};

async function send(url: string, method: string, body: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await apiError(res));
  return res.json();
}

export default function RecordDetailPage({ params }: { params: { id: string } }) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const url = "/api/admin/records/" + params.id;

  const load = useCallback(async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(await apiError(res));
      setData(await res.json());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load this record");
    }
  }, [url]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <BackLink />
        {error ? <p role="alert">{error}</p> : <p className="text-slate-500">Loading…</p>}
      </div>
    );
  }

  const p = data.person;
  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-8">
      <div>
        <BackLink />
        <h1 className="text-2xl font-bold">{p.displayName}</h1>
        <p className="text-sm text-slate-500">
          {[p.student && "Student", p.staff && "Staff"].filter(Boolean).join(" · ")}
          {p.account ? ` · Linked to login ${p.account.email ?? "(account removed)"}` : " · No login linked"}
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}

      <ProfileSection person={p} url={url} onSaved={load} />

      <section className="grid gap-4 md:grid-cols-2">
        <RoleCard kind="STUDENT" person={p} url={url} onSaved={load} />
        <RoleCard kind="STAFF" person={p} url={url} onSaved={load} />
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Status history</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left dark:border-slate-800">
              <th className="py-2">Effective</th>
              <th>Record</th>
              <th>Change</th>
              <th>Reason</th>
              <th>By</th>
            </tr>
          </thead>
          <tbody>
            {data.statusHistory.map((h) => (
              <tr key={h.id} className="border-b dark:border-slate-800">
                <td className="py-2">{h.effectiveOn}</td>
                <td>{h.kind === "STUDENT" ? "Student" : "Staff"}</td>
                <td>
                  {h.fromStatus ? statusLabel(h.fromStatus) + " → " : ""}
                  {statusLabel(h.toStatus)}
                </td>
                <td>{h.reason ?? "—"}</td>
                <td>{h.actor}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Audit trail</h2>
        <p className="mb-2 text-xs text-slate-500">
          Sensitive fields (date of birth, contact details, notes) are logged as changed without their values.
        </p>
        <ul className="space-y-2 text-sm">
          {data.audit.map((a) => (
            <li key={a.id} className="rounded-lg border p-3 dark:border-slate-800">
              <p className="font-medium">
                {a.action} · {a.actor} · {new Date(a.at).toLocaleString()}
              </p>
              <ul className="mt-1 text-slate-600 dark:text-slate-400">
                {a.changes.map((c, i) => (
                  <li key={i}>
                    <span className="font-mono text-xs">{c.field}</span>
                    {c.redacted
                      ? " changed"
                      : `: ${formatValue(c.before)} → ${formatValue(c.after)}`}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function formatValue(v: unknown) {
  return v === null || v === undefined || v === "" ? "—" : String(v);
}

function BackLink() {
  return (
    <p className="mb-1 text-sm">
      <Link href="/admin/records" className="text-teal-700 hover:underline dark:text-teal-400">
        ← Records
      </Link>
    </p>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  required,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <Label className="block">
      {label}
      <Input className="mt-1" type={type} required={required} value={value} onChange={(e) => onChange(e.target.value)} />
    </Label>
  );
}

function ProfileSection({ person, url, onSaved }: { person: DetailView; url: string; onSaved: () => void }) {
  const initial = {
    givenName: person.givenName,
    familyName: person.familyName,
    preferredName: person.preferredName ?? "",
    dateOfBirth: person.dateOfBirth ?? "",
    email: person.email ?? "",
    phone: person.phone ?? "",
    notes: person.notes ?? "",
    accountEmail: person.account?.email ?? "",
  };
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    // Send only what changed. Blank optional fields clear the value.
    const changed: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(form) as [keyof typeof form, string][]) {
      if (v !== initial[k]) changed[k] = v.trim() === "" && k !== "givenName" && k !== "familyName" ? null : v;
    }
    if (Object.keys(changed).length === 0) return setEditing(false);
    setSaving(true);
    setError("");
    try {
      await send(url, "PATCH", changed);
      setEditing(false);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    const rows: [string, string | null][] = [
      ["Given name", person.givenName],
      ["Family name", person.familyName],
      ["Preferred name", person.preferredName],
      ["Date of birth", person.dateOfBirth],
      ["Contact email", person.email],
      ["Phone", person.phone],
      ["Login account", person.account ? person.account.email ?? "(account removed)" : null],
    ];
    return (
      <section className="rounded-xl border p-4 dark:border-slate-800">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Profile</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setForm(initial);
              setEditing(true);
            }}
          >
            Edit
          </Button>
        </div>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt className="text-slate-500">{k}</dt>
              <dd>{v ?? "—"}</dd>
            </div>
          ))}
        </dl>
        {person.notes && (
          <div className="mt-3 text-sm">
            <p className="text-slate-500">Notes</p>
            <p className="whitespace-pre-wrap">{person.notes}</p>
          </div>
        )}
      </section>
    );
  }

  const set = (k: keyof typeof form) => (v: string) => setForm({ ...form, [k]: v });
  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border p-4 dark:border-slate-800">
      <h2 className="text-lg font-semibold">Edit profile</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Given name" value={form.givenName} onChange={set("givenName")} required />
        <Field label="Family name" value={form.familyName} onChange={set("familyName")} required />
        <Field label="Preferred name" value={form.preferredName} onChange={set("preferredName")} />
        <Field label="Date of birth" type="date" value={form.dateOfBirth} onChange={set("dateOfBirth")} />
        <Field label="Contact email" type="email" value={form.email} onChange={set("email")} />
        <Field label="Phone" value={form.phone} onChange={set("phone")} />
        <Field label="Login account email (blank to unlink)" type="email" value={form.accountEmail} onChange={set("accountEmail")} />
      </div>
      <Label className="block">
        Notes
        <Textarea className="mt-1" value={form.notes} onChange={(e) => set("notes")(e.target.value)} />
      </Label>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
        <Button type="button" variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
      </div>
    </form>
  );
}

function RoleCard({
  kind,
  person,
  url,
  onSaved,
}: {
  kind: "STUDENT" | "STAFF";
  person: DetailView;
  url: string;
  onSaved: () => void;
}) {
  const isStudent = kind === "STUDENT";
  const record = isStudent ? person.student : person.staff;
  const title = isStudent ? "Student record" : "Staff record";
  const [mode, setMode] = useState<"view" | "edit" | "status" | "add">("view");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [statusForm, setStatusForm] = useState({ status: "", effectiveOn: todayDateOnly(), reason: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function run(fn: () => Promise<unknown>) {
    setSaving(true);
    setError("");
    try {
      await fn();
      setMode("view");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  const editableKeys = isStudent
    ? ([["gradeLevel", "Grade level", "text"], ["enrolledOn", "Enrolled on", "date"]] as const)
    : ([["jobTitle", "Job title", "text"], ["department", "Department", "text"], ["hiredOn", "Hired on", "date"]] as const);

  if (!record) {
    if (mode !== "add") {
      return (
        <div className="rounded-xl border border-dashed p-4 text-sm dark:border-slate-800">
          <h2 className="mb-2 text-lg font-semibold">{title}</h2>
          <p className="mb-3 text-slate-500">This person has no {isStudent ? "student" : "staff"} record.</p>
          <Button variant="outline" size="sm" onClick={() => { setFields({}); setMode("add"); }}>
            Add {isStudent ? "student" : "staff"} record
          </Button>
        </div>
      );
    }
    const idKey = isStudent ? "studentNumber" : "employeeNumber";
    return (
      <form
        className="space-y-3 rounded-xl border p-4 dark:border-slate-800"
        onSubmit={(e) => {
          e.preventDefault();
          const body = Object.fromEntries(Object.entries(fields).filter(([, v]) => v.trim() !== ""));
          run(() => send(url, "PATCH", { [isStudent ? "addStudent" : "addStaff"]: body }));
        }}
      >
        <h2 className="text-lg font-semibold">Add {title.toLowerCase()}</h2>
        <Field
          label={(isStudent ? "Student ID" : "Employee ID") + " (blank to generate)"}
          value={fields[idKey] ?? ""}
          onChange={(v) => setFields({ ...fields, [idKey]: v })}
        />
        {editableKeys.map(([k, label, type]) => (
          <Field key={k} label={label} type={type} value={fields[k] ?? ""} onChange={(v) => setFields({ ...fields, [k]: v })} />
        ))}
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={saving}>Add</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setMode("view")}>Cancel</Button>
        </div>
      </form>
    );
  }

  const statuses = (isStudent ? STUDENT_STATUSES : STAFF_STATUSES).filter((s) => s !== record.status);
  const values = record as unknown as Record<string, string | null>;

  return (
    <div className="space-y-3 rounded-xl border p-4 text-sm dark:border-slate-800">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Badge variant={record.current ? "default" : "neutral"}>{statusLabel(record.status)}</Badge>
      </div>
      <dl className="grid grid-cols-2 gap-2">
        <div>
          <dt className="text-slate-500">{isStudent ? "Student ID" : "Employee ID"}</dt>
          <dd className="font-mono">{isStudent ? person.student!.studentNumber : person.staff!.employeeNumber}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Status since</dt>
          <dd>{record.statusEffectiveOn}</dd>
        </div>
        {editableKeys.map(([k, label]) => (
          <div key={k}>
            <dt className="text-slate-500">{label}</dt>
            <dd>{values[k] ?? "—"}</dd>
          </div>
        ))}
      </dl>

      {mode === "view" && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setFields(Object.fromEntries(editableKeys.map(([k]) => [k, values[k] ?? ""])));
              setMode("edit");
            }}
          >
            Edit
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setStatusForm({ status: statuses[0], effectiveOn: todayDateOnly(), reason: "" });
              setMode("status");
            }}
          >
            {record.current ? "Change status / deactivate" : "Change status / reactivate"}
          </Button>
        </div>
      )}

      {mode === "edit" && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const body: Record<string, string | null> = {};
            for (const [k] of editableKeys) {
              const v = fields[k] ?? "";
              if (v !== (values[k] ?? "")) body[k] = v.trim() === "" ? null : v;
            }
            if (Object.keys(body).length === 0) return setMode("view");
            // Dates are required on the record: never send null for them.
            for (const k of ["enrolledOn", "hiredOn"]) if (body[k] === null) delete body[k];
            run(() => send(url, "PATCH", { [isStudent ? "student" : "staff"]: body }));
          }}
        >
          {editableKeys.map(([k, label, type]) => (
            <Field key={k} label={label} type={type} value={fields[k] ?? ""} onChange={(v) => setFields({ ...fields, [k]: v })} />
          ))}
          <p className="text-xs text-slate-500">The {isStudent ? "student" : "employee"} ID is permanent and cannot be edited.</p>
          {error && <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={saving}>Save</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setMode("view")}>Cancel</Button>
          </div>
        </form>
      )}

      {mode === "status" && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const deactivating = record.current && !isCurrentStatus(statusForm.status);
            if (
              deactivating &&
              !window.confirm(`Mark this ${isStudent ? "student" : "staff"} record ${statusLabel(statusForm.status)} as of ${statusForm.effectiveOn}?`)
            ) {
              return;
            }
            run(() =>
              send(url + "/status", "POST", {
                kind,
                status: statusForm.status,
                effectiveOn: statusForm.effectiveOn,
                reason: statusForm.reason || undefined,
              })
            );
          }}
        >
          <Label className="block">
            New status
            <select
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-transparent p-2 dark:border-slate-700"
              value={statusForm.status}
              onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })}
            >
              {statuses.map((s) => (
                <option key={s} value={s}>{statusLabel(s)}</option>
              ))}
            </select>
          </Label>
          <Field
            label="Effective on"
            type="date"
            value={statusForm.effectiveOn}
            onChange={(v) => setStatusForm({ ...statusForm, effectiveOn: v })}
            required
          />
          <Field label="Reason (optional)" value={statusForm.reason} onChange={(v) => setStatusForm({ ...statusForm, reason: v })} />
          {error && <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={saving}>Apply</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setMode("view")}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  );
}
