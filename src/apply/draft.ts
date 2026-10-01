import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { ApplicationForm, FormField } from "./form.ts";
import { coerceAnswer, type PlannedAnswer } from "./plan.ts";
import type { Profile } from "./profile.ts";

const MODEL = "claude-opus-5-5";

const DraftSchema = z.object({
  answers: z.array(
    z.object({
      key: z.string(),
      answer: z.string(),
      // True when the question asks for a fact about the applicant that the
      // resume and profile don't establish — the applicant has to answer it.
      needsApplicantInput: z.boolean(),
      reason: z.string(),
    }),
  ),
});

export type DraftOutput = z.infer<typeof DraftSchema>;

export interface DraftResult {
  answers: PlannedAnswer[];
  // Fields the applicant must answer themselves, with why.
  unresolved: { field: FormField; reason: string }[];
}

const SYSTEM = `You fill in job application questions on behalf of an applicant, using only their resume and profile.

Rules:
- Never invent facts about the applicant. If a question asks for something the resume and profile don't establish (availability, willingness to relocate or work onsite, years of experience with a tool they don't list, start date, salary), set needsApplicantInput to true, leave answer empty, and say what's missing in reason.
- Free-text questions ("Why do you want to work here?", "Tell us about a project"): write in the applicant's first-person voice, specific to this company and role, grounded in concrete things from the resume. Plain prose, no headings or bullet points, no flattery or filler. Respect any length limit in the question; otherwise 60-150 words.
- Single-choice questions: answer must be exactly one of the listed option labels. Multi-choice: a comma-separated list of exact option labels. Yes/no questions: answer "Yes" or "No".
- Short factual text questions: answer briefly.
- Return one entry per question, using the question's key exactly.`;

function describeField(field: FormField): string {
  const kind =
    field.kind === "boolean"
      ? "yes/no"
      : field.kind === "select"
        ? `single choice: ${field.options!.map((o) => JSON.stringify(o.label)).join(", ")}`
        : field.kind === "multiselect"
          ? `multiple choice: ${field.options!.map((o) => JSON.stringify(o.label)).join(", ")}`
          : field.kind === "longtext"
            ? "free text"
            : "short text";
  return `- key: ${field.key}\n  question: ${JSON.stringify(field.label)}\n  type: ${kind}${field.required ? "" : "\n  optional"}`;
}

function profileSummary(profile: Profile): string {
  const lines = [
    `Name: ${profile.firstName} ${profile.lastName}`,
    `Location: ${profile.location}`,
    profile.school && `School: ${profile.school}`,
    profile.degree && `Degree: ${profile.degree}${profile.major ? `, ${profile.major}` : ""}`,
    profile.graduation && `Graduation: ${profile.graduation}`,
    `Authorized to work in the US: ${profile.workAuthorization.authorizedUS ? "yes" : "no"}`,
    `Requires visa sponsorship: ${profile.workAuthorization.requiresSponsorship ? "yes" : "no"}`,
    profile.linkedin && `LinkedIn: ${profile.linkedin}`,
    profile.github && `GitHub: ${profile.github}`,
    profile.website && `Website: ${profile.website}`,
    profile.about && `\nIn their own words:\n${profile.about}`,
  ];
  return lines.filter(Boolean).join("\n");
}

async function resumeBlock(path: string): Promise<Anthropic.Beta.BetaContentBlockParam> {
  const data = await readFile(path);
  if (extname(path).toLowerCase() === ".pdf") {
    return {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: data.toString("base64") },
      title: "Resume",
    };
  }
  return { type: "text", text: `Resume:\n${data.toString("utf8")}` };
}

// Validates the model's answers against each field's shape; anything that
// doesn't fit (or that the model flagged) goes back to the applicant.
export function applyDraft(fields: FormField[], draft: DraftOutput): DraftResult {
  const byKey = new Map(draft.answers.map((a) => [a.key, a]));
  const result: DraftResult = { answers: [], unresolved: [] };
  for (const field of fields) {
    const entry = byKey.get(field.key);
    if (!entry) {
      result.unresolved.push({ field, reason: "no draft returned" });
      continue;
    }
    if (entry.needsApplicantInput || !entry.answer.trim()) {
      result.unresolved.push({ field, reason: entry.reason || "needs your answer" });
      continue;
    }
    const value = coerceAnswer(field, entry.answer.trim());
    if (value === undefined) {
      result.unresolved.push({ field, reason: `draft "${entry.answer}" isn't one of the options` });
      continue;
    }
    result.answers.push({ key: field.key, label: field.label, value, source: "claude" });
  }
  return result;
}

export async function draftAnswers(
  form: ApplicationForm,
  fields: FormField[],
  profile: Profile,
  client = new Anthropic(),
): Promise<DraftResult> {
  if (fields.length === 0) return { answers: [], unresolved: [] };

  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "high", format: betaZodOutputFormat(DraftSchema) },
    system: SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          await resumeBlock(profile.resumePath),
          {
            type: "text",
            text: [
              `Applicant profile:\n${profileSummary(profile)}`,
              `Company: ${form.company}\nRole: ${form.title}\n\nJob description:\n${form.description || "(not available)"}`,
              `Questions to answer:\n${fields.map(describeField).join("\n")}`,
            ].join("\n\n---\n\n"),
          },
        ],
      },
    ],
  });

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    return {
      answers: [],
      unresolved: fields.map((field) => ({ field, reason: `drafting failed (${response.stop_reason})` })),
    };
  }
  return applyDraft(fields, response.parsed_output);
}
