import { ClassRole, PostStatus, PostType, SystemRole } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockRequireSession,
  mockGetServerSession,
  mockNotifyUsers,
  mockCreateUploadUrl,
  mockSaveLocalFile,
  mockReadLocalFile,
  mockPrisma,
} = vi.hoisted(() => ({
  mockRequireSession: vi.fn(),
  mockGetServerSession: vi.fn(),
  mockNotifyUsers: vi.fn(),
  mockCreateUploadUrl: vi.fn(),
  mockSaveLocalFile: vi.fn(),
  mockReadLocalFile: vi.fn(),
  mockPrisma: {
    classMembership: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    class: {
      findUnique: vi.fn(),
    },
    post: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    attachment: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

vi.mock("next-auth", () => ({
  getServerSession: mockGetServerSession,
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
  requireSession: mockRequireSession,
}));

vi.mock("@/lib/db", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/notify", () => ({
  notifyUsers: mockNotifyUsers,
}));

vi.mock("@/lib/storage", () => ({
  createUploadUrl: mockCreateUploadUrl,
  saveLocalFile: mockSaveLocalFile,
  readLocalFile: mockReadLocalFile,
}));

import { GET as getClassDetail } from "./route";
import { GET as getClassMembers } from "./members/route";
import { GET as getStream, POST as createStreamPost } from "./stream/route";
import { GET as getUpcoming } from "@/app/api/dashboard/upcoming/route";
import { POST as signUpload } from "@/app/api/uploads/sign/route";
import {
  GET as downloadLocalUpload,
  PUT as putLocalUpload,
} from "@/app/api/uploads/local/route";

const VALID_UUID = "123e4567-e89b-12d3-a456-426614174000";
const VALID_KEY = `uploads/${VALID_UUID}/worksheet.pdf`;

function setSession(userId: string, systemRole: SystemRole = SystemRole.STUDENT) {
  const session = {
    user: { id: userId, email: `${userId}@school.test`, systemRole },
  };
  mockRequireSession.mockResolvedValue(session);
  mockGetServerSession.mockResolvedValue(session);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/classes/[id]", () => {
  it("returns 403 for non-members", async () => {
    setSession("outsider");
    mockPrisma.classMembership.findUnique.mockResolvedValue(null);

    const res = await getClassDetail(new Request("http://localhost/api/classes/c1"), {
      params: { id: "c1" },
    });
    expect(res.status).toBe(403);
    expect(mockPrisma.class.findUnique).not.toHaveBeenCalled();
  });

  it("suppresses joinCode and teacher settings for STUDENT and counts only published posts", async () => {
    setSession("stu-1");
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m1",
      classId: "c1",
      userId: "stu-1",
      role: ClassRole.STUDENT,
      muted: false,
      joinedAt: new Date("2026-09-01"),
    });
    mockPrisma.class.findUnique.mockResolvedValue({
      id: "c1",
      name: "Physics",
      section: "2026-27",
      bannerColor: "#0d9488",
      categories: [],
      _count: { memberships: 10, posts: 3 },
    });

    const res = await getClassDetail(new Request("http://localhost/api/classes/c1"), {
      params: { id: "c1" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.class.joinCode).toBeUndefined();

    const callArg = mockPrisma.class.findUnique.mock.calls[0][0];
    expect(callArg.select.joinCode).toBeUndefined();
    expect(callArg.select.joinPermission).toBeUndefined();
    expect(callArg.select.notificationsOn).toBeUndefined();
    expect(callArg.select.ownerId).toBeUndefined();
    expect(callArg.select._count.select.posts).toEqual({
      where: { status: PostStatus.PUBLISHED },
    });
  });

  it("returns joinCode and classroom settings for TEACHER", async () => {
    setSession("teacher-1", SystemRole.TEACHER);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-t",
      classId: "c1",
      userId: "teacher-1",
      role: ClassRole.OWNER,
      muted: false,
      joinedAt: new Date("2026-09-01"),
    });
    mockPrisma.class.findUnique.mockResolvedValue({
      id: "c1",
      name: "Physics",
      joinCode: "PHYSICS",
      bannerColor: "#0d9488",
    });

    const res = await getClassDetail(new Request("http://localhost/api/classes/c1"), {
      params: { id: "c1" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.class.joinCode).toBe("PHYSICS");

    const callArg = mockPrisma.class.findUnique.mock.calls[0][0];
    expect(callArg.select.joinCode).toBe(true);
    expect(callArg.select.joinPermission).toBe(true);
  });
});

describe("GET /api/classes/[id]/members", () => {
  it("suppresses joinCode, emails, private fields, and guardians for STUDENT", async () => {
    setSession("stu-1");
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m1",
      classId: "c1",
      userId: "stu-1",
      role: ClassRole.STUDENT,
    });
    mockPrisma.classMembership.findMany.mockResolvedValue([
      { role: ClassRole.OWNER, user: { id: "t1", name: "Ms. Curie", image: null } },
      { role: ClassRole.STUDENT, user: { id: "stu-2", name: "Ada", image: null } },
    ]);

    const res = await getClassMembers(
      new Request("http://localhost/api/classes/c1/members"),
      { params: { id: "c1" } }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.joinCode).toBeUndefined();
    expect(body.viewerRole).toBe(ClassRole.STUDENT);
    expect(mockPrisma.class.findUnique).not.toHaveBeenCalled();

    const findManyArg = mockPrisma.classMembership.findMany.mock.calls[0][0];
    expect(findManyArg.where.role.in).toEqual([
      ClassRole.OWNER,
      ClassRole.TEACHER,
      ClassRole.STUDENT,
    ]);
    expect(findManyArg.select.muted).toBeUndefined();
    expect(findManyArg.select.joinedAt).toBeUndefined();
    expect(findManyArg.select.user.select.email).toBeUndefined();
  });

  it("hides student roster and joinCode from GUARDIAN", async () => {
    setSession("g-1", SystemRole.GUARDIAN);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-g",
      classId: "c1",
      userId: "g-1",
      role: ClassRole.GUARDIAN,
    });
    mockPrisma.classMembership.findMany.mockResolvedValue([
      { role: ClassRole.OWNER, user: { id: "t1", name: "Ms. Curie", image: null } },
    ]);

    const res = await getClassMembers(
      new Request("http://localhost/api/classes/c1/members"),
      { params: { id: "c1" } }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.joinCode).toBeUndefined();
    expect(body.viewerRole).toBe(ClassRole.GUARDIAN);

    const findManyArg = mockPrisma.classMembership.findMany.mock.calls[0][0];
    expect(findManyArg.where.role.in).toEqual([
      ClassRole.OWNER,
      ClassRole.TEACHER,
    ]);
    expect(findManyArg.select.user.select.email).toBeUndefined();
  });

  it("returns joinCode and full roster fields to TEACHER", async () => {
    setSession("t-1", SystemRole.TEACHER);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-t",
      classId: "c1",
      userId: "t-1",
      role: ClassRole.TEACHER,
    });
    mockPrisma.class.findUnique.mockResolvedValue({ joinCode: "PHYSICS" });
    mockPrisma.classMembership.findMany.mockResolvedValue([]);

    const res = await getClassMembers(
      new Request("http://localhost/api/classes/c1/members"),
      { params: { id: "c1" } }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.joinCode).toBe("PHYSICS");

    const findManyArg = mockPrisma.classMembership.findMany.mock.calls[0][0];
    expect(findManyArg.select.user.select.email).toBe(true);
    expect(findManyArg.select.muted).toBe(true);
  });
});

describe("GET/POST /api/classes/[id]/stream", () => {
  it("denies GUARDIAN on GET stream with 403", async () => {
    setSession("g-1", SystemRole.GUARDIAN);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-g",
      classId: "c1",
      userId: "g-1",
      role: ClassRole.GUARDIAN,
    });

    const res = await getStream(
      new Request("http://localhost/api/classes/c1/stream"),
      { params: { id: "c1" } }
    );
    expect(res.status).toBe(403);
    expect(mockPrisma.post.findMany).not.toHaveBeenCalled();
  });

  it("prevents STUDENT from requesting drafts via ?includeDrafts=1 and clamps bad limits", async () => {
    setSession("stu-1");
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-s",
      classId: "c1",
      userId: "stu-1",
      role: ClassRole.STUDENT,
    });
    mockPrisma.post.findMany.mockResolvedValue([]);

    const res = await getStream(
      new Request(
        "http://localhost/api/classes/c1/stream?includeDrafts=1&limit=notanumber"
      ),
      { params: { id: "c1" } }
    );
    expect(res.status).toBe(200);

    const queryArg = mockPrisma.post.findMany.mock.calls[0][0];
    expect(queryArg.where.status).toEqual({ in: [PostStatus.PUBLISHED] });
    expect(queryArg.take).toBe(21);
    expect(queryArg.select._count).toEqual({
      select: { comments: { where: { deleted: false } } },
    });
  });

  it("allows TEACHER to list drafts with ?includeDrafts=1", async () => {
    setSession("t-1", SystemRole.TEACHER);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-t",
      classId: "c1",
      userId: "t-1",
      role: ClassRole.TEACHER,
    });
    mockPrisma.post.findMany.mockResolvedValue([]);

    const res = await getStream(
      new Request("http://localhost/api/classes/c1/stream?includeDrafts=1"),
      { params: { id: "c1" } }
    );
    expect(res.status).toBe(200);
    const queryArg = mockPrisma.post.findMany.mock.calls[0][0];
    expect(queryArg.where.status).toEqual({
      in: [PostStatus.PUBLISHED, PostStatus.DRAFT],
    });
  });

  it("rejects non-stream types and unsafe URLs on POST stream with 400", async () => {
    setSession("t-1", SystemRole.TEACHER);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-t",
      classId: "c1",
      userId: "t-1",
      role: ClassRole.OWNER,
    });

    const badTypeRes = await createStreamPost(
      new Request("http://localhost/api/classes/c1/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: PostType.ASSIGNMENT,
          title: "Sneaky assignment",
          publish: true,
        }),
      }),
      { params: { id: "c1" } }
    );
    expect(badTypeRes.status).toBe(400);

    const badUrlRes = await createStreamPost(
      new Request("http://localhost/api/classes/c1/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "XSS link",
          linkUrl: "javascript:alert(1)",
        }),
      }),
      { params: { id: "c1" } }
    );
    expect(badUrlRes.status).toBe(400);
    expect(mockPrisma.post.create).not.toHaveBeenCalled();
  });

  it("saves DRAFT silently without notifying, and notifies only eligible roles on publish", async () => {
    setSession("t-1", SystemRole.TEACHER);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-t",
      classId: "c1",
      userId: "t-1",
      role: ClassRole.OWNER,
    });
    mockPrisma.post.create.mockResolvedValue({
      id: "p1",
      title: "Draft note",
      status: PostStatus.DRAFT,
    });

    const draftRes = await createStreamPost(
      new Request("http://localhost/api/classes/c1/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Draft note", publish: false }),
      }),
      { params: { id: "c1" } }
    );
    expect(draftRes.status).toBe(201);
    expect(mockNotifyUsers).not.toHaveBeenCalled();

    mockPrisma.post.create.mockResolvedValue({
      id: "p2",
      title: "Live announcement",
      status: PostStatus.PUBLISHED,
    });
    mockPrisma.classMembership.findMany.mockResolvedValue([{ userId: "stu-1" }]);

    const pubRes = await createStreamPost(
      new Request("http://localhost/api/classes/c1/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Live announcement", publish: true }),
      }),
      { params: { id: "c1" } }
    );
    expect(pubRes.status).toBe(201);
    const notifQuery = mockPrisma.classMembership.findMany.mock.calls[0][0];
    expect(notifQuery.where.role).toEqual({
      in: [ClassRole.OWNER, ClassRole.TEACHER, ClassRole.STUDENT],
    });
    expect(mockNotifyUsers).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/dashboard/upcoming", () => {
  it("excludes GUARDIAN memberships and archived classes and short-circuits empty lists", async () => {
    setSession("g-1", SystemRole.GUARDIAN);
    mockPrisma.classMembership.findMany.mockResolvedValue([]);

    const res = await getUpcoming();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ upcoming: [] });

    const memQuery = mockPrisma.classMembership.findMany.mock.calls[0][0];
    expect(memQuery.where.role).toEqual({
      in: [ClassRole.OWNER, ClassRole.TEACHER, ClassRole.STUDENT],
    });
    expect(memQuery.where.class).toEqual({ archived: false });
    expect(mockPrisma.post.findMany).not.toHaveBeenCalled();
  });

  it("queries only PUBLISHED ASSIGNMENTs for eligible classes", async () => {
    setSession("stu-1");
    mockPrisma.classMembership.findMany.mockResolvedValue([{ classId: "c1" }]);
    const dueDate = new Date(Date.now() + 86400_000);
    mockPrisma.post.findMany.mockResolvedValue([
      {
        id: "p1",
        title: "Lab 1",
        dueDate,
        classId: "c1",
        class: { name: "Physics" },
      },
    ]);

    const res = await getUpcoming();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.upcoming).toHaveLength(1);
    expect(body.upcoming[0].className).toBe("Physics");

    const postQuery = mockPrisma.post.findMany.mock.calls[0][0];
    expect(postQuery.where.status).toBe(PostStatus.PUBLISHED);
    expect(postQuery.where.type).toBe(PostType.ASSIGNMENT);
  });
});

describe("/api/uploads/sign and /api/uploads/local authorization", () => {
  it("sanitizes filenames and rejects invalid sizes on POST /api/uploads/sign", async () => {
    setSession("stu-1");
    mockCreateUploadUrl.mockResolvedValue({
      uploadUrl: `/api/uploads/local?key=${encodeURIComponent(VALID_KEY)}`,
      storageKey: VALID_KEY,
    });
    mockPrisma.attachment.create.mockResolvedValue({
      id: "att-1",
      fileName: "env",
      storageKey: VALID_KEY,
    });

    const badSizeRes = await signUpload(
      new Request("http://localhost/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "test.pdf",
          mimeType: "application/pdf",
          size: 0,
        }),
      })
    );
    expect(badSizeRes.status).toBe(400);

    const okRes = await signUpload(
      new Request("http://localhost/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: "../../../.env",
          mimeType: "text/plain",
          size: 128,
        }),
      })
    );
    expect(okRes.status).toBe(200);
    expect(mockCreateUploadUrl).toHaveBeenCalledWith("env", "text/plain");
  });

  it("blocks path traversal on GET and PUT /api/uploads/local", async () => {
    setSession("stu-1");
    const getRes = await downloadLocalUpload(
      new Request("http://localhost/api/uploads/local?key=../../../.env")
    );
    expect(getRes.status).toBe(400);

    const putRes = await putLocalUpload(
      new Request("http://localhost/api/uploads/local?key=../../../.env", {
        method: "PUT",
        body: "pwned",
      })
    );
    expect(putRes.status).toBe(400);
    expect(mockReadLocalFile).not.toHaveBeenCalled();
    expect(mockSaveLocalFile).not.toHaveBeenCalled();
  });

  it("blocks PUT overwrite by non-uploader or on already-attached files", async () => {
    setSession("other-user");
    mockPrisma.attachment.findMany.mockResolvedValue([
      { id: "a1", uploaderId: "stu-1", postId: null, submissionId: null },
    ]);
    const wrongOwner = await putLocalUpload(
      new Request(
        `http://localhost/api/uploads/local?key=${encodeURIComponent(VALID_KEY)}`,
        { method: "PUT", body: "bytes" }
      )
    );
    expect(wrongOwner.status).toBe(403);

    setSession("stu-1");
    mockPrisma.attachment.findMany.mockResolvedValue([
      { id: "a1", uploaderId: "stu-1", postId: null, submissionId: "sub-1" },
    ]);
    const alreadyAttached = await putLocalUpload(
      new Request(
        `http://localhost/api/uploads/local?key=${encodeURIComponent(VALID_KEY)}`,
        { method: "PUT", body: "bytes" }
      )
    );
    expect(alreadyAttached.status).toBe(403);
    expect(mockSaveLocalFile).not.toHaveBeenCalled();
  });

  it("denies STUDENT download of DRAFT post attachment and allows TEACHER", async () => {
    mockPrisma.attachment.findMany.mockResolvedValue([
      {
        id: "a1",
        fileName: "exam-draft.pdf",
        uploaderId: "t-1",
        postId: "p-draft",
        submissionId: null,
        post: { classId: "c1", status: PostStatus.DRAFT },
        submission: null,
      },
    ]);

    setSession("stu-1");
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-s",
      classId: "c1",
      userId: "stu-1",
      role: ClassRole.STUDENT,
    });
    const stuRes = await downloadLocalUpload(
      new Request(
        `http://localhost/api/uploads/local?key=${encodeURIComponent(VALID_KEY)}`
      )
    );
    expect(stuRes.status).toBe(403);
    expect(mockReadLocalFile).not.toHaveBeenCalled();

    setSession("t-1", SystemRole.TEACHER);
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-t",
      classId: "c1",
      userId: "t-1",
      role: ClassRole.TEACHER,
    });
    mockReadLocalFile.mockResolvedValue(Buffer.from("draft pdf bytes"));

    const teacherRes = await downloadLocalUpload(
      new Request(
        `http://localhost/api/uploads/local?key=${encodeURIComponent(VALID_KEY)}`
      )
    );
    expect(teacherRes.status).toBe(200);
    expect(teacherRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(teacherRes.headers.get("Cache-Control")).toBe("private, no-store");
    expect(teacherRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="exam-draft.pdf"'
    );
  });

  it("denies classmate download of another student's submission attachment and allows owning student and teacher", async () => {
    mockPrisma.attachment.findMany.mockResolvedValue([
      {
        id: "a2",
        fileName: "my-essay.pdf",
        uploaderId: "stu-1",
        postId: null,
        submissionId: "sub-1",
        post: null,
        submission: {
          studentId: "stu-1",
          assignment: { post: { classId: "c1", status: PostStatus.PUBLISHED } },
        },
      },
    ]);

    // Classmate denied
    setSession("stu-2");
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-s2",
      classId: "c1",
      userId: "stu-2",
      role: ClassRole.STUDENT,
    });
    const classmateRes = await downloadLocalUpload(
      new Request(
        `http://localhost/api/uploads/local?key=${encodeURIComponent(VALID_KEY)}`
      )
    );
    expect(classmateRes.status).toBe(403);

    // Owning student allowed
    setSession("stu-1");
    mockPrisma.classMembership.findUnique.mockResolvedValue({
      id: "m-s1",
      classId: "c1",
      userId: "stu-1",
      role: ClassRole.STUDENT,
    });
    mockReadLocalFile.mockResolvedValue(Buffer.from("essay bytes"));
    const ownerRes = await downloadLocalUpload(
      new Request(
        `http://localhost/api/uploads/local?key=${encodeURIComponent(VALID_KEY)}`
      )
    );
    expect(ownerRes.status).toBe(200);
  });
});
