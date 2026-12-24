/**
 * The gradebook calculation. Pure: the policy, items, scores and clock are all
 * arguments, so the same inputs always reproduce the same result. Every grade
 * total shown by the teacher grid or the CSV's calculated columns comes from
 * here. See docs/gradebook.md.
 */
import {
  add, divide, exact, exceeds, HUNDRED, isZero, multiply, ONE, round, subtract, ZERO,
  type Exact,
} from "@/lib/exact";
import type { PolicyRules } from "@/lib/grading-policy";

type Decimal = string | number;

export type GradeItemInput = {
  id: string;
  categoryKey: string | null;
  maxPoints: Decimal | null;
  /** False keeps an item on display with no effect on any total. */
  counts: boolean;
  /** Whether learners may see it. Reported, never used in the arithmetic. */
  visible: boolean;
  extraCredit: boolean;
  dueAt: Date | null;
};

export type ScoreInput = {
  /** The last version returned to the student. Only this can count. */
  returned: { points: Decimal | null; maxPoints: Decimal | null } | null;
  /** A saved score is waiting to be returned. */
  hasDraft: boolean;
  /** The student has handed work in, graded or not. */
  submitted: boolean;
  excused: boolean;
  late: boolean;
};

export type CellState = "SCORED" | "MISSING" | "EXCUSED" | "EXCLUDED" | "NOT_RETURNED" | "NOT_GRADED";
export type CellNote =
  | "MISSING_MAXIMUM"
  | "UNCATEGORIZED"
  | "ABOVE_MAXIMUM"
  | "LATE_PENALTY"
  | "EXTRA_CREDIT_NOT_COUNTED"
  | "OVERDUE";

export type CellResult = {
  itemId: string;
  state: CellState;
  /** True only when this score changed the category total. */
  counted: boolean;
  notes: CellNote[];
};

export type CategoryResult = {
  key: string | null;
  name: string;
  weight: string;
  /** Share of the overall after empty categories are left out. */
  effectiveWeight: string | null;
  percent: string | null;
  countedItems: number;
};

export type GradeResult = {
  overall: string | null;
  withheld: ("OVERDUE_WORK" | "EMPTY_CATEGORY")[];
  categories: CategoryResult[];
  cells: CellResult[];
};

export type ItemIssue = "MISSING_MAXIMUM" | "UNCATEGORIZED" | "HIDDEN_BUT_COUNTED";

const DAY = 24 * 60 * 60 * 1000;

function usableMaximum(value: Decimal | null | undefined): Exact | null {
  if (value === null || value === undefined) return null;
  const maximum = exact(value);
  return isZero(maximum) ? null : maximum;
}

function isCategorized(policy: PolicyRules, item: GradeItemInput) {
  return !policy.categories.length || policy.categories.some((c) => c.key === item.categoryKey);
}

function cellState(item: GradeItemInput, score: ScoreInput | undefined): CellState {
  if (!item.counts) return "EXCLUDED";
  if (score?.excused) return "EXCUSED";
  if (score?.returned && score.returned.points !== null) return "SCORED";
  if (score?.hasDraft) return "NOT_RETURNED";
  // Work waiting on the teacher is never the student's missing work.
  return score?.submitted ? "NOT_GRADED" : "MISSING";
}

/** Setup problems with an item, whatever any student scored. */
export function itemIssues(policy: PolicyRules, item: GradeItemInput): ItemIssue[] {
  if (!item.counts) return [];
  const issues: ItemIssue[] = [];
  if (!usableMaximum(item.maxPoints)) issues.push("MISSING_MAXIMUM");
  if (!isCategorized(policy, item)) issues.push("UNCATEGORIZED");
  if (!item.visible) issues.push("HIDDEN_BUT_COUNTED");
  return issues;
}

export function calculateGrade(
  policy: PolicyRules,
  items: GradeItemInput[],
  scores: ReadonlyMap<string, ScoreInput>,
  asOf: Date
): GradeResult {
  // Without categories the policy is one pool, so an item's category is moot.
  const pools = (policy.categories.length
    ? policy.categories
    : [{ key: null, name: "All work", weight: "100" }]
  ).map((category) => ({ ...category, earned: ZERO, possible: ZERO, countedItems: 0 }));
  const keep = subtract(ONE, divide(exact(policy.latePenaltyPercent), HUNDRED));
  let overdue = false;

  const cells = items.map((item): CellResult => {
    const score = scores.get(item.id);
    const state = cellState(item, score);
    const notes: CellNote[] = [];
    const cell = { itemId: item.id, state, counted: false, notes };

    if (state === "MISSING" && !item.extraCredit && item.dueAt &&
      asOf.getTime() > item.dueAt.getTime() + policy.missingGraceDays * DAY) {
      notes.push("OVERDUE");
      overdue = true;
    }
    const points = score?.returned?.points;
    if (state !== "SCORED" || points === null || points === undefined) return cell;

    const pool = pools.find((p) => p.key === null || p.key === item.categoryKey);
    // A score's own maximum may be a stand-in (saving a grade stores 100 when
    // the assignment has no points), so the item must have one as well.
    const maximum = usableMaximum(item.maxPoints) &&
      usableMaximum(score?.returned?.maxPoints ?? item.maxPoints);
    if (!pool) notes.push("UNCATEGORIZED");
    if (!maximum) notes.push("MISSING_MAXIMUM");
    if (item.extraCredit && policy.extraCredit === "NOT_COUNTED") notes.push("EXTRA_CREDIT_NOT_COUNTED");
    if (notes.length || !pool || !maximum) return cell;

    let earned = exact(points);
    if (exceeds(earned, maximum)) {
      notes.push("ABOVE_MAXIMUM");
      if (policy.extraCredit === "NOT_COUNTED") earned = maximum;
    }
    if (score?.late && !isZero(subtract(ONE, keep))) {
      notes.push("LATE_PENALTY");
      earned = multiply(earned, keep);
    }
    const equal = policy.categoryMethod === "EQUAL_ITEMS";
    pool.earned = add(pool.earned, equal ? divide(earned, maximum) : earned);
    // Extra credit adds to what was earned, never to what was possible.
    if (!item.extraCredit) {
      pool.possible = add(pool.possible, equal ? ONE : maximum);
      pool.countedItems++;
    }
    return { ...cell, counted: true };
  });

  const { mode, decimals } = policy.rounding;
  const show = (ratio: Exact) => round(multiply(ratio, HUNDRED), decimals, mode);
  const rated = pools.map((pool) => {
    if (isZero(pool.possible)) return { pool, ratio: null };
    const ratio = divide(pool.earned, pool.possible);
    return { pool, ratio: policy.extraCredit !== "UNCAPPED" && exceeds(ratio, ONE) ? ONE : ratio };
  });
  let usedWeight = ZERO;
  let weighted = ZERO;
  for (const { pool, ratio } of rated) {
    if (!ratio) continue;
    usedWeight = add(usedWeight, exact(pool.weight));
    weighted = add(weighted, multiply(exact(pool.weight), ratio));
  }

  const withheld: GradeResult["withheld"] = [];
  if (overdue && policy.missingWork === "WITHHOLD_OVERALL") withheld.push("OVERDUE_WORK");
  if (rated.some((r) => !r.ratio) && policy.emptyCategory === "WITHHOLD_OVERALL") withheld.push("EMPTY_CATEGORY");

  // Extra credit alone has nothing to be measured against, so it did not count.
  const unusable = new Set(rated.filter((r) => !r.ratio).map((r) => r.pool.key));
  return {
    overall: withheld.length || isZero(usedWeight) ? null : show(divide(weighted, usedWeight)),
    withheld,
    categories: rated.map(({ pool, ratio }) => ({
      key: pool.key,
      name: pool.name,
      weight: pool.weight,
      effectiveWeight: ratio ? show(divide(exact(pool.weight), usedWeight)) : null,
      percent: ratio && show(ratio),
      countedItems: pool.countedItems,
    })),
    cells: cells.map((cell, index) =>
      cell.counted && unusable.has(policy.categories.length ? items[index].categoryKey : null)
        ? { ...cell, counted: false }
        : cell
    ),
  };
}

export type CloseBlocker =
  | { code: "MISSING_MAXIMUM" | "UNCATEGORIZED"; itemId: string; studentId?: string }
  | { code: "MISSING_SCORE" | "NOT_RETURNED" | "NOT_GRADED"; itemId: string; studentId: string }
  | { code: "NO_OVERALL"; studentId: string };

/**
 * Everything that would stop these grades from being closed. Closing itself
 * waits for the term model; nothing calls this from a route yet.
 */
export function closeBlockers(
  policy: PolicyRules,
  items: GradeItemInput[],
  students: { id: string; scores: ReadonlyMap<string, ScoreInput> }[],
  asOf: Date
): CloseBlocker[] {
  const blockers: CloseBlocker[] = [];
  for (const item of items) {
    for (const code of itemIssues(policy, item)) {
      if (code !== "HIDDEN_BUT_COUNTED") blockers.push({ code, itemId: item.id });
    }
  }
  const reported = new Set(blockers.map((b) => ("itemId" in b ? b.itemId : "")));
  const extraCredit = new Set(items.filter((i) => i.extraCredit).map((i) => i.id));
  for (const student of students) {
    const result = calculateGrade(policy, items, student.scores, asOf);
    for (const { itemId, state, notes } of result.cells) {
      const revised = state === "SCORED" && student.scores.get(itemId)?.hasDraft;
      if (state === "NOT_RETURNED" || revised) {
        blockers.push({ code: "NOT_RETURNED", itemId, studentId: student.id });
      }
      if (state === "NOT_GRADED") blockers.push({ code: "NOT_GRADED", itemId, studentId: student.id });
      if (state === "MISSING" && !extraCredit.has(itemId)) {
        blockers.push({ code: "MISSING_SCORE", itemId, studentId: student.id });
      }
      // A single score can lack a usable maximum even when its item has one.
      if (notes.includes("MISSING_MAXIMUM") && !reported.has(itemId)) {
        blockers.push({ code: "MISSING_MAXIMUM", itemId, studentId: student.id });
      }
    }
    if (result.overall === null) blockers.push({ code: "NO_OVERALL", studentId: student.id });
  }
  return blockers;
}
