import { describe, expect, test } from "bun:test";
import { chunkMessage, formatSummary, parseOverride } from "./summary.ts";
import type { ApplicationForm } from "./form.ts";

const form: ApplicationForm = {
  ats: "ashby",
  slug: "acme",
  jobId: "1",
  jobUrl: "https://jobs.ashbyhq.com/acme/1",
  applyUrl: "https://jobs.ashbyhq.com/acme/1/application",
  company: "Acme & Co",
  title: "SWE <Intern>",
  description: "",
  fields: [
    { key: "name", label: "Name", kind: "text", required: true },
    { key: "why", label: "Why Acme?", kind: "longtext", required: true },
    { key: "onsite", label: "Open to onsite?", kind: "boolean", required: true },
    { key: "pronouns", label: "Pronouns", kind: "text", required: false },
  ],
};

describe("formatSummary", () => {
  const text = formatSummary({
    form,
    answers: [
      { key: "name", label: "Name", value: "Alex Tan", source: "profile" },
      { key: "why", label: "Why Acme?", value: "I like <parsers> & docs.", source: "claude" },
    ],
    unresolved: [{ key: "onsite", reason: "onsite preference unknown" }],
    problems: [],
  });

  test("numbers every field and escapes HTML", () => {
    expect(text).toContain("<b>Acme &amp; Co</b> — SWE &lt;Intern&gt;");
    expect(text).toContain("1. Name: Alex Tan");
    expect(text).toContain("2. Why Acme? ✍️\nI like &lt;parsers&gt; &amp; docs.");
    expect(text).toContain("3. Open to onsite? ❗ needs you — onsite preference unknown");
    expect(text).toContain("4. Pronouns: (skipped)");
  });

  test("tells the applicant how to fix fields", () => {
    expect(text).toContain("Reply <code>3: your answer</code>");
  });
});

describe("parseOverride", () => {
  test("reads `N: answer` and `N answer`", () => {
    expect(parseOverride("3: Yes")).toEqual({ index: 3, answer: "Yes" });
    expect(parseOverride("12 I'd love to\nwork there")).toEqual({ index: 12, answer: "I'd love to\nwork there" });
  });

  test("ignores anything else", () => {
    expect(parseOverride("https://jobs.ashbyhq.com/acme/1")).toBeNull();
    expect(parseOverride("3:")).toBeNull();
  });
});

describe("chunkMessage", () => {
  test("splits on line boundaries under the limit", () => {
    const chunks = chunkMessage(["a".repeat(30), "b".repeat(30), "c".repeat(30)].join("\n"), 70);
    expect(chunks).toEqual(["a".repeat(30) + "\n" + "b".repeat(30), "c".repeat(30)]);
  });

  test("hard-splits a single line longer than the limit", () => {
    expect(chunkMessage("x".repeat(25), 10)).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });
});
