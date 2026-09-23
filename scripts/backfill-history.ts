// Rebuilds notify history from every jobs.json snapshot committed in the last
// RETENTION_DAYS and writes the keys the current snapshot no longer remembers to
// history.json, which the next run merges in (see mergeBackfill).
//
// Before retention existed, a posting that dropped out of a single run had its
// history deleted, so it alerted again whenever it came back. Git still has
// every snapshot, so the history is recoverable.
//
//   npx tsx scripts/backfill-history.ts

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { expandFirstSeen, type NotifyHistory } from "../src/notifyState.ts";
import type { JobsSnapshot } from "../src/types.ts";

const RETENTION_DAYS = 30;

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

const commits = git("log", "--reverse", "--format=%H", `--since=${RETENTION_DAYS} days ago`, "--", "jobs.json")
  .split("\n")
  .filter(Boolean);

const history: NotifyHistory = { firstSeen: {}, lastSeen: {} };
for (const commit of commits) {
  let snapshot: JobsSnapshot;
  try {
    snapshot = JSON.parse(git("show", `${commit}:jobs.json`));
  } catch {
    continue;
  }
  for (const [key, first] of Object.entries(expandFirstSeen(snapshot))) {
    const seen = snapshot.lastSeen?.[key] ?? snapshot.generatedAt;
    if (!history.firstSeen[key] || first < history.firstSeen[key]!) history.firstSeen[key] = first;
    if (!history.lastSeen[key] || seen > history.lastSeen[key]!) history.lastSeen[key] = seen;
  }
}

const current: JobsSnapshot = JSON.parse(readFileSync("jobs.json", "utf8"));
const known = expandFirstSeen(current);
const cutoff = new Date(Date.now() - RETENTION_DAYS * 86_400_000).toISOString();

const out: NotifyHistory = { firstSeen: {}, lastSeen: {} };
for (const key of Object.keys(history.firstSeen).sort()) {
  if (known[key] || history.lastSeen[key]! < cutoff) continue;
  out.firstSeen[key] = history.firstSeen[key]!;
  out.lastSeen[key] = history.lastSeen[key]!;
}

writeFileSync("history.json", JSON.stringify(out) + "\n");
console.log(
  `${commits.length} snapshots → ${Object.keys(out.firstSeen).length} forgotten keys written to history.json`,
);
