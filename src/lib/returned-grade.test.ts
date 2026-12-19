import { describe, expect, it } from "vitest";
import { readReturnedGrade } from "./returned-grade";

const returnedAt = new Date("2026-12-16T12:00:00Z");
const snapshot = { points: 8, maxPoints: 10, feedback: "Good work" };

describe("student grade projection", () => {
  it("uses the first returned snapshot and strips internal fields", () => {
    const grade = {
      returnedAt,
      returnedSnapshot: { ...snapshot, privateComment: "Internal note" },
      points: 9,
      feedback: "Unreturned edit",
    };
    expect(readReturnedGrade(grade)).toEqual(snapshot);
  });

  it("fails closed for unreturned grades and missing or malformed snapshots", () => {
    expect(readReturnedGrade({ returnedAt: null, returnedSnapshot: snapshot })).toBeNull();
    expect(readReturnedGrade({ returnedAt, returnedSnapshot: null })).toBeNull();
    expect(readReturnedGrade({ returnedAt, returnedSnapshot: { points: 8 } })).toBeNull();
  });
});
