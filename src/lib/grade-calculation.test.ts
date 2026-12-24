import { describe, expect, it } from "vitest";
import {
  calculateGrade, closeBlockers, itemIssues,
  type GradeItemInput, type ScoreInput,
} from "./grade-calculation";
import { DEFAULT_POLICY, policyInputSchema, policyRulesSchema, type PolicyRules } from "./grading-policy";

const asOf = new Date("2026-12-24T12:00:00Z");
const contract: PolicyRules = {
  ...DEFAULT_POLICY,
  categories: [
    { key: "practice", name: "Practice", weight: "40" },
    { key: "lab", name: "Lab", weight: "60" },
  ],
  rounding: { mode: "HALF_UP", decimals: 0 },
};
const item = (id: string, categoryKey: string | null, maxPoints: number | null, extra: Partial<GradeItemInput> = {}) =>
  ({ id, categoryKey, maxPoints, counts: true, visible: true, extraCredit: false, dueAt: null, ...extra });
const scored = (points: number | null, maxPoints: number | null = null, extra: Partial<ScoreInput> = {}): ScoreInput =>
  ({ returned: { points, maxPoints }, hasDraft: false, submitted: false, excused: false, late: false, ...extra });
const draft: ScoreInput = { returned: null, hasDraft: true, submitted: false, excused: false, late: false };
const handedIn: ScoreInput = { ...draft, hasDraft: false, submitted: true };

const p1 = item("p1", "practice", 4);
const p2 = item("p2", "practice", 4);
const lab = item("lab1", "lab", 10);
const base = { p1: scored(3), lab1: scored(9) };
const run = (items: GradeItemInput[], scores: Record<string, ScoreInput>, policy = contract) =>
  calculateGrade(policy, items, new Map(Object.entries(scores)), asOf);
const cell = (result: ReturnType<typeof run>, id: string) => result.cells.find((c) => c.itemId === id);

describe("the gradebook contract", () => {
  it("weights 3/4 practice and 9/10 lab to 84%", () => {
    const result = run([p1, lab], base);
    expect(result.overall).toBe("84");
    expect(result.categories.map((c) => c.percent)).toEqual(["75", "90"]);
  });

  it("drops to 69% with a second counted practice of 0/4", () => {
    const result = run([p1, p2, lab], { ...base, p2: scored(0) });
    expect(result.overall).toBe("69");
    expect(cell(result, "p2")).toMatchObject({ state: "SCORED", counted: true });
  });

  it("restores 84% when that practice is excused", () => {
    const result = run([p1, p2, lab], { ...base, p2: scored(0, null, { excused: true }) });
    expect(result.overall).toBe("84");
    expect(cell(result, "p2")).toMatchObject({ state: "EXCUSED", counted: false });
  });

  it("ignores a visible item that is excluded from the calculation", () => {
    const result = run([p1, item("p2", "practice", 4, { counts: false }), lab], { ...base, p2: scored(0) });
    expect(result.overall).toBe("84");
    expect(cell(result, "p2")).toMatchObject({ state: "EXCLUDED", counted: false });
  });

  it("blocks close on a missing maximum", () => {
    const bad = item("p1", "practice", null);
    const student = { id: "s", scores: new Map(Object.entries(base)) };
    expect(closeBlockers(contract, [bad, lab], [student], asOf)).toEqual([{ code: "MISSING_MAXIMUM", itemId: "p1" }]);
    expect(closeBlockers(contract, [p1, lab], [student], asOf)).toEqual([]);
  });
});

describe("score states", () => {
  it("never treats an empty cell as a zero", () => {
    const result = run([p1, p2, lab], base);
    expect(result.overall).toBe("84");
    expect(cell(result, "p2")).toEqual({ itemId: "p2", state: "MISSING", counted: false, notes: [] });
  });

  it("does not count or total a score that has not been returned", () => {
    const result = run([p1, p2, lab], { ...base, p2: draft });
    expect(result.overall).toBe("84");
    expect(cell(result, "p2")?.state).toBe("NOT_RETURNED");
  });

  it("keeps using the returned score while a private revision waits", () => {
    expect(cell(run([p1, lab], { ...base, p1: scored(3, null, { hasDraft: true }) }), "p1")?.state).toBe("SCORED");
  });

  it("treats returned feedback without points as no score", () => {
    expect(cell(run([p1], { p1: scored(null) }), "p1")?.state).toBe("MISSING");
  });

  it("has no overall when nothing counts", () => {
    expect(run([p1, lab], {}).overall).toBeNull();
    expect(run([], {}).overall).toBeNull();
  });

  it("flags but never counts a score without a usable maximum", () => {
    for (const max of [null, 0]) {
      const result = run([p1, item("p2", "practice", max), lab], { ...base, p2: scored(0) });
      expect(result.overall).toBe("84");
      expect(cell(result, "p2")).toMatchObject({ state: "SCORED", counted: false, notes: ["MISSING_MAXIMUM"] });
    }
  });

  it("does not count a score while its item has no maximum, even if the score has one", () => {
    const result = run([p1, item("p2", "practice", null), lab], { ...base, p2: scored(8, 100) });
    expect(result.overall).toBe("84");
    expect(cell(result, "p2")).toMatchObject({ state: "SCORED", counted: false, notes: ["MISSING_MAXIMUM"] });
  });

  it("tells work waiting to be graded apart from missing work", () => {
    const due = new Date("2026-12-20T12:00:00Z");
    const items = [p1, item("p2", "practice", 4, { dueAt: due }), lab];
    const strict: PolicyRules = { ...contract, missingWork: "WITHHOLD_OVERALL" };
    const result = run(items, { ...base, p2: handedIn }, strict);
    expect(result).toMatchObject({ overall: "84", withheld: [] });
    expect(cell(result, "p2")).toMatchObject({ state: "NOT_GRADED", counted: false, notes: [] });
  });

  it("uses the maximum frozen with the score before the item's own", () => {
    expect(run([item("p1", null, 100)], { p1: scored(3, 4) }).cells[0].notes).toEqual(["UNCATEGORIZED"]);
    expect(run([item("p1", "practice", 100)], { p1: scored(3, 4) }).overall).toBe("75");
  });
});

describe("weights and empty categories", () => {
  it("shares an empty category's weight among the rest in proportion", () => {
    const policy: PolicyRules = { ...contract, categories: [
      { key: "practice", name: "Practice", weight: "20" },
      { key: "lab", name: "Lab", weight: "60" },
      { key: "final", name: "Final", weight: "20" },
    ] };
    const result = run([p1, lab], base, policy);
    // (20 × 75 + 60 × 90) / 80 = 86.25
    expect(result.overall).toBe("86");
    expect(result.categories.map((c) => c.effectiveWeight)).toEqual(["25", "75", null]);
  });

  it("can withhold the overall until every category has a score", () => {
    const result = run([p1, lab], { p1: scored(3) }, { ...contract, emptyCategory: "WITHHOLD_OVERALL" });
    expect(result).toMatchObject({ overall: null, withheld: ["EMPTY_CATEGORY"] });
    expect(result.categories[0].percent).toBe("75");
  });

  it("leaves out and flags an item with no category in this policy", () => {
    const stray = item("p2", "removed", 4);
    const result = run([p1, stray, lab], { ...base, p2: scored(0) });
    expect(result.overall).toBe("84");
    expect(cell(result, "p2")?.notes).toEqual(["UNCATEGORIZED"]);
    expect(itemIssues(contract, stray)).toEqual(["UNCATEGORIZED"]);
  });

  it("pools all points under the default policy", () => {
    expect(run([item("a", null, 100), item("b", "x", 20)], { a: scored(90), b: scored(18) }, DEFAULT_POLICY).overall).toBe("90.0");
  });

  it("can give each item equal weight instead of pooling points", () => {
    const items = [item("a", null, 100), item("b", null, 10)];
    const scores = { a: scored(100), b: scored(0) };
    expect(run(items, scores, DEFAULT_POLICY).overall).toBe("90.9");
    expect(run(items, scores, { ...DEFAULT_POLICY, categoryMethod: "EQUAL_ITEMS" }).overall).toBe("50.0");
  });
});

describe("policy options", () => {
  const due = new Date("2026-12-20T12:00:00Z");

  it("withholds the overall for overdue work only after the grace period", () => {
    const items = [p1, item("p2", "practice", 4, { dueAt: due }), lab];
    const strict: PolicyRules = { ...contract, missingWork: "WITHHOLD_OVERALL" };
    expect(run(items, base).overall).toBe("84");
    expect(cell(run(items, base), "p2")?.notes).toEqual(["OVERDUE"]);
    expect(run(items, base, strict)).toMatchObject({ overall: null, withheld: ["OVERDUE_WORK"] });
    expect(run(items, base, { ...strict, missingGraceDays: 4 }).overall).toBe("84");
    expect(run(items, { ...base, p2: draft }, strict).overall).toBe("84");
  });

  it("applies the late deduction only when the policy sets one", () => {
    const scores = { p1: scored(4, null, { late: true }) };
    expect(run([p1], scores).overall).toBe("100");
    const result = run([p1], scores, { ...contract, latePenaltyPercent: "12.5", rounding: { mode: "HALF_UP", decimals: 1 } });
    expect(result.overall).toBe("87.5");
    expect(result.cells[0].notes).toEqual(["LATE_PENALTY"]);
  });

  it("counts extra credit by the policy", () => {
    const items = [p1, item("bonus", "practice", 2, { extraCredit: true })];
    const scores = { p1: scored(3), bonus: scored(2) };
    expect(run(items, scores).overall).toBe("75");
    expect(run(items, scores, { ...contract, extraCredit: "CAPPED_AT_100" }).overall).toBe("100");
    expect(run(items, scores, { ...contract, extraCredit: "UNCAPPED" }).overall).toBe("125");
    const alone = run([items[1]], { bonus: scored(2) }, { ...contract, extraCredit: "UNCAPPED" });
    expect(alone.overall).toBeNull();
    expect(alone.cells[0].counted).toBe(false);
  });

  it("gives a bonus the weight of a whole item when items weigh the same", () => {
    const items = [item("a", "practice", 100), item("bonus", "practice", 1, { extraCredit: true })];
    const scores = { a: scored(75), bonus: scored(1) };
    const uncapped: PolicyRules = { ...contract, extraCredit: "UNCAPPED" };
    expect(run(items, scores, uncapped).overall).toBe("76");
    expect(run(items, scores, { ...uncapped, categoryMethod: "EQUAL_ITEMS" }).overall).toBe("175");
  });

  it("treats points above the maximum as extra credit", () => {
    const over = { p1: scored(5) };
    expect(run([p1], over)).toMatchObject({ overall: "100", cells: [{ notes: ["ABOVE_MAXIMUM"] }] });
    expect(run([p1], over, { ...contract, extraCredit: "UNCAPPED" }).overall).toBe("125");
  });

  it("rounds once, from the exact value", () => {
    const policy: PolicyRules = { ...contract, categories: [
      { key: "practice", name: "Practice", weight: "50" },
      { key: "lab", name: "Lab", weight: "50" },
    ] };
    const items = [item("a", "practice", 100), item("b", "lab", 100)];
    // Exactly 89.45. Rounding the categories first gives (89 + 90) / 2 = 89.5 → 90.
    expect(run(items, { a: scored(89.4), b: scored(89.5) }, policy).overall).toBe("89");
    expect(run(items, { a: scored(89.4), b: scored(89.6) }, policy).overall).toBe("90");
    expect(run(items, { a: scored(89.4), b: scored(89.6) }, { ...policy, rounding: { mode: "DOWN", decimals: 0 } }).overall).toBe("89");
  });

  it("reproduces an earlier result after the policy changes", () => {
    const stored = JSON.parse(JSON.stringify(contract));
    const next: PolicyRules = { ...contract, categories: contract.categories.map((c) => ({ ...c, weight: "50" })) };
    expect(run([p1, lab], base, next).overall).toBe("83");
    expect(run([p1, lab], base, policyRulesSchema.parse(stored)).overall).toBe("84");
  });
});

describe("close checks", () => {
  it("lists every unresolved score and stays quiet about optional extra credit", () => {
    const items = [p1, p2, lab, item("bonus", "practice", 2, { extraCredit: true })];
    const students = [
      { id: "ready", scores: new Map(Object.entries({ ...base, p2: scored(0, null, { excused: true }) })) },
      { id: "open", scores: new Map(Object.entries({ p2: draft, lab1: scored(9) })) },
      { id: "none", scores: new Map() },
    ];
    const blockers = closeBlockers(contract, items, students, asOf);
    expect(blockers.filter((b) => b.studentId === "ready")).toEqual([]);
    expect(blockers.filter((b) => b.studentId === "open")).toEqual([
      { code: "MISSING_SCORE", itemId: "p1", studentId: "open" },
      { code: "NOT_RETURNED", itemId: "p2", studentId: "open" },
    ]);
    expect(blockers).toContainEqual({ code: "NO_OVERALL", studentId: "none" });
  });

  it("reports ungraded work and a revision waiting behind a returned score", () => {
    const scores = new Map(Object.entries({ p1: scored(3, null, { hasDraft: true }), p2: handedIn, lab1: scored(9) }));
    expect(closeBlockers(contract, [p1, p2, lab], [{ id: "s", scores }], asOf)).toEqual([
      { code: "NOT_RETURNED", itemId: "p1", studentId: "s" },
      { code: "NOT_GRADED", itemId: "p2", studentId: "s" },
    ]);
  });

  it("does not block on an excluded item", () => {
    const off = item("p2", null, null, { counts: false });
    expect(closeBlockers(contract, [p1, lab, off], [{ id: "s", scores: new Map(Object.entries(base)) }], asOf)).toEqual([]);
  });

  it("warns when a hidden item still counts", () => {
    expect(itemIssues(contract, { ...p1, visible: false })).toEqual(["HIDDEN_BUT_COUNTED"]);
  });
});

describe("policy validation", () => {
  const { format: _format, ...rules } = contract;
  const parse = (change: object) => policyInputSchema.safeParse({ baseVersion: 0, rules: { ...rules, ...change } }).success;

  it("requires weights that add up to exactly 100", () => {
    const weights = (...values: string[]) => ({ categories: values.map((weight, i) => ({ name: "C" + i, weight })) });
    expect(parse({})).toBe(true);
    expect(parse({ categories: [] })).toBe(true);
    expect(parse(weights("33.33", "33.33", "33.34"))).toBe(true);
    expect(parse(weights("33.33", "33.33", "33.33"))).toBe(false);
    for (const bad of [["100", "0"], ["-10", "110"], ["abc"], ["1e2"]]) expect(parse(weights(...bad))).toBe(false);
  });

  it("rejects duplicate names, unknown fields and unknown options", () => {
    expect(parse({ categories: [{ name: "Lab", weight: "50" }, { name: "lab", weight: "50" }] })).toBe(false);
    expect(parse({ missingWork: "ZERO" })).toBe(false);
    expect(parse({ surprise: true })).toBe(false);
  });
});
