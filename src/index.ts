import { readFile, writeFile } from "node:fs/promises";
import { fetchGreenhouse } from "./ats/greenhouse.ts";
import { fetchLever } from "./ats/lever.ts";
import { fetchAshby } from "./ats/ashby.ts";
import { fetchWorkday } from "./ats/workday.ts";
import { fetchSimplify } from "./ats/simplify.ts";
import { fetchVanshb03 } from "./ats/vanshb03.ts";
import { fetchGithubMarkdown } from "./ats/githubMarkdown.ts";
import { fetchGithubJson } from "./ats/githubJson.ts";
import { fetchCareersGovSg } from "./ats/careersGovSg.ts";
import { fetchComeet } from "./ats/comeet.ts";
import { fetchRipplingAlgolia } from "./ats/ripplingAlgolia.ts";
import { fetchSmartRecruiters } from "./ats/smartrecruiters.ts";
import { fetchWorkable } from "./ats/workable.ts";
import { fetchAmazon } from "./ats/amazon.ts";
import { fetchRecruitee } from "./ats/recruitee.ts";
import { fetchPersonio } from "./ats/personio.ts";
import { fetchWebview } from "./ats/webview.ts";
import { fetchXFeed } from "./ats/xFeed.ts";
import { fetchLuma } from "./ats/luma.ts";
import {
  isEarlyCareer,
  isSoftwareEngineering,
  passesLocation,
  parseLocationFilter,
} from "./filter.ts";
import { dedupeJobs } from "./dedupe.ts";
import { reconcileCompanyNames } from "./reconcileCompany.ts";
import { buildTopTier, isTopTier } from "./tier.ts";
import { isBoardEvent, isTechEvent } from "./events.ts";
import {
  computeNewJobs,
  expandFirstSeen,
  groupByRole,
  mergeBackfill,
  type NotifyHistory,
} from "./notifyState.ts";
import { compareJobsByScore, scoreJobs } from "./rank.ts";
import { sendJob, sendText } from "./notifier.ts";
import { renderMarkdown } from "./render/markdown.ts";
import { filterLive, type LivenessCache } from "./liveness.ts";
import type {
  Company,
  CompanyHealth,
  Job,
  JobsSnapshot,
  SeenState,
  SnapshotError,
} from "./types.ts";

const SEEN_PATH = "seen.json";
const HISTORY_PATH = "history.json";
const COMPANIES_PATH = "companies.json";
const JOBS_PATH = "jobs.json";
const MARKDOWN_PATH = "JOBS.md";
const HEALTH_PATH = "health.json";
const LIVENESS_PATH = "liveness.json";

// These ATS kinds are third-party aggregators that mirror job links from
// many companies rather than a company's own live board API. Their
// active/is_visible flags lag reality, so postings that have actually been
// pulled (404/410/closed) can still show up as "active" here — those links
// need an extra liveness probe before we trust them. Direct-board kinds
// (greenhouse, ashby, lever, ...) are already guaranteed live by the fetch
// itself.
const AGGREGATOR_ATS = new Set(["vanshb03", "simplify", "githubMarkdown", "githubJson", "xAccount"]);

// These sources are dedicated new-grad job boards (or, for Google, a
// listing pre-filtered to target_level=EARLY,INTERN via query params; for
// Quantedge, a careers page that only lists campus "Analyst Recruitment"
// intakes) — every listing in them is already early-career by construction, even when
// the title itself is a plain "Software Engineer" with no "new grad"/
// "intern" qualifier. Skip the keyword-based early-career check for their
// listings so those don't get dropped.
const ASSUME_EARLY_CAREER = new Set(["SimplifyJobs New Grad", "vanshb03 New Grad", "Google", "Quantedge"]);

// Sources whose roles are wanted even when the title doesn't read as SWE —
// Quantedge's technology intake is titled "Analyst Recruitment - Technology".
const SKIP_SWE_FILTER = new Set(["Quantedge"]);
// A single run every 15 min can fail for transient reasons (rate limits, network
// blips). Only alert once a source has been broken for this many consecutive
// runs (~45 min), and only once per outage — re-alerting resumes if it heals
// and breaks again.
const FAILURE_ALERT_THRESHOLD = 3;

// Company fetches ran strictly sequentially, one `await` at a time, with no
// per-request timeout — a single slow or unresponsive source (no fetcher
// passes an AbortSignal) could stall the entire run well past the 15-minute
// cron cadence. Fetch with bounded concurrency instead, and give each
// company a hard wall-clock budget so a stuck source can't block the rest
// of the run (it still fails open into `errors`/health tracking, same as
// any other fetch failure).
const FETCH_CONCURRENCY = 16;
const FETCH_TIMEOUT_MS = 20_000;
// Webview-based sources drive a real headless browser through several pages
// of a client-rendered SPA, which is far slower than a plain fetch().
const WEBVIEW_TIMEOUT_MS = 90_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

async function fetchAllCompanies(
  companies: Company[],
): Promise<{ company: Company; jobs: Job[]; error?: string }[]> {
  const results: { company: Company; jobs: Job[]; error?: string }[] = new Array(companies.length);
  const queue = companies.map((company, index) => ({ company, index }));

  async function worker() {
    for (;;) {
      const item = queue.shift();
      if (!item) return;
      try {
        const timeout = item.company.ats === "webview" ? WEBVIEW_TIMEOUT_MS : FETCH_TIMEOUT_MS;
        const jobs = await withTimeout(fetchCompany(item.company), timeout);
        results[item.index] = { company: item.company, jobs };
      } catch (e) {
        results[item.index] = { company: item.company, jobs: [], error: (e as Error).message };
      }
    }
  }

  await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker));
  return results;
}

async function loadJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function fetchCompany(c: Company): Promise<Job[]> {
  if (c.ats === "greenhouse") return fetchGreenhouse(c);
  if (c.ats === "lever") return fetchLever(c);
  if (c.ats === "ashby") return fetchAshby(c);
  if (c.ats === "workday") return fetchWorkday(c);
  if (c.ats === "simplify") return fetchSimplify(c);
  if (c.ats === "vanshb03") return fetchVanshb03(c);
  if (c.ats === "githubMarkdown") return fetchGithubMarkdown(c);
  if (c.ats === "githubJson") return fetchGithubJson(c);
  if (c.ats === "careersGovSg") return fetchCareersGovSg(c);
  if (c.ats === "comeet") return fetchComeet(c);
  if (c.ats === "ripplingAlgolia") return fetchRipplingAlgolia(c);
  if (c.ats === "smartrecruiters") return fetchSmartRecruiters(c);
  if (c.ats === "workable") return fetchWorkable(c);
  if (c.ats === "amazon") return fetchAmazon(c);
  if (c.ats === "recruitee") return fetchRecruitee(c);
  if (c.ats === "personio") return fetchPersonio(c);
  if (c.ats === "webview") return fetchWebview(c);
  if (c.ats === "xAccount") return fetchXFeed(c);
  if (c.ats === "luma") return fetchLuma(c);
  if (c.ats === "manual") return [];
  throw new Error(`unknown ats: ${c.ats}`);
}

function emptySnapshot(): JobsSnapshot {
  return {
    generatedAt: "",
    companyCount: 0,
    okCount: 0,
    jobCount: 0,
    firstSeen: {},
    jobs: [],
    errors: [],
  };
}


async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatIds = (process.env.TELEGRAM_CHAT_ID ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const dryRun = process.argv.includes("--dry-run") || !token || chatIds.length === 0;
  if (dryRun && !process.argv.includes("--dry-run")) {
    console.warn("⚠ TELEGRAM_BOT_TOKEN/CHAT_ID missing — running in dry-run mode");
  }

  const companies = await loadJson<Company[]>(COMPANIES_PATH, []);
  const seen = await loadJson<SeenState>(SEEN_PATH, {});
  const previousSnapshot = await loadJson<JobsSnapshot>(JOBS_PATH, emptySnapshot());
  const next: SeenState = { ...seen };
  const firstRun = Object.keys(seen).length === 0;
  const generatedAt = new Date().toISOString();
  const directInterns: Job[] = [];
  const aggregatorInterns: Job[] = [];
  const errors: SnapshotError[] = [];
  let okCount = 0;

  const sweOnly = process.env.SWE_ONLY === "true";
  const locationFilter = parseLocationFilter(process.env.LOCATION_FILTER);
  if (sweOnly || locationFilter) {
    console.log(
      `Filters: ${sweOnly ? "SWE_ONLY " : ""}${locationFilter ? `LOCATION="${locationFilter.join(",")}"` : ""}`.trim(),
    );
  }

  const matchesAll = (j: Job, assumeEarlyCareer: boolean, skipSweFilter: boolean): boolean => {
    if (!assumeEarlyCareer && !isEarlyCareer(j)) return false;
    if (sweOnly && !skipSweFilter && !isSoftwareEngineering(j)) return false;
    if (locationFilter && !passesLocation(j, locationFilter)) return false;
    return true;
  };

  const fetchResults = await fetchAllCompanies(companies);
  for (const { company, jobs, error } of fetchResults) {
    if (error) {
      console.warn(`✗ ${company.name}: ${error}`);
      errors.push({ company: company.name, message: error });
      continue;
    }
    okCount++;

    const assumeEarlyCareer = ASSUME_EARLY_CAREER.has(company.name);
    const skipSweFilter = SKIP_SWE_FILTER.has(company.name);
    const isAggregator = AGGREGATOR_ATS.has(company.ats);
    const interns = jobs.flatMap((j): Job[] => {
      if (company.ats === "luma") return isTechEvent(j) ? [j] : [];
      // Insight days and competitions on a company's own board skip the
      // early-career/SWE filters, which would always reject them.
      if (!isAggregator && isBoardEvent(j)) {
        return !locationFilter || passesLocation(j, locationFilter) ? [{ ...j, kind: "event" }] : [];
      }
      return matchesAll(j, assumeEarlyCareer, skipSweFilter) ? [j] : [];
    });
    if (isAggregator) {
      aggregatorInterns.push(...interns);
    } else {
      directInterns.push(...interns);
    }
    const ids = interns.map((j) => j.id);
    next[company.name] = ids;

    console.log(
      `✓ ${company.name}: ${jobs.length} total, ${interns.length} intern`,
    );
  }

  const topTier = buildTopTier(companies);
  const topTierAggregatorInterns = reconcileCompanyNames(aggregatorInterns, companies).filter((j) =>
    isTopTier(j.company, topTier),
  );
  console.log(
    `✗ dropped ${aggregatorInterns.length - topTierAggregatorInterns.length} aggregator job(s) outside the top-tier list`,
  );

  const livenessCache = await loadJson<LivenessCache>(LIVENESS_PATH, {});
  const { live: liveAggregatorInterns, cache: nextLivenessCache } = await filterLive(
    topTierAggregatorInterns,
    livenessCache,
  );
  const deadCount = topTierAggregatorInterns.length - liveAggregatorInterns.length;
  if (deadCount > 0) {
    console.log(`✗ dropped ${deadCount} aggregator job(s) with dead links`);
  }
  await writeFile(LIVENESS_PATH, JSON.stringify(nextLivenessCache, null, 2) + "\n");
  const allInterns = [...directInterns, ...liveAggregatorInterns];

  const health = await loadJson<CompanyHealth>(HEALTH_PATH, {});
  const nextHealth: CompanyHealth = {};
  const newlyBroken: { company: string; message: string; failures: number }[] = [];
  for (const err of errors) {
    const prev = health[err.company];
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
    const alerted = prev?.alerted ?? false;
    nextHealth[err.company] = { consecutiveFailures, lastError: err.message, alerted };
    if (consecutiveFailures >= FAILURE_ALERT_THRESHOLD && !alerted) {
      newlyBroken.push({ company: err.company, message: err.message, failures: consecutiveFailures });
      nextHealth[err.company].alerted = true;
    }
  }
  await writeFile(HEALTH_PATH, JSON.stringify(nextHealth, null, 2) + "\n");

  if (newlyBroken.length > 0) {
    const lines = newlyBroken.map(
      (b) => `⚠ <b>${b.company}</b> has failed ${b.failures} runs in a row: ${b.message}`,
    );
    console.warn(lines.join("\n"));
    if (!dryRun) {
      for (const chatId of chatIds) {
        try {
          await sendText(token!, chatId, lines.join("\n\n"));
        } catch (e) {
          console.warn(`  ✗ broken-source alert failed (${chatId}): ${(e as Error).message}`);
        }
      }
    }
  }

  const jobs = scoreJobs(dedupeJobs(reconcileCompanyNames(allInterns, companies)));
  const history = await loadJson<NotifyHistory>(HISTORY_PATH, { firstSeen: {}, lastSeen: {} });
  const previous = mergeBackfill(
    expandFirstSeen(previousSnapshot),
    previousSnapshot.lastSeen ?? {},
    history,
  );
  const { newJobs, firstSeen, lastSeen } = computeNewJobs(
    jobs,
    previous.firstSeen,
    generatedAt,
    previous.lastSeen,
    previousSnapshot.generatedAt,
  );

  if (!firstRun) {
    for (const job of groupByRole(newJobs.sort(compareJobsByScore))) {
      if (dryRun) {
        console.log(`  [dry-run] would notify: ${job.title} — ${job.url}`);
        continue;
      }
      for (const chatId of chatIds) {
        try {
          await sendJob(token!, chatId, job);
          await new Promise((r) => setTimeout(r, 500));
        } catch (e) {
          console.warn(`  ✗ notify failed (${chatId}): ${(e as Error).message}`);
        }
      }
    }
  }

  const snapshot: JobsSnapshot = {
    generatedAt,
    companyCount: companies.length,
    okCount,
    jobCount: jobs.length,
    firstSeen,
    lastSeen,
    jobs,
    errors,
  };

  await writeFile(JOBS_PATH, JSON.stringify(snapshot, null, 2) + "\n");
  await writeFile(MARKDOWN_PATH, renderMarkdown(snapshot));
  await writeFile(SEEN_PATH, JSON.stringify(next, null, 2) + "\n");

  console.log(
    firstRun
      ? `\nFirst run — seeded ${Object.keys(next).length} companies, no alerts sent.`
      : `\nDone. ${newJobs.length} new internship(s) notified.`,
  );
  console.log(
    `Snapshot: ${snapshot.jobCount} open internships across ${snapshot.okCount}/${snapshot.companyCount} companies.`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
