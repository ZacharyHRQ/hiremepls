import { canonicalJobId, identityKeys, roleKey } from "./dedupe.ts";
import type { Job, JobsSnapshot } from "./types.ts";

type FirstSeenState = Record<string, string>;

// A job's persistent identity for "have we notified this before" purposes
// isn't just its canonical id — that hash includes the company name, and
// company names can change between runs (a mislabel gets corrected, an
// upstream aggregator retitles a listing, ...). The URL is the more durable
// anchor: the same posting keeps the same apply link even when its label
// wobbles. The ATS requisition id is more durable still, and `aliases` carries
// the identity of every duplicate row that dedupe merged into this one — so if
// a later run keeps a different source's copy of the posting (because this
// run's winner went down, or scored lower), it's still recognized as seen.
// Track all of them so a relabel never looks like a brand-new posting.
//
// The role key rides along so a role already alerted for one city stays quiet
// when the employer opens the same role in another city under a fresh
// requisition.
function jobKeys(job: Job): string[] {
  return [...new Set([job.id, ...identityKeys(job), ...(job.aliases ?? []), roleKey(job)])];
}

// A brand-new role usually lands in several cities in the same run. Send it once:
// the first posting (callers pass them best-first) carries the alert, with every
// city listed.
export function groupByRole(jobs: Job[]): Job[] {
  const groups = new Map<string, Job[]>();
  for (const job of jobs) {
    const key = roleKey(job);
    groups.set(key, [...(groups.get(key) ?? []), job]);
  }
  return [...groups.values()].map(([lead, ...rest]) => {
    const locations = [...new Set([lead!, ...rest].map((j) => j.location).filter(Boolean))];
    return rest.length === 0 ? lead! : { ...lead!, location: locations.join(" / ") };
  });
}

export interface NotifyHistory {
  firstSeen: FirstSeenState;
  lastSeen: FirstSeenState;
}

// Postings that disappeared before retention existed had their history
// deleted, so they alerted again on their return. `history.json` rebuilds that
// history from past snapshots in git (see scripts/backfill-history.ts). Live
// state always wins: the backfill only fills in keys it has never heard of, and
// once carried forward by one run it has nothing left to add.
export function mergeBackfill(
  firstSeen: FirstSeenState,
  lastSeen: FirstSeenState,
  history: NotifyHistory,
): NotifyHistory {
  const merged: NotifyHistory = { firstSeen: { ...firstSeen }, lastSeen: { ...lastSeen } };
  for (const [key, ts] of Object.entries(history.firstSeen)) {
    if (merged.firstSeen[key]) continue;
    merged.firstSeen[key] = ts;
    const seen = history.lastSeen[key];
    if (seen) merged.lastSeen[key] = seen;
  }
  return merged;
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

// How long a posting's history outlives the posting itself. Long enough that no
// realistic source outage forgets it, short enough that the snapshot does not
// grow without bound and a genuine repost months later can still alert.
const RETENTION_DAYS = 30;

// Returns the keys that were *absent* this run, not every key seen. The result
// is persisted next to a ~2MB snapshot on every run, and recording only
// absences keeps it small: a key this map doesn't mention was present, so it
// was last seen at its own snapshot's generatedAt.

export function computeNewJobs(
  jobs: Job[],
  previousFirstSeen: FirstSeenState,
  generatedAt: string,
  previousLastSeen: FirstSeenState = {},
  previousGeneratedAt: string = generatedAt,
): { newJobs: Job[]; firstSeen: FirstSeenState; lastSeen: FirstSeenState } {
  const firstSeen: FirstSeenState = {};
  const lastSeen: FirstSeenState = {};
  const newJobs: Job[] = [];

  const cutoff = new Date(Date.parse(generatedAt) - RETENTION_DAYS * 86_400_000).toISOString();

  // Carry history forward for postings that aren't in this run. Sources flake —
  // a board answering with an empty list for one run used to erase every
  // posting it owns, so all of them re-alerted the moment it recovered.
  // Expiry is judged on when a key was last *seen*, never on when it was first
  // seen, or a long-lived posting would age out from under us and re-alert.
  for (const [key, ts] of Object.entries(previousFirstSeen)) {
    // Absent from previousLastSeen means the previous run had it, so it was
    // last seen when that run ran. Falling back to *this* run's clock instead
    // would renew a long-dead key on every run and it would never expire.
    const seen = previousLastSeen[key] ?? previousGeneratedAt;
    if (seen < cutoff) continue;
    firstSeen[key] = ts;
    lastSeen[key] = seen;
  }

  for (const job of jobs) {
    const keys = jobKeys(job);
    // Take the oldest timestamp any of this posting's identities carries, not
    // just the first one found: two keys can both be known with different
    // first-seen dates once merged rows bring their history together.
    const timestamps = keys.map((k) => previousFirstSeen[k]).filter(Boolean).sort();
    const existingTs = timestamps[0];
    const ts = existingTs ?? generatedAt;
    if (!existingTs) newJobs.push(job);
    for (const key of keys) {
      firstSeen[key] = ts;
      // Present, so it carries no absence record.
      delete lastSeen[key];
    }
  }

  return { newJobs, firstSeen, lastSeen };
}
