// Fill the demo classes with enough invented content that every screen in
// scripts/design-shots.mjs has something to show. Run after `npm run db:seed`.
//
//   node --env-file=.env scripts/design-fixtures.mjs
//
// Loopback databases only. Every name below is made up; keep it that way.
// Re-running replaces the previous fixture rows (all ids start with "design-").
import { PrismaClient } from "@prisma/client";

const target = new URL(process.env.DATABASE_URL ?? "postgresql://unset.invalid/");
if (!["localhost", "127.0.0.1"].includes(target.hostname)) {
  console.error(`Refusing to write fixtures to ${target.hostname}: loopback databases only.`);
  process.exit(1);
}

const db = new PrismaClient();
const DAY = 86_400_000;
const days = (n) => new Date(Date.now() + n * DAY);
const dateOnly = (s) => new Date(`${s}T00:00:00.000Z`);
const mine = { startsWith: "design-" };

const teacher = await db.user.findUniqueOrThrow({ where: { email: "teacher@qlass.local" } });
const student = await db.user.findUniqueOrThrow({ where: { email: "student@qlass.local" } });
const physics = await db.class.findUniqueOrThrow({
  where: { joinCode: "PHYSICS" },
  include: { categories: true },
});
const category = (name) => physics.categories.find((c) => c.name === name)?.id;

await db.grade.deleteMany({ where: { id: mine } });
await db.submission.deleteMany({ where: { id: mine } });
await db.comment.deleteMany({ where: { id: mine } });
await db.post.deleteMany({ where: { id: mine } });
await db.agentRun.deleteMany({ where: { id: mine } });
await db.studentRecord.deleteMany({ where: { id: mine } });
await db.staffRecord.deleteMany({ where: { id: mine } });
await db.person.deleteMany({ where: { id: mine } });
await db.notification.deleteMany({ where: { id: mine } });

// The seeded post says "N minutes ago" otherwise, which makes captures differ.
await db.post.updateMany({
  where: { classId: physics.id, title: "Welcome to Physics" },
  data: { publishedAt: days(-12) },
});

const learners = [];
for (const name of ["Juniper Voss", "Tobin Marlowe", "Saffi Orrell", "Caspian Dray", "Wren Halloway"]) {
  const slug = name.toLowerCase().replace(" ", "-");
  const user = await db.user.upsert({
    where: { email: `${slug}@example.invalid` },
    update: {},
    create: { id: `design-${slug}`, email: `${slug}@example.invalid`, name, systemRole: "STUDENT" },
  });
  await db.classMembership.upsert({
    where: { classId_userId: { classId: physics.id, userId: user.id } },
    update: {},
    create: { classId: physics.id, userId: user.id, role: "STUDENT" },
  });
  learners.push(user);
}

const post = (id, data) =>
  db.post.create({
    data: { id: `design-${id}`, classId: physics.id, authorId: teacher.id, status: "PUBLISHED", ...data },
    include: { assignment: true },
  });

await post("lab-day", {
  type: "ANNOUNCEMENT",
  title: "Lab day on Thursday",
  content:
    "Wear closed-toe shoes and bring your notebook. We are timing carts on the inclined track, so arrive with your prediction already written down.\n\nGroups are posted by the door.",
  publishedAt: days(-3),
  comments: {
    create: [
      { id: "design-c1", authorId: learners[0].id, content: "Do we need goggles?" },
      { id: "design-c2", authorId: teacher.id, content: "Not for this one." },
    ],
  },
});
await post("office-hours", {
  type: "ANNOUNCEMENT",
  title: "Extra help before the motion quiz",
  content: "Room open at lunch all week. Bring one problem you got wrong and we will start there.",
  publishedAt: days(-6),
});

const cart = await post("cart", {
  type: "ASSIGNMENT",
  title: "Cart on a ramp: position and velocity graphs",
  dueDate: days(5),
  points: 40,
  categoryId: category("Homework"),
  publishedAt: days(-4),
  assignment: {
    create: {
      instructions:
        "Use your lab data to sketch position–time and velocity–time graphs for the cart.\n\n1. Label both axes with units.\n2. Mark where the cart is speeding up.\n3. Explain in two or three sentences how the slope of one graph predicts the other.",
    },
  },
});
await post("quiz", {
  type: "ASSIGNMENT",
  title: "Motion quiz",
  dueDate: days(9),
  points: 25,
  categoryId: category("Quizzes"),
  publishedAt: days(-2),
  assignment: { create: { instructions: "Twelve short questions, closed notes." } },
});
await post("question", {
  type: "QUESTION",
  title: "Can an object have zero velocity and still accelerate?",
  points: 5,
  categoryId: category("Quizzes"),
  publishedAt: days(-1),
  question: { create: { questionType: "SHORT_ANSWER" } },
});
await post("reading", {
  type: "MATERIAL",
  title: "Reading: describing motion with graphs",
  content: "Pages 14 to 22, plus the worked example on page 25.",
  categoryId: category("Homework"),
  publishedAt: days(-5),
});
await post("hidden", {
  type: "ASSIGNMENT",
  status: "DRAFT",
  title: "Design a crash cushion",
  points: 100,
  dueDate: days(21),
  categoryId: category("Projects"),
  aiGenerated: true,
  assignment: { create: { instructions: "Build a cushion that keeps an egg intact from two metres." } },
});

const work = [
  { who: learners[0], status: "TURNED_IN", text: "The position graph curves upward because the cart covers more distance each second. Its slope keeps growing, so the velocity graph is a straight line that rises.\n\nI measured 0.42 m/s at one second and 0.86 m/s at two." },
  { who: learners[1], status: "RETURNED", text: "Slope of position is velocity, so a steeper line means faster.", points: 34 },
  { who: learners[2], status: "TURNED_IN", isLate: true, text: "Graphs attached in my notebook." },
  { who: learners[3], status: "ASSIGNED" },
];
for (const [i, w] of work.entries()) {
  await db.submission.create({
    data: {
      id: `design-sub-${i}`,
      assignmentId: cart.assignment.id,
      studentId: w.who.id,
      status: w.status,
      textResponse: w.text,
      isLate: w.isLate ?? false,
      turnedInAt: w.text ? days(-1) : null,
      ...(w.points
        ? {
            grade: {
              create: {
                id: `design-grade-${i}`,
                graderId: teacher.id,
                points: w.points,
                maxPoints: 40,
                feedback: "Good link between the graphs. Add units to the vertical axis.",
                returnedAt: days(-1),
              },
            },
          }
        : {}),
    },
  });
}

const drafts = {
  assignments: [
    {
      title: "Which force wins?",
      instructions: "Draw a force diagram for each picture, then say which way the object accelerates.",
      points: 20,
      questions: ["A book slides across a table and slows down. Which force is responsible?", "Why does a parachute reach a steady speed?"],
    },
    {
      title: "Tug-of-war calculations",
      instructions: "Find the net force and acceleration for each team. Show every step.",
      points: 30,
      questions: ["Team A pulls with 410 N and Team B with 385 N. The rope and flag have a mass of 5 kg. What happens?"],
    },
  ],
  material: {
    title: "Forces come in pairs",
    body: "When you push on a wall, the wall pushes back with the same strength. This reading walks through three everyday examples and shows how to draw them.",
  },
};
const run = (id, data) =>
  db.agentRun.create({
    data: { id: `design-run-${id}`, classId: physics.id, userId: teacher.id, kind: "UNIT_BUILD", ...data },
  });
await run("released", {
  status: "PUBLISHED",
  input: { topic: "Describing motion" },
  outline: { title: "Describing motion", objectives: ["Read a position graph"], lessons: [{ title: "Where and when", summary: "Position, time and units." }] },
  drafts,
});
await run("failed", {
  status: "FAILED",
  input: { topic: "Energy in everyday machines" },
  error: "The AI provider did not respond in time.",
});
await run("review", {
  status: "REVIEW",
  input: { topic: "Forces and Newton's laws" },
  outline: {
    title: "Forces and Newton's laws",
    objectives: ["Draw and label force diagrams", "Predict acceleration from net force"],
    lessons: [
      { title: "What counts as a force", summary: "Contact and field forces, with quick classroom demonstrations." },
      { title: "Net force", summary: "Adding forces along a line and predicting the motion that follows." },
    ],
  },
  drafts,
  review: {
    summary: "Clear progression from diagrams to calculation. One question needs a stated assumption.",
    clarityScore: 4,
    gradeLevelFit: "on_level",
    sourceSafety: "pass",
    findings: [
      { target: "assignment 2", severity: "warn", issue: "Friction is not mentioned.", suggestion: "State that friction can be ignored." },
      { target: "material", severity: "info", issue: "Consider adding a labelled diagram." },
    ],
  },
});

const people = [
  ["Juniper", "Voss", { studentNumber: "S-10421", gradeLevel: "11" }],
  ["Tobin", "Marlowe", { studentNumber: "S-10422", gradeLevel: "11" }],
  ["Saffi", "Orrell", { studentNumber: "S-10437", gradeLevel: "12" }],
  ["Caspian", "Dray", { studentNumber: "S-10440", gradeLevel: "10" }],
  ["Wren", "Halloway", { studentNumber: "S-10458", gradeLevel: "12" }, { employeeNumber: "E-2071", jobTitle: "Lab assistant" }],
  ["Ottoline", "Brask", null, { employeeNumber: "E-2004", jobTitle: "Science teacher", department: "Science" }],
  ["Emeric", "Fenwright", null, { employeeNumber: "E-2013", jobTitle: "Registrar", department: "Office", status: "ON_LEAVE" }],
];
for (const [i, [givenName, familyName, s, staff]] of people.entries()) {
  await db.person.create({
    data: {
      id: `design-person-${i}`,
      givenName,
      familyName,
      ...(s && {
        student: { create: { id: `design-student-${i}`, ...s, enrolledOn: dateOnly("2026-08-24"), statusEffectiveOn: dateOnly("2026-08-24") } },
      }),
      ...(staff && {
        staff: { create: { id: `design-staff-${i}`, ...staff, hiredOn: dateOnly("2024-08-12"), statusEffectiveOn: dateOnly("2024-08-12") } },
      }),
    },
  });
}

await db.notification.create({
  data: { id: "design-note", userId: student.id, type: "ANNOUNCEMENT", title: "Lab day on Thursday" },
});

console.log(`Design fixtures ready in class ${physics.id}.`);
await db.$disconnect();
