"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PolicyRules } from "@/lib/grading-policy";
import { labelClass, selectClass, send, type Book } from "./shared";

type Draft = Omit<PolicyRules, "categories" | "format"> & {
  categories: { key?: string; name: string; weight: string }[];
};

export function PolicyPanel({ api, book, onSaved, onClose }: {
  api: string; book: Book; onSaved: () => void; onClose: () => void;
}) {
  const [rules, setRules] = useState<Draft>(() => {
    const { format: _format, ...rest } = book.policy.rules;
    return rest;
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const setCategory = (index: number, change: { name?: string; weight?: string }) =>
    setRules({ ...rules, categories: rules.categories.map((c, i) => (i === index ? { ...c, ...change } : c)) });
  const choice = <K extends "categoryMethod" | "missingWork" | "extraCredit" | "emptyCategory">(
    key: K, label: string, options: [Draft[K], string][]
  ) => (
    <label className={labelClass}>
      {label}
      <select className={selectClass} value={rules[key]}
        onChange={(e) => setRules({ ...rules, [key]: e.target.value })}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const failure = await send(`${api}/policy`, "POST", { baseVersion: book.policy.version, rules });
    setSaving(false);
    if (failure) setError(failure);
    else onSaved();
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <h2 className="font-display text-lg font-semibold">Grading policy</h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        Agree on these rules with your academic lead. Saving adds a new version and keeps earlier ones.
      </p>
      <fieldset className="space-y-2">
        <legend className={labelClass}>Categories (weights add up to 100)</legend>
        {rules.categories.length === 0 && (
          <p className="text-sm text-slate-500">No categories. All points go into one total.</p>
        )}
        {rules.categories.map((category, i) => (
          <div key={category.key ?? `new-${i}`} className="flex gap-2">
            <Input aria-label={`Category ${i + 1} name`} required maxLength={60} value={category.name}
              onChange={(e) => setCategory(i, { name: e.target.value })} />
            <Input aria-label={`Category ${i + 1} weight`} required inputMode="decimal" className="w-24"
              value={category.weight} onChange={(e) => setCategory(i, { weight: e.target.value.trim() })} />
            <Button type="button" variant="ghost" aria-label={`Remove category ${i + 1}`}
              onClick={() => setRules({ ...rules, categories: rules.categories.filter((_, j) => j !== i) })}>
              Remove
            </Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" disabled={rules.categories.length >= 20}
          onClick={() => setRules({ ...rules, categories: [...rules.categories, { name: "", weight: "" }] })}>
          Add category
        </Button>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        {choice("categoryMethod", "Within a category", [
          ["TOTAL_POINTS", "Add up points"], ["EQUAL_ITEMS", "Weigh every item equally"],
        ])}
        {choice("emptyCategory", "Category with no counted scores", [
          ["REDISTRIBUTE", "Share its weight among the others"], ["WITHHOLD_OVERALL", "Withhold the overall grade"],
        ])}
        {choice("missingWork", "Overdue work with no score", [
          ["LEAVE_OUT", "Leave it out and flag it"], ["WITHHOLD_OVERALL", "Withhold the overall grade"],
        ])}
        <label className={labelClass}>
          Grace period before work is overdue (days)
          <Input className="mt-1" type="number" min={0} max={365} required value={rules.missingGraceDays}
            onChange={(e) => setRules({ ...rules, missingGraceDays: Number(e.target.value) })} />
        </label>
        <label className={labelClass}>
          Late deduction (% of points earned)
          <Input className="mt-1" inputMode="decimal" required value={rules.latePenaltyPercent}
            onChange={(e) => setRules({ ...rules, latePenaltyPercent: e.target.value.trim() })} />
        </label>
        {choice("extraCredit", "Extra credit", [
          ["NOT_COUNTED", "Don't count it"], ["CAPPED_AT_100", "Count it, up to 100% per category"],
          ["UNCAPPED", "Count it with no limit"],
        ])}
        <label className={labelClass}>
          Rounding
          <select className={selectClass} value={rules.rounding.mode}
            onChange={(e) => setRules({ ...rules, rounding: {
              ...rules.rounding, mode: e.target.value as PolicyRules["rounding"]["mode"],
            } })}>
            <option value="HALF_UP">Halves round up</option>
            <option value="HALF_EVEN">Halves round to even</option>
            <option value="DOWN">Always round down</option>
          </select>
        </label>
        <label className={labelClass}>
          Decimal places
          <Input className="mt-1" type="number" min={0} max={3} required value={rules.rounding.decimals}
            onChange={(e) => setRules({ ...rules, rounding: { ...rules.rounding, decimals: Number(e.target.value) } })} />
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>Save as version {book.policy.version + 1}</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
    </form>
  );
}
