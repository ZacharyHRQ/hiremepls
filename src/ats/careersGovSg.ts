import type { Company, Job } from "../types.ts";

// Careers@Gov listings (Singapore public service), mirrored daily by GovTech
// into https://github.com/opengovsg/careersgovsg-jobs-data. One feed covers
// every agency; each listing names its own agency.
const DEFAULT_SOURCE_URL =
  "https://raw.githubusercontent.com/opengovsg/careersgovsg-jobs-data/main/data/job-listings.json";

interface CareersGovSgListing {
  platform?: string;
  jobId?: string;
  postingNo?: string;
  jobTitle?: string;
  agency?: string;
  location?: string;
  functionalArea?: string;
  experienceRequired?: string;
}

function listingUrl(l: CareersGovSgListing): string | null {
  if (l.platform === "hrp" && l.jobId && l.postingNo) {
    return `https://jobs.careers.gov.sg/jobs/hrp/${l.jobId}/${l.postingNo}`;
  }
  if (l.platform === "greenhouse" && l.jobId) {
    return `https://jobs.careers.gov.sg/jobs/greenhouse/${l.jobId}?gh_jid=${l.jobId}`;
  }
  if (l.platform === "workable" && l.postingNo) {
    return `https://apply.workable.com/j/${l.postingNo}`;
  }
  return null;
}

export function parseCareersGovSgListings(company: Company, listings: CareersGovSgListing[]): Job[] {
  const jobs: Job[] = [];
  for (const l of listings) {
    const title = l.jobTitle?.trim();
    const url = listingUrl(l);
    if (!title || !url) continue;
    jobs.push({
      id: ["careersgovsg", l.platform, l.jobId, l.postingNo].filter(Boolean).join(":"),
      title,
      url,
      location: l.location || "Singapore",
      department: [l.functionalArea, l.experienceRequired].filter(Boolean).join(" / "),
      company: l.agency || company.name,
    });
  }
  return jobs;
}

export async function fetchCareersGovSg(company: Company): Promise<Job[]> {
  const res = await fetch(company.sourceUrl ?? DEFAULT_SOURCE_URL, {
    headers: { "User-Agent": "hireme-bot" },
  });
  if (!res.ok) {
    throw new Error(`careersGovSg ${company.name}: HTTP ${res.status}`);
  }
  return parseCareersGovSgListings(company, (await res.json()) as CareersGovSgListing[]);
}
