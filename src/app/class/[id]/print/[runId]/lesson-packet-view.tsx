import {
  shouldShowMaterialHeading,
  type InlineSpan,
  type PrintableLessonPacket,
  type PrintablePacketMeta,
  type ReadableBlock,
} from "@/lib/lesson-print";
import { formatSavedTimestamp } from "@/lib/lesson-print";
import { PrintToolbar } from "./print-toolbar";

function InlineContent({ spans }: { spans: InlineSpan[] }) {
  return (
    <>
      {spans.map((span, idx) => {
        switch (span.kind) {
          case "bold":
            return (
              <strong key={idx} className="font-semibold text-slate-950">
                {span.text}
              </strong>
            );
          case "italic":
            return (
              <em key={idx} className="italic">
                {span.text}
              </em>
            );
          case "code":
            return (
              <code
                key={idx}
                className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-mono text-[0.9em] text-slate-900"
              >
                {span.text}
              </code>
            );
          case "link":
            return (
              <span key={idx}>
                <span className="font-medium text-slate-900 underline decoration-slate-400 underline-offset-2">
                  {span.label}
                </span>{" "}
                <span className="break-all font-mono text-[0.85em] text-slate-600">
                  ({span.url})
                </span>
              </span>
            );
          default:
            return <span key={idx}>{span.text}</span>;
        }
      })}
    </>
  );
}

function ReadableContent({ blocks }: { blocks: ReadableBlock[] }) {
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-slate-800 print:text-[10.5pt] print:leading-[1.55]">
      {blocks.map((block, idx) => {
        if (block.kind === "heading") {
          return block.level === 2 ? (
            <h3
              key={idx}
              className="packet-heading pt-2 font-display text-lg font-semibold tracking-tight text-slate-950 print:text-[12pt]"
            >
              <InlineContent spans={block.spans} />
            </h3>
          ) : (
            <h4
              key={idx}
              className="packet-heading pt-1.5 text-sm font-semibold uppercase tracking-[0.06em] text-slate-700 print:text-[10pt]"
            >
              <InlineContent spans={block.spans} />
            </h4>
          );
        }

        if (block.kind === "unordered-list") {
          return (
            <ul key={idx} className="list-disc space-y-1.5 pl-5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="pl-0.5">
                  <InlineContent spans={item} />
                </li>
              ))}
            </ul>
          );
        }

        if (block.kind === "ordered-list") {
          return (
            <ol key={idx} className="list-decimal space-y-1.5 pl-5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="pl-0.5">
                  <InlineContent spans={item} />
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className="break-words">
            <InlineContent spans={block.spans} />
          </p>
        );
      })}
    </div>
  );
}

/**
 * Pure student-facing printable packet.
 * Accepts ONLY PrintableLessonPacket so teacher/AI/internal fields cannot enter the printout.
 */
export function LessonPacketSheet({ packet }: { packet: PrintableLessonPacket }) {
  const showMaterialHeading = shouldShowMaterialHeading(packet);

  return (
    <article
      className="lesson-packet-sheet mx-auto max-w-[8.5in] rounded-2xl border border-slate-200/90 px-6 py-8 shadow-card sm:px-12 sm:py-12"
      aria-label="Printable lesson packet"
    >
      {/* Page 1: Packet Masthead & Student Header */}
      <div className="border-b-2 border-slate-900 pb-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-teal-800">
            {packet.className}
            {packet.classSection ? ` · ${packet.classSection}` : ""}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] font-medium uppercase tracking-[0.1em] text-slate-600">
            {packet.dueDate && <span>Due {packet.dueDate}</span>}
            <span>
              {packet.totalPoints > 0
                ? `${packet.totalPoints} pts total`
                : `${packet.assignments.length} ${packet.assignments.length === 1 ? "assignment" : "assignments"} · Ungraded`}
            </span>
          </div>
        </div>

        <h1 className="packet-heading mt-2.5 break-words font-display text-3xl font-semibold leading-tight tracking-tight text-slate-950 print:text-[21pt]">
          {packet.unitTitle}
        </h1>

        {/* Student write-in header strip */}
        <div
          className="mt-6 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-12 print:grid-cols-12"
          aria-label="Student identification fields"
        >
          <div className="sm:col-span-6 print:col-span-6">
            <div className="packet-student-line" />
            <p className="mt-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Name
            </p>
          </div>
          <div className="sm:col-span-3 print:col-span-3">
            <div className="packet-student-line flex items-end pb-0.5 text-sm font-medium text-slate-900">
              {packet.lessonDate ?? ""}
            </div>
            <p className="mt-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
              Date
            </p>
          </div>
          <div className="sm:col-span-3 print:col-span-3">
            {packet.totalPoints > 0 ? (
              <>
                <div className="packet-student-line flex items-end justify-end pb-0.5 font-mono text-xs font-medium text-slate-600">
                  / {packet.totalPoints} pts
                </div>
                <p className="mt-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  Score
                </p>
              </>
            ) : (
              <>
                <div className="packet-student-line" />
                <p className="mt-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  Period
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Student-Facing Reading / Reference Material */}
      <section className="mt-7" aria-label="Reading and reference material">
        <p className="packet-heading font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-teal-800">
          Reading &amp; Reference
        </p>
        {showMaterialHeading && (
          <h2 className="packet-heading mt-1.5 break-words font-display text-2xl font-semibold tracking-tight text-slate-950 print:text-[15pt]">
            {packet.material.title}
          </h2>
        )}
        <div className="mt-4 max-w-[68ch]">
          <ReadableContent blocks={packet.material.blocks} />
        </div>
      </section>

      {/* Assignments — each starts on its own page */}
      {packet.assignments.map((assignment) => {
        const effectiveDueDate = assignment.dueDate ?? packet.dueDate;

        return (
          <div key={assignment.index}>
            {/* Screen-only page break indicator */}
            <div
              className="packet-no-print my-10 flex items-center gap-3 text-[11px] font-mono uppercase tracking-[0.14em] text-slate-400"
              aria-hidden
            >
              <span className="h-px flex-1 border-t border-dashed border-slate-300" />
              <span>Page break · Assignment {String(assignment.index).padStart(2, "0")}</span>
              <span className="h-px flex-1 border-t border-dashed border-slate-300" />
            </div>

            <section
              className="packet-page-break pt-1"
              aria-label={`Assignment ${assignment.index}: ${assignment.title}`}
            >
              {/* Compact repeat student strip so detached pages stay identifiable */}
              <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500">
                <div className="flex min-w-[14rem] flex-1 items-end gap-2">
                  <span>Name:</span>
                  <span className="packet-student-line-compact flex-1" />
                </div>
                <div className="flex w-36 items-end gap-2">
                  <span>Date:</span>
                  <span className="packet-student-line-compact flex-1 pb-0.5 text-center font-sans text-xs normal-case tracking-normal text-slate-800">
                    {packet.lessonDate ?? ""}
                  </span>
                </div>
                <span className="text-slate-400">
                  {packet.className}
                  {packet.classSection ? ` · ${packet.classSection}` : ""}
                </span>
              </div>

              {/* Assignment Header */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-300 pb-4">
                <div className="min-w-0 flex-1">
                  <p className="packet-heading font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-teal-800">
                    Assignment {String(assignment.index).padStart(2, "0")} of{" "}
                    {String(packet.assignments.length).padStart(2, "0")}
                  </p>
                  <h2 className="packet-heading mt-1 break-words font-display text-2xl font-semibold tracking-tight text-slate-950 print:text-[16pt]">
                    {assignment.title}
                  </h2>
                  {effectiveDueDate && (
                    <p className="mt-1 font-mono text-xs text-slate-600">
                      Due: {effectiveDueDate}
                    </p>
                  )}
                </div>

                <div className="shrink-0 text-right">
                  {assignment.points > 0 ? (
                    <div className="packet-score-box rounded-lg px-3 py-1.5">
                      <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                        Score
                      </p>
                      <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900">
                        _____ / {assignment.points} pts
                      </p>
                    </div>
                  ) : (
                    <span className="inline-block rounded-md border border-slate-300 px-2.5 py-1 font-mono text-xs font-medium text-slate-700">
                      Practice · 0 pts
                    </span>
                  )}
                </div>
              </div>

              {/* Student-Facing Instructions */}
              <div className="packet-instructions-box packet-keep-together mt-5 rounded-lg px-4 py-3.5">
                <p className="packet-heading mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-teal-800">
                  Instructions
                </p>
                <ReadableContent blocks={assignment.instructionBlocks} />
              </div>

              {/* Questions & Ruled Student Workspace */}
              <div className="mt-6">
                <p className="packet-heading mb-4 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-600">
                  Questions ({assignment.questions.length})
                </p>
                <ol className="space-y-6">
                  {assignment.questions.map((question) => (
                    <li key={question.index} className="packet-keep-together">
                      <div className="flex items-baseline gap-3">
                        <span className="w-6 shrink-0 font-mono text-sm font-semibold text-slate-900">
                          {question.index}.
                        </span>
                        <p className="min-w-0 flex-1 break-words text-[15px] font-medium leading-relaxed text-slate-950 print:text-[10.5pt]">
                          <InlineContent spans={question.promptSpans} />
                        </p>
                      </div>

                      <div
                        className="mt-2 pl-9"
                        aria-label={`Workspace for question ${question.index}`}
                      >
                        <p className="font-mono text-[9px] font-medium uppercase tracking-[0.14em] text-slate-400">
                          Response / Work
                        </p>
                        <div className="mt-0.5">
                          {Array.from({ length: question.workspaceLines }).map((_, lineIdx) => (
                            <div
                              key={lineIdx}
                              aria-hidden="true"
                              className="packet-writing-line"
                            />
                          ))}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          </div>
        );
      })}

      {/* Student-safe packet footer */}
      <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3 font-mono text-[10px] uppercase tracking-[0.12em] text-slate-500">
        <span>
          {packet.className}
          {packet.classSection ? ` · ${packet.classSection}` : ""}
        </span>
        <span>{packet.unitTitle}</span>
      </footer>
    </article>
  );
}

export function LessonPacketView({
  packet,
  meta,
}: {
  packet: PrintableLessonPacket;
  meta: PrintablePacketMeta;
}) {
  return (
    <div className="lesson-packet-root pb-10">
      <PrintToolbar meta={meta} saved={formatSavedTimestamp(meta.savedAtIso)} />
      <LessonPacketSheet packet={packet} />
    </div>
  );
}
