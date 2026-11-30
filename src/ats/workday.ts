import type { Company, Job } from "../types.ts";

interface WdLocation {
  descriptor?: string;
}

interface WdJobPosting {
  title: string;
  externalPath: string;
  locationsText?: string;
  bulletFields?: string[];
  postedOn?: string;
  jobPosting?: string;
}

interface WdResponse {
  total: number;
  jobPostings: WdJobPosting[];
}

const PAGE_LIMIT = 20;
const MAX_PAGES = 25;

// Workday fronts every career site with Cloudflare, which rate-limits per
// source IP. GitHub-hosted runners share datacenter IPs that are scored low,
// so when one run fires all its Workday requests at once the CDN 429s the
// whole batch together — that is why unrelated companies on different wd
// clusters (wd1, wd3, wd5, wd12) fail in the same second.
//
// Note the limit is per IP, not per hostname: every company gets its own
// <slug>.wdN.myworkdayjobs.com subdomain, so keying a queue by host would
// still let them race. One gate for all Workday traffic is what actually
// keeps the run under the limit.
//
// Three things keep us inside it:
//   1. one in-flight Workday request process-wide,
//   2. a minimum gap between requests, and
//   3. real backoff on 429/5xx that honours Retry-After.
//
// These are exported so tests can shrink them instead of sleeping for real.
export const workdayTiming = {
  hostMinIntervalMs: 400,
  baseBackoffMs: 750,
  maxBackoffMs: 20_000,
  maxAttempts: 5,
  // Generous on purpose: every Workday request shares one process-wide gate,
  // so a company can spend part of this budget simply waiting for the big
  // boards ahead of it. On expiry the adapter returns the pages it has, so a
  // too-small value would silently truncate healthy boards.
  budgetMs: 180_000,
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// --- process-wide Workday gate ---------------------------------------------

let netTail: Promise<unknown> = Promise.resolve();
let netReadyAt = 0;

function onWorkdayNet<T>(task: () => Promise<T>): Promise<T> {
  const run = netTail
    .catch(() => {})
    .then(async () => {
      const wait = netReadyAt - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await task();
      } finally {
        netReadyAt = Date.now() + workdayTiming.hostMinIntervalMs;
      }
    });
  // Keep the chain alive even if this task rejects, so the next caller runs.
  netTail = run.catch(() => {});
  return run;
}

// --- retry helpers ----------------------------------------------------------

function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

function backoffMs(attempt: number, retryAfter: number | null): number {
  const exponential = Math.min(
    workdayTiming.maxBackoffMs,
    workdayTiming.baseBackoffMs * 2 ** (attempt - 1),
  );
  const base = retryAfter ?? exponential;
  // Jitter keeps concurrent hosts from lining up on the same retry tick.
  return Math.min(workdayTiming.maxBackoffMs, base + Math.random() * 250);
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

async function fetchWorkdayPage(
  company: Company,
  apiUrl: string,
  viewBase: string,
  offset: number,
  signal: AbortSignal,
): Promise<WdResponse> {
  const origin = new URL(viewBase).origin;
  let lastError = "";

  for (let attempt = 1; attempt <= workdayTiming.maxAttempts; attempt++) {
    if (signal.aborted) throw new Error(`workday ${company.slug}: ${lastError || "budget exhausted"}`);

    let res: Response;
    try {
      res = await onWorkdayNet(() =>
        fetch(apiUrl, {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "Accept-Language": "en-US,en;q=0.9",
            // Origin must match the URL actually being called: shared-tenant
            // sites live on myworkdaysite.com, not <slug>.<cluster>.
            Origin: origin,
            Referer: `${viewBase}/`,
            // No "bot" token in the UA — Cloudflare bot management scores it
            // against us, and the liveness probes already use a plain UA.
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
          },
          body: JSON.stringify({
            appliedFacets: {},
            limit: PAGE_LIMIT,
            offset,
            searchText: "",
          }),
        }),
      );
    } catch (e) {
      if (signal.aborted) throw e;
      lastError = `fetch failed: ${(e as Error).message}`;
      if (attempt < workdayTiming.maxAttempts) await sleep(backoffMs(attempt, null));
      continue;
    }

    if (!res.ok) {
      lastError = `HTTP ${res.status}`;
      // Drain the body so the socket can be reused instead of held open.
      await res.text().catch(() => {});
      if (!isRetryable(res.status)) break;
      if (attempt < workdayTiming.maxAttempts) {
        const retryAfter = retryAfterMs(res.headers.get("retry-after"));
        await sleep(backoffMs(attempt, retryAfter));
      }
      continue;
    }

    const contentType = res.headers.get("content-type") ?? "";
    const body = await res.text();
    if (!contentType.includes("application/json")) {
      lastError = `expected JSON, got ${contentType || "unknown content type"}: ${body.slice(0, 80)}`;
      // A WAF interstitial is usually a 429-wrapped HTML page; retry it.
      if (attempt < workdayTiming.maxAttempts) await sleep(backoffMs(attempt, null));
      continue;
    }

    try {
      return JSON.parse(body) as WdResponse;
    } catch (e) {
      lastError = `invalid JSON: ${(e as Error).message}`;
      if (attempt < workdayTiming.maxAttempts) await sleep(backoffMs(attempt, null));
    }
  }

  throw new Error(`workday ${company.slug}: ${lastError}`);
}

export async function fetchWorkday(company: Company): Promise<Job[]> {
  if (!company.cluster || !company.site) {
    throw new Error(
      `workday ${company.slug}: missing cluster/site (need both for ${company.name})`,
    );
  }

  // Shared-domain Workday (e.g. wd1.myworkdaysite.com) uses tenant/site path
  // rather than a company-specific subdomain.
  const isShared = !!company.tenant;
  const base = isShared
    ? `https://${company.cluster}.myworkdaysite.com`
    : `https://${company.slug}.${company.cluster}.myworkdayjobs.com`;
  // Subdomains can't contain underscores, so a tenant like `osv_cci` is served
  // from `osv-cci.wd1.myworkdayjobs.com`.
  const tenant = company.tenant ?? company.slug.replace(/-/g, "_");
  const apiUrl = `${base}/wday/cxs/${tenant}/${company.site}/jobs`;
  const viewBase = isShared
    ? `${base}/recruiting/${tenant}/${company.site}`
    : `${base}/en-US/${company.site}`;

  // Bound the whole fetch with one signal so retries and per-host waits can't
  // run past the caller's budget; the caller's timeout no longer has to leak a
  // still-running request chain.
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), workdayTiming.budgetMs);

  const all: WdJobPosting[] = [];
  let offset = 0;
  // Only the first page reports the real total; later pages say 0.
  let total = Infinity;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      let data: WdResponse;
      try {
        data = await fetchWorkdayPage(company, apiUrl, viewBase, offset, controller.signal);
      } catch (e) {
        // Losing one later page shouldn't throw away everything we already
        // have. If even the first page fails there is nothing to salvage.
        if (page === 0) throw e;
        break;
      }
      if (page === 0) total = data.total;
      all.push(...data.jobPostings);
      if (data.jobPostings.length < PAGE_LIMIT) break;
      offset += PAGE_LIMIT;
      if (offset >= total) break;
    }
  } finally {
    clearTimeout(deadline);
  }

  return all.map((p) => {
    const path = p.externalPath?.startsWith("/") ? p.externalPath : `/${p.externalPath ?? ""}`;
    return {
      id: path,
      title: p.title,
      url: `${viewBase}${path}`,
      location: p.locationsText ?? "",
      department: "",
      company: company.name,
    };
  });
}
