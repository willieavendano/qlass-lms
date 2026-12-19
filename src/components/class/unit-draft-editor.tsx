"use client";

import { Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

// Mirrors unitDraftsSchema in src/lib/agent/schemas.ts.
export type AssignmentDraft = {
  title: string;
  instructions: string;
  points: number;
  dueDate?: string;
  questions: string[];
};
export type UnitDrafts = {
  assignments: AssignmentDraft[];
  material: { title: string; body: string };
};
export type DraftErrors = Record<string, string>;

export const MAX_QUESTIONS = 8;
export const MAX_POINTS = 1000;

function localDateTime(iso?: string) {
  if (!iso) return "";
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function blankAssignment(): AssignmentDraft {
  return { title: "", instructions: "", points: 100, questions: [""] };
}

export function blankDrafts(): UnitDrafts {
  return { assignments: [blankAssignment()], material: { title: "", body: "" } };
}

/** Narrow whatever the API stored in AgentRun.drafts into an editable shape. */
export function toDrafts(value: unknown): UnitDrafts | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { assignments?: unknown; material?: unknown };
  if (!Array.isArray(v.assignments)) return null;
  const material = (v.material ?? {}) as { title?: unknown; body?: unknown };
  return {
    assignments: v.assignments.map((raw) => {
      const a = (raw ?? {}) as Partial<AssignmentDraft>;
      return {
        title: typeof a.title === "string" ? a.title : "",
        instructions: typeof a.instructions === "string" ? a.instructions : "",
        ...(a.dueDate && Number.isFinite(Date.parse(a.dueDate)) ? { dueDate: a.dueDate } : {}),
        points: typeof a.points === "number" ? a.points : 100,
        questions: Array.isArray(a.questions)
          ? a.questions.map((q) => (typeof q === "string" ? q : ""))
          : [""],
      };
    }),
    material: {
      title: typeof material.title === "string" ? material.title : "",
      body: typeof material.body === "string" ? material.body : "",
    },
  };
}

/** Client-side mirror of the server schema so teachers get field-level errors. */
export function validateDrafts(drafts: UnitDrafts): DraftErrors {
  const errors: DraftErrors = {};
  if (drafts.assignments.length === 0) {
    errors.assignments = "Add at least one assignment.";
  }
  drafts.assignments.forEach((a, i) => {
    if (!a.title.trim()) errors[`a${i}.title`] = "Enter a title.";
    if (!a.instructions.trim()) errors[`a${i}.instructions`] = "Enter instructions.";
    if (!Number.isInteger(a.points) || a.points < 0 || a.points > MAX_POINTS) {
      errors[`a${i}.points`] = `Use a whole number from 0 to ${MAX_POINTS}.`;
    }
    if (a.questions.length === 0) {
      errors[`a${i}.questions`] = "Add at least one question.";
    }
    a.questions.forEach((q, qi) => {
      if (!q.trim()) errors[`a${i}.q${qi}`] = "Enter the question or remove it.";
    });
  });
  if (!drafts.material.title.trim()) errors["material.title"] = "Enter a title.";
  if (!drafts.material.body.trim()) errors["material.body"] = "Enter the material text.";
  return errors;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="mt-1 text-xs text-red-600 dark:text-red-400">
      {message}
    </p>
  );
}

const labelClass = "block text-xs font-semibold text-slate-600 dark:text-slate-300";
const invalidClass = "border-red-400 dark:border-red-500";

export function UnitDraftEditor({
  drafts,
  onChange,
  errors,
  readOnly = false,
}: {
  drafts: UnitDrafts;
  onChange: (next: UnitDrafts) => void;
  errors: DraftErrors;
  readOnly?: boolean;
}) {
  function setAssignment(i: number, patch: Partial<AssignmentDraft>) {
    const assignments = drafts.assignments.map((a, idx) => (idx === i ? { ...a, ...patch } : a));
    onChange({ ...drafts, assignments });
  }

  function fieldProps(key: string) {
    return {
      disabled: readOnly,
      "aria-invalid": errors[key] ? true : undefined,
      "aria-describedby": errors[key] ? `err-${key}` : undefined,
    };
  }

  return (
    <div className="space-y-5">
      <section aria-label="Assignments" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h4 className="font-display text-base font-semibold tracking-tight">
            Assignments{" "}
            <span className="font-sans text-sm font-normal text-slate-500">
              ({drafts.assignments.length})
            </span>
          </h4>
          {!readOnly && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={drafts.assignments.length >= 8}
              onClick={() =>
                onChange({ ...drafts, assignments: [...drafts.assignments, blankAssignment()] })
              }
            >
              <Plus className="h-3.5 w-3.5" aria-hidden />
              Add assignment
            </Button>
          )}
        </div>
        <FieldError id="err-assignments" message={errors.assignments} />

        {drafts.assignments.map((a, i) => (
          <fieldset
            key={i}
            className="min-w-0 rounded-xl border border-slate-200 bg-white/70 p-4 dark:border-slate-700 dark:bg-slate-900/50"
          >
            <legend className="px-1 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">
              Assignment {String(i + 1).padStart(2, "0")}
            </legend>

            <div className="grid gap-3 sm:grid-cols-[1fr_7.5rem]">
              <label className={labelClass}>
                Title
                <Input
                  className={`mt-1 font-semibold ${errors[`a${i}.title`] ? invalidClass : ""}`}
                  value={a.title}
                  maxLength={200}
                  onChange={(e) => setAssignment(i, { title: e.target.value })}
                  {...fieldProps(`a${i}.title`)}
                />
                <FieldError id={`err-a${i}.title`} message={errors[`a${i}.title`]} />
              </label>
              <label className={labelClass}>
                Points
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={MAX_POINTS}
                  step={1}
                  className={`mt-1 ${errors[`a${i}.points`] ? invalidClass : ""}`}
                  value={Number.isNaN(a.points) ? "" : a.points}
                  onChange={(e) =>
                    setAssignment(i, {
                      points: e.target.value === "" ? NaN : Number(e.target.value),
                    })
                  }
                  {...fieldProps(`a${i}.points`)}
                />
                <FieldError id={`err-a${i}.points`} message={errors[`a${i}.points`]} />
              </label>
            </div>

            <label className={`${labelClass} mt-3`}>
              Due date and time (local, optional)
              <Input
                type="datetime-local"
                className="mt-1 min-w-0"
                value={localDateTime(a.dueDate)}
                onChange={(e) => {
                  const value = e.target.value;
                  if (!value || Number.isFinite(Date.parse(value))) {
                    setAssignment(i, { dueDate: value ? new Date(value).toISOString() : undefined });
                  }
                }}
              />
            </label>

            <label className={`${labelClass} mt-3`}>
              Instructions
              <Textarea
                className={`mt-1 ${errors[`a${i}.instructions`] ? invalidClass : ""}`}
                value={a.instructions}
                onChange={(e) => setAssignment(i, { instructions: e.target.value })}
                {...fieldProps(`a${i}.instructions`)}
              />
              <FieldError id={`err-a${i}.instructions`} message={errors[`a${i}.instructions`]} />
            </label>

            <div className="mt-3">
              <p className={labelClass}>
                Questions{" "}
                <span className="font-normal text-slate-500">
                  ({a.questions.length}/{MAX_QUESTIONS})
                </span>
              </p>
              <ol className="mt-1 space-y-2">
                {a.questions.map((q, qi) => (
                  <li key={qi}>
                    <div className="flex items-start gap-2">
                      <span
                        className="mt-2.5 w-5 shrink-0 text-right font-mono text-xs text-slate-400"
                        aria-hidden
                      >
                        {qi + 1}.
                      </span>
                      <Textarea
                        aria-label={`Assignment ${i + 1}, question ${qi + 1}`}
                        className={`min-h-[44px] flex-1 ${errors[`a${i}.q${qi}`] ? invalidClass : ""}`}
                        rows={1}
                        value={q}
                        onChange={(e) =>
                          setAssignment(i, {
                            questions: a.questions.map((old, idx) =>
                              idx === qi ? e.target.value : old
                            ),
                          })
                        }
                        {...fieldProps(`a${i}.q${qi}`)}
                      />
                      {!readOnly && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="shrink-0"
                          aria-label={`Remove question ${qi + 1} from assignment ${i + 1}`}
                          disabled={a.questions.length <= 1}
                          onClick={() =>
                            setAssignment(i, {
                              questions: a.questions.filter((_, idx) => idx !== qi),
                            })
                          }
                        >
                          <X className="h-4 w-4" aria-hidden />
                        </Button>
                      )}
                    </div>
                    <div className="pl-7">
                      <FieldError id={`err-a${i}.q${qi}`} message={errors[`a${i}.q${qi}`]} />
                    </div>
                  </li>
                ))}
              </ol>
              <FieldError id={`err-a${i}.questions`} message={errors[`a${i}.questions`]} />
            </div>

            {!readOnly && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={a.questions.length >= MAX_QUESTIONS}
                  onClick={() => setAssignment(i, { questions: [...a.questions, ""] })}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  Add question
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-slate-600 dark:text-slate-300"
                  disabled={drafts.assignments.length <= 1}
                  title={
                    drafts.assignments.length <= 1
                      ? "A unit needs at least one assignment"
                      : undefined
                  }
                  onClick={() =>
                    onChange({
                      ...drafts,
                      assignments: drafts.assignments.filter((_, idx) => idx !== i),
                    })
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  Remove assignment
                </Button>
              </div>
            )}
          </fieldset>
        ))}
      </section>

      <section aria-label="Material">
        <h4 className="mb-3 font-display text-base font-semibold tracking-tight">Material</h4>
        <div className="rounded-xl border border-slate-200 bg-white/70 p-4 dark:border-slate-700 dark:bg-slate-900/50">
          <label className={labelClass}>
            Title
            <Input
              className={`mt-1 font-semibold ${errors["material.title"] ? invalidClass : ""}`}
              value={drafts.material.title}
              maxLength={200}
              onChange={(e) =>
                onChange({ ...drafts, material: { ...drafts.material, title: e.target.value } })
              }
              {...fieldProps("material.title")}
            />
            <FieldError id="err-material.title" message={errors["material.title"]} />
          </label>
          <label className={`${labelClass} mt-3`}>
            Reading / explainer
            <Textarea
              className={`mt-1 min-h-[180px] ${errors["material.body"] ? invalidClass : ""}`}
              value={drafts.material.body}
              onChange={(e) =>
                onChange({ ...drafts, material: { ...drafts.material, body: e.target.value } })
              }
              {...fieldProps("material.body")}
            />
            <FieldError id="err-material.body" message={errors["material.body"]} />
          </label>
        </div>
      </section>
    </div>
  );
}
