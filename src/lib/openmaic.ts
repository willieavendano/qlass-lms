import { unitDraftsSchema } from "./agent/schemas";

// Escape Markdown punctuation in authored text. Only this formatter can add
// headings and lists. Never serialize the run, prompts, reviewer or class.
function plain(text: string) {
  return text.replace(/[\x00-\x1f]+/g, " ").replace(/([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "\\$1");
}

export function openMaicSource(value: unknown): string | null {
  const parsed = unitDraftsSchema.safeParse(value);
  if (!parsed.success) return null;
  const { material, assignments } = parsed.data;
  const lines = ["# " + plain(material.title), "", ...material.body.split(/\r?\n/).map(plain)];
  assignments.forEach((a, index) => {
    lines.push("", "## " + (index + 1) + ". " + plain(a.title), "", plain(a.instructions), "");
    a.questions.forEach((question) => lines.push("- " + plain(question)));
  });
  return lines.join("\n") + "\n";
}
