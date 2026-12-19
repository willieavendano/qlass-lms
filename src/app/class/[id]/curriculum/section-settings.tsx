"use client";

import { ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_DUE_TIME,
  addCalendarDays,
  assignmentKey,
  type CurriculumDocument,
  type CurriculumUnit,
  type PlacementTarget,
} from "@/lib/curriculum";
import { cn } from "@/lib/utils";

export type TargetOption = { id: string; name: string; section: string | null; current: boolean };

/** `due` values: a datetime-local string, or null for "no due date". */
export type UnitSettings = { skip: boolean; startDate: string; due: Record<string, string | null> };
export type SectionSettings = {
  selected: boolean;
  startDate: string;
  dueTime: string;
  expanded: boolean;
  units: Record<string, UnitSettings>;
};

export function blankSection(selected = false): SectionSettings {
  return { selected, startDate: "", dueTime: DEFAULT_DUE_TIME, expanded: false, units: {} };
}

const BLANK_UNIT: UnitSettings = { skip: false, startDate: "", due: {} };

/** Build the request targets, dropping overrides the current file has no use for. */
export function toTargets(
  options: TargetOption[],
  sections: Record<string, SectionSettings>,
  document: CurriculumDocument | null
): PlacementTarget[] {
  const targets: PlacementTarget[] = [];
  for (const option of options) {
    const section = sections[option.id];
    if (!section?.selected) continue;
    const target: PlacementTarget = { classId: option.id };
    if (section.startDate) target.startDate = section.startDate;
    if (section.dueTime && section.dueTime !== DEFAULT_DUE_TIME) target.dueTime = section.dueTime;
    const units: NonNullable<PlacementTarget["units"]> = {};
    for (const unit of document?.units ?? []) {
      const settings = section.units[unit.key];
      if (!settings) continue;
      const override: NonNullable<PlacementTarget["units"]>[string] = {};
      if (settings.skip) override.skip = true;
      if (settings.startDate) override.startDate = settings.startDate;
      const due: Record<string, string | null> = {};
      unit.assignments.forEach((assignment, index) => {
        const value = settings.due[assignmentKey(assignment, index)];
        if (value === null) due[assignmentKey(assignment, index)] = null;
        else if (value) {
          const instant = new Date(value);
          if (!Number.isNaN(instant.getTime())) due[assignmentKey(assignment, index)] = instant.toISOString();
        }
      });
      if (Object.keys(due).length) override.due = due;
      if (Object.keys(override).length) units[unit.key] = override;
    }
    if (Object.keys(units).length) target.units = units;
    targets.push(target);
  }
  return targets;
}

const labelClass = "block text-xs font-medium text-slate-600 dark:text-slate-400";

function UnitOverrides({
  unit,
  section,
  idPrefix,
  onChange,
}: {
  unit: CurriculumUnit;
  section: SectionSettings;
  idPrefix: string;
  onChange: (next: UnitSettings) => void;
}) {
  const settings = section.units[unit.key] ?? BLANK_UNIT;
  const planned =
    section.startDate && unit.startOffsetDays !== undefined
      ? addCalendarDays(section.startDate, unit.startOffsetDays)
      : "";
  const id = `${idPrefix}-${unit.key}`;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={cn("min-w-0 break-words text-sm font-medium", settings.skip && "text-slate-400 line-through")}>
          {unit.title}
        </p>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300 accent-teal-700"
            checked={settings.skip}
            onChange={(e) => onChange({ ...settings, skip: e.target.checked })}
          />
          Leave out of this section
        </label>
      </div>
      {!settings.skip && (
        <div className="mt-2 space-y-2">
          <div className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center">
            <label htmlFor={`${id}-start`} className={labelClass}>
              Unit starts
              <span className="ml-1 font-normal text-slate-400">
                {planned ? `(planned ${planned})` : "(no planned date)"}
              </span>
            </label>
            <Input
              id={`${id}-start`}
              type="date"
              className="h-9"
              value={settings.startDate}
              onChange={(e) => onChange({ ...settings, startDate: e.target.value })}
            />
          </div>
          {unit.assignments.map((assignment, index) => {
            const key = assignmentKey(assignment, index);
            const value = settings.due[key];
            const setDue = (next: string | null | undefined) => {
              const due = { ...settings.due };
              if (next === undefined || next === "") delete due[key];
              else due[key] = next;
              onChange({ ...settings, due });
            };
            return (
              <div key={key} className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center">
                <label htmlFor={`${id}-${key}`} className={cn(labelClass, "min-w-0 break-words")}>
                  Due: {assignment.title}
                </label>
                {value === null ? (
                  <div className="flex h-9 items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 px-3 text-xs text-slate-500 dark:border-slate-700">
                    No due date
                    <button
                      type="button"
                      id={`${id}-${key}`}
                      className="rounded font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-teal-400"
                      onClick={() => setDue(undefined)}
                    >
                      Use the plan
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <Input
                      id={`${id}-${key}`}
                      type="datetime-local"
                      className="h-9"
                      value={value ?? ""}
                      onChange={(e) => setDue(e.target.value)}
                    />
                    <button
                      type="button"
                      className="shrink-0 rounded text-xs font-medium text-slate-500 hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:hover:text-slate-100"
                      onClick={() => setDue(null)}
                      aria-label={`No due date for ${assignment.title}`}
                    >
                      None
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </li>
  );
}

export function SectionRow({
  option,
  section,
  document,
  onChange,
}: {
  option: TargetOption;
  section: SectionSettings;
  document: CurriculumDocument | null;
  onChange: (next: SectionSettings) => void;
}) {
  const id = `section-${option.id}`;
  const overrides = Object.values(section.units).filter(
    (u) => u.skip || u.startDate || Object.keys(u.due).length > 0
  ).length;
  return (
    <li
      className={cn(
        "rounded-xl border transition-colors",
        section.selected
          ? "border-teal-600/60 bg-teal-50/40 dark:border-teal-500/50 dark:bg-teal-950/20"
          : "border-slate-200 bg-white/60 dark:border-slate-800 dark:bg-slate-900/40"
      )}
    >
      <label htmlFor={id} className="flex cursor-pointer items-center gap-3 px-4 py-3">
        <input
          id={id}
          type="checkbox"
          className="h-4 w-4 shrink-0 rounded border-slate-300 accent-teal-700"
          checked={section.selected}
          onChange={(e) => onChange({ ...section, selected: e.target.checked })}
        />
        <span className="min-w-0 flex-1">
          <span className="block break-words font-medium">{option.name}</span>
          {option.section && (
            <span className="block text-xs text-slate-500 dark:text-slate-400">{option.section}</span>
          )}
        </span>
        {option.current && <Badge variant="neutral">This class</Badge>}
      </label>

      {section.selected && (
        <div className="space-y-3 border-t border-teal-600/20 px-4 py-3 dark:border-teal-500/20">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`${id}-start`} className={labelClass}>
                Section starts the curriculum on
              </label>
              <Input
                id={`${id}-start`}
                type="date"
                className="mt-1 h-9"
                value={section.startDate}
                onChange={(e) => onChange({ ...section, startDate: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor={`${id}-time`} className={labelClass}>
                Work is due at
              </label>
              <Input
                id={`${id}-time`}
                type="time"
                className="mt-1 h-9"
                value={section.dueTime}
                onChange={(e) => onChange({ ...section, dueTime: e.target.value || DEFAULT_DUE_TIME })}
              />
            </div>
          </div>

          {document && (
            <div>
              <button
                type="button"
                aria-expanded={section.expanded}
                aria-controls={`${id}-units`}
                onClick={() => onChange({ ...section, expanded: !section.expanded })}
                className="inline-flex items-center gap-1.5 rounded text-sm font-medium text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:text-teal-400"
              >
                <ChevronDown
                  className={cn("h-4 w-4 transition-transform", section.expanded && "rotate-180")}
                  aria-hidden
                />
                Adjust units for this section
                {overrides > 0 && (
                  <span className="font-mono text-[11px] font-normal text-slate-500">
                    {overrides} adjusted
                  </span>
                )}
              </button>
              {section.expanded && (
                <ul id={`${id}-units`} className="mt-1 divide-y divide-slate-200/80 dark:divide-slate-800">
                  {document.units.map((unit) => (
                    <UnitOverrides
                      key={unit.key}
                      unit={unit}
                      section={section}
                      idPrefix={id}
                      onChange={(next) =>
                        onChange({ ...section, units: { ...section.units, [unit.key]: next } })
                      }
                    />
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
