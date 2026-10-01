import { describe, expect, test } from "bun:test";
import { canonicalJobId, dedupeJobs, normalizeLocation, roleKey, sourceJobId } from "./dedupe.ts";
import type { Job } from "./types.ts";

function job(overrides: Partial<Job>): Job {
  return {
    id: "raw-1",
    title: "Software Engineer Intern",
    url: "https://job-boards.greenhouse.io/foo/jobs/1",
    location: "New York, NY",
    department: "",
    company: "Foo",
    ...overrides,
  };
}

describe("sourceJobId", () => {
  test("pulls the same greenhouse requisition out of every link shape", () => {
    const expected = "greenhouse:8002998";
    expect(sourceJobId("https://job-boards.greenhouse.io/drweng/jobs/8002998")).toBe(expected);
    expect(sourceJobId("https://boards.greenhouse.io/embed/job_app?token=8002998")).toBe(expected);
    expect(sourceJobId("https://www.jumptrading.com/hr/job?gh_jid=8002998")).toBe(expected);
    expect(sourceJobId("https://stripe.com/jobs/search?gh_jid=8002998")).toBe(expected);
  });

  test("reads the position uid out of a comeet job link", () => {
    expect(sourceJobId("https://www.comeet.com/jobs/vastdata/43.001/account-executive---austin-tx/6D.76F")).toBe(
      "comeet:43.001:6D.76F",
    );
  });

  test("treats a lever apply link as the posting it applies to", () => {
    const bare = "https://jobs.lever.co/palantir/2e6b0ac8-83e9-4be5-a3aa-cf319f751728";
    expect(sourceJobId(`${bare}/apply`)).toBe(sourceJobId(bare));
  });

  test("distinguishes different requisitions on the same board", () => {
    expect(sourceJobId("https://jobs.smartrecruiters.com/Foo/102104667")).not.toBe(
      sourceJobId("https://jobs.smartrecruiters.com/Foo/102105305"),
    );
  });

  test("reads a workday requisition through the -N suffix a second career site adds", () => {
    const base = "https://emcins.wd5.myworkdayjobs.com";
    expect(sourceJobId(`${base}/EMC_Careers/job/Iowa/Intern---Software-Engineering_R6557-1`)).toBe(
      sourceJobId(`${base}/EMC_Internships/job/Iowa/Intern---Software-Engineering_R6557`),
    );
  });

  test("reads numeric workday requisitions, which the R-prefix rule used to miss", () => {
    const base = "https://kla.wd1.myworkdayjobs.com";
    const a = sourceJobId(`${base}/UR/job/Milpitas-CA/Algorithm-Engineering-Intern_2641392-1`);
    expect(a).not.toBeNull();
    expect(a).toBe(sourceJobId(`${base}/Search/job/Milpitas-CA/Algorithm-Engineering-Intern_2641392-2`));
  });

  test("keeps year-prefixed workday requisitions distinct from their neighbours", () => {
    const base = "https://fnb.wd5.myworkdayjobs.com/FNBCORP/job/Hermitage-PA";
    const a = sourceJobId(`${base}/Summer-2027-Data-Engineering-Intern_2026-01714`);
    expect(a).not.toBeNull();
    expect(a).not.toBe(sourceJobId(`${base}/Summer-2027-Data-Engineering-Intern_2026-01713`));
  });

  test("scopes a workday requisition to its tenant, whose small R numbers collide", () => {
    expect(sourceJobId("https://foo.wd1.myworkdayjobs.com/ext/job/X/Intern_R1234")).not.toBe(
      sourceJobId("https://bar.wd5.myworkdayjobs.com/ext/job/X/Intern_R1234"),
    );
  });

  test("returns null for links with no recognizable requisition id", () => {
    expect(sourceJobId("https://example.com/careers")).toBeNull();
    expect(sourceJobId("not a url")).toBeNull();
  });
});

describe("normalizeLocation", () => {
  test("collapses common shorthand onto one spelling", () => {
    expect(normalizeLocation("NYC")).toBe(normalizeLocation("New York, NY"));
    expect(normalizeLocation("SF")).toBe(normalizeLocation("San Francisco, CA"));
    expect(normalizeLocation("Washington, D.C.")).toBe(normalizeLocation("Washington, DC"));
    expect(normalizeLocation("London, United Kingdom")).toBe(normalizeLocation("London, UK"));
  });

  test("folds accents, spelled-out states, and trailing countries", () => {
    expect(normalizeLocation("Montréal")).toBe(normalizeLocation("Montreal, QC, Canada"));
    expect(normalizeLocation("Chicago, Illinois")).toBe(normalizeLocation("Chicago, IL"));
    expect(normalizeLocation("Seattle, Washington, United States")).toBe(
      normalizeLocation("Seattle, WA"),
    );
  });

  test("treats a multi-location posting as the same set regardless of order", () => {
    expect(normalizeLocation("Seattle, WA / San Francisco, CA")).toBe(
      normalizeLocation("San Francisco, CA / Seattle, WA"),
    );
    expect(normalizeLocation("Chicago, IL / NYC")).toBe(normalizeLocation("New York, NY; Chicago"));
  });

  // Same city name, different place — these must never be merged.
  test("keeps genuinely different cities apart", () => {
    expect(normalizeLocation("Cambridge, MA")).not.toBe(normalizeLocation("Cambridge, UK"));
    expect(normalizeLocation("Dublin, CA")).not.toBe(normalizeLocation("Dublin, Ireland"));
    expect(normalizeLocation("Vancouver, WA")).not.toBe(normalizeLocation("Vancouver, BC, Canada"));
    expect(normalizeLocation("Washington, PA")).not.toBe(normalizeLocation("Washington, DC"));
  });
});

describe("canonicalJobId", () => {
  test("is stable across location spellings of the same posting", () => {
    expect(canonicalJobId(job({ location: "NYC" }))).toBe(
      canonicalJobId(job({ location: "New York, NY" })),
    );
  });

  test("still separates the same role in different cities", () => {
    expect(canonicalJobId(job({ location: "Denver, CO" }))).not.toBe(
      canonicalJobId(job({ location: "NYC" })),
    );
  });
});

describe("dedupeJobs", () => {
  test("merges one requisition reached through two different boards", () => {
    const result = dedupeJobs([
      job({
        company: "Jump Trading",
        title: "Campus Data Engineer (Intern)",
        location: "Chicago",
        url: "https://www.jumptrading.com/hr/job?gh_jid=8002998",
      }),
      job({
        company: "Jump Trading",
        title: "Campus Data Engineer Intern",
        location: "Chicago, IL",
        url: "https://boards.greenhouse.io/embed/job_app?token=8002998",
      }),
    ]);
    expect(result).toHaveLength(1);
  });

  test("merges a lever posting with its own apply link", () => {
    const bare = "https://jobs.lever.co/palantir/2e6b0ac8-83e9-4be5-a3aa-cf319f751728";
    const result = dedupeJobs([
      job({ company: "Palantir", location: "New York, NY", url: bare }),
      job({ company: "Palantir", location: "NYC", url: `${bare}/apply` }),
    ]);
    expect(result).toHaveLength(1);
  });

  test("merges rows that share a canonical key but no requisition id", () => {
    const result = dedupeJobs([
      job({ location: "NYC", url: "https://careers.example.com/a" }),
      job({ location: "New York, NY", url: "https://careers.example.com/b" }),
    ]);
    expect(result).toHaveLength(1);
  });

  // Two rows that each match a *different* key of the same third row have to
  // end up in one group, not three — otherwise the posting still alerts twice.
  test("collapses a chain linked through separate keys transitively", () => {
    const result = dedupeJobs([
      job({ location: "NYC", url: "https://careers.example.com/a" }),
      job({ location: "NYC", url: "https://job-boards.greenhouse.io/foo/jobs/55" }),
      job({ location: "Remote", url: "https://stripe.com/jobs/search?gh_jid=55" }),
    ]);
    expect(result).toHaveLength(1);
  });

  // Merging backfills the empty location, so the surviving row's canonical
  // hash matches neither input's — a third row spelling that same
  // company/title/location has to still land in the group.
  test("matches a later row against the merged row's own canonical key", () => {
    const result = dedupeJobs([
      job({
        title: "Software Engineer Intern",
        location: "",
        url: "https://job-boards.greenhouse.io/foo/jobs/42",
      }),
      job({
        title: "SWE Intern - Summer",
        location: "NYC",
        url: "https://www.linkedin.com/jobs/view/9?gh_jid=42",
      }),
      job({
        title: "Software Engineer Intern",
        location: "New York, NY",
        url: "https://careers.example.com/z",
      }),
    ]);
    expect(result).toHaveLength(1);
  });

  // Jane Street (and Apple, ByteDance, Honeywell, TI, Intuit) publish the same
  // requisition on their own career site as well as the ATS board, and word the
  // title differently on each ("Software Engineering Intern" vs "Software
  // Engineer Intern") — so neither the canonical hash nor a board-specific
  // requisition parse ties them together. The number in the career-site path is
  // the same requisition id, and scoping it to the company makes it safe to use.
  test("merges a career-site link that repeats the requisition id in its path", () => {
    const result = dedupeJobs([
      job({
        company: "Jane Street",
        title: "Software Engineering Intern",
        location: "NYC",
        url: "https://job-boards.greenhouse.io/janestreet/jobs/8419303002",
      }),
      job({
        company: "Jane Street",
        title: "Software Engineer Intern",
        location: "New York, NY",
        url: "https://www.janestreet.com/join-jane-street/position/8419303002/",
      }),
    ]);
    expect(result).toHaveLength(1);
  });

  test("matches a career-site number against the same requisition on workday", () => {
    const result = dedupeJobs([
      job({
        company: "Cisco",
        title: "Compiler Software Engineer 1 - Core Platform Software and Toolchains",
        location: "Austin, TX",
        url: "https://careers.cisco.com/global/en/job/2025313",
      }),
      job({
        company: "Cisco",
        title: "Software Engineer Compiler 1",
        location: "Austin, TX",
        url: "https://cisco.wd5.myworkdayjobs.com/cisco_careers/job/Austin-Texas-US/Software-Engineer-Complier-I_2025313",
      }),
    ]);
    expect(result).toHaveLength(1);
  });

  test("scopes a bare path number to its company so unrelated boards never collide", () => {
    const result = dedupeJobs([
      job({ company: "Foo", url: "https://foo.example.com/careers/1234567" }),
      job({ company: "Bar", url: "https://bar.example.com/careers/1234567" }),
    ]);
    expect(result).toHaveLength(2);
  });

  // Apple hangs a per-city suffix off one requisition (`200676912-3715`), so the
  // number alone is NOT an identity there — only a segment that is *entirely*
  // digits counts, which keeps these two cities apart.
  test("ignores a compound path segment that only starts with a requisition id", () => {
    const result = dedupeJobs([
      job({
        company: "Apple",
        title: "Software Engineering Intern",
        location: "Shanghai",
        url: "https://jobs.apple.com/en-us/details/200676912-3715/software-engineering-intern",
      }),
      job({
        company: "Apple",
        title: "Software Engineering Intern",
        location: "Shenzhen",
        url: "https://jobs.apple.com/en-us/details/200676912-3435/software-engineering-intern",
      }),
    ]);
    expect(result).toHaveLength(2);
  });

  test("ignores short path numbers that are page or category ids, not requisitions", () => {
    const result = dedupeJobs([
      job({ company: "Foo", title: "SWE Intern", location: "NYC", url: "https://foo.example.com/jobs/2751" }),
      job({ company: "Foo", title: "Data Intern", location: "Austin, TX", url: "https://foo.example.com/jobs/2751/apply-now" }),
    ]);
    expect(result).toHaveLength(2);
  });

  test("keeps distinct postings distinct", () => {
    const result = dedupeJobs([
      job({ location: "Denver, CO", url: "https://jobs.lever.co/palantir/aaa" }),
      job({ location: "NYC", url: "https://jobs.lever.co/palantir/bbb" }),
    ]);
    expect(result).toHaveLength(2);
  });

  test("prefers the direct board link and backfills missing fields", () => {
    const result = dedupeJobs([
      job({
        location: "",
        department: "Engineering",
        url: "https://www.linkedin.com/jobs/view/1?gh_jid=77",
      }),
      job({
        location: "NYC",
        department: "",
        url: "https://job-boards.greenhouse.io/foo/jobs/77",
      }),
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]!.url).toBe("https://job-boards.greenhouse.io/foo/jobs/77");
    expect(result[0]!.department).toBe("Engineering");
    expect(result[0]!.location).toBe("NYC");
  });

  test("records the dropped row's keys as aliases so it can't resurface later", () => {
    const [merged] = dedupeJobs([
      job({
        title: "Campus Data Engineer (Intern)",
        location: "Chicago",
        url: "https://www.jumptrading.com/hr/job?gh_jid=8002998",
      }),
      job({
        title: "Campus Data Engineer Intern",
        location: "Chicago, IL",
        url: "https://boards.greenhouse.io/embed/job_app?token=8002998",
      }),
    ]);
    expect(merged!.aliases).toContain("https://www.jumptrading.com/hr/job?gh_jid=8002998");
  });

  test("leaves aliases off a job that never merged with anything", () => {
    const [only] = dedupeJobs([job({})]);
    expect(only!.aliases).toBeUndefined();
  });
});

describe("roleKey", () => {
  test("is shared by one role posted separately for each city", () => {
    const nyc = job({ title: "Summer Analyst Intern - Engineering", location: "NYC", company: "Goldman Sachs" });
    const dallas = job({ ...nyc, location: "Dallas, TX", url: "https://higher.gs.com/roles/171553" });
    expect(roleKey(nyc)).toBe(roleKey(dallas));
  });

  test("ignores word order, season, and engineer/engineering wording", () => {
    expect(roleKey(job({ title: "Software Engineer Intern" }))).toBe(
      roleKey(job({ title: "Intern - Software Engineering (Summer 2027)" })),
    );
  });

  test("keeps different roles and different companies apart", () => {
    expect(roleKey(job({ title: "Software Engineer Intern" }))).not.toBe(
      roleKey(job({ title: "Data Scientist Intern" })),
    );
    expect(roleKey(job({ company: "Foo" }))).not.toBe(roleKey(job({ company: "Bar" })));
    expect(roleKey(job({ title: "Software Engineer Intern" }))).not.toBe(
      roleKey(job({ title: "Software Engineer" })),
    );
  });
});
