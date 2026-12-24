"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { labelClass, refOf, selectClass, send, type Book, type Item } from "./shared";

/** Add a standalone item, or change how an existing column is treated. */
export function ItemPanel({ api, book, item, onSaved, onClose }: {
  api: string; book: Book; item: Item | null; onSaved: () => void; onClose: () => void;
}) {
  const [form, setForm] = useState({
    title: item?.title ?? "",
    maxPoints: item?.maxPoints?.toString() ?? "",
    categoryKey: item?.categoryKey ?? "",
    counts: item?.counts ?? true,
    visible: item?.visible ?? true,
    extraCredit: item?.extraCredit ?? false,
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const categories = book.policy.rules.categories;
  const known = categories.some((c) => c.key === form.categoryKey);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const { title, maxPoints, categoryKey, ...flags } = form;
    const failure = await send(`${api}/items`, item ? "PATCH" : "POST", {
      ...(item && refOf(item)),
      // Assignment columns take these from the assignment itself.
      ...(!item?.assignmentId && { title, maxPoints: maxPoints === "" ? null : Number(maxPoints) }),
      ...flags,
      // Leave a category from an older policy alone unless it was changed.
      ...((known || categoryKey === "") && { categoryKey: categoryKey || null }),
    });
    setSaving(false);
    if (failure) setError(failure);
    else onSaved();
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <h2 className="font-display text-lg font-semibold">{item ? item.title : "New grade item"}</h2>
      {!item?.assignmentId && (
        <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
          <label className={labelClass}>
            Title
            <Input className="mt-1" required maxLength={200} value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className={labelClass}>
            Maximum points
            <Input className="mt-1" type="number" min={0} step="0.01" value={form.maxPoints}
              onChange={(e) => setForm({ ...form, maxPoints: e.target.value })} />
          </label>
        </div>
      )}
      {categories.length > 0 && (
        <label className={labelClass}>
          Category
          <select className={selectClass} value={form.categoryKey}
            onChange={(e) => setForm({ ...form, categoryKey: e.target.value })}>
            <option value="">No category (not counted)</option>
            {!known && form.categoryKey && <option value={form.categoryKey}>From an earlier policy</option>}
            {categories.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
          </select>
        </label>
      )}
      <fieldset className="space-y-2 text-sm">
        <legend className="sr-only">Treatment</legend>
        {([
          ["counts", "Counts toward the grade"],
          ["visible", "May be shown to students"],
          ["extraCredit", "Extra credit"],
        ] as const).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2">
            <input type="checkbox" checked={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.checked })} />
            {label}
          </label>
        ))}
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>Save item</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </form>
  );
}
