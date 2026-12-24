/**
 * The grading policy document. Each saved version is stored whole and never
 * edited. Every field below is a school decision; see docs/gradebook.md.
 * No Prisma and no Node-only APIs, so pages can import it.
 */
import { z } from "zod";
import { add, exact, HUNDRED, isZero, subtract, ZERO } from "@/lib/exact";

const percent = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, "Use a percentage with up to two decimals")
  .refine((value) => Number(value) <= 100, "Use 100 or less");

const ruleFields = {
  /** Pool points inside a category, or give every item the same weight. */
  categoryMethod: z.enum(["TOTAL_POINTS", "EQUAL_ITEMS"]),
  /** Applied once per displayed result, never to an intermediate value. */
  rounding: z.object({
    mode: z.enum(["HALF_UP", "HALF_EVEN", "DOWN"]),
    decimals: z.number().int().min(0).max(3),
  }).strict(),
  /** Flat deduction from the points earned on work marked late. */
  latePenaltyPercent: percent,
  /** No option turns a missing score into a zero. A teacher records zeros. */
  missingWork: z.enum(["LEAVE_OUT", "WITHHOLD_OVERALL"]),
  /** Days after the due date before a missing score counts as overdue. */
  missingGraceDays: z.number().int().min(0).max(365),
  extraCredit: z.enum(["NOT_COUNTED", "CAPPED_AT_100", "UNCAPPED"]),
  emptyCategory: z.enum(["REDISTRIBUTE", "WITHHOLD_OVERALL"]),
};

const weight = percent.refine((value) => Number(value) > 0, "Use a weight above zero");
const name = z.string().trim().min(1).max(60);

function checkCategories(categories: { name: string; weight: string }[], ctx: z.RefinementCtx) {
  if (!categories.length) return;
  const names = categories.map((c) => c.name.toLowerCase());
  if (new Set(names).size !== names.length) {
    ctx.addIssue({ code: "custom", message: "Category names must be different" });
  }
  // Skip the total when a weight is already reported as malformed.
  if (categories.some((c) => !percent.safeParse(c.weight).success)) return;
  const total = categories.reduce((sum, c) => add(sum, exact(c.weight)), ZERO);
  if (!isZero(subtract(total, HUNDRED))) {
    ctx.addIssue({ code: "custom", message: "Category weights must add up to 100" });
  }
}

/** A stored version. No categories means one pool of points. */
export const policyRulesSchema = z.object({
  format: z.literal(1),
  categories: z.array(z.object({ key: z.string().min(1), name, weight }).strict()).max(20),
  ...ruleFields,
}).strict().superRefine((rules, ctx) => checkCategories(rules.categories, ctx));

/** What a teacher submits. The server assigns a key to each new category. */
export const policyInputSchema = z.object({
  /** The version being replaced, or 0 when the class has none. */
  baseVersion: z.number().int().min(0),
  rules: z.object({
    categories: z.array(z.object({ key: z.string().min(1).optional(), name, weight }).strict()).max(20),
    ...ruleFields,
  }).strict().superRefine((rules, ctx) => checkCategories(rules.categories, ctx)),
}).strict();

export type PolicyRules = z.infer<typeof policyRulesSchema>;
export type PolicyInput = z.infer<typeof policyInputSchema>;

/** Version 0: used until a class saves a policy. */
export const DEFAULT_POLICY: PolicyRules = {
  format: 1,
  categories: [],
  categoryMethod: "TOTAL_POINTS",
  rounding: { mode: "HALF_UP", decimals: 1 },
  latePenaltyPercent: "0",
  missingWork: "LEAVE_OUT",
  missingGraceDays: 0,
  extraCredit: "NOT_COUNTED",
  emptyCategory: "REDISTRIBUTE",
};
