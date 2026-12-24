import { describe, expect, it } from "vitest";
import {
  buildReviewContext,
  diffLines,
  diffVersions,
  reviewActionSchema,
  reviewRequestSchema,
  reviewSummaryLabel,
  summarizeReviews,
  type ReviewContext,
} from "./unit-review";

const assignment = (title: string, over = {}) => ({
  title, instructions: "Plot energy.", points: 4, questions: ["What changed?"], ...over,
});
const context: ReviewContext = { title: "Energy", objectives: ["Explain work"], lessons: [], origin: "TEACHER" };
const drafts = (assignments = [assignment("Lab"), assignment("Quiz")], body = "One\nTwo\nThree") => ({
  assignments, material: { title: "Reading", body },
});

describe("review context", () => {
  it("copies objectives and provenance, never provider or internal fields", () => {
    const run = {
      kind: "UNIT_BUILD",
      model: "openai:secret-model",
      review: { summary: "AI notes" },
      input: { topic: "Energy", gradeLevel: "11", standards: "HS-PS3", apiKey: "k", curriculum: { title: "Physics", importId: "imp" } },
      outline: { title: "Energy unit", objectives: ["Explain work"], lessons: [{ title: "Work", summary: "Force" }], hidden: 1 },
    };
    const result = buildReviewContext(run, drafts());
    expect(result).toEqual({
      title: "Energy unit", objectives: ["Explain work"], lessons: [{ title: "Work", summary: "Force" }],
      gradeLevel: "11", standards: "HS-PS3", origin: "AI", curriculumTitle: "Physics",
    });
  });

  it("falls back to the material title when a manual unit has no outline", () => {
    expect(buildReviewContext({ kind: "MANUAL_UNIT", input: null, outline: null }, drafts())).toEqual({
      title: "Reading", objectives: [], lessons: [], origin: "TEACHER",
    });
  });
});

describe("review summary", () => {
  it("never reports an approval of an earlier version as an approval", () => {
    const summary = summarizeReviews([{ reviewerId: "a", state: "APPROVED", current: false }]);
    expect(summary).toEqual({ state: "APPROVED", current: false });
    expect(reviewSummaryLabel(summary!)).toBe("Colleague review covers an earlier version");
  });

  it("puts requested changes ahead of an approval, and ignores withdrawn requests", () => {
    expect(summarizeReviews([
      { reviewerId: "a", state: "APPROVED", current: true }, { reviewerId: "b", state: "CHANGES_REQUESTED", current: true },
    ])).toEqual({ state: "CHANGES_REQUESTED", current: true });
    expect(summarizeReviews([{ reviewerId: "a", state: "WITHDRAWN", current: true }])).toBeNull();
    expect(summarizeReviews([])).toBeNull();
  });
});

describe("a reviewer asked twice about one version", () => {
  // Newest first, as the service passes them.
  const asked = (...states: ("APPROVED" | "CHANGES_REQUESTED" | "WITHDRAWN")[]) =>
    summarizeReviews(states.map((state) => ({ reviewerId: "a", state, current: true })));

  it("counts only their newest outcome", () => {
    expect(asked("APPROVED", "CHANGES_REQUESTED")).toEqual({ state: "APPROVED", current: true });
    expect(asked("CHANGES_REQUESTED", "APPROVED")).toEqual({ state: "CHANGES_REQUESTED", current: true });
  });

  it("keeps the earlier outcome when the newer request was withdrawn", () => {
    expect(asked("WITHDRAWN", "CHANGES_REQUESTED")).toEqual({ state: "CHANGES_REQUESTED", current: true });
  });
});

describe("request bodies", () => {
  it("needs a comment to ask for changes but not to approve", () => {
    expect(reviewActionSchema.safeParse({ action: "decide", decision: "APPROVED" }).success).toBe(true);
    expect(reviewActionSchema.safeParse({ action: "decide", decision: "CHANGES_REQUESTED" }).success).toBe(false);
    expect(reviewActionSchema.safeParse({ action: "decide", decision: "CHANGES_REQUESTED", body: "  " }).success).toBe(false);
    expect(reviewActionSchema.safeParse({ action: "publish" }).success).toBe(false);
  });

  it("normalizes the reviewer email and rejects unknown fields", () => {
    const base = { version: "2026-12-24T10:00:00.000Z", reviewerEmail: " Kim@Example.invalid " };
    expect(reviewRequestSchema.parse(base).reviewerEmail).toBe("kim@example.invalid");
    expect(reviewRequestSchema.safeParse({ ...base, role: "TEACHER" }).success).toBe(false);
  });
});

describe("version diff", () => {
  it("reports nothing for identical versions", () => {
    expect(diffVersions({ context, drafts: drafts() }, { context, drafts: drafts() })).toEqual([]);
  });

  it("shows line edits with nearby context and a gap for the rest", () => {
    const lines = diffLines(["a", "b", "c"], ["a", "x", "c"]);
    expect(lines.map((l) => l.kind)).toEqual(["same", "removed", "added", "same"]);
    const long = Array.from({ length: 10 }, (_, i) => `Line ${i}`);
    const [change] = diffVersions(
      { context, drafts: drafts(undefined, long.join("\n")) },
      { context, drafts: drafts(undefined, [...long, "Line 10"].join("\n")) }
    );
    expect(change.label).toBe("Material");
    expect(change.lines.map((l) => l.kind)).toEqual(["gap", "same", "same", "added"]);
  });

  it("rebuilds both sides from any diff", () => {
    const a = ["p", "q", "r", "q", "s"];
    const b = ["q", "r", "t", "q", "p"];
    const lines = diffLines(a, b);
    expect(lines.filter((l) => l.kind !== "added").map((l) => l.text)).toEqual(a);
    expect(lines.filter((l) => l.kind !== "removed").map((l) => l.text)).toEqual(b);
  });

  it("covers objectives, reordering, renames, additions and removals", () => {
    const labels = (now: ReturnType<typeof drafts>, ctx = context) =>
      diffVersions({ context, drafts: drafts() }, { context: ctx, drafts: now }).map((c) => c.label);
    expect(labels(drafts(), { ...context, objectives: ["Explain power"] })).toEqual(["Objectives"]);
    expect(labels(drafts([assignment("Quiz"), assignment("Lab")]))).toEqual(["Assignment 1: position", "Assignment 2: position"]);
    expect(labels(drafts([assignment("Lab"), assignment("Test")]))).toEqual(["Assignment 2: title"]);
    expect(labels(drafts([assignment("Quiz")]))).toEqual(["Assignment 1: position", "Removed assignment: Lab"]);
    expect(labels(drafts([assignment("Lab"), assignment("Quiz"), assignment("New")]))).toEqual([
      "Assignment 3: title", "Assignment 3: instructions", "Assignment 3: questions", "Assignment 3: points",
    ]);
    expect(labels(drafts([assignment("Lab", { points: 5, dueDate: "2027-01-07T15:00:00.000Z" }), assignment("Quiz")])))
      .toEqual(["Assignment 1: points", "Assignment 1: due date"]);
  });
});
