import { canonicalJobId, stripTracking } from "./dedupe.ts";
import type { Job, JobsSnapshot } from "./types.ts";

type FirstSeenState = Record<string, string>;

// A job's persistent identity for "have we notified this before" purposes
// isn't just its canonical id — that hash includes the company name, and
// company names can change between runs (a mislabel gets corrected, an
// upstream aggregator retitles a listing, ...). The URL is the more durable
// anchor: the same posting keeps the same apply link even when its label
// wobbles. Track both so a relabel never looks like a brand-new posting.
function jobKeys(job: Job): string[] {
  const keys = [job.id, stripTracking(job.url)];
  return [...new Set(keys)];
}

export function expandFirstSeen(snapshot: JobsSnapshot): FirstSeenState {
  const firstSeen: FirstSeenState = {};

  const record = (key: string, ts: string) => {
    if (!firstSeen[key] || ts < firstSeen[key]) firstSeen[key] = ts;
  };

  for (const [id, ts] of Object.entries(snapshot.firstSeen ?? {})) {
    record(id, ts);
  }

  for (const job of snapshot.jobs ?? []) {
    const ts = snapshot.firstSeen[job.id];
    if (!ts) continue;
    for (const key of jobKeys({ ...job, id: canonicalJobId(job) })) {
      record(key, ts);
    }
  }

  return firstSeen;
}

export function computeNewJobs(
  jobs: Job[],
  previousFirstSeen: FirstSeenState,
  generatedAt: string,
): { newJobs: Job[]; firstSeen: FirstSeenState } {
  const firstSeen: FirstSeenState = {};
  const newJobs: Job[] = [];

  for (const job of jobs) {
    const keys = jobKeys(job);
    const existingTs = keys.map((k) => previousFirstSeen[k]).find(Boolean);
    const ts = existingTs ?? generatedAt;
    if (!existingTs) newJobs.push(job);
    for (const key of keys) firstSeen[key] = ts;
  }

  return { newJobs, firstSeen };
}
