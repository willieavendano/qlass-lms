import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { DEFAULT_OPTIONS } from "@/lib/classroom-import-types";
import {
  describeFailure,
  downloadDriveFile,
  fetchGoogleSnapshot,
  RECONNECT_REASON,
  SAVE_REASON,
} from "@/lib/classroom-source";
import { GoogleNotConnectedError } from "@/lib/google";
import { MAX_UPLOAD_BYTES } from "@/lib/upload-access";

const SECRET = "ya29.secret-token";

/** Shaped like a Google client error: the request, with its token, is attached. */
function googleError(status: number, reason?: string) {
  return Object.assign(new Error(`Request failed: Bearer ${SECRET}`), {
    code: status,
    config: { headers: { Authorization: `Bearer ${SECRET}` } },
    response: { status, data: { error: { errors: [{ reason }] } } },
  });
}

function fakeClassroom(overrides: Record<string, unknown> = {}) {
  const list = (key: string, items: unknown[]) => vi.fn(async (_params: unknown) => ({ data: { [key]: items } as any }));
  return {
    courses: {
      get: vi.fn(async () => ({ data: { name: "Physics", section: "P1" } })),
      teachers: {
        get: vi.fn(async () => ({ data: { userId: "g-self" } })),
        list: list("teachers", [{ userId: "g-self", profile: { emailAddress: "T@example.invalid" } }]),
      },
      students: {
        list: vi.fn(async ({ pageToken }: any) => ({
          data: pageToken
            ? { students: [{ userId: "g2", profile: { emailAddress: "B@example.invalid" } }] }
            : { students: [{ userId: "g1", profile: { emailAddress: "a@example.invalid" } }], nextPageToken: "2" },
        })),
      },
      topics: { list: list("topic", [{ topicId: "t1", name: "Motion" }]) },
      announcements: { list: list("announcements", [{ id: "a1", text: "Hello" }]) },
      courseWork: {
        list: list("courseWork", [
          {
            id: "w1",
            title: "Lab",
            dueDate: { year: 2027, month: 1, day: 5 },
            dueTime: { hours: 14 },
            materials: [
              { driveFile: { driveFile: { id: "f1", title: "Sheet" } } },
              { driveFile: { driveFile: { id: "f1", title: "Sheet" } } },
              { link: { url: "https://example.invalid/1" } },
              { link: { url: "https://example.invalid/2" } },
            ],
          },
          { id: "w2", title: "Gone", state: "DELETED" },
        ]),
        studentSubmissions: {
          list: list("studentSubmissions", [{ id: "s1", userId: "g1", state: "RETURNED", assignedGrade: 9 }]),
        },
      },
      ...overrides,
    },
  } as any;
}

describe("reading a Google course", () => {
  it("reads every page and flattens the course", async () => {
    const snapshot = await fetchGoogleSnapshot(fakeClassroom(), "c1", DEFAULT_OPTIONS);
    expect(snapshot.selfGoogleId).toBe("g-self");
    expect(snapshot.people.map((p) => p.email)).toEqual(["t@example.invalid", "a@example.invalid", "b@example.invalid"]);
    expect(snapshot.work).toHaveLength(1);
    expect(snapshot.work[0]).toMatchObject({
      // Google omits zero minutes; that is 14:00, not 14:59.
      dueDate: "2027-01-05T14:00:00.000Z",
      linkUrl: "https://example.invalid/1",
      extraLinks: 1,
      files: [{ id: "f1", name: "Sheet" }],
      submissions: [{ id: "s1", turnedIn: true, grade: 9 }],
    });
  });

  it("refuses a course the caller does not teach", async () => {
    const classroom = fakeClassroom();
    classroom.courses.teachers.get.mockRejectedValue(googleError(404));
    await expect(fetchGoogleSnapshot(classroom, "c1", DEFAULT_OPTIONS)).rejects.toThrow("courses you teach");
    expect(classroom.courses.get).not.toHaveBeenCalled();
  });

  it("keeps going when one assignment's submissions cannot be listed", async () => {
    const classroom = fakeClassroom();
    classroom.courses.courseWork.studentSubmissions.list.mockRejectedValue(googleError(500));
    const snapshot = await fetchGoogleSnapshot(classroom, "c1", DEFAULT_OPTIONS);
    expect(snapshot.work[0].submissionsError).toMatch(/could not be reached/);
  });

  it("does not ask for what was switched off", async () => {
    const classroom = fakeClassroom();
    await fetchGoogleSnapshot(classroom, "c1", {
      ...DEFAULT_OPTIONS,
      importStudents: false,
      importSubmissions: false,
      importAnnouncements: false,
    });
    expect(classroom.courses.students.list).not.toHaveBeenCalled();
    expect(classroom.courses.announcements.list).not.toHaveBeenCalled();
    expect(classroom.courses.courseWork.studentSubmissions.list).not.toHaveBeenCalled();
  });
});

describe("downloading a Drive file", () => {
  it("exports Google documents as PDF", async () => {
    const drive = {
      files: {
        get: vi.fn(async () => ({ data: { name: "Plan", mimeType: "application/vnd.google-apps.document" } })),
        export: vi.fn(async () => ({ data: new Uint8Array([1, 2]).buffer })),
      },
    } as any;
    await expect(downloadDriveFile(drive, { id: "f", name: "x" })).resolves.toMatchObject({
      fileName: "Plan.pdf",
      mimeType: "application/pdf",
    });
  });

  it("refuses an oversized file before downloading it", async () => {
    const get = vi.fn(async (_params: unknown) => ({
      data: { name: "v.mp4", mimeType: "video/mp4", size: String(MAX_UPLOAD_BYTES + 1) },
    }));
    await expect(downloadDriveFile({ files: { get } } as any, { id: "f", name: "x" })).rejects.toThrow("50 MB");
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe("failure wording", () => {
  it.each([
    [googleError(401), RECONNECT_REASON],
    [Object.assign(new Error(SECRET), { response: { status: 400, data: { error: "invalid_grant" } } }), RECONNECT_REASON],
    [new GoogleNotConnectedError("missing_scopes"), RECONNECT_REASON],
    [googleError(403, "userRateLimitExceeded"), /limiting requests/],
    [googleError(403), /did not allow access/],
    [googleError(404), /no longer available/],
    [googleError(503), /could not be reached/],
    [Object.assign(new Error(SECRET), { code: "ECONNRESET" }), /could not be reached/],
    [new Error(`insert failed for a@example.invalid ${SECRET}`), SAVE_REASON],
    [null, SAVE_REASON],
  ])("maps %# to a fixed sentence without the error's own text", (error, expected) => {
    const reason = describeFailure(error);
    expect(reason).toMatch(expected);
    expect(reason).not.toContain(SECRET);
    expect(reason).not.toContain("@");
  });
});
