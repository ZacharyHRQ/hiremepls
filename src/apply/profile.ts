import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";

// Everything about the applicant. Lives in the gitignored apply-profile.json
// (copy apply-profile.example.json); never committed.
export interface Profile {
  firstName: string;
  lastName: string;
  preferredName?: string;
  email: string;
  phone: string;
  location: string;
  // Picked in Greenhouse's phone country dropdown, e.g. "United States".
  country?: string;
  linkedin?: string;
  github?: string;
  website?: string;
  pronouns?: string;
  resumePath: string;
  school?: string;
  degree?: string;
  major?: string;
  graduation?: string;
  workAuthorization: {
    authorizedUS: boolean;
    requiresSponsorship: boolean;
  };
  // Voluntary self-identification. Unset means decline to answer.
  eeo?: {
    gender?: string;
    race?: string;
    veteran?: string;
    disability?: string;
  };
  // Fixed answers for recurring questions, matched as a case-insensitive
  // substring of the question label. Checked before everything else.
  answers?: { match: string; answer: string }[];
  // Free-form background for Claude when drafting answers: interests, what you
  // want, things the resume doesn't say.
  about?: string;
}

export const PROFILE_PATH = process.env.APPLY_PROFILE ?? "apply-profile.json";

export async function loadProfile(path = PROFILE_PATH): Promise<Profile> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    throw new Error(`no profile at ${path} — copy apply-profile.example.json to ${path} and fill it in`);
  }
  const profile = JSON.parse(raw) as Profile;
  for (const key of ["firstName", "lastName", "email", "phone", "location", "resumePath"] as const) {
    if (!profile[key]) throw new Error(`profile ${path} is missing "${key}"`);
  }
  if (!profile.workAuthorization) throw new Error(`profile ${path} is missing "workAuthorization"`);
  if (!isAbsolute(profile.resumePath)) profile.resumePath = resolve(profile.resumePath);
  return profile;
}
