import { describe, expect, it } from "vitest";
import { SAMPLE_CURRICULUM, placementRequestSchema } from "@/lib/curriculum";
import { blankSection, toTargets, type TargetOption } from "./section-settings";

const options: TargetOption[] = [
  { id: "c1", name: "Physics", section: "P1", current: true },
  { id: "c2", name: "Physics", section: "P2", current: false },
];

describe("toTargets", () => {
  it("sends only selected sections and only what the teacher set", () => {
    const targets = toTargets(options, { c1: blankSection(true), c2: blankSection() }, SAMPLE_CURRICULUM);
    expect(targets).toEqual([{ classId: "c1" }]);
  });

  it("builds overrides the server schema accepts and drops ones for another file", () => {
    const c1 = {
      ...blankSection(true),
      startDate: "2027-01-04",
      dueTime: "08:00",
      units: {
        acceleration: { skip: false, startDate: "2027-02-01", due: { a1: null } },
        "position-and-velocity": { skip: true, startDate: "", due: { "number-line": "2027-02-01T09:00", gone: "2027-02-01T09:00" } },
        "unit-from-an-earlier-file": { skip: true, startDate: "", due: {} },
      },
    };
    const targets = toTargets(options, { c1 }, SAMPLE_CURRICULUM);
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ classId: "c1", startDate: "2027-01-04", dueTime: "08:00" });
    expect(Object.keys(targets[0].units!).sort()).toEqual(["acceleration", "position-and-velocity"]);
    expect(targets[0].units!.acceleration).toEqual({ startDate: "2027-02-01", due: { a1: null } });
    expect(targets[0].units!["position-and-velocity"].skip).toBe(true);
    expect(Object.keys(targets[0].units!["position-and-velocity"].due!)).toEqual(["number-line"]);
    expect(
      placementRequestSchema.safeParse({ document: SAMPLE_CURRICULUM, timeZone: "UTC", targets }).success
    ).toBe(true);
  });
});
