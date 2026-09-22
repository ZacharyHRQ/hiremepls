import { describe, expect, test } from "bun:test";
import { computeNewJobs, expandFirstSeen } from "./notifyState.ts";
import type { Job, JobsSnapshot } from "./types.ts";

function job(overrides: Partial<Job>): Job {
  return {
    id: "canonical:aaa",
    title: "Software Engineer Intern",
    url: "https://greenhouse.io/foo/jobs/1",
    location: "Remote",
    department: "",
    company: "Foo",
    ...overrides,
  };
}

describe("expandFirstSeen", () => {
  test("indexes previously-seen jobs by both canonical id and normalized url", () => {
    const snapshot: JobsSnapshot = {
      generatedAt: "2026-01-01T00:00:00.000Z",
      companyCount: 1,
      okCount: 1,
      jobCount: 1,
      firstSeen: { "canonical:aaa": "2026-01-01T00:00:00.000Z" },
      jobs: [job({ id: "canonical:aaa" })],
      errors: [],
    };
    const expanded = expandFirstSeen(snapshot);
    expect(expanded["canonical:aaa"]).toBe("2026-01-01T00:00:00.000Z");
    expect(expanded["https://greenhouse.io/foo/jobs/1"]).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("computeNewJobs", () => {
  test("a genuinely new job (unseen id and url) is reported new", () => {
    const { newJobs } = computeNewJobs([job({})], {}, "2026-01-02T00:00:00.000Z");
    expect(newJobs).toHaveLength(1);
  });

  test("a job already seen under its current canonical id is not renotified", () => {
    const previousFirstSeen = { "canonical:aaa": "2026-01-01T00:00:00.000Z" };
    const { newJobs, firstSeen } = computeNewJobs(
      [job({ id: "canonical:aaa" })],
      previousFirstSeen,
      "2026-01-02T00:00:00.000Z",
    );
    expect(newJobs).toHaveLength(0);
    expect(firstSeen["canonical:aaa"]).toBe("2026-01-01T00:00:00.000Z");
  });

  // Regression case: a company-name correction (or any label change) changes
  // canonicalJobId's hash, so the job's `id` differs from what was recorded
  // last run — but it's the exact same posting (same URL), and must not be
  // renotified as if brand new.
  test("a job whose canonical id changed but whose URL was already seen is not renotified", () => {
    const previousFirstSeen = {
      "canonical:old-mislabeled-hash": "2026-01-01T00:00:00.000Z",
      "https://greenhouse.io/foo/jobs/1": "2026-01-01T00:00:00.000Z",
    };
    const { newJobs, firstSeen } = computeNewJobs(
      [job({ id: "canonical:new-corrected-hash", url: "https://greenhouse.io/foo/jobs/1" })],
      previousFirstSeen,
      "2026-01-02T00:00:00.000Z",
    );
    expect(newJobs).toHaveLength(0);
    expect(firstSeen["canonical:new-corrected-hash"]).toBe("2026-01-01T00:00:00.000Z");
    expect(firstSeen["https://greenhouse.io/foo/jobs/1"]).toBe("2026-01-01T00:00:00.000Z");
  });

  test("normalizes tracking params off the URL before comparing", () => {
    const previousFirstSeen = {
      "https://greenhouse.io/foo/jobs/1": "2026-01-01T00:00:00.000Z",
    };
    const { newJobs } = computeNewJobs(
      [job({ id: "canonical:zzz", url: "https://greenhouse.io/foo/jobs/1?gh_src=abc123" })],
      previousFirstSeen,
      "2026-01-02T00:00:00.000Z",
    );
    expect(newJobs).toHaveLength(0);
  });

  test("a posting already seen under its ATS requisition id is not renotified", () => {
    // The company career-page link was recorded last run; this run the same
    // requisition arrives as a Greenhouse embed link with a reworded title, so
    // neither the canonical id nor the URL matches — only the requisition id.
    const previousFirstSeen = {
      "greenhouse:8002998": "2026-01-01T00:00:00.000Z",
    };
    const { newJobs } = computeNewJobs(
      [
        job({
          id: "canonical:reworded",
          title: "Campus Data Engineer Intern",
          url: "https://boards.greenhouse.io/embed/job_app?token=8002998",
        }),
      ],
      previousFirstSeen,
      "2026-01-02T00:00:00.000Z",
    );
    expect(newJobs).toHaveLength(0);
  });

  test("a posting seen under a merged-away duplicate's key is not renotified", () => {
    // Last run dedupe kept the jumptrading.com copy and recorded the Greenhouse
    // copy as an alias. This run the Greenhouse copy wins the merge instead.
    const previousFirstSeen = {
      "https://www.jumptrading.com/hr/job?gh_jid=8002998": "2026-01-01T00:00:00.000Z",
    };
    const { newJobs, firstSeen } = computeNewJobs(
      [
        job({
          id: "canonical:other-copy",
          url: "https://greenhouse.io/embed/job_app?token=8002998",
          aliases: ["https://www.jumptrading.com/hr/job?gh_jid=8002998"],
        }),
      ],
      previousFirstSeen,
      "2026-01-02T00:00:00.000Z",
    );
    expect(newJobs).toHaveLength(0);
    expect(firstSeen["canonical:other-copy"]).toBe("2026-01-01T00:00:00.000Z");
  });

  test("keeps the oldest first-seen date when merged identities disagree", () => {
    const previousFirstSeen = {
      "canonical:aaa": "2026-01-05T00:00:00.000Z",
      "greenhouse:99": "2026-01-01T00:00:00.000Z",
    };
    const { firstSeen } = computeNewJobs(
      [job({ id: "canonical:aaa", url: "https://greenhouse.io/foo/jobs/99" })],
      previousFirstSeen,
      "2026-01-09T00:00:00.000Z",
    );
    expect(firstSeen["canonical:aaa"]).toBe("2026-01-01T00:00:00.000Z");
  });

  test("firstSeen output only retains keys for jobs in the current run", () => {
    const previousFirstSeen = {
      "canonical:aaa": "2026-01-01T00:00:00.000Z",
      "https://greenhouse.io/foo/jobs/1": "2026-01-01T00:00:00.000Z",
      "canonical:stale": "2025-12-01T00:00:00.000Z",
      "https://old.example.com/gone": "2025-12-01T00:00:00.000Z",
    };
    const { firstSeen } = computeNewJobs([job({ id: "canonical:aaa" })], previousFirstSeen, "2026-01-02T00:00:00.000Z");
    expect(Object.keys(firstSeen).sort()).toEqual(
      ["canonical:aaa", "https://greenhouse.io/foo/jobs/1", "greenhouse:1"].sort(),
    );
  });
});
