import { ClassRole, PostStatus } from "@prisma/client";
import { expect, it } from "vitest";
import { canSubmitClasswork, releasedClassworkStatuses } from "./classwork-access";

it("limits draft visibility to classroom staff", () => {
  for (const role of [ClassRole.OWNER, ClassRole.TEACHER]) {
    expect(releasedClassworkStatuses(role)).toContain(PostStatus.DRAFT);
  }
  expect(releasedClassworkStatuses(ClassRole.STUDENT)).toEqual([PostStatus.PUBLISHED]);
  expect(releasedClassworkStatuses(ClassRole.GUARDIAN)).toEqual([]);
});

it("only permits students to submit or unsubmit published work", () => {
  for (const role of Object.values(ClassRole)) {
    for (const status of Object.values(PostStatus)) {
      expect(canSubmitClasswork(role, status)).toBe(
        role === ClassRole.STUDENT && status === PostStatus.PUBLISHED
      );
    }
  }
});
