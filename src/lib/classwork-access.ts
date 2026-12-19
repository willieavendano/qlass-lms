import { ClassRole, PostStatus } from "@prisma/client";
import { isTeacherRole } from "@/lib/permissions";

export function releasedClassworkStatuses(role: ClassRole): PostStatus[] {
  if (isTeacherRole(role)) return [PostStatus.PUBLISHED, PostStatus.DRAFT];
  return role === ClassRole.STUDENT ? [PostStatus.PUBLISHED] : [];
}

export function canSubmitClasswork(role: ClassRole, status: PostStatus) {
  return role === ClassRole.STUDENT && status === PostStatus.PUBLISHED;
}
