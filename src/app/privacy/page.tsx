import type { Metadata } from "next";
import Link from "next/link";
import { getInstanceNotice } from "@/lib/instance-notice";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy and data" };

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mt-10 scroll-mt-20">
      <h2 className="font-display text-xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-3 space-y-3 text-slate-700 dark:text-slate-300 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}

const link = "text-teal-700 underline underline-offset-2 dark:text-teal-400";

/** Public. The same text for everyone, so it must never depend on the viewer. */
export default async function PrivacyPage() {
  const notice = await getInstanceNotice();
  const { privacyContactName: name, privacyContactEmail: email } = notice;

  return (
    <article className="mx-auto max-w-2xl px-4 py-10 leading-relaxed">
      <h1 className="font-display text-3xl font-semibold tracking-tight">Privacy and data</h1>
      <p className="mt-3 text-slate-600 dark:text-slate-400">
        What this Qlass site stores, who can see it, and how to get a copy or have it removed.
      </p>

      {notice.alphaMode && (
        <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="font-semibold">This site is an alpha test.</p>
          <p className="mt-1 text-sm">
            Qlass is still being built and can have mistakes. The school&apos;s official gradebook
            is the record that counts. Keep your own copy of important work.
          </p>
        </div>
      )}

      <Section id="contact" title="Who to contact">
        {email ? (
          <p>
            Send questions, corrections and removal requests to{" "}
            {name ? `${name} at ` : ""}
            <a className={link} href={`mailto:${email}`}>{email}</a>.
          </p>
        ) : name ? (
          <p>Take questions, corrections and removal requests to {name}.</p>
        ) : (
          <p>
            This site has not named a privacy contact yet. Ask your teacher or the person who gave
            you access.
          </p>
        )}
      </Section>

      <Section title="What is stored">
        <ul>
          <li>Your account: name, email address, role, and a scrambled (hashed) password if you use one.</li>
          <li>
            If you sign in with Google or GitHub: your account ID, the link to your profile picture,
            and the sign-in tokens they issue.
          </li>
          <li>The classes you belong to, and the posts and comments you write.</li>
          <li>Work you turn in, including files, with its scores, feedback and private teacher notes.</li>
          <li>Your notifications and email preference.</li>
          <li>For teachers who use AI drafting: unit drafts, provider settings and an encrypted access key.</li>
          <li>
            School records, if the school keeps them here: student or employee number, status
            history, and optional date of birth, contact details and notes.
          </li>
          <li>A log of account changes and of who downloaded personal data.</li>
        </ul>
        <p>
          If a teacher imports a class from Google Classroom, Qlass can create accounts for the
          people on its roster and copy its classwork, submissions, grades and files.
        </p>
      </Section>

      <Section title="Who can see it">
        <ul>
          <li>
            <strong>Teachers of a class</strong> see its members&apos; names, email addresses and
            profile pictures, plus submitted work, grades and private notes.
          </li>
          <li>
            <strong>Students</strong> see their teachers&apos; and classmates&apos; names and
            profile pictures, their own work, and grades a teacher has returned. They do not see
            other students&apos; work or grades, unreturned grades, or private teacher notes.
          </li>
          <li>
            <strong>Guardians</strong> see basic class details and the teachers&apos; names and
            profile pictures. They cannot see classwork or grades here yet.
          </li>
          <li>
            <strong>Admins</strong> see every account&apos;s name, email address and role, the
            school records, and the log. Class work is not shown to them unless they are in the class.
          </li>
          <li>
            <strong>Whoever runs the server</strong> can reach everything in the database and file
            storage.
          </li>
        </ul>
      </Section>

      <Section title="What leaves this site">
        <p>Qlass has no advertising, analytics or tracking scripts. Data goes elsewhere only for these features:</p>
        <ul>
          <li>The companies hosting this site&apos;s database and files hold the data stored there.</li>
          <li>
            Google or GitHub, when someone signs in with them. Profile pictures from those accounts
            load from their servers, so your browser contacts them when a picture is shown.
          </li>
          <li>
            An email service, if email is turned on. Messages can include announcement titles and
            assignment titles, but not scores.
          </li>
          <li>
            An AI service, when a teacher uses the unit builder. It receives the teacher&apos;s topic
            and lesson material. Qlass does not add student names, work or grades to it.
          </li>
        </ul>
      </Section>

      <Section id="export" title="Getting a copy">
        <ul>
          <li>
            <strong>Anyone signed in</strong> can download their own data from{" "}
            <Link className={link} href="/settings">Account settings</Link>. It covers your
            profile, classes, posts, comments, notifications and submissions with returned grades. It
            lists the files you turned in by name but does not contain them. It leaves out files
            attached to posts, grades you gave as a teacher, your profile picture, linked Google or
            GitHub sign-ins, school records and unit-builder drafts.
          </li>
          <li>
            <strong>Teachers</strong> can download a class&apos;s returned grades as a spreadsheet
            with <em>Export grades</em> on the Classwork page. Keep that file as carefully as a
            paper gradebook.
          </li>
        </ul>
        <p>Both downloads are logged.</p>
      </Section>

      <Section id="delete" title="Leaving and deleting">
        <ul>
          <li>
            <strong>Delete:</strong> you can delete your own account from{" "}
            <Link className={link} href="/settings">Account settings</Link>. For students
            this also deletes submitted work and its grades here. Qlass refuses if deleting would
            destroy other people&apos;s work, which is common for teachers.
          </li>
          <li>
            <strong>Deactivate:</strong> an admin can close access without deleting anything. The
            person is signed out at their next request and cannot sign back in. Their work and
            grades stay for the class.
          </li>
          <li>
            <strong>What stays after deletion:</strong> uploaded files in storage, school records,
            log entries, curriculum files a teacher imported, and backups are not removed
            automatically. If you want your uploaded files removed, ask the contact above{" "}
            <em>before</em> you delete your account: afterwards nothing links a stored file to you,
            so it cannot be found. Ask the same contact about removing a whole class.
          </li>
        </ul>
        <p>Qlass does not delete anything on a schedule.</p>
      </Section>
    </article>
  );
}
