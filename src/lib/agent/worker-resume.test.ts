import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  run: { updateMany: vi.fn(), findFirst: vi.fn() },
  revision: vi.fn(),
  memory: vi.fn(),
  plan: vi.fn(),
  author: vi.fn(),
  review: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const prisma = {
    agentRun: mocks.run,
    unitRevision: { create: mocks.revision },
    courseMemory: { upsert: mocks.memory, findUnique: async () => null },
    $transaction: (callback: (tx: unknown) => unknown) => callback(prisma),
  };
  return { prisma };
});
vi.mock("@/lib/ai", () => ({
  loadAiConfig: async () => ({ provider: "openai", model: "gpt-4o" }),
}));
vi.mock("./unit-builder", () => ({
  planUnit: mocks.plan,
  authorDrafts: mocks.author,
  reviewDrafts: mocks.review,
}));

import { processNextUnitRun } from "./worker";

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("resumes review from stored drafts and fences finalization with the claim token", async () => {
  const drafts = {
    assignments: [{ title: "Practice", instructions: "Explain gravity", points: 1, questions: ["Why?"] }],
    material: { title: "Gravity", body: "Gravity pulls." },
  };
  mocks.run.findFirst.mockResolvedValueOnce({
    id: "run",
    classId: "class",
    userId: "teacher",
    input: { topic: "Gravity", assignmentCount: 1 },
    outline: { title: "Gravity", objectives: ["Explain gravity"], lessons: [{ title: "Gravity", summary: "An overview" }] },
    drafts,
    review: null,
    reviewCompleted: false,
  }).mockResolvedValueOnce({ updatedAt: new Date() });
  mocks.run.updateMany.mockResolvedValue({ count: 1 });
  mocks.review.mockRejectedValue(new Error("advisory provider error"));
  mocks.memory.mockResolvedValue({});

  expect(await processNextUnitRun()).toBe(true);
  expect(mocks.plan).not.toHaveBeenCalled();
  expect(mocks.author).not.toHaveBeenCalled();
  expect(mocks.review).toHaveBeenCalledWith(
    expect.objectContaining({ generation: expect.objectContaining({ maxRetries: 0 }) }),
    expect.anything(),
    expect.anything(),
    drafts,
  );
  const claim = mocks.run.updateMany.mock.calls[1][0];
  expect(claim.where).toEqual({ id: "run", status: "PENDING" });
  expect(mocks.run.updateMany).toHaveBeenCalledWith({
    where: expect.objectContaining({ leaseToken: claim.data.leaseToken }),
    data: expect.objectContaining({ reviewCompleted: true }),
  });
  expect(mocks.run.updateMany).toHaveBeenLastCalledWith({
    where: expect.objectContaining({ leaseToken: claim.data.leaseToken }),
    data: expect.objectContaining({ status: "REVIEW", leaseToken: null }),
  });
  expect(mocks.revision).toHaveBeenCalledExactlyOnceWith({
    data: { runId: "run", editorId: "teacher", version: expect.any(Date), drafts },
  });
});

const outline = { title: "Gravity", objectives: ["Explain gravity"], lessons: [{ title: "Gravity", summary: "An overview" }] };
const queued = {
  id: "run", classId: "class", userId: "teacher",
  input: { topic: "Gravity", assignmentCount: 1 },
  outline: null, drafts: null, review: null, reviewCompleted: false,
};

it("does not claim a run when a provider call could outlive the deadline", async () => {
  expect(await processNextUnitRun({ deadline: Date.now() + 130_000 })).toBe(false);
  expect(mocks.run.findFirst).not.toHaveBeenCalled();
  expect(mocks.run.updateMany).not.toHaveBeenCalled();
});

it("returns a run to the queue at its checkpoint instead of starting a call it cannot finish", async () => {
  vi.useFakeTimers();
  mocks.run.findFirst.mockResolvedValueOnce(queued);
  mocks.run.updateMany.mockResolvedValue({ count: 1 });
  mocks.plan.mockImplementation(async () => {
    vi.advanceTimersByTime(100_000);
    return outline;
  });

  expect(await processNextUnitRun({ deadline: Date.now() + 200_000 })).toBe(true);
  expect(mocks.plan).toHaveBeenCalledOnce();
  expect(mocks.author).not.toHaveBeenCalled();
  expect(mocks.revision).not.toHaveBeenCalled();
  const { leaseToken } = mocks.run.updateMany.mock.calls[1][0].data;
  expect(mocks.run.updateMany).toHaveBeenCalledWith({
    where: expect.objectContaining({ leaseToken }),
    data: expect.objectContaining({ outline }),
  });
  expect(mocks.run.updateMany).toHaveBeenLastCalledWith({
    where: expect.objectContaining({ id: "run", leaseToken }),
    data: { status: "PENDING", leaseToken: null, leaseExpiresAt: null },
  });
});

it("fails a timed-out provider call and leaves the retry to the teacher", async () => {
  mocks.run.findFirst.mockResolvedValueOnce(queued);
  mocks.run.updateMany.mockResolvedValue({ count: 1 });
  mocks.plan.mockRejectedValue(new DOMException("timed out", "TimeoutError"));

  expect(await processNextUnitRun({ deadline: Date.now() + 300_000 })).toBe(true);
  expect(mocks.plan).toHaveBeenCalledOnce();
  expect(mocks.run.updateMany.mock.lastCall?.[0].data.status).toBe("FAILED");
});
