import { describe, expect, test } from "bun:test";
import { applyOverride, canSubmit, type Session } from "./session.ts";

function session(): Session {
  return {
    id: "s1",
    chatId: "1",
    form: {
      ats: "ashby",
      slug: "acme",
      jobId: "1",
      jobUrl: "",
      applyUrl: "",
      company: "Acme",
      title: "SWE",
      description: "",
      fields: [
        { key: "name", label: "Name", kind: "text", required: true },
        { key: "onsite", label: "Open to onsite?", kind: "boolean", required: true },
        {
          key: "where",
          label: "Office",
          kind: "select",
          required: false,
          options: [
            { label: "SF", value: "1" },
            { label: "NYC", value: "2" },
          ],
        },
        { key: "resume", label: "Resume", kind: "file", required: true },
      ],
    },
    answers: [
      { key: "name", label: "Name", value: "Alex", source: "profile" },
      { key: "resume", label: "Resume", value: "/r.pdf", source: "profile" },
    ],
    unresolved: [{ key: "onsite", reason: "unknown" }],
    problems: [],
    status: "pending",
    createdAt: "",
    messageIds: [],
  };
}

describe("applyOverride", () => {
  test("answers an unresolved field and unblocks submitting", () => {
    const s = session();
    expect(canSubmit(s)).toBe(false);
    expect(applyOverride(s, 2, "yes")).toBeNull();
    expect(s.answers.find((a) => a.key === "onsite")).toMatchObject({ value: true, source: "user" });
    expect(s.unresolved).toEqual([]);
    expect(canSubmit(s)).toBe(true);
  });

  test("replaces an existing answer", () => {
    const s = session();
    expect(applyOverride(s, 1, "Alexandra")).toBeNull();
    expect(s.answers.filter((a) => a.key === "name")).toEqual([
      { key: "name", label: "Name", value: "Alexandra", source: "user" },
    ]);
  });

  test("rejects answers that don't fit, unknown numbers and file fields", () => {
    const s = session();
    expect(applyOverride(s, 3, "Boston")).toBe('"Boston" doesn\'t fit Office. Choose: SF / NYC');
    expect(applyOverride(s, 2, "maybe")).toBe('"maybe" doesn\'t fit Open to onsite?. Choose: Yes or No');
    expect(applyOverride(s, 9, "x")).toBe("There's no field 9 — the summary has 4.");
    expect(applyOverride(s, 4, "x")).toBe("Field 4 is a file upload; set it in your profile instead.");
  });
});
