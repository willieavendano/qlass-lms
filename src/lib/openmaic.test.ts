import { expect, it } from "vitest";
import { openMaicSource } from "./openmaic";

it("exports only lesson content and prevents embedded Markdown images or HTML", () => {
  const source = openMaicSource({
    material: { title: "Forces", body: "![link](https://example.com)\n<script>" },
    assignments: [{ title: "Experiment", points: 13, instructions: "Compare", questions: ["Why?"] }],
    privateComment: "internal",
  });
  expect(source).toContain("# Forces");
  expect(source).toContain("## 1. Experiment");
  expect(source).toContain("- Why");
  expect(source).not.toMatch(/internal|13|!\[|<script>/);
  expect(openMaicSource({})).toBeNull();
});
