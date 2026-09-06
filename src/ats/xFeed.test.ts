import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchXFeed } from "./xFeed.ts";
import type { Company } from "../types.ts";

const company: Company = { name: "Full Stack Jobs (X)", ats: "xAccount", slug: "fullstackjob-x", handle: "fullstackjob" };

describe("fetchXFeed", () => {
  let dir: string;
  let snapshotPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "x-jobs-"));
    snapshotPath = join(dir, "x-jobs.json");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("returns the jobs recorded for the company's slug", async () => {
    await writeFile(
      snapshotPath,
      JSON.stringify({
        "fullstackjob-x": {
          scrapedAt: "2026-01-01T00:00:00.000Z",
          jobs: [
            {
              id: "123",
              title: "We're hiring a backend engineer intern!",
              url: "https://x.com/fullstackjob/status/123",
              location: "",
              department: "",
              company: "Full Stack Jobs (X)",
            },
          ],
        },
      }),
    );
    const jobs = await fetchXFeed(company, snapshotPath);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe("123");
  });

  test("returns an empty array when the company's slug isn't in the snapshot", async () => {
    await writeFile(snapshotPath, JSON.stringify({ "some-other-slug": { scrapedAt: "x", jobs: [] } }));
    const jobs = await fetchXFeed(company, snapshotPath);
    expect(jobs).toEqual([]);
  });

  test("returns an empty array when the snapshot file doesn't exist", async () => {
    const jobs = await fetchXFeed(company, join(dir, "does-not-exist.json"));
    expect(jobs).toEqual([]);
  });
});
