"use client";

// Every visual role in one place, under the active theme. Real components are used
// wherever the app has them. Blocks marked "Markup from" copy a page that builds its
// rows inline; if that page changes, copy it again.

import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import {
  BookOpen,
  ChevronRight,
  ClipboardList,
  HelpCircle,
  Megaphone,
  MessageSquare,
  Plus,
} from "lucide-react";
import { Avatar, AvatarFallback, initials } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ClassBanner } from "@/components/class/class-banner";
import { ClassNav } from "@/components/class/class-nav";
import {
  UnitDraftEditor,
  type UnitDrafts,
} from "@/components/class/unit-draft-editor";

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const FAMILIES = [
  { name: "slate", job: "Text, lines, quiet fills, dark surfaces" },
  { name: "teal", job: "Actions, links, focus, posted and on-track states" },
  { name: "amber", job: "Hidden drafts, due dates, warnings" },
  { name: "red", job: "Errors and failures" },
];
const ROLES = [
  { name: "Page", token: "--background", css: "hsl(var(--background))" },
  { name: "Page text", token: "--foreground", css: "hsl(var(--foreground))" },
  { name: "Quiet band", token: "--muted", css: "hsl(var(--muted))" },
  { name: "Surface (light mode)", token: "--surface", css: "rgb(var(--surface))" },
  { name: "Text on fills", token: "--on-accent", css: "rgb(var(--on-accent))" },
  { name: "Default line", token: "--border-default", css: "rgb(var(--border-default))" },
  { name: "Focus ring", token: "--focus-ring", css: "rgb(var(--focus-ring))" },
  { name: "Selection", token: "--selection-background", css: "rgb(var(--selection-background))" },
];

// From the seed data, so banners look as they do on the class list.
const BANNERS = [
  { name: "Physics", color: "#0d9488" },
  { name: "AP Statistics", color: "#4f46e5" },
  { name: "Engineering Fundamentals", color: "#334155" },
];

const DRAFTS: UnitDrafts = {
  assignments: [
    {
      title: "Which force wins?",
      instructions: "Draw a force diagram for each picture, then say which way the object accelerates.",
      points: 20,
      questions: ["Why does a parachute reach a steady speed?"],
    },
  ],
  material: { title: "", body: "When you push on a wall, the wall pushes back with the same strength." },
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-4 border-t pt-6">
      <h2 className="font-display text-2xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

function DialogBody({ actions }: { actions: React.ReactNode }) {
  return (
    <>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
        Students in Physics will see 2 assignments and 1 reading, and get a notification.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">{actions}</div>
    </>
  );
}

const dialogSurface =
  "w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-lifted dark:border-slate-700 dark:bg-slate-900";
const dialogTitle = "font-display text-lg font-semibold tracking-tight";

export function Specimen() {
  const [drafts, setDrafts] = useState(DRAFTS);
  // Next uses a separate copy of PathnameContext on the server, so the tabs below
  // can only be told which page they are on in the browser.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <div data-specimen className="mx-auto max-w-4xl space-y-10 px-4 py-8">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Design specimen</h1>

      <Section title="Type">
        <div className="space-y-4">
          <p className="font-display text-5xl font-semibold leading-[1.05] tracking-tight sm:text-7xl">
            The <em className="font-dm-serif italic text-teal-700 dark:text-teal-400">classroom OS</em>
          </p>
          <p className="font-display text-3xl font-semibold tracking-tight">Your classes</p>
          <p className="font-display text-xl font-semibold tracking-tight">Lab day on Thursday</p>
          <p className="font-display text-lg font-semibold tracking-tight">Homework</p>
          <p className="text-2xl font-bold">Student &amp; staff records</p>
          <p className="text-lg leading-relaxed text-slate-600 dark:text-slate-300">
            An open-source LMS where AI agents handle the admin, so you can focus on teaching.
          </p>
          <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
            Wear closed-toe shoes and bring your notebook. We are timing carts on the inclined
            track, so arrive with your prediction already written down.{" "}
            <a href="#type" className="text-teal-700 hover:underline dark:text-teal-400">
              Read the lab sheet
            </a>
          </p>
          <p className="text-xs text-slate-500">3 days ago</p>
          <p className="eyebrow">Share an announcement</p>
          <p className="font-mono text-xs">S-10421</p>
          <p>
            <code className="rounded-lg bg-white px-3 py-1.5 font-mono text-lg font-bold tracking-[0.2em] text-teal-800 shadow-soft dark:bg-slate-900 dark:text-teal-300">
              PHYSICS
            </code>
          </p>
          <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-4 font-mono text-sm leading-relaxed text-slate-100 shadow-card">
            npm install && npm run db:seed
          </pre>
        </div>
      </Section>

      <Section title="Colour">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {ROLES.map((role) => (
            <li key={role.token} className="text-xs">
              <span className="block h-12 rounded-lg border" style={{ background: role.css }} />
              <span className="mt-1 block font-medium">{role.name}</span>
              <span className="font-mono text-slate-500">{role.token}</span>
            </li>
          ))}
        </ul>
        {FAMILIES.map((family) => (
          <div key={family.name}>
            <p className="mb-1 text-sm">
              <span className="font-medium">{family.name}</span>{" "}
              <span className="text-slate-500">{family.job}</span>
            </p>
            <ul className="grid grid-cols-11 overflow-hidden rounded-lg border">
              {SHADES.map((shade) => (
                <li key={shade} className="text-center text-[10px]">
                  <span
                    className="block h-10"
                    style={{ background: `rgb(var(--${family.name}-${shade}))` }}
                  />
                  {shade}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Post to class</Button>
          <Button variant="secondary">Return to student</Button>
          <Button variant="outline">Save hidden draft</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="destructive">Archive class</Button>
          <Button disabled>Working…</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg">Get early access</Button>
          <Button size="sm">
            <Plus className="h-4 w-4" aria-hidden />
            Create
          </Button>
          <Button size="icon" variant="outline" aria-label="Add">
            <Plus className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      </Section>

      <Section title="Form controls">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="specimen-title">Title</Label>
            <Input id="specimen-title" defaultValue="Motion quiz" />
          </div>
          <div>
            <Label htmlFor="specimen-search">Search</Label>
            <Input id="specimen-search" placeholder="Search by name or ID" />
          </div>
          <div>
            <Label htmlFor="specimen-disabled">Join code</Label>
            <Input id="specimen-disabled" disabled defaultValue="PHYSICS" />
          </div>
          <div>
            <Label htmlFor="specimen-points">Points</Label>
            <Input
              id="specimen-points"
              defaultValue="-5"
              aria-invalid
              aria-describedby="specimen-points-error"
              className="border-red-400 dark:border-red-500"
            />
            <p id="specimen-points-error" className="mt-1 text-xs text-red-600 dark:text-red-400">
              Use a whole number from 0 to 1000.
            </p>
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="specimen-instructions">Instructions</Label>
            <Textarea id="specimen-instructions" defaultValue="Twelve short questions, closed notes." />
          </div>
          {/* Markup from src/app/admin/records/page.tsx */}
          <select
            aria-label="Record type"
            className="h-10 rounded-lg border border-slate-300 bg-transparent px-3 text-sm dark:border-slate-700"
          >
            <option>Students and staff</option>
            <option>Students</option>
          </select>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" defaultChecked />
            Student record
          </label>
        </div>
      </Section>

      <Section title="Cards">
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Notifications</CardTitle>
              <CardDescription>Choose when Qlass emails you.</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="text-sm">A daily summary goes out each morning.</p>
            </CardContent>
          </Card>
          {/* Markup from the Upcoming list in src/app/dashboard/page.tsx */}
          <div className="self-start rounded-xl border border-slate-200 bg-white/70 p-3 shadow-soft dark:border-slate-800 dark:bg-slate-900/60">
            <p className="text-sm font-medium">Motion quiz</p>
            <p className="text-xs text-amber-700 dark:text-amber-400">Fri, Jan 9, 11:59 PM</p>
            <p className="text-xs text-slate-500">Physics</p>
          </div>
        </div>
      </Section>

      <Section title="Class banner and tabs">
        {BANNERS.map((banner) => (
          <ClassBanner
            key={banner.name}
            name={banner.name}
            section="2026–27"
            bannerColor={banner.color}
          />
        ))}
        {/* The real tabs, told they are on Classwork. There is no such class to open. */}
        <div onClickCapture={(e) => e.preventDefault()}>
          {mounted && (
            <PathnameContext.Provider value="/class/specimen/classwork">
              <ClassNav classId="specimen" teacher />
            </PathnameContext.Provider>
          )}
        </div>
      </Section>

      <Section title="Stream post">
        {/* Markup from src/app/class/[id]/stream/page.tsx */}
        <Card className="group relative overflow-hidden transition-shadow hover:shadow-lifted">
          <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-brand-gradient opacity-70" />
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <Avatar>
                <AvatarFallback>{initials("Demo Teacher")}</AvatarFallback>
              </Avatar>
              <div className="leading-tight">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Demo Teacher</p>
                <p className="text-xs text-slate-500">3 days ago</p>
              </div>
            </div>
            <h3 className="mt-4 font-display text-xl font-semibold tracking-tight">
              Lab day on Thursday
            </h3>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
              Wear closed-toe shoes and bring your notebook. Groups are posted by the door.
            </p>
            <div className="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
              <Badge variant="neutral">
                <MessageSquare className="h-3 w-3" aria-hidden />2 comments
              </Badge>
            </div>
          </CardContent>
        </Card>
      </Section>

      <Section title="Classwork rows">
        {/* Markup from src/app/class/[id]/classwork/page.tsx */}
        <Card className="overflow-hidden">
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {[
              { title: "Cart on a ramp", label: "Assignment", icon: ClipboardList, points: 40, due: true },
              { title: "Can an object have zero velocity and still accelerate?", label: "Question", icon: HelpCircle, points: 5 },
              { title: "Reading: describing motion with graphs", label: "Material", icon: BookOpen, quiet: true },
              { title: "Design a crash cushion", label: "Assignment", icon: ClipboardList, points: 100, hidden: true },
            ].map(({ title, label, icon: Icon, points, due, quiet, hidden }) => (
              <li key={title}>
                <a
                  href="#classwork"
                  onClick={(e) => e.preventDefault()}
                  className="group flex items-center gap-3 px-4 py-4 transition-colors hover:bg-slate-50/80 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 dark:hover:bg-slate-800/40 dark:focus-visible:bg-slate-800/40 sm:gap-4 sm:px-5"
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                      hidden
                        ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                        : quiet
                          ? "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                          : "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-400"
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-display font-semibold tracking-tight">{title}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-500">{label}</span>
                      {due && <Badge variant="accent">Due Fri, Jan 9, 11:59 PM</Badge>}
                      {points && <Badge variant="neutral">{points} pts</Badge>}
                      {hidden && <Badge variant="outline">AI</Badge>}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-xs font-semibold ${
                      hidden ? "text-amber-700 dark:text-amber-300" : "text-teal-700 dark:text-teal-400"
                    }`}
                  >
                    {hidden ? "Hidden" : "Posted"}
                  </span>
                  <ChevronRight
                    className="hidden h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-400 sm:block"
                    aria-hidden
                  />
                </a>
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      <Section title="Unit draft editor">
        <Card>
          <CardContent className="pt-6">
            <UnitDraftEditor
              drafts={drafts}
              onChange={setDrafts}
              errors={drafts.material.title ? {} : { "material.title": "Enter a title." }}
            />
          </CardContent>
        </Card>
      </Section>

      <Section title="Data table">
        {/* Markup from src/app/admin/records/page.tsx */}
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left dark:border-slate-800">
              <th className="py-2">Name</th>
              <th>Student</th>
              <th>Staff</th>
            </tr>
          </thead>
          <tbody>
            {[
              { name: "Juniper Voss", student: ["S-10421", "Grade 11", "Active"] },
              { name: "Wren Halloway", student: ["S-10458", "Grade 12", "Graduated"], staff: ["E-2071", "Lab assistant", "Active"] },
              { name: "Ottoline Brask", staff: ["E-2004", "Science teacher", "Active"] },
            ].map((person) => (
              <tr key={person.name} className="border-b align-top dark:border-slate-800">
                <td className="py-3 font-medium">{person.name}</td>
                {[person.student, person.staff].map((record, i) => (
                  <td key={i} className="py-3">
                    {record ? (
                      <div className="space-y-1">
                        <span className="font-mono text-xs">{record[0]}</span>
                        <span className="ml-2">{record[1]}</span>
                        <div>
                          <Badge variant={record[2] === "Active" ? "default" : "neutral"}>
                            {record[2]}
                          </Badge>
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section title="Badges">
        <div className="flex flex-wrap gap-2">
          <Badge>Active</Badge>
          <Badge variant="neutral">40 pts</Badge>
          <Badge variant="accent">Unsaved changes</Badge>
          <Badge variant="outline">AI</Badge>
        </div>
      </Section>

      <Section title="Notices">
        {/* Markup from src/components/class/build-with-ai.tsx */}
        <div className="space-y-2">
          <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-800 dark:bg-teal-950/40 dark:text-teal-200">
            Saved as a hidden draft. Students cannot see it.
          </p>
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
            Friction is not mentioned in assignment 2.
          </p>
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
            Could not load classwork. Check your connection and try again.
          </p>
        </div>
      </Section>

      <Section title="Dialog">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          The app has no dialog yet; it uses browser confirms and inline panels. This one is built
          from the same classes as a card. The first is drawn in place, the button opens a real one.
        </p>
        <div className={dialogSurface}>
          <h3 className={dialogTitle}>Release this unit?</h3>
          <DialogBody
            actions={
              <>
                <Button>Release unit</Button>
                <Button variant="outline">Keep hidden</Button>
              </>
            }
          />
        </div>
        <Dialog.Root>
          <Dialog.Trigger asChild>
            <Button variant="outline">Open dialog</Button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[70] bg-slate-950/60" />
            <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
              <Dialog.Content className={dialogSurface} aria-describedby={undefined}>
                <Dialog.Title className={dialogTitle}>Release this unit?</Dialog.Title>
                <DialogBody
                  actions={
                    <>
                      <Dialog.Close asChild>
                        <Button>Release unit</Button>
                      </Dialog.Close>
                      <Dialog.Close asChild>
                        <Button variant="outline">Keep hidden</Button>
                      </Dialog.Close>
                    </>
                  }
                />
              </Dialog.Content>
            </div>
          </Dialog.Portal>
        </Dialog.Root>
      </Section>

      <Section title="Empty state">
        <EmptyState
          icon={Megaphone}
          title="Nothing posted yet"
          description="Share your first announcement and it will appear here for the class."
          action={<Button variant="outline">Write an announcement</Button>}
        />
      </Section>
    </div>
  );
}
