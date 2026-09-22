import { normalize } from "./dedupe.ts";
import type { Company, Job } from "./types.ts";

// ATS kinds whose URLs embed the org slug we already track in companies.json,
// so a mismatch between a source's claimed job.company and the slug's real
// owner is a reliable signal of an upstream data-quality bug (see the
// Citadel/Aquatic Capital Management mislabel this was built to catch).
const SLUG_ATS_KINDS = new Set([
  "greenhouse",
  "lever",
  "ashby",
  "workday",
  "smartrecruiters",
  "workable",
  "recruitee",
  "personio",
]);

const SLUG_PATTERNS: RegExp[] = [
  /greenhouse\.io\/embed\/job_app\?[^#]*\bfor=([a-z0-9-]+)/i,
  /(?:job-boards\.)?greenhouse\.io\/([a-z0-9-]+)/i,
  /jobs\.lever\.co\/([a-z0-9-]+)/i,
  /jobs\.ashbyhq\.com\/([a-z0-9-]+)/i,
];

function extractSlug(url: string): string | null {
  for (const pattern of SLUG_PATTERNS) {
    const match = url.match(pattern);
    if (match?.[1]) return match[1].toLowerCase();
  }
  return null;
}

function buildSlugToName(companies: Company[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const company of companies) {
    if (SLUG_ATS_KINDS.has(company.ats) && company.slug) {
      map.set(company.slug.toLowerCase(), company.name);
    }
  }
  return map;
}

export function reconcileCompanyNames(jobs: Job[], companies: Company[]): Job[] {
  const slugToName = buildSlugToName(companies);

  return jobs.map((job) => {
    const slug = extractSlug(job.url);
    if (!slug) return job;

    const trackedName = slugToName.get(slug);
    if (!trackedName || normalize(job.company) === normalize(trackedName)) return job;

    console.error(`reconcile: "${job.company}" -> "${trackedName}" (slug ${slug})`);
    return { ...job, company: trackedName };
  });
}
