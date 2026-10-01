import { describe, expect, test } from "bun:test";
import { applyDraft } from "./draft.ts";
import type { FormField } from "./form.ts";

const fields: FormField[] = [
  { key: "why", label: "Why Acme?", kind: "longtext", required: true },
  { key: "onsite", label: "Open to 5 days onsite?", kind: "boolean", required: true },
  {
    key: "where",
    label: "Where will you work?",
    kind: "select",
    required: true,
    options: [
      { label: "San Francisco", value: "1" },
      { label: "New York", value: "2" },
    ],
  },
  { key: "missing", label: "Anything else?", kind: "text", required: true },
];

describe("applyDraft", () => {
  test("keeps valid drafts and sends flagged, off-option or missing ones back to the applicant", () => {
    const result = applyDraft(fields, {
      answers: [
        { key: "why", answer: "I build parsers.", needsApplicantInput: false, reason: "" },
        { key: "onsite", answer: "", needsApplicantInput: true, reason: "onsite preference unknown" },
        { key: "where", answer: "Boston", needsApplicantInput: false, reason: "" },
      ],
    });
    expect(result.answers).toEqual([{ key: "why", label: "Why Acme?", value: "I build parsers.", source: "claude" }]);
    expect(result.unresolved.map((u) => [u.field.key, u.reason])).toEqual([
      ["onsite", "onsite preference unknown"],
      ["where", 'draft "Boston" isn\'t one of the options'],
      ["missing", "no draft returned"],
    ]);
  });

  test("coerces yes/no and exact option labels", () => {
    const result = applyDraft(fields.slice(1, 3), {
      answers: [
        { key: "onsite", answer: "Yes", needsApplicantInput: false, reason: "" },
        { key: "where", answer: "New York", needsApplicantInput: false, reason: "" },
      ],
    });
    expect(result.answers.map((a) => [a.key, a.value])).toEqual([
      ["onsite", true],
      ["where", "New York"],
    ]);
  });
});
