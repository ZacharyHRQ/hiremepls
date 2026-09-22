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

  // The duplicate-alert bug that survived the dedupe fix: sources flake. The
  // Goldman board returned 7 roles, then 0, then 7 again within hours. Dropping
  // history for anything missing from the current run meant every posting a
  // flaky source owns re-alerted the moment the source came back.
  test("keeps history for a job missing from this run so a flaky source cannot re-alert it", () => {
    const first = computeNewJobs([job({})], {}, "2026-01-01T00:00:00.000Z");
    expect(first.newJobs).toHaveLength(1);

    // The source returns nothing at all this run.
    const outage = computeNewJobs([], first.firstSeen, "2026-01-01T06:00:00.000Z", first.lastSeen);
    expect(outage.firstSeen["canonical:aaa"]).toBe("2026-01-01T00:00:00.000Z");

    // ...and comes back. The posting is not new.
    const back = computeNewJobs([job({})], outage.firstSeen, "2026-01-01T12:00:00.000Z", outage.lastSeen);
    expect(back.newJobs).toHaveLength(0);
    expect(back.firstSeen["canonical:aaa"]).toBe("2026-01-01T00:00:00.000Z");
  });

  test("a posting first seen long ago but still live keeps its history", () => {
    const previousFirstSeen = { "canonical:aaa": "2025-01-01T00:00:00.000Z" };
    const previousLastSeen = { "canonical:aaa": "2026-01-01T00:00:00.000Z" };
    const { newJobs, firstSeen } = computeNewJobs(
      [job({})],
      previousFirstSeen,
      "2026-01-02T00:00:00.000Z",
      previousLastSeen,
    );
    expect(newJobs).toHaveLength(0);
    expect(firstSeen["canonical:aaa"]).toBe("2025-01-01T00:00:00.000Z");
  });

  // Retention is bounded so the snapshot cannot grow forever: a posting that
  // has been gone longer than the window is forgotten, and a genuine repost
  // months later is allowed to alert again.
  test("forgets keys that have been absent longer than the retention window", () => {
    const previousFirstSeen = {
      "canonical:aaa": "2026-01-01T00:00:00.000Z",
      "canonical:long-gone": "2025-01-01T00:00:00.000Z",
    };
    const previousLastSeen = {
      "canonical:aaa": "2026-03-01T00:00:00.000Z",
      "canonical:long-gone": "2025-11-01T00:00:00.000Z",
    };
    const { firstSeen } = computeNewJobs(
      [job({})],
      previousFirstSeen,
      "2026-03-02T00:00:00.000Z",
      previousLastSeen,
    );
    expect(firstSeen["canonical:aaa"]).toBe("2026-01-01T00:00:00.000Z");
    expect(firstSeen["canonical:long-gone"]).toBeUndefined();
  });

  // Existing snapshots predate lastSeen. Treating those keys as last seen now
  // gives them a full window instead of pruning them all on the upgrade run.
  test("treats a snapshot with no lastSeen as fully current rather than expired", () => {
    const previousFirstSeen = { "canonical:ancient": "2020-01-01T00:00:00.000Z" };
    const { firstSeen } = computeNewJobs([job({})], previousFirstSeen, "2026-01-02T00:00:00.000Z");
    expect(firstSeen["canonical:ancient"]).toBe("2020-01-01T00:00:00.000Z");
  });

  // lastSeen is persisted on every run, so it records only what it must: the
  // keys *missing* from this run. Anything absent from it was current as of the
  // run that wrote it.
  test("records absence only, leaving keys present in this run out of lastSeen", () => {
    const { lastSeen } = computeNewJobs([job({})], {}, "2026-01-02T00:00:00.000Z");
    expect(lastSeen["canonical:aaa"]).toBeUndefined();
  });

  test("pins a key's absence to the run it vanished in", () => {
    const first = computeNewJobs([job({})], {}, "2026-01-01T00:00:00.000Z");
    const gone = computeNewJobs([], first.firstSeen, "2026-01-02T00:00:00.000Z", first.lastSeen, "2026-01-01T00:00:00.000Z");
    expect(gone.lastSeen["canonical:aaa"]).toBe("2026-01-01T00:00:00.000Z");
  });

  // The trap in recording absence only: if each run re-defaulted a missing key
  // to "current", it would be renewed forever and never expire.
  test("expires a key that stays absent run after run", () => {
    let firstSeen: Record<string, string> = {};
    let lastSeen: Record<string, string> = {};
    let previousAt = "2026-01-01T00:00:00.000Z";

    const seed = computeNewJobs([job({})], {}, previousAt);
    firstSeen = seed.firstSeen;
    lastSeen = seed.lastSeen;

    for (let day = 1; day <= 40; day++) {
      const at = new Date(Date.parse("2026-01-01T00:00:00.000Z") + day * 86_400_000).toISOString();
      const r = computeNewJobs([], firstSeen, at, lastSeen, previousAt);
      firstSeen = r.firstSeen;
      lastSeen = r.lastSeen;
      previousAt = at;
    }

    expect(firstSeen["canonical:aaa"]).toBeUndefined();
    expect(Object.keys(lastSeen)).toHaveLength(0);
  });
});
