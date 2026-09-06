import { readFile } from "node:fs/promises";
import type { Company, Job } from "../types.ts";

const DEFAULT_SNAPSHOT_PATH = "data/x-jobs.json";

interface XSnapshotEntry {
  scrapedAt: string;
  jobs: Job[];
}

type XSnapshot = Record<string, XSnapshotEntry>;

// X (Twitter) accounts are scraped locally, not in CI — GitHub Actions runs
// from datacenter IPs that X permanently blocks. `scripts/x-poll.ts` is run
// by hand (cron/launchd on a real machine) and commits its results here; this
// fetcher just reads whatever was last scraped, so a stale or missing
// snapshot degrades to "no jobs from this source" instead of a hard failure.
export async function fetchXFeed(
  company: Company,
  snapshotPath: string = DEFAULT_SNAPSHOT_PATH,
): Promise<Job[]> {
  let snapshot: XSnapshot;
  try {
    snapshot = JSON.parse(await readFile(snapshotPath, "utf8")) as XSnapshot;
  } catch {
    return [];
  }

  return snapshot[company.slug]?.jobs ?? [];
}
