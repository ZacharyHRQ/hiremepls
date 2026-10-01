import type { Company, Job } from "../types.ts";

// One application form, normalized across ATSes so answer planning and the
// Telegram summary don't care where it came from. Only the browser filler
// (src/apply/fill.ts) knows each ATS's DOM.

export type ApplyAts = "greenhouse" | "ashby";

export interface ApplyTarget {
  ats: ApplyAts;
  slug: string;
  jobId: string;
}

export type FieldKind =
  | "text"
  | "longtext"
  | "email"
  | "phone"
  | "file"
  | "select"
  | "multiselect"
  | "boolean"
  | "location";

export interface FormOption {
  label: string;
  value: string;
}

export interface FormField {
  key: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  options?: FormOption[];
  // Voluntary EEO / demographic question: answered from the profile's EEO
  // preferences, never drafted.
  eeo?: boolean;
}

export interface ApplicationForm extends ApplyTarget {
  jobUrl: string;
  applyUrl: string;
  company: string;
  title: string;
  description: string;
  fields: FormField[];
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export function applyTargetFromUrl(url: string): ApplyTarget | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  let match: RegExpMatchArray | null;

  if (host.endsWith("greenhouse.io")) {
    const forSlug = parsed.searchParams.get("for");
    const token = parsed.searchParams.get("token") ?? parsed.searchParams.get("gh_jid");
    if (forSlug && token && /^\d+$/.test(token)) return { ats: "greenhouse", slug: forSlug.toLowerCase(), jobId: token };
    if ((match = parsed.pathname.match(/^\/([a-z0-9-]+)\/jobs\/(\d+)/i))) {
      return { ats: "greenhouse", slug: match[1]!.toLowerCase(), jobId: match[2]! };
    }
  }
  if (host === "jobs.ashbyhq.com" && (match = parsed.pathname.match(new RegExp(`^/([^/]+)/(${UUID})`, "i")))) {
    return { ats: "ashby", slug: decodeURIComponent(match[1]!).toLowerCase(), jobId: match[2]!.toLowerCase() };
  }
  return null;
}

// Greenhouse employers often link their own career site with only `?gh_jid=`;
// the board slug then has to come from the company we track it under.
export function applyTargetForJob(job: Job, companies: Company[]): ApplyTarget | null {
  const direct = applyTargetFromUrl(job.url);
  if (direct) return direct;

  let ghJid: string | null = null;
  try {
    ghJid = new URL(job.url).searchParams.get("gh_jid");
  } catch {
    return null;
  }
  if (!ghJid || !/^\d+$/.test(ghJid)) return null;
  const company = companies.find((c) => c.ats === "greenhouse" && c.name === job.company && c.slug);
  return company ? { ats: "greenhouse", slug: company.slug.toLowerCase(), jobId: ghJid } : null;
}

// Telegram caps callback_data at 64 bytes.
const CALLBACK_PREFIX = "apply";
const ATS_CODE: Record<ApplyAts, string> = { greenhouse: "g", ashby: "a" };

export function encodeApplyTarget(target: ApplyTarget): string | null {
  const data = [CALLBACK_PREFIX, ATS_CODE[target.ats], target.slug, target.jobId].join("|");
  return new TextEncoder().encode(data).length <= 64 ? data : null;
}

export function decodeApplyTarget(data: string): ApplyTarget | null {
  const [prefix, code, slug, jobId] = data.split("|");
  if (prefix !== CALLBACK_PREFIX || !slug || !jobId) return null;
  const ats = (Object.keys(ATS_CODE) as ApplyAts[]).find((a) => ATS_CODE[a] === code);
  return ats ? { ats, slug, jobId } : null;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

export function htmlToText(html: string): string {
  return decodeEntities(
    decodeEntities(html)
      .replace(/<(br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "• ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

// ---- Greenhouse ----------------------------------------------------------

interface GreenhouseField {
  name: string;
  type: string;
  values?: { label: string; value: string | number }[];
}

interface GreenhouseQuestion {
  label: string;
  required: boolean;
  fields: GreenhouseField[];
}

interface GreenhouseJob {
  id: number;
  title: string;
  absolute_url: string;
  company_name?: string;
  content?: string;
  questions?: GreenhouseQuestion[];
  location_questions?: GreenhouseQuestion[];
  compliance?: { type: string; questions: GreenhouseQuestion[] }[] | null;
}

function greenhouseKind(question: GreenhouseQuestion, field: GreenhouseField, isLocation: boolean): FieldKind | null {
  if (field.type === "input_hidden") return null; // lat/long, set by the location widget
  if (isLocation) return "location";
  switch (field.type) {
    case "input_file":
      return "file";
    case "textarea":
      return "longtext";
    case "multi_value_single_select":
      return "select";
    case "multi_value_multi_select":
      return "multiselect";
    case "input_text":
      if (field.name === "email") return "email";
      if (field.name === "phone") return "phone";
      return /\blocation\b/i.test(question.label) && field.name === "location" ? "location" : "text";
    default:
      return null;
  }
}

function greenhouseFields(questions: GreenhouseQuestion[], extra: Partial<FormField> = {}, isLocation = false): FormField[] {
  const fields: FormField[] = [];
  for (const q of questions) {
    // Resume/cover letter offer a file input plus a paste-text alternative;
    // the first field is the primary one.
    const field = q.fields[0];
    if (!field) continue;
    const kind = greenhouseKind(q, field, isLocation);
    if (!kind) continue;
    const options = field.values?.length
      ? field.values.map((v) => ({ label: v.label, value: String(v.value) }))
      : undefined;
    fields.push({ key: field.name, label: q.label.trim(), kind, required: q.required, ...(options ? { options } : {}), ...extra });
  }
  return fields;
}

export function parseGreenhouseForm(job: GreenhouseJob, slug: string): ApplicationForm {
  const jobId = String(job.id);
  return {
    ats: "greenhouse",
    slug,
    jobId,
    jobUrl: job.absolute_url,
    applyUrl: `https://job-boards.greenhouse.io/${slug}/jobs/${jobId}`,
    company: job.company_name ?? slug,
    title: job.title,
    description: htmlToText(job.content ?? ""),
    fields: [
      ...greenhouseFields(job.questions ?? []),
      ...greenhouseFields(job.location_questions ?? [], {}, true),
      ...greenhouseFields((job.compliance ?? []).flatMap((c) => c.questions), { eeo: true }),
    ],
  };
}

export async function fetchGreenhouseForm(slug: string, jobId: string): Promise<ApplicationForm> {
  const res = await fetch(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${jobId}?questions=true`, {
    headers: { "User-Agent": "hireme-bot" },
  });
  if (!res.ok) throw new Error(`greenhouse ${slug}/${jobId}: HTTP ${res.status}`);
  return parseGreenhouseForm((await res.json()) as GreenhouseJob, slug);
}

// ---- Ashby ---------------------------------------------------------------

interface AshbyFormField {
  path: string;
  title?: string;
  type: string;
  selectableValues?: { label: string; value: string }[];
}

interface AshbyPostingResponse {
  data?: {
    jobPosting?: {
      id: string;
      title: string;
      applicationForm?: { sections: { fieldEntries: { field: AshbyFormField; isRequired: boolean }[] }[] };
    } | null;
  };
  errors?: { message: string }[];
}

const ASHBY_KINDS: Record<string, FieldKind> = {
  String: "text",
  Email: "email",
  Phone: "phone",
  LongText: "longtext",
  File: "file",
  Boolean: "boolean",
  Location: "location",
  ValueSelect: "select",
  MultiValueSelect: "multiselect",
  Number: "text",
  Date: "text",
};

export function parseAshbyForm(
  response: AshbyPostingResponse,
  meta: { slug: string; jobId: string; company: string; description: string },
): ApplicationForm {
  const posting = response.data?.jobPosting;
  if (!posting) {
    throw new Error(`ashby ${meta.slug}/${meta.jobId}: ${response.errors?.[0]?.message ?? "posting not found"}`);
  }
  const fields: FormField[] = [];
  for (const section of posting.applicationForm?.sections ?? []) {
    for (const entry of section.fieldEntries) {
      const { field } = entry;
      const kind = ASHBY_KINDS[field.type];
      if (!kind || !field.path) continue;
      const options = field.selectableValues?.length
        ? field.selectableValues.map((v) => ({ label: v.label, value: v.value }))
        : undefined;
      fields.push({
        key: field.path,
        label: (field.title ?? field.path).trim(),
        kind,
        required: entry.isRequired,
        ...(options ? { options } : {}),
      });
    }
  }
  const jobUrl = `https://jobs.ashbyhq.com/${meta.slug}/${meta.jobId}`;
  return {
    ats: "ashby",
    slug: meta.slug,
    jobId: meta.jobId,
    jobUrl,
    applyUrl: `${jobUrl}/application`,
    company: meta.company,
    title: posting.title,
    description: meta.description,
    fields,
  };
}

const ASHBY_POSTING_QUERY = `query ApiJobPosting($organizationHostedJobsPageName: String!, $jobPostingId: String!) {
  jobPosting(organizationHostedJobsPageName: $organizationHostedJobsPageName, jobPostingId: $jobPostingId) {
    id title
    applicationForm { sections { fieldEntries { ... on FormFieldEntry { id field isRequired } } } }
  }
}`;

export async function fetchAshbyForm(slug: string, jobId: string, company: string): Promise<ApplicationForm> {
  const [formRes, boardRes] = await Promise.all([
    fetch("https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "hireme-bot" },
      body: JSON.stringify({
        operationName: "ApiJobPosting",
        variables: { organizationHostedJobsPageName: slug, jobPostingId: jobId },
        query: ASHBY_POSTING_QUERY,
      }),
    }),
    // The description isn't on the form query; the public board has it.
    fetch(`https://api.ashbyhq.com/posting-api/job-board/${slug}`, { headers: { "User-Agent": "hireme-bot" } }),
  ]);
  if (!formRes.ok) throw new Error(`ashby ${slug}/${jobId}: HTTP ${formRes.status}`);
  const board = boardRes.ok
    ? ((await boardRes.json()) as { jobs: { id: string; descriptionPlain?: string }[] })
    : { jobs: [] };
  const description = board.jobs.find((j) => j.id === jobId)?.descriptionPlain ?? "";
  return parseAshbyForm((await formRes.json()) as AshbyPostingResponse, { slug, jobId, company, description });
}

export async function fetchApplicationForm(target: ApplyTarget, companies: Company[]): Promise<ApplicationForm> {
  if (target.ats === "greenhouse") return fetchGreenhouseForm(target.slug, target.jobId);
  const company = companies.find((c) => c.ats === "ashby" && c.slug.toLowerCase() === target.slug)?.name ?? target.slug;
  return fetchAshbyForm(target.slug, target.jobId, company);
}
