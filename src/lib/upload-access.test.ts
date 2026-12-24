import { ClassRole, PostStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  attachmentClassId,
  canDownloadAttachment,
  canUploadToAttachment,
  isSafeStorageKey,
  resolveSafeLocalUploadPath,
  safeContentDisposition,
  sanitizeUploadFileName,
  type AttachmentAccessRecord,
} from "./upload-access";

const VALID_UUID = "123e4567-e89b-12d3-a456-426614174000";
const VALID_KEY = `uploads/${VALID_UUID}/lab-report.pdf`;

describe("filename and storage key validation", () => {
  it("sanitizes path traversal and hidden filenames", () => {
    expect(sanitizeUploadFileName("../../../.env")).toBe("env");
    expect(sanitizeUploadFileName("..\\..\\secret.txt")).toBe("secret.txt");
    expect(sanitizeUploadFileName("notes/final report.pdf")).toBe(
      "final report.pdf"
    );
    expect(sanitizeUploadFileName("...")).toBeNull();
    expect(sanitizeUploadFileName("   ")).toBeNull();
    expect(sanitizeUploadFileName("a\x00b.txt")).toBe("ab.txt");
  });

  it("accepts valid UUID upload keys and rejects traversal/malformed keys", () => {
    expect(isSafeStorageKey(VALID_KEY)).toBe(true);
    expect(isSafeStorageKey(`uploads/${VALID_UUID}/sub/file.pdf`)).toBe(true);

    expect(isSafeStorageKey("")).toBe(false);
    expect(isSafeStorageKey("../.env")).toBe(false);
    expect(isSafeStorageKey(`uploads/${VALID_UUID}/../../.env`)).toBe(false);
    expect(isSafeStorageKey(`uploads/${VALID_UUID}/..`)).toBe(false);
    expect(isSafeStorageKey(`uploads/${VALID_UUID}/a\\b.txt`)).toBe(false);
    expect(isSafeStorageKey(`uploads/not-a-uuid/file.txt`)).toBe(false);
    expect(isSafeStorageKey(`/uploads/${VALID_UUID}/file.txt`)).toBe(false);
    expect(isSafeStorageKey(`other/${VALID_UUID}/file.txt`)).toBe(false);
    expect(isSafeStorageKey(`uploads/${VALID_UUID}/a\0b.txt`)).toBe(false);
  });

  it("ensures resolved local upload path stays strictly inside uploadDir", () => {
    const resolved = resolveSafeLocalUploadPath("/tmp/qlass-uploads", VALID_KEY);
    expect(resolved).toBe(`/tmp/qlass-uploads/${VALID_KEY}`);
    expect(
      resolveSafeLocalUploadPath("/tmp/qlass-uploads", "../../etc/passwd")
    ).toBeNull();
    expect(
      resolveSafeLocalUploadPath(
        "/tmp/qlass-uploads",
        `uploads/${VALID_UUID}/../../../etc/passwd`
      )
    ).toBeNull();
  });

  it("builds safe Content-Disposition headers", () => {
    expect(safeContentDisposition('evil"\r\nX-Injected: 1.pdf')).toBe(
      'attachment; filename="evil_X-Injected: 1.pdf"'
    );
  });

  it("offers browsers the original accented name", () => {
    expect(safeContentDisposition("Résumé (1).pdf")).toBe(
      "attachment; filename=\"R_sum_ (1).pdf\"; filename*=UTF-8''R%C3%A9sum%C3%A9%20%281%29.pdf"
    );
  });

  it("never cuts an emoji in half", () => {
    const name = sanitizeUploadFileName("a".repeat(199) + "🎉🎉.txt")!;
    expect(name).toBe("a".repeat(199) + "🎉");
    expect(() => encodeURIComponent(name)).not.toThrow();
  });
});

describe("canUploadToAttachment", () => {
  it("allows only the original uploader before attachment to a post or submission", () => {
    const pending = { uploaderId: "u1", postId: null, submissionId: null };
    expect(canUploadToAttachment(pending, "u1")).toBe(true);
    expect(canUploadToAttachment(pending, "u2")).toBe(false);
    expect(
      canUploadToAttachment({ ...pending, postId: "p1" }, "u1")
    ).toBe(false);
    expect(
      canUploadToAttachment({ ...pending, submissionId: "s1" }, "u1")
    ).toBe(false);
  });
});

describe("canDownloadAttachment", () => {
  it("enforces post attachment visibility across roles and statuses", () => {
    const makePostAttachment = (
      status: PostStatus
    ): AttachmentAccessRecord => ({
      uploaderId: "teacher-1",
      postId: "post-1",
      submissionId: null,
      post: { classId: "class-1", status },
      submission: null,
    });

    const draft = makePostAttachment(PostStatus.DRAFT);
    const published = makePostAttachment(PostStatus.PUBLISHED);
    const archived = makePostAttachment(PostStatus.ARCHIVED);

    expect(attachmentClassId(draft)).toBe("class-1");

    // Teachers in the class can download regardless of status.
    for (const role of [ClassRole.OWNER, ClassRole.TEACHER]) {
      expect(canDownloadAttachment(draft, "u", role)).toBe(true);
      expect(canDownloadAttachment(published, "u", role)).toBe(true);
      expect(canDownloadAttachment(archived, "u", role)).toBe(true);
    }

    // Students can only download attachments on PUBLISHED posts.
    expect(canDownloadAttachment(draft, "stu-1", ClassRole.STUDENT)).toBe(false);
    expect(canDownloadAttachment(published, "stu-1", ClassRole.STUDENT)).toBe(
      true
    );
    expect(canDownloadAttachment(archived, "stu-1", ClassRole.STUDENT)).toBe(
      false
    );

    // Guardians and non-members cannot download post attachments.
    for (const att of [draft, published, archived]) {
      expect(canDownloadAttachment(att, "g1", ClassRole.GUARDIAN)).toBe(false);
      expect(canDownloadAttachment(att, "outsider", null)).toBe(false);
    }
  });

  it("enforces submission attachment privacy across classmates, teachers, guardians, and withdrawn students", () => {
    const makeSubmissionAttachment = (
      postStatus: PostStatus
    ): AttachmentAccessRecord => ({
      uploaderId: "stu-1",
      postId: null,
      submissionId: "sub-1",
      post: null,
      submission: {
        studentId: "stu-1",
        assignment: { post: { classId: "class-1", status: postStatus } },
      },
    });

    const onPublished = makeSubmissionAttachment(PostStatus.PUBLISHED);
    const onDraft = makeSubmissionAttachment(PostStatus.DRAFT);

    expect(attachmentClassId(onPublished)).toBe("class-1");

    // Teachers can grade any submission attachment in their class.
    expect(canDownloadAttachment(onPublished, "t1", ClassRole.OWNER)).toBe(true);
    expect(canDownloadAttachment(onPublished, "t2", ClassRole.TEACHER)).toBe(
      true
    );
    expect(canDownloadAttachment(onDraft, "t1", ClassRole.TEACHER)).toBe(true);

    // Owning enrolled student can download on a PUBLISHED assignment only.
    expect(canDownloadAttachment(onPublished, "stu-1", ClassRole.STUDENT)).toBe(
      true
    );
    expect(canDownloadAttachment(onDraft, "stu-1", ClassRole.STUDENT)).toBe(
      false
    );

    // Another student in the same class MUST be denied.
    expect(canDownloadAttachment(onPublished, "stu-2", ClassRole.STUDENT)).toBe(
      false
    );

    // Guardians and withdrawn/non-member users (even original uploader!) MUST be denied.
    expect(canDownloadAttachment(onPublished, "g1", ClassRole.GUARDIAN)).toBe(
      false
    );
    expect(canDownloadAttachment(onPublished, "stu-1", null)).toBe(false);
    expect(canDownloadAttachment(onPublished, "outsider", null)).toBe(false);
  });

  it("restricts unattached pending uploads to the uploader and fails closed on dangling links", () => {
    const unattached: AttachmentAccessRecord = {
      uploaderId: "u1",
      postId: null,
      submissionId: null,
      post: null,
      submission: null,
    };
    expect(attachmentClassId(unattached)).toBeNull();
    expect(canDownloadAttachment(unattached, "u1", null)).toBe(true);
    expect(canDownloadAttachment(unattached, "u2", null)).toBe(false);

    // Dangling FK without hydrated relation fails closed even for uploader.
    const dangling: AttachmentAccessRecord = {
      uploaderId: "u1",
      postId: "missing-post",
      submissionId: null,
      post: null,
      submission: null,
    };
    expect(canDownloadAttachment(dangling, "u1", null)).toBe(false);
  });
});
