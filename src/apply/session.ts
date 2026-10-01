import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { ApplicationForm, ApplyTarget } from "./form.ts";
import { coerceAnswer, type PlannedAnswer } from "./plan.ts";

// One application awaiting the applicant's go-ahead.
export interface Session {
  id: string;
  chatId: string;
  form: ApplicationForm;
  answers: PlannedAnswer[];
  unresolved: { key: string; reason: string }[];
  problems: { key: string; reason: string }[];
  status: "pending" | "submitted" | "cancelled" | "failed";
  createdAt: string;
  // Summary messages sent for this session, so a reply to any of them
  // targets it.
  messageIds: number[];
}

export interface ApplyState {
  sessions: Record<string, Session>;
  // Applications actually submitted, keyed by `ats:slug:jobId`, so the same
  // job is never applied to twice.
  applied: Record<string, string>;
  telegramOffset: number;
}

export const STATE_PATH = ".apply/state.json";

export function targetKey(t: ApplyTarget): string {
  return `${t.ats}:${t.slug}:${t.jobId}`;
}

export async function loadState(path = STATE_PATH): Promise<ApplyState> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as ApplyState;
  } catch {
    return { sessions: {}, applied: {}, telegramOffset: 0 };
  }
}

export async function saveState(state: ApplyState, path = STATE_PATH): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(state, null, 2) + "\n");
}

export function canSubmit(session: Session): boolean {
  const answered = new Set(session.answers.map((a) => a.key));
  return session.status === "pending" && session.form.fields.every((f) => !f.required || answered.has(f.key));
}

// Sets field number `index` (1-based, as shown in the summary) from the
// applicant's reply. Returns an error message instead when the answer doesn't
// fit the field.
export function applyOverride(session: Session, index: number, text: string): string | null {
  const field = session.form.fields[index - 1];
  if (!field) return `There's no field ${index} — the summary has ${session.form.fields.length}.`;
  if (field.kind === "file") return `Field ${index} is a file upload; set it in your profile instead.`;

  const value = coerceAnswer(field, text);
  if (value === undefined) {
    const choices = field.kind === "boolean" ? "Yes or No" : field.options?.map((o) => o.label).join(" / ");
    return `"${text}" doesn't fit ${field.label}. Choose: ${choices}`;
  }
  session.answers = [
    ...session.answers.filter((a) => a.key !== field.key),
    { key: field.key, label: field.label, value, source: "user" },
  ];
  session.unresolved = session.unresolved.filter((u) => u.key !== field.key);
  session.problems = session.problems.filter((p) => p.key !== field.key);
  return null;
}
