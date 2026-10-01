import { describe, expect, test } from "bun:test";
import { planFromProfile } from "./plan.ts";
import type { ApplicationForm, FormField } from "./form.ts";
import type { Profile } from "./profile.ts";

const profile: Profile = {
  firstName: "Alex",
  lastName: "Tan",
  email: "alex@example.com",
  phone: "+1 415 555 0100",
  location: "San Francisco, CA",
  linkedin: "https://linkedin.com/in/alextan",
  github: "https://github.com/alextan",
  resumePath: "/tmp/resume.pdf",
  school: "National University of Singapore",
  graduation: "May 2027",
  workAuthorization: { authorizedUS: true, requiresSponsorship: false },
  answers: [{ match: "how did you hear", answer: "LinkedIn" }],
  about: "",
};

const yesNo = [
  { label: "Yes", value: "1" },
  { label: "No", value: "0" },
];

function form(fields: FormField[]): ApplicationForm {
  return {
    ats: "greenhouse",
    slug: "acme",
    jobId: "1",
    jobUrl: "",
    applyUrl: "",
    company: "Acme",
    title: "SWE Intern",
    description: "",
    fields,
  };
}

const field = (f: Partial<FormField> & Pick<FormField, "key" | "label" | "kind">): FormField => ({ required: true, ...f });

describe("planFromProfile", () => {
  test("fills identity, contact and link fields from the profile", () => {
    const { answers, needsDraft } = planFromProfile(
      form([
        field({ key: "first_name", label: "First Name", kind: "text" }),
        field({ key: "last_name", label: "Last Name", kind: "text" }),
        field({ key: "_systemfield_name", label: "Legal Name", kind: "text" }),
        field({ key: "email", label: "Email", kind: "email" }),
        field({ key: "phone", label: "Phone Number", kind: "phone" }),
        field({ key: "loc", label: "Where are you based?", kind: "location" }),
        field({ key: "q1", label: "LinkedIn Profile", kind: "text" }),
        field({ key: "q2", label: "Personal website or other links", kind: "text" }),
        field({ key: "resume", label: "Resume/CV", kind: "file" }),
      ]),
      profile,
    );
    expect(needsDraft).toEqual([]);
    expect(Object.fromEntries(answers.map((a) => [a.key, a.value]))).toEqual({
      first_name: "Alex",
      last_name: "Tan",
      _systemfield_name: "Alex Tan",
      email: "alex@example.com",
      phone: "+1 415 555 0100",
      loc: "San Francisco, CA",
      q1: "https://linkedin.com/in/alextan",
      q2: "https://github.com/alextan",
      resume: "/tmp/resume.pdf",
    });
    expect(answers.every((a) => a.source === "profile")).toBe(true);
  });

  test("answers work authorization and sponsorship selects and booleans", () => {
    const { answers } = planFromProfile(
      form([
        field({ key: "auth", label: "Are you legally authorized to work in the US?", kind: "select", options: yesNo }),
        field({ key: "visa", label: "Will you now or in the future require visa sponsorship?", kind: "boolean" }),
      ]),
      profile,
    );
    expect(answers.map((a) => [a.key, a.value])).toEqual([
      ["auth", "Yes"],
      ["visa", false],
    ]);
  });

  test("custom profile answers win, matched case-insensitively against the label", () => {
    const { answers } = planFromProfile(
      form([
        field({
          key: "src",
          label: "How did you hear about Acme?",
          kind: "select",
          options: [
            { label: "Referral", value: "1" },
            { label: "LinkedIn", value: "2" },
          ],
        }),
      ]),
      profile,
    );
    expect(answers[0]).toMatchObject({ key: "src", value: "LinkedIn", source: "profile" });
  });

  test("declines voluntary EEO questions by default", () => {
    const { answers } = planFromProfile(
      form([
        field({
          key: "gender",
          label: "Gender",
          kind: "select",
          required: false,
          eeo: true,
          options: [
            { label: "Male", value: "1" },
            { label: "Female", value: "2" },
            { label: "Decline To Self Identify", value: "3" },
          ],
        }),
      ]),
      profile,
    );
    expect(answers[0]).toMatchObject({ key: "gender", value: "Decline To Self Identify" });
  });

  test("sends required questions it can't answer to drafting, and skips optional ones", () => {
    const why = field({ key: "why", label: "Why do you want to work at Acme?", kind: "longtext" });
    const where = field({
      key: "where",
      label: "From where do you intend to work?",
      kind: "select",
      options: [
        { label: "San Francisco (Hybrid)", value: "1" },
        { label: "New York City (Hybrid)", value: "2" },
      ],
    });
    const pronouns = field({ key: "pronouns", label: "Pronouns", kind: "text", required: false });
    const { answers, needsDraft } = planFromProfile(form([why, where, pronouns]), profile);
    expect(answers).toEqual([]);
    expect(needsDraft.map((f) => f.key)).toEqual(["why", "where"]);
  });

  test("a profile answer that matches no option is left for drafting", () => {
    const { answers, needsDraft } = planFromProfile(
      form([
        field({
          key: "src",
          label: "How did you hear about us?",
          kind: "select",
          options: [{ label: "Referral", value: "1" }],
        }),
      ]),
      profile,
    );
    expect(answers).toEqual([]);
    expect(needsDraft.map((f) => f.key)).toEqual(["src"]);
  });
});
