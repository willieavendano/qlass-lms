import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildPrintableLessonPacket } from "./lesson-print";
import { LessonPacketSheet } from "@/app/class/[id]/print/[runId]/lesson-packet-view";

describe("LessonPacketSheet rendered HTML", () => {
  it("renders student-facing layout, fields, points, workspace, page breaks, and escapes untrusted markup", () => {
    const packet = buildPrintableLessonPacket({
      className: "Physics",
      classSection: "Period 2",
      outlineTitle: "Uniform Circular Motion",
      lessonDate: "2027-01-07",
      dueDate: "2027-01-14",
      drafts: {
        material: {
          title: "Centripetal Force <script>alert(1)</script>",
          body: "Force points inward.\n\n- Check [OpenStax](https://openstax.org)\n- Ignore [XSS](javascript:alert(1))",
        },
        assignments: [
          {
            title: "Circular Track Warm-Up",
            instructions: "Show your work clearly.",
            points: 20,
            dueDate: "2027-01-12",
            questions: ["Explain how tension acts as a centripetal force."],
          },
          {
            title: "Ungraded Check-In",
            instructions: "Short reflection.",
            points: 0,
            questions: ["One question you still have?"],
          },
        ],
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(LessonPacketSheet, { packet })
    );

    expect(html).toContain("Physics · Period 2");
    expect(html).toContain("Uniform Circular Motion");
    expect(html).toContain("Reading &amp; Reference");
    expect(html).toContain("Name");
    expect(html).toContain("Date");
    expect(html).toContain("January 7, 2027");
    expect(html).toContain("Due January 14, 2027");
    expect(html).toContain("Due: January 12, 2027");
    expect(html).toContain("20 pts total");
    expect(html).toContain("/ 20 pts");
    expect(html).toContain("Practice · 0 pts");
    expect(html).not.toContain("/ 0 pts");
    expect(html).toContain("Circular Track Warm-Up");
    expect(html).toContain("Show your work clearly.");
    expect(html).toContain("packet-page-break");
    expect(html).toContain("packet-keep-together");
    expect(html).toContain("packet-writing-line");
    expect(html).toContain("https://openstax.org");
    expect(html).not.toContain("javascript:alert");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("avoids repeating the heading when material title equals unit title (manual unit)", () => {
    const packet = buildPrintableLessonPacket({
      className: "Honors Physics",
      drafts: {
        material: {
          title: "Energy Conservation Notes",
          body: "Mechanical energy is conserved when no non-conservative work occurs.",
        },
        assignments: [
          {
            title: "Track Energy Lab",
            instructions: "Record measurements.",
            points: 15,
            questions: ["Calculate potential energy at the top of the ramp."],
          },
        ],
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(LessonPacketSheet, { packet })
    );

    // Appears in H1 and footer, not duplicated as an extra H2 right below the masthead.
    expect(html.match(/Energy Conservation Notes/g)?.length).toBe(2);
    expect(html).not.toContain("<h2 class=\"packet-heading mt-1.5");
  });
});
