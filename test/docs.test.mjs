import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { build, root, rules } from "./helpers.mjs";

const read = (file) => readFileSync(path.join(root, file), "utf8");
const ours = (cls) => cls.includes("-safe") || cls.startsWith("safe-");
// sm:max-h-dvh-safe-8 → max-h-dvh-safe-8: variants do not change whether a utility exists.
const base = (cls) => cls.split(":").at(-1);
const backticked = (text) => [...text.matchAll(/`([^`]+)`/g)].flatMap((m) => m[1].split(/\s+/));

/** Rows of the Markdown table that follows `heading` in `text`, as arrays of cells. */
function table(text, heading) {
  const start = text.indexOf(heading);
  assert.ok(start >= 0, `missing section ${heading}`);
  const rows = [];
  for (const line of text.slice(start).split("\n").slice(1)) {
    if (line.startsWith("|")) rows.push(line.split("|").slice(1, -1).map((c) => c.trim()));
    else if (rows.length) break;
  }
  return rows.slice(2); // header and separator
}

test("every safe class in the README examples exists", async () => {
  const classes = [...read("README.md").matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(ours).map(base);
  assert.ok(classes.length > 20);
  const r = rules(await build(classes));
  assert.deepEqual(classes.filter((c) => !r.has(c)), []);
});

test("every class llms.txt recommends exists", async () => {
  const classes = table(read("llms.txt"), "## Choosing a class").flatMap(([, use]) => backticked(use)).filter(ours).map(base);
  assert.ok(classes.length > 10, classes.join(" "));
  const r = rules(await build(classes));
  assert.deepEqual(classes.filter((c) => !r.has(c)), []);
});

test("the classes llms.txt lists as non-existent do not exist", async () => {
  // Skip rows about a meaning ("pt-safe-4 meaning …"), whose class does exist.
  const rows = table(read("llms.txt"), "## Classes that do not exist").filter(([wrong]) => !wrong.includes("meaning"));
  const wrong = rows.flatMap(([w]) => backticked(w)).filter(ours);
  // Patterns such as left-safe-{a}/{b} are not classes.
  const replacements = rows.flatMap(([, use]) => backticked(use)).filter((c) => ours(c) && !c.includes("{"));
  assert.ok(wrong.length > 15, wrong.join(" "));
  const r = rules(await build([...wrong, ...replacements]));
  assert.deepEqual(wrong.filter((c) => r.has(c)), []);
  assert.deepEqual(replacements.filter((c) => !r.has(c)), []);
});

test("the README summary lists every top-level section, and only real subsections, in order", () => {
  const readme = read("README.md").replace(/```[\s\S]*?```/g, ""); // headings inside code blocks do not count
  // GitHub's anchor: lowercase, punctuation removed, spaces turned into hyphens.
  const slug = (title) => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-");
  const sections = [];
  for (const [, level, title] of readme.matchAll(/^(##|###) (.+)$/gm)) {
    if (level === "##" && title !== "Summary") sections.push({ title, anchor: slug(title), children: [] });
    else if (level === "###" && sections.length) sections.at(-1).children.push({ title, anchor: slug(title) });
  }
  const start = readme.indexOf("## Summary");
  const summary = readme.slice(start, readme.indexOf("\n## ", start + 1));
  const entries = [...summary.matchAll(/^( *)\d+\. \[(.+)\]\(#(.+)\)$/gm)].map(([, indent, title, anchor]) => ({
    nested: indent.length > 0,
    title,
    anchor,
  }));
  // Every top-level section is listed, in order.
  const top = entries.filter((e) => !e.nested).map(({ title, anchor }) => ({ title, anchor }));
  assert.deepEqual(top, sections.map(({ title, anchor }) => ({ title, anchor })));
  // Subsections are optional, but each one listed must exist under its parent, in order.
  let parent = null;
  let last = -1;
  for (const e of entries) {
    if (!e.nested) {
      parent = sections.find((s) => s.anchor === e.anchor);
      last = -1;
      continue;
    }
    const index = parent.children.findIndex((c) => c.title === e.title && c.anchor === e.anchor);
    assert.ok(index > last, `"${e.title}" (#${e.anchor}) is not a subsection of "${parent.title}" listed in order`);
    last = index;
  }
});

test("the README figures use absolute URLs to files in the repository", () => {
  // npmjs.com does not resolve relative image paths, so the README links to the files on main.
  const prefix = "https://raw.githubusercontent.com/antoineboquet/tailwind-safe-insets/main/";
  const prose = read("README.md").replace(/```[\s\S]*?```/g, ""); // the HTML examples are not figures
  const urls = [...prose.matchAll(/\b(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(urls.length >= 6);
  for (const url of urls) {
    assert.ok(url.startsWith(prefix), `${url} should start with ${prefix}`);
    assert.ok(existsSync(path.join(root, url.slice(prefix.length))), `${url} points to a missing file`);
  }
});
