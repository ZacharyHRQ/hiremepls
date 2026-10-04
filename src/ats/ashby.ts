import type { Company, Job } from "../types.ts";

interface AshbyJob {
  id: string;
  title: string;
  jobUrl: string;
  location?: string;
  locationName?: string;
  department?: string;
  departmentName?: string;
  team?: string;
  employmentType?: string;
}

interface AshbyBoardPosting {
  id: string;
  title: string;
  teamId?: string | null;
  locationName?: string | null;
}

const JOB_BOARD_QUERY = `query ApiJobBoardWithTeams($organizationHostedJobsPageName: String!) {
  jobBoard: jobBoardWithTeams(organizationHostedJobsPageName: $organizationHostedJobsPageName) {
    teams { id name }
    jobPostings { id title teamId locationName }
  }
}`;

// Some employers (e.g. Whatnot) switch off the public posting API while their
// hosted board at jobs.ashbyhq.com keeps working off this GraphQL endpoint.
async function fetchHostedBoard(company: Company): Promise<Job[] | null> {
  const res = await fetch("https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobBoardWithTeams", {
    method: "POST",
    headers: { "User-Agent": "hireme-bot", "Content-Type": "application/json" },
    body: JSON.stringify({
      operationName: "ApiJobBoardWithTeams",
      variables: { organizationHostedJobsPageName: company.slug },
      query: JOB_BOARD_QUERY,
    }),
  });
  if (!res.ok) return null;
  const board = ((await res.json()) as {
    data?: { jobBoard?: { teams: { id: string; name: string }[]; jobPostings: AshbyBoardPosting[] } | null };
  }).data?.jobBoard;
  if (!board) return null;

  const teams = new Map(board.teams.map((t) => [t.id, t.name]));
  return board.jobPostings.map((p) => ({
    id: p.id,
    title: p.title,
    url: `https://jobs.ashbyhq.com/${encodeURIComponent(company.slug)}/${p.id}`,
    location: p.locationName ?? "",
    department: (p.teamId && teams.get(p.teamId)) || "",
    company: company.name,
  }));
}

export async function fetchAshby(company: Company): Promise<Job[]> {
  const url = `https://api.ashbyhq.com/posting-api/job-board/${company.slug}`;
  const res = await fetch(url, { headers: { "User-Agent": "hireme-bot" } });
  if (!res.ok) {
    const hosted = res.status === 404 ? await fetchHostedBoard(company) : null;
    if (hosted) return hosted;
    throw new Error(`ashby ${company.slug}: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { jobs: AshbyJob[] };
  return data.jobs.map((j) => ({
    id: j.id,
    title: j.title,
    url: j.jobUrl,
    location: j.location ?? j.locationName ?? "",
    department: j.departmentName ?? j.department ?? j.team ?? "",
    company: company.name,
  }));
}
