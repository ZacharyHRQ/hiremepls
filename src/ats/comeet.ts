import type { Company, Job } from "../types.ts";

// Comeet's careers API needs the company uid and a public token, both of which
// the employer's own careers page embeds — so the company entry carries the
// full positions URL as `sourceUrl`.

interface ComeetPosition {
  uid: string;
  name?: string;
  department?: string | null;
  location?: { name?: string | null; city?: string | null; country?: string | null } | null;
  workplace_type?: string | null;
  url_active_page?: string | null;
  url_comeet_hosted_page?: string | null;
}

export function parseComeetPositions(company: Company, positions: ComeetPosition[]): Job[] {
  const jobs: Job[] = [];
  for (const p of positions) {
    // The hosted page always exists and always carries the position uid in
    // its path; the "active" page is sometimes the employer's own site.
    const url = p.url_comeet_hosted_page || p.url_active_page;
    if (!p.name?.trim() || !url) continue;
    jobs.push({
      id: `comeet:${company.slug}:${p.uid}`,
      title: p.name.trim(),
      url,
      location: p.location?.name || p.workplace_type || "",
      department: p.department ?? "",
      company: company.name,
    });
  }
  return jobs;
}

export async function fetchComeet(company: Company): Promise<Job[]> {
  if (!company.sourceUrl) {
    throw new Error(`comeet ${company.name}: missing sourceUrl`);
  }
  const res = await fetch(company.sourceUrl, { headers: { "User-Agent": "hireme-bot" } });
  if (!res.ok) {
    throw new Error(`comeet ${company.slug}: HTTP ${res.status}`);
  }
  return parseComeetPositions(company, (await res.json()) as ComeetPosition[]);
}
