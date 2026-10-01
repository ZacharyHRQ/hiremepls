import type { ApplicationForm, FormField } from "./form.ts";
import type { Profile } from "./profile.ts";

export type AnswerValue = string | string[] | boolean;

// One field's answer. Selects hold the chosen option's label (the filler picks
// by label, which is what the page shows); booleans hold true/false.
export interface PlannedAnswer {
  key: string;
  label: string;
  value: AnswerValue;
  source: "profile" | "claude" | "user";
}

export interface ProfilePlan {
  answers: PlannedAnswer[];
  // Fields the profile couldn't answer that still need one: every required
  // field, plus any field whose profile answer matched none of its options.
  needsDraft: FormField[];
}

type Rule = (field: FormField, profile: Profile) => string | boolean | undefined;

const yes = (b: boolean) => b;

// First match wins. Patterns run against the lowercased label; a few fields
// are keyed by their fixed ATS name instead.
const RULES: [RegExp, Rule][] = [
  [/^(legal )?first name|given name/, (_, p) => p.firstName],
  [/^(legal )?last name|surname|family name/, (_, p) => p.lastName],
  [/preferred (first )?name/, (_, p) => p.preferredName ?? p.firstName],
  [/^(full |legal )?name$/, (_, p) => `${p.firstName} ${p.lastName}`],
  [/linkedin/, (_, p) => p.linkedin],
  [/github/, (_, p) => p.github],
  [/website|portfolio|personal site|other links/, (_, p) => p.website ?? p.github],
  [/pronoun/, (_, p) => p.pronouns],
  [/cover letter/, () => undefined],
  [/resume|\bcv\b/, (f, p) => (f.kind === "file" ? p.resumePath : undefined)],
  [/\b(school|university|college|institution)/, (_, p) => p.school],
  [/\bmajor\b|field of study|discipline/, (_, p) => p.major],
  [/\bdegree\b/, (_, p) => p.degree],
  [/graduat/, (_, p) => p.graduation],
  [/sponsor/, (_, p) => yes(p.workAuthorization.requiresSponsorship)],
  [/authori[sz]ed to work|legally (authori[sz]ed|eligible)|eligible to work|right to work/, (_, p) => yes(p.workAuthorization.authorizedUS)],
  [/^(current )?(location|city)\b/, (_, p) => p.location],
];

const DECLINE = /decline|don.?t wish|do not wish|prefer not|not to (say|answer|disclose)|choose not/i;

const EEO_PREFS: [RegExp, keyof NonNullable<Profile["eeo"]>][] = [
  [/gender|sex\b/i, "gender"],
  [/race|ethnic/i, "race"],
  [/veteran/i, "veteran"],
  [/disab/i, "disability"],
];

function systemValue(field: FormField, profile: Profile): string | undefined {
  if (field.kind === "email") return profile.email;
  if (field.kind === "phone") return profile.phone;
  if (field.kind === "location") return profile.location;
  if (field.key === "_systemfield_name") return `${profile.firstName} ${profile.lastName}`;
  if (field.key === "_systemfield_resume") return profile.resumePath;
  return undefined;
}

function rawAnswer(field: FormField, profile: Profile): string | boolean | undefined {
  const label = field.label.toLowerCase();
  const custom = profile.answers?.find((a) => label.includes(a.match.toLowerCase()));
  if (custom) return custom.answer;

  const system = systemValue(field, profile);
  if (system !== undefined) return system;

  for (const [pattern, rule] of RULES) {
    if (pattern.test(label)) return rule(field, profile);
  }
  return undefined;
}

function pickOption(field: FormField, wanted: string): string | undefined {
  const options = field.options ?? [];
  const norm = (s: string) => s.trim().toLowerCase();
  return (
    options.find((o) => norm(o.label) === norm(wanted)) ??
    options.find((o) => norm(o.label).startsWith(norm(wanted)))
  )?.label;
}

// Coerces a raw profile answer to the field's shape, or undefined if it
// doesn't fit (a select with no matching option).
export function coerceAnswer(field: FormField, raw: string | boolean): AnswerValue | undefined {
  const asText = typeof raw === "boolean" ? (raw ? "Yes" : "No") : raw;
  switch (field.kind) {
    case "boolean":
      if (typeof raw === "boolean") return raw;
      if (/^(yes|y|true)$/i.test(raw.trim())) return true;
      if (/^(no|n|false)$/i.test(raw.trim())) return false;
      return undefined;
    case "select":
      return pickOption(field, asText);
    case "multiselect": {
      const picked = asText.split(/\s*[,;]\s*/).map((part) => pickOption(field, part));
      return picked.every(Boolean) ? (picked as string[]) : undefined;
    }
    default:
      return asText;
  }
}

function eeoAnswer(field: FormField, profile: Profile): string | undefined {
  const pref = EEO_PREFS.find(([pattern]) => pattern.test(field.label))?.[1];
  const wanted = pref ? profile.eeo?.[pref] : undefined;
  if (wanted) {
    const picked = pickOption(field, wanted);
    if (picked) return picked;
  }
  return field.options?.find((o) => DECLINE.test(o.label))?.label;
}

export function planFromProfile(form: ApplicationForm, profile: Profile): ProfilePlan {
  const answers: PlannedAnswer[] = [];
  const needsDraft: FormField[] = [];

  for (const field of form.fields) {
    if (field.eeo) {
      const value = eeoAnswer(field, profile);
      if (value) answers.push({ key: field.key, label: field.label, value, source: "profile" });
      else if (field.required) needsDraft.push(field);
      continue;
    }

    const raw = rawAnswer(field, profile);
    const value = raw === undefined || raw === "" ? undefined : coerceAnswer(field, raw);
    if (value !== undefined) {
      answers.push({ key: field.key, label: field.label, value, source: "profile" });
    } else if (field.required || raw !== undefined) {
      needsDraft.push(field);
    }
  }
  return { answers, needsDraft };
}
