"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { DirectoryView } from "@/lib/records";
import { apiError, statusLabel } from "./shared";

type Kind = "all" | "student" | "staff";
type State = "current" | "former" | "all";

export default function RecordsPage() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [state, setState] = useState<State>("current");
  const [people, setPeople] = useState<DirectoryView[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ kind, state });
      if (q.trim()) params.set("q", q.trim());
      const res = await fetch("/api/admin/records?" + params);
      if (!res.ok) throw new Error(await apiError(res));
      const data = await res.json();
      setPeople(data.people);
      setTruncated(data.truncated);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load records");
    } finally {
      setLoading(false);
    }
  }, [q, kind, state]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <p className="mb-1 text-sm">
        <Link href="/admin" className="text-teal-700 hover:underline dark:text-teal-400">
          ← Admin
        </Link>
      </p>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Student &amp; staff records</h1>
          <p className="text-slate-600 dark:text-slate-400">
            School records, separate from login accounts. Dates of birth, contact details and
            notes appear only on a record&apos;s own page.
          </p>
        </div>
        <Button onClick={() => setCreating((v) => !v)}>
          {creating ? "Close" : "New record"}
        </Button>
      </div>

      {creating && (
        <CreateForm
          onCreated={(id) => {
            window.location.href = "/admin/records/" + id;
          }}
        />
      )}

      <div className="mb-4 flex flex-wrap gap-3">
        <Input
          aria-label="Search by name or ID"
          placeholder="Search by name, student ID or employee ID"
          className="max-w-sm"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          aria-label="Record type"
          className="rounded-lg border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
          value={kind}
          onChange={(e) => setKind(e.target.value as Kind)}
        >
          <option value="all">Students and staff</option>
          <option value="student">Students</option>
          <option value="staff">Staff</option>
        </select>
        <select
          aria-label="Record state"
          className="rounded-lg border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
          value={state}
          onChange={(e) => setState(e.target.value as State)}
        >
          <option value="current">Current</option>
          <option value="former">Former</option>
          <option value="all">All</option>
        </select>
      </div>

      {error && (
        <p role="alert" className="mb-4 text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}

      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left dark:border-slate-800">
            <th className="py-2">Name</th>
            <th>Student</th>
            <th>Staff</th>
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.id} className="border-b align-top dark:border-slate-800">
              <td className="py-3">
                <Link href={"/admin/records/" + p.id} className="font-medium hover:underline">
                  {p.displayName}
                </Link>
              </td>
              <td className="py-3">
                {p.student ? (
                  <div className="space-y-1">
                    <span className="font-mono text-xs">{p.student.studentNumber}</span>
                    {p.student.gradeLevel && <span className="ml-2">Grade {p.student.gradeLevel}</span>}
                    <div>
                      <Badge variant={p.student.current ? "default" : "neutral"}>
                        {statusLabel(p.student.status)}
                      </Badge>
                    </div>
                  </div>
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </td>
              <td className="py-3">
                {p.staff ? (
                  <div className="space-y-1">
                    <span className="font-mono text-xs">{p.staff.employeeNumber}</span>
                    {p.staff.jobTitle && <span className="ml-2">{p.staff.jobTitle}</span>}
                    <div>
                      <Badge variant={p.staff.current ? "default" : "neutral"}>
                        {statusLabel(p.staff.status)}
                      </Badge>
                    </div>
                  </div>
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!loading && people.length === 0 && !error && (
        <p className="py-8 text-center text-slate-500">No records match.</p>
      )}
      {truncated && (
        <p className="py-4 text-sm text-slate-500">Showing the first 200 matches. Narrow the search.</p>
      )}
    </div>
  );
}

function CreateForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [form, setForm] = useState({
    givenName: "",
    familyName: "",
    preferredName: "",
    dateOfBirth: "",
    email: "",
    phone: "",
    accountEmail: "",
  });
  const [isStudent, setIsStudent] = useState(true);
  const [isStaff, setIsStaff] = useState(false);
  const [student, setStudent] = useState({ studentNumber: "", gradeLevel: "", enrolledOn: "" });
  const [staff, setStaff] = useState({ employeeNumber: "", jobTitle: "", department: "", hiredOn: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Send only filled-in values; blanks fall back to server defaults
  // (generated IDs, today's date).
  const filled = <T extends Record<string, string>>(o: T) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v.trim() !== ""));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/admin/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...filled(form),
          givenName: form.givenName,
          familyName: form.familyName,
          student: isStudent ? filled(student) : undefined,
          staff: isStaff ? filled(staff) : undefined,
        }),
      });
      if (!res.ok) throw new Error(await apiError(res));
      onCreated((await res.json()).id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the record");
      setSaving(false);
    }
  }

  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    props: React.InputHTMLAttributes<HTMLInputElement> = {}
  ) => (
    <div className="space-y-1">
      <Label>
        {label}
        <Input className="mt-1" value={value} onChange={(e) => set(e.target.value)} {...props} />
      </Label>
    </div>
  );

  return (
    <form onSubmit={submit} className="mb-8 space-y-4 rounded-xl border p-4 dark:border-slate-800">
      <div className="grid gap-3 sm:grid-cols-3">
        {field("Given name", form.givenName, (v) => setForm({ ...form, givenName: v }), { required: true })}
        {field("Family name", form.familyName, (v) => setForm({ ...form, familyName: v }), { required: true })}
        {field("Preferred name", form.preferredName, (v) => setForm({ ...form, preferredName: v }))}
        {field("Date of birth", form.dateOfBirth, (v) => setForm({ ...form, dateOfBirth: v }), { type: "date" })}
        {field("Contact email", form.email, (v) => setForm({ ...form, email: v }), { type: "email" })}
        {field("Phone", form.phone, (v) => setForm({ ...form, phone: v }))}
        {field("Link login account (email, optional)", form.accountEmail, (v) => setForm({ ...form, accountEmail: v }), { type: "email" })}
      </div>

      <fieldset className="space-y-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={isStudent} onChange={(e) => setIsStudent(e.target.checked)} />
          Student record
        </label>
        {isStudent && (
          <div className="grid gap-3 sm:grid-cols-3">
            {field("Student ID (blank to generate)", student.studentNumber, (v) => setStudent({ ...student, studentNumber: v }))}
            {field("Grade level", student.gradeLevel, (v) => setStudent({ ...student, gradeLevel: v }))}
            {field("Enrolled on (blank = today)", student.enrolledOn, (v) => setStudent({ ...student, enrolledOn: v }), { type: "date" })}
          </div>
        )}
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={isStaff} onChange={(e) => setIsStaff(e.target.checked)} />
          Staff record
        </label>
        {isStaff && (
          <div className="grid gap-3 sm:grid-cols-4">
            {field("Employee ID (blank to generate)", staff.employeeNumber, (v) => setStaff({ ...staff, employeeNumber: v }))}
            {field("Job title", staff.jobTitle, (v) => setStaff({ ...staff, jobTitle: v }))}
            {field("Department", staff.department, (v) => setStaff({ ...staff, department: v }))}
            {field("Hired on (blank = today)", staff.hiredOn, (v) => setStaff({ ...staff, hiredOn: v }), { type: "date" })}
          </div>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <Button type="submit" disabled={saving || (!isStudent && !isStaff)}>
        {saving ? "Creating…" : "Create record"}
      </Button>
    </form>
  );
}
