/**
 * Where an import reads from. A source turns one course into a plain
 * CourseSnapshot, so the dry run and the import work the same way for Google
 * and for demo data, and tests never need a network.
 */
import type { classroom_v1, drive_v3 } from "googleapis";
import type { ImportOptions } from "@/lib/classroom-import-types";
import { getClassroomClient, getDriveClient, GoogleNotConnectedError } from "@/lib/google";
import { MAX_UPLOAD_BYTES } from "@/lib/upload-access";

export type SnapshotFile = { id: string; name: string };

export type SnapshotPerson = {
  googleUserId: string | null;
  email: string | null;
  name: string | null;
  image: string | null;
  role: "TEACHER" | "STUDENT";
};

export type SnapshotSubmission = {
  id: string;
  googleUserId: string;
  turnedIn: boolean;
  turnedInAt: string | null;
  grade: number | null;
  files: SnapshotFile[];
};

export type SnapshotWork = {
  id: string;
  title: string;
  description: string | null;
  topicId: string | null;
  dueDate: string | null;
  points: number | null;
  linkUrl: string | null;
  youtubeUrl: string | null;
  createdAt: string | null;
  /** Links beyond the one link and one video a post can hold. */
  extraLinks: number;
  files: SnapshotFile[];
  submissions: SnapshotSubmission[];
  /** Set when Google would not list this assignment's submissions. */
  submissionsError: string | null;
};

export type SnapshotAnnouncement = {
  id: string;
  text: string;
  linkUrl: string | null;
  youtubeUrl: string | null;
  createdAt: string | null;
  extraLinks: number;
  files: SnapshotFile[];
};

export type CourseSnapshot = {
  id: string;
  name: string;
  section: string | null;
  description: string | null;
  /** The importing teacher's own Google id, so they are never added twice. */
  selfGoogleId: string | null;
  topics: { id: string; name: string }[];
  people: SnapshotPerson[];
  work: SnapshotWork[];
  announcements: SnapshotAnnouncement[];
};

export type DownloadedFile = { fileName: string; mimeType: string; buffer: Buffer };

export type ClassroomSource = {
  snapshot(courseId: string, options: ImportOptions): Promise<CourseSnapshot>;
  download(file: SnapshotFile): Promise<DownloadedFile>;
};

// ---------------------------------------------------------------------------
// Failures
// ---------------------------------------------------------------------------

/** Carries a sentence that is safe to save and show to the teacher. */
export class ImportFailure extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "ImportFailure";
  }
}

export const RECONNECT_REASON = "Google access has expired or was removed. Reconnect Google Classroom, then retry.";
export const SAVE_REASON = "Qlass could not save this. Try again.";

function httpStatus(error: unknown): number | null {
  const e = error as { status?: unknown; code?: unknown; response?: { status?: unknown } } | null;
  for (const value of [e?.response?.status, e?.status, e?.code]) {
    const status = Number(value);
    if (Number.isInteger(status) && status >= 400 && status <= 599) return status;
  }
  return null;
}

function googleReason(error: unknown): string {
  const e = error as { errors?: { reason?: unknown }[]; response?: { data?: { error?: unknown } } } | null;
  const detail = e?.response?.data?.error as { errors?: { reason?: unknown }[] } | string | undefined;
  if (typeof detail === "string") return detail;
  const reason = e?.errors?.[0]?.reason ?? detail?.errors?.[0]?.reason;
  return typeof reason === "string" ? reason : "";
}

const NETWORK_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "EAI_AGAIN", "ECONNABORTED"]);

/**
 * Turn any error into one of a fixed set of sentences. Google client errors
 * carry the request, including its bearer token, so their text is never used.
 */
export function describeFailure(error: unknown): string {
  if (error instanceof ImportFailure) return error.reason;
  if (error instanceof GoogleNotConnectedError) return RECONNECT_REASON;
  const status = httpStatus(error);
  const reason = googleReason(error);
  if (status === 401 || reason === "invalid_grant") return RECONNECT_REASON;
  if (status === 429 || /rateLimit|quota/i.test(reason)) return "Google is limiting requests right now. Wait a few minutes, then retry.";
  if (reason === "exportSizeLimitExceeded") return "This Google file is too large to convert. Download it from Drive instead.";
  if (status === 403) return "Google did not allow access to this. Check that it is shared with you, then retry.";
  if (status === 404) return "This is no longer available in Google.";
  const code = (error as { code?: unknown } | null)?.code;
  if ((status !== null && status >= 500) || (typeof code === "string" && NETWORK_CODES.has(code))) {
    return "Google could not be reached. Try again in a few minutes.";
  }
  if (status !== null) return "Google rejected this request.";
  return SAVE_REASON;
}

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

/** Paginate any Classroom list endpoint that returns { nextPageToken }. */
async function paginate<T>(
  fetchPage: (pageToken?: string) => Promise<{ items?: T[]; next?: string | null }>
): Promise<T[]> {
  const all: T[] = [];
  let pageToken: string | undefined;
  do {
    const { items, next } = await fetchPage(pageToken);
    all.push(...(items ?? []));
    pageToken = next ?? undefined;
  } while (pageToken);
  return all;
}

/** Combine Classroom's split date + time (UTC) into an ISO string. */
function toDueDate(date?: classroom_v1.Schema$Date | null, time?: classroom_v1.Schema$TimeOfDay | null) {
  if (!date?.year || !date.month || !date.day) return null;
  return new Date(
    Date.UTC(date.year, date.month - 1, date.day, time ? time.hours ?? 0 : 23, time ? time.minutes ?? 0 : 59)
  ).toISOString();
}

function isoOrNull(value?: string | null): string | null {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

function uniqueFiles(files: (classroom_v1.Schema$DriveFile | null | undefined)[]): SnapshotFile[] {
  const byId = new Map<string, SnapshotFile>();
  for (const file of files) {
    if (file?.id && !byId.has(file.id)) byId.set(file.id, { id: file.id, name: file.title || "Attachment" });
  }
  return Array.from(byId.values());
}

function readMaterials(materials: classroom_v1.Schema$Material[] = []) {
  const videos = materials.flatMap((m) => m.youtubeVideo?.alternateLink ?? []);
  const links = materials.flatMap((m) => m.link?.url ?? m.form?.formUrl ?? []);
  return {
    linkUrl: links[0] ?? null,
    youtubeUrl: videos[0] ?? null,
    extraLinks: Math.max(0, links.length - 1) + Math.max(0, videos.length - 1),
    files: uniqueFiles(materials.map((m) => m.driveFile?.driveFile)),
  };
}

function toPerson(
  entry: classroom_v1.Schema$Teacher | classroom_v1.Schema$Student,
  role: SnapshotPerson["role"]
): SnapshotPerson {
  return {
    googleUserId: entry.userId ?? null,
    email: entry.profile?.emailAddress?.toLowerCase() ?? null,
    name: entry.profile?.name?.fullName ?? null,
    image: entry.profile?.photoUrl ?? null,
    role,
  };
}

export async function fetchGoogleSnapshot(
  classroom: classroom_v1.Classroom,
  courseId: string,
  options: ImportOptions
): Promise<CourseSnapshot> {
  // Students can read a course too, so check the caller actually teaches it.
  const self = await classroom.courses.teachers.get({ courseId, userId: "me" }).catch((error) => {
    const status = httpStatus(error);
    if (status === 404 || status === 403) {
      throw new ImportFailure("You can only import courses you teach in Google Classroom.");
    }
    throw error;
  });
  const course = (await classroom.courses.get({ id: courseId })).data;
  const page = { courseId, pageSize: 100 };

  const teachers = await paginate(async (pageToken) => {
    const { data } = await classroom.courses.teachers.list({ ...page, pageToken });
    return { items: data.teachers, next: data.nextPageToken };
  });
  const students = options.importStudents
    ? await paginate(async (pageToken) => {
        const { data } = await classroom.courses.students.list({ ...page, pageToken });
        return { items: data.students, next: data.nextPageToken };
      })
    : [];
  const topics = await paginate(async (pageToken) => {
    const { data } = await classroom.courses.topics.list({ ...page, pageToken });
    return { items: data.topic, next: data.nextPageToken };
  });
  const courseWork = options.importCoursework
    ? await paginate(async (pageToken) => {
        const { data } = await classroom.courses.courseWork.list({ ...page, pageToken });
        return { items: data.courseWork, next: data.nextPageToken };
      })
    : [];
  const announcements = options.importAnnouncements
    ? await paginate(async (pageToken) => {
        const { data } = await classroom.courses.announcements.list({ ...page, pageToken });
        return { items: data.announcements, next: data.nextPageToken };
      })
    : [];

  const work: SnapshotWork[] = [];
  for (const item of courseWork) {
    if (!item.id || item.state === "DELETED") continue;
    const courseWorkId = item.id;
    let submissions: classroom_v1.Schema$StudentSubmission[] = [];
    let submissionsError: string | null = null;
    if (options.importSubmissions) {
      try {
        submissions = await paginate(async (pageToken) => {
          const { data } = await classroom.courses.courseWork.studentSubmissions.list({
            ...page,
            courseWorkId,
            pageToken,
          });
          return { items: data.studentSubmissions, next: data.nextPageToken };
        });
      } catch (error) {
        submissionsError = describeFailure(error);
        // Lost access affects the whole course, not one assignment.
        if (submissionsError === RECONNECT_REASON) throw error;
      }
    }
    work.push({
      id: courseWorkId,
      title: item.title || "Untitled assignment",
      description: item.description ?? null,
      topicId: item.topicId ?? null,
      dueDate: toDueDate(item.dueDate, item.dueTime),
      points: item.maxPoints == null ? null : Math.round(item.maxPoints),
      createdAt: isoOrNull(item.creationTime),
      ...readMaterials(item.materials),
      submissions: submissions.flatMap((sub) => {
        if (!sub.id || !sub.userId) return [];
        const turnedIn = sub.state === "TURNED_IN" || sub.state === "RETURNED";
        return {
          id: sub.id,
          googleUserId: sub.userId,
          turnedIn,
          turnedInAt: turnedIn ? isoOrNull(sub.updateTime) : null,
          grade: sub.assignedGrade ?? sub.draftGrade ?? null,
          files: uniqueFiles((sub.assignmentSubmission?.attachments ?? []).map((a) => a.driveFile)),
        };
      }),
      submissionsError,
    });
  }

  return {
    id: courseId,
    name: course.name || "Imported course",
    section: course.section ?? null,
    description: course.descriptionHeading ?? course.description ?? null,
    selfGoogleId: self.data.userId ?? null,
    topics: topics.flatMap((t) => (t.topicId ? { id: t.topicId, name: t.name || "Topic" } : [])),
    people: [...teachers.map((t) => toPerson(t, "TEACHER")), ...students.map((s) => toPerson(s, "STUDENT"))],
    work,
    announcements: announcements.flatMap((a) =>
      a.id && a.state !== "DELETED"
        ? { id: a.id, text: a.text ?? "", createdAt: isoOrNull(a.creationTime), ...readMaterials(a.materials) }
        : []
    ),
  };
}

const GOOGLE_EXPORT: Record<string, { mimeType: string; ext: string }> = {
  "application/vnd.google-apps.document": { mimeType: "application/pdf", ext: ".pdf" },
  "application/vnd.google-apps.spreadsheet": { mimeType: "application/pdf", ext: ".pdf" },
  "application/vnd.google-apps.presentation": { mimeType: "application/pdf", ext: ".pdf" },
  "application/vnd.google-apps.drawing": { mimeType: "image/png", ext: ".png" },
};

const TOO_LARGE = "This file is over the 50 MB limit. Download it from Drive instead.";

/** Download a Drive file, exporting Google-native documents to PDF or PNG. */
export async function downloadDriveFile(drive: drive_v3.Drive, file: SnapshotFile): Promise<DownloadedFile> {
  const fileId = file.id;
  const { data: meta } = await drive.files.get({ fileId, fields: "id,name,mimeType,size", supportsAllDrives: true });
  if (Number(meta.size ?? 0) > MAX_UPLOAD_BYTES) throw new ImportFailure(TOO_LARGE);
  const sourceMime = meta.mimeType ?? "application/octet-stream";
  const target = GOOGLE_EXPORT[sourceMime];
  if (!target && sourceMime.startsWith("application/vnd.google-apps.")) {
    throw new ImportFailure("This kind of Google file cannot be copied. Link to it instead.");
  }
  const { data } = target
    ? await drive.files.export({ fileId, mimeType: target.mimeType }, { responseType: "arraybuffer" })
    : await drive.files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
  const buffer = Buffer.from(data as ArrayBuffer);
  if (buffer.length > MAX_UPLOAD_BYTES) throw new ImportFailure(TOO_LARGE);
  const name = meta.name ?? file.name;
  return {
    fileName: target && !name.endsWith(target.ext) ? name + target.ext : name,
    mimeType: target?.mimeType ?? sourceMime,
    buffer,
  };
}

/** Throws GoogleNotConnectedError when the teacher has not connected Google. */
export async function googleSource(userId: string): Promise<ClassroomSource> {
  const classroom = await getClassroomClient(userId);
  const drive = await getDriveClient(userId);
  return {
    snapshot: (courseId, options) => fetchGoogleSnapshot(classroom, courseId, options),
    download: (file) => downloadDriveFile(drive, file),
  };
}
