import type { ImportOptions } from "@/lib/classroom-import-types";
import { ImportFailure, type ClassroomSource, type CourseSnapshot, type SnapshotFile } from "@/lib/classroom-source";

/**
 * Keyless demo mode. When CLASSROOM_DEMO_MODE=true, the import flow bypasses
 * Google entirely and uses the fixtures below — so the feature can be shown end
 * to end (real classes are created in the DB) without OAuth credentials. The
 * fixtures go through the same dry run, import and log as a Google course.
 */
export function isDemoMode(): boolean {
  return process.env.CLASSROOM_DEMO_MODE === "true";
}

type DemoStudent = { name: string; email: string };
type DemoWork = {
  id: string;
  title: string;
  description: string;
  topic: string;
  points: number;
  dueInDays: number | null;
  files?: SnapshotFile[];
};
type DemoCourse = {
  id: string;
  name: string;
  section: string;
  descriptionHeading: string;
  topics: string[];
  students: DemoStudent[];
  coursework: DemoWork[];
  announcements: string[];
};

const STUDENTS: DemoStudent[] = [
  { name: "Ada Lovelace", email: "ada.lovelace@demo.qlass" },
  { name: "Alan Turing", email: "alan.turing@demo.qlass" },
  { name: "Grace Hopper", email: "grace.hopper@demo.qlass" },
  { name: "Katherine Johnson", email: "katherine.johnson@demo.qlass" },
];

export const DEMO_COURSES: DemoCourse[] = [
  {
    id: "demo-course-bio",
    name: "Biology 101",
    section: "Period 2 · Fall",
    descriptionHeading: "Introduction to cellular and molecular biology.",
    topics: ["Cells", "Genetics", "Ecology"],
    students: STUDENTS,
    coursework: [
      {
        id: "demo-bio-w1",
        title: "Cell organelles lab report",
        description:
          "Observe prepared slides and label the organelles you identify. Submit a one-page write-up.",
        topic: "Cells",
        points: 50,
        dueInDays: 5,
        files: [{ id: "demo-file-organelles", name: "Organelle checklist.txt" }],
      },
      {
        id: "demo-bio-w2",
        title: "Punnett square problem set",
        description: "Complete problems 1–12 on monohybrid and dihybrid crosses.",
        topic: "Genetics",
        points: 30,
        dueInDays: 9,
      },
      {
        id: "demo-bio-w3",
        title: "Local ecosystem field notes",
        description: "Document a local ecosystem and identify three trophic levels.",
        topic: "Ecology",
        points: 40,
        dueInDays: null,
      },
    ],
    announcements: [
      "Welcome to Biology 101! Please read the syllabus and bring your lab notebook on Friday.",
      "Reminder: the cell organelles lab report is due next week. Office hours are Thursday at lunch.",
    ],
  },
  {
    id: "demo-course-algebra",
    name: "Algebra II",
    section: "Period 4 · Fall",
    descriptionHeading: "Functions, polynomials, and an introduction to logarithms.",
    topics: ["Functions", "Polynomials"],
    students: STUDENTS.slice(0, 3),
    coursework: [
      {
        id: "demo-alg-w1",
        title: "Quadratic functions worksheet",
        description: "Graph the given quadratics and identify vertex and roots.",
        topic: "Functions",
        points: 25,
        dueInDays: 3,
      },
      {
        id: "demo-alg-w2",
        title: "Polynomial division quiz",
        description: "In-class quiz on synthetic and long division of polynomials.",
        topic: "Polynomials",
        points: 100,
        dueInDays: 7,
      },
    ],
    announcements: [
      "Quiz on Friday covers polynomial division — review the practice set posted under Classwork.",
    ],
  },
  {
    id: "demo-course-history",
    name: "World History",
    section: "Period 1 · Fall",
    descriptionHeading: "From ancient civilizations to the modern era.",
    topics: ["Antiquity", "Revolutions"],
    students: STUDENTS,
    coursework: [
      {
        id: "demo-hist-w1",
        title: "Primary source analysis",
        description: "Analyze the provided primary source and answer the four guiding questions.",
        topic: "Antiquity",
        points: 60,
        dueInDays: 6,
      },
    ],
    announcements: [
      "Field trip permission slips are due Monday. See the attachment on the class stream.",
    ],
  },
];

export function listDemoCourses() {
  return DEMO_COURSES.map((c) => ({
    id: c.id,
    name: c.name,
    section: c.section,
    descriptionHeading: c.descriptionHeading,
    courseState: "ACTIVE" as const,
  }));
}

const DAY_MS = 24 * 60 * 60 * 1000;

function demoSnapshot(course: DemoCourse, options: ImportOptions): CourseSnapshot {
  // Whole days, so a dry run and its confirm see the same due dates.
  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const topicId = (name: string) => `${course.id}-topic-${course.topics.indexOf(name)}`;
  return {
    id: course.id,
    name: course.name,
    section: course.section,
    description: course.descriptionHeading,
    selfGoogleId: null,
    topics: course.topics.map((name) => ({ id: topicId(name), name })),
    people: options.importStudents
      ? course.students.map((s) => ({
          googleUserId: `demo-user-${s.email}`,
          email: s.email,
          name: s.name,
          image: null,
          role: "STUDENT" as const,
        }))
      : [],
    work: options.importCoursework
      ? course.coursework.map((work) => ({
          id: work.id,
          title: work.title,
          description: work.description,
          topicId: topicId(work.topic),
          dueDate: work.dueInDays == null ? null : new Date(today + (work.dueInDays + 1) * DAY_MS - 60_000).toISOString(),
          points: work.points,
          linkUrl: null,
          youtubeUrl: null,
          createdAt: null,
          extraLinks: 0,
          files: work.files ?? [],
          // The first two students have turned in; the first is graded.
          submissions: options.importSubmissions
            ? course.students.slice(0, 2).map((s, i) => ({
                id: `${work.id}-sub-${i}`,
                googleUserId: `demo-user-${s.email}`,
                turnedIn: true,
                turnedInAt: new Date(today).toISOString(),
                grade: i === 0 ? Math.round(work.points * 0.9) : null,
                files: [],
              }))
            : [],
          submissionsError: null,
        }))
      : [],
    announcements: options.importAnnouncements
      ? course.announcements.map((text, i) => ({
          id: `${course.id}-ann-${i}`,
          text,
          linkUrl: null,
          youtubeUrl: null,
          createdAt: null,
          extraLinks: 0,
          files: [],
        }))
      : [],
  };
}

export const demoSource: ClassroomSource = {
  async snapshot(courseId, options) {
    const course = DEMO_COURSES.find((c) => c.id === courseId);
    if (!course) throw new ImportFailure("Unknown demo course.");
    return demoSnapshot(course, options);
  },
  async download(file) {
    return { fileName: file.name, mimeType: "text/plain", buffer: Buffer.from("Sample file for the Classroom import demo.\n") };
  },
};
