import type { ApplicationForm } from "./form.ts";
import type { AnswerValue, PlannedAnswer } from "./plan.ts";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface SummaryInput {
  form: ApplicationForm;
  answers: PlannedAnswer[];
  unresolved: { key: string; reason: string }[];
  problems: { key: string; reason: string }[];
}

function show(value: AnswerValue): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  return value;
}

// Fields are numbered in form order; the number is how the applicant refers to
// a field when replying with a correction.
export function formatSummary({ form, answers, unresolved, problems }: SummaryInput): string {
  const answerByKey = new Map(answers.map((a) => [a.key, a]));
  const unresolvedByKey = new Map(unresolved.map((u) => [u.key, u.reason]));
  const problemByKey = new Map(problems.map((p) => [p.key, p.reason]));

  const lines = [`📝 <b>${escapeHtml(form.company)}</b> — ${escapeHtml(form.title)}`, `<a href="${form.jobUrl}">Job posting</a>`, ""];
  form.fields.forEach((field, i) => {
    const n = i + 1;
    const label = escapeHtml(field.label);
    const answer = answerByKey.get(field.key);
    const problem = problemByKey.get(field.key);
    const flag = problem ? ` ⚠️ ${escapeHtml(problem)}` : "";
    if (answer) {
      const text = escapeHtml(show(answer.value));
      lines.push(
        answer.source === "claude" && field.kind === "longtext"
          ? `${n}. ${label} ✍️${flag}\n${text}`
          : `${n}. ${label}: ${text}${answer.source === "claude" ? " ✍️" : ""}${flag}`,
      );
    } else if (unresolvedByKey.has(field.key)) {
      lines.push(`${n}. ${label} ❗ needs you — ${escapeHtml(unresolvedByKey.get(field.key)!)}`);
    } else {
      lines.push(`${n}. ${label}: (skipped)`);
    }
  });

  const firstUnresolved = form.fields.findIndex((f) => unresolvedByKey.has(f.key));
  lines.push(
    "",
    "✍️ = drafted by Claude",
    `Reply <code>${firstUnresolved >= 0 ? firstUnresolved + 1 : 1}: your answer</code> to set or change a field.`,
  );
  return lines.join("\n");
}

export function parseOverride(text: string): { index: number; answer: string } | null {
  const match = text.trim().match(/^(\d{1,3})\s*[:.)-]?\s+([\s\S]+)$|^(\d{1,3}):([\s\S]+)$/);
  if (!match) return null;
  const index = Number(match[1] ?? match[3]);
  const answer = (match[2] ?? match[4])!.trim();
  return answer ? { index, answer } : null;
}

// Telegram caps a message at 4096 characters.
export function chunkMessage(text: string, limit = 4000): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    const pieces = line.length > limit ? line.match(new RegExp(`[\\s\\S]{1,${limit}}`, "g"))! : [line];
    for (const piece of pieces) {
      const candidate = current ? `${current}\n${piece}` : piece;
      if (candidate.length > limit) {
        chunks.push(current);
        current = piece;
      } else {
        current = candidate;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
