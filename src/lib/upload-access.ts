import path from "node:path";
import { ClassRole, PostStatus } from "@prisma/client";
import { isTeacherRole } from "@/lib/permissions";

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const UUID_SEGMENT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Shorten text without cutting an emoji in half. PostgreSQL cannot store half
 * a surrogate pair, so `slice` would make the whole row unsaveable.
 */
export function truncateText(text: string, max: number): string {
  return text.length <= max ? text : Array.from(text).slice(0, max).join("");
}

/**
 * Sanitize a user-supplied upload filename so it cannot introduce path
 * traversal, directory separators, hidden dot-files, or control characters.
 * Returns `null` if nothing safe remains.
 */
export function sanitizeUploadFileName(raw: string): string | null {
  if (!raw || typeof raw !== "string") return null;
  // Take only the last path segment across POSIX and Windows separators.
  const segments = raw.split(/[\\/]/).filter(Boolean);
  const base = segments[segments.length - 1] ?? "";
  const cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/\.\.+/g, ".")
    .replace(/^\.+/, "")
    .trim();
  const short = truncateText(cleaned, 200);
  if (!short || short === "." || short === "..") return null;
  return short;
}

/**
 * Validate a local storage key against path traversal and unexpected prefixes.
 * Accepts keys produced by `createUploadUrl` and `importDriveAttachment`:
 * `uploads/<uuid>/<filename...>`.
 */
export function isSafeStorageKey(key: string): boolean {
  if (!key || key.length > 512) return false;
  if (key.includes("\0") || key.includes("\\")) return false;
  if (key.startsWith("/") || !key.startsWith("uploads/")) return false;

  const parts = key.split("/");
  if (parts.length < 3) return false;
  if (parts[0] !== "uploads") return false;
  if (!UUID_SEGMENT_RE.test(parts[1])) return false;

  for (let i = 2; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg || seg === "." || seg === "..") return false;
    if (/[\x00-\x1f\x7f]/.test(seg)) return false;
  }
  return true;
}

/**
 * Resolve a storage key inside `uploadDir`, returning `null` if the key is
 * invalid or escapes `uploadDir`.
 */
export function resolveSafeLocalUploadPath(
  uploadDir: string,
  storageKey: string
): string | null {
  if (!isSafeStorageKey(storageKey)) return null;
  const base = path.resolve(uploadDir);
  const target = path.resolve(base, storageKey);
  if (target === base || !target.startsWith(base + path.sep)) return null;
  return target;
}

export type AttachmentAccessRecord = {
  uploaderId: string;
  postId: string | null;
  submissionId: string | null;
  post: {
    classId: string;
    status: PostStatus;
  } | null;
  submission: {
    studentId: string;
    assignment: {
      post: {
        classId: string;
        status: PostStatus;
      };
    };
  } | null;
};

/**
 * Only the original uploader may write bytes to a pending (unattached) record.
 * Once attached to a post or submission, the object is immutable.
 */
export function canUploadToAttachment(
  attachment: Pick<
    AttachmentAccessRecord,
    "uploaderId" | "postId" | "submissionId"
  >,
  userId: string
): boolean {
  return (
    attachment.uploaderId === userId &&
    attachment.postId === null &&
    attachment.submissionId === null
  );
}

/**
 * Determine which class governs access to an attachment, or `null` if the
 * attachment is still unattached.
 */
export function attachmentClassId(
  attachment: Pick<AttachmentAccessRecord, "post" | "submission">
): string | null {
  if (attachment.submission) {
    return attachment.submission.assignment.post.classId;
  }
  if (attachment.post) {
    return attachment.post.classId;
  }
  return null;
}

/**
 * Authorize an attachment download for `userId` given their `membershipRole`
 * in `attachmentClassId(attachment)` (or `null` when not a class member /
 * unattached).
 *
 * - Submission attachments: class teachers (`OWNER`/`TEACHER`), or the owning
 *   enrolled `STUDENT` while the assignment post is `PUBLISHED`. Never other
 *   students, guardians, or non-members (including withdrawn students).
 * - Post attachments: class teachers (`OWNER`/`TEACHER`) for any status;
 *   enrolled `STUDENT` only when the post is `PUBLISHED`. Never guardians or
 *   non-members.
 * - Unattached pending uploads: only the `uploaderId`.
 */
export function canDownloadAttachment(
  attachment: AttachmentAccessRecord,
  userId: string,
  membershipRole: ClassRole | null
): boolean {
  if (attachment.submission) {
    if (!membershipRole) return false;
    if (isTeacherRole(membershipRole)) return true;
    return (
      membershipRole === ClassRole.STUDENT &&
      attachment.submission.studentId === userId &&
      attachment.submission.assignment.post.status === PostStatus.PUBLISHED
    );
  }

  if (attachment.post) {
    if (!membershipRole) return false;
    if (isTeacherRole(membershipRole)) return true;
    return (
      membershipRole === ClassRole.STUDENT &&
      attachment.post.status === PostStatus.PUBLISHED
    );
  }

  // Fails closed if DB has a dangling postId/submissionId without relation.
  if (attachment.postId !== null || attachment.submissionId !== null) {
    return false;
  }

  return attachment.uploaderId === userId;
}

export function safeContentDisposition(fileName: string): string {
  const name = sanitizeUploadFileName(fileName) ?? "download";
  const safe = name
    .replace(/["\\;\r\n]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_");
  const plain = `attachment; filename="${safe || "download"}"`;
  if (!/[^\x20-\x7e]/.test(name)) return plain;
  // RFC 5987, so browsers save accented and non-Latin names as they were.
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return `${plain}; filename*=UTF-8''${encoded}`;
}
