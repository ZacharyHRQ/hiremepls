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

// Keyed by ATS as well as slug: slugs are only unique within one ATS, and a
// generic one (`unify`, `warp`) tracked on Ashby can belong to an unrelated
// employer on Lever.
const SLUG_PATTERNS: [ats: string, pattern: RegExp][] = [
  ["greenhouse", /greenhouse\.io\/embed\/job_app\?[^#]*\bfor=([a-z0-9-]+)/i],
  ["greenhouse", /(?:job-boards\.)?greenhouse\.io\/([a-z0-9-]+)/i],
  ["lever", /jobs\.lever\.co\/([a-z0-9-]+)/i],
  // Ashby board names can contain spaces (`Flock%20Safety`), so take the whole
  // path segment and decode it.
  ["ashby", /jobs\.ashbyhq\.com\/([^/?#]+)/i],
];

function decodeSlug(slug: string): string {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

function extractSlugKey(url: string): string | null {
  for (const [ats, pattern] of SLUG_PATTERNS) {
    const match = url.match(pattern);
    if (match?.[1]) return `${ats}:${decodeSlug(match[1]).toLowerCase()}`;
  }
  return null;
}

function buildSlugToName(companies: Company[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const company of companies) {
    if (SLUG_ATS_KINDS.has(company.ats) && company.slug) {
      map.set(`${company.ats}:${company.slug.toLowerCase()}`, company.name);
    }
  }
  return map;
}

export function reconcileCompanyNames(jobs: Job[], companies: Company[]): Job[] {
  const slugToName = buildSlugToName(companies);

  return jobs.map((job) => {
    const slug = extractSlugKey(job.url);
    if (!slug) return job;

    const trackedName = slugToName.get(slug);
    if (!trackedName || normalize(job.company) === normalize(trackedName)) return job;

    console.error(`reconcile: "${job.company}" -> "${trackedName}" (slug ${slug})`);
    return { ...job, company: trackedName };
  });
}
