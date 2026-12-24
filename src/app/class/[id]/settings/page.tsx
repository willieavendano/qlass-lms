"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type SettingsStatus = "loading" | "ready" | "forbidden" | "error";

export default function ClassSettingsPage({
  params,
}: {
  params: { id: string };
}) {
  const [form, setForm] = useState({
    name: "",
    section: "",
    bannerColor: "#0d9488",
    joinCode: "",
  });
  const [status, setStatus] = useState<SettingsStatus>("loading");
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setSaveMessage(null);
    setSaveError(null);

    fetch(`/api/classes/${params.id}`)
      .then(async (res) => {
        if (!res.ok) {
          if (!cancelled) {
            setStatus(
              res.status === 401 || res.status === 403 ? "forbidden" : "error"
            );
          }
          return;
        }
        const d = await res.json();
        if (cancelled) return;

        const isTeacher =
          d.membership?.role === "OWNER" || d.membership?.role === "TEACHER";
        if (!isTeacher || !d.class) {
          setStatus("forbidden");
          return;
        }

        setForm({
          name: d.class.name ?? "",
          section: d.class.section ?? "",
          bannerColor: d.class.bannerColor ?? "#0d9488",
          joinCode: d.class.joinCode ?? "",
        });
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
    };
  }, [params.id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);

    try {
      const res = await fetch(`/api/classes/${params.id}/settings`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          section: form.section,
          bannerColor: form.bannerColor,
        }),
      });
      if (res.status === 401 || res.status === 403) {
        setStatus("forbidden");
        return;
      }
      if (!res.ok) {
        setSaveError("Could not save class settings. Check your inputs and try again.");
        return;
      }
      const d = await res.json();
      if (d.class) {
        setForm((prev) => ({
          name: d.class.name ?? prev.name,
          section: d.class.section ?? "",
          bannerColor: d.class.bannerColor ?? prev.bannerColor,
          joinCode: d.class.joinCode ?? prev.joinCode,
        }));
      }
      setSaveMessage("Settings saved.");
    } catch {
      setSaveError("Could not save class settings.");
    } finally {
      setSaving(false);
    }
  }

  if (status === "loading") {
    return <p className="text-sm text-slate-500">Loading class settings…</p>;
  }

  if (status === "forbidden") {
    return (
      <p className="text-slate-500">
        Only teachers can view or edit class settings.
      </p>
    );
  }

  if (status === "error") {
    return (
      <p className="text-slate-500">Unable to load class settings right now.</p>
    );
  }

  return (
    <div className="max-w-md space-y-8">
      <form onSubmit={save} className="space-y-4">
        <div>
          <label htmlFor="class-settings-name" className="text-sm font-medium">
            Class name
          </label>
          <Input
            id="class-settings-name"
            className="mt-1"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="class-settings-section" className="text-sm font-medium">
            Section
          </label>
          <Input
            id="class-settings-section"
            className="mt-1"
            value={form.section}
            onChange={(e) => setForm({ ...form, section: e.target.value })}
          />
        </div>
        <div>
          <label htmlFor="class-settings-color" className="text-sm font-medium">
            Banner color
          </label>
          <Input
            id="class-settings-color"
            type="color"
            className="mt-1 h-10 w-20"
            value={form.bannerColor}
            onChange={(e) => setForm({ ...form, bannerColor: e.target.value })}
          />
        </div>
        {form.joinCode && (
          <div>
            <span className="text-sm font-medium">Join code</span>
            <p className="mt-1 font-mono text-teal-800 dark:text-teal-300">
              {form.joinCode}
            </p>
          </div>
        )}
        {saveMessage && (
          <p className="text-sm text-teal-700 dark:text-teal-400" role="status">
            {saveMessage}
          </p>
        )}
        {saveError && (
          <p className="text-sm text-red-600 dark:text-red-400" role="alert">
            {saveError}
          </p>
        )}
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save settings"}
        </Button>
      </form>
      <section className="space-y-2 border-t border-slate-200 pt-6 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
        <h2 className="font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Class data
        </h2>
        <p>
          <strong>Export:</strong> use Export grades on the{" "}
          <Link href={`/class/${params.id}/classwork`} className="text-teal-700 underline dark:text-teal-400">
            Classwork page
          </Link>{" "}
          for returned grades. Each download is logged.
        </p>
        <p>
          <strong>Delete:</strong> a class cannot be deleted here. Ask your{" "}
          <Link href="/privacy#contact" className="text-teal-700 underline dark:text-teal-400">
            privacy contact
          </Link>
          , and export what you need first.
        </p>
      </section>
    </div>
  );
}
