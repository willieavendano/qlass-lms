import { afterEach, describe, expect, it, vi } from "vitest";
import { nextUnitStep, interruptedRuns } from "./worker-state";
import { validateWorkerProvider } from "./worker-policy";

const state = { outline: null, drafts: null, review: null, reviewCompleted: false };

describe("unit worker checkpoints", () => {
  it("resumes at the first unfinished step regardless of the stored status", () => {
    expect(nextUnitStep(state)).toBe("PLANNING");
    expect(nextUnitStep({ ...state, outline: {} })).toBe("AUTHORING");
    expect(nextUnitStep({ ...state, outline: {}, drafts: {} })).toBe("REVIEWING");
    expect(nextUnitStep({ ...state, outline: {}, drafts: {}, reviewCompleted: true })).toBe("REVIEW");
    expect(nextUnitStep({ ...state, outline: {}, drafts: {}, review: {} })).toBe("REVIEW");
  });

  it("only selects active runs with an expired or absent lease for interruption", () => {
    const now = new Date();
    expect(interruptedRuns(now)).toEqual({
      status: { in: ["PLANNING", "AUTHORING", "REVIEWING"] },
      OR: [{ leaseExpiresAt: { lte: now } }, { leaseExpiresAt: null }],
    });
  });
});

describe("unit worker provider policy", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("requires an exact administrator-approved compatible endpoint", () => {
    vi.stubEnv("UNIT_WORKER_ALLOWED_BASE_URLS", "http://localhost:11434/v1");
    const cfg = { provider: "openai-compatible", model: "local", apiKey: null } as const;
    expect(validateWorkerProvider({ ...cfg, baseUrl: "http://localhost:11434/v1" })).toBeNull();
    expect(validateWorkerProvider({ ...cfg, baseUrl: "http://localhost:11434/v1/admin" })).toBeTruthy();
    expect(validateWorkerProvider({ ...cfg, baseUrl: "http://localhost.evil.test:11434/v1" })).toBeTruthy();
    expect(validateWorkerProvider({ ...cfg, baseUrl: "http://user@localhost:11434/v1" })).toBeTruthy();
  });
});
