"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { InstanceNotice } from "@/lib/instance-notice";

export function NoticeForm({ notice }: { notice: InstanceNotice }) {
  const router = useRouter();
  const [alphaMode, setAlphaMode] = useState(notice.alphaMode);
  const [name, setName] = useState(notice.privacyContactName ?? "");
  const [email, setEmail] = useState(notice.privacyContactEmail ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      const res = await fetch("/api/admin/privacy", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          alphaMode,
          privacyContactName: name,
          privacyContactEmail: email,
        }),
      });
      if (!res.ok) throw new Error();
      setMessage("Saved. The privacy page is updated.");
      router.refresh();
    } catch {
      setError("Could not save. Check the email address and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-8 max-w-md space-y-4">
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={alphaMode}
          onChange={(e) => setAlphaMode(e.target.checked)}
        />
        <span>
          <span className="font-medium">Alpha mode</span>
          <span className="block text-slate-500">
            Tells everyone in every class that this is a test and the official gradebook is the record.
          </span>
        </span>
      </label>
      <div>
        <Label htmlFor="privacy-name">Privacy contact name or office</Label>
        <Input id="privacy-name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="privacy-email">Privacy contact email</Label>
        <Input id="privacy-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <p className="text-sm text-slate-500">
        The contact appears on the{" "}
        <Link href="/privacy" className="underline">public privacy page</Link>, which anyone can
        read without signing in.
      </p>
      <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
      {message && <p role="status" className="text-sm text-teal-700 dark:text-teal-400">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </form>
  );
}
