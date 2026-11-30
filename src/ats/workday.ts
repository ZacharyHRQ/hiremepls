import { spawn } from "node:child_process";
import type { Company, Job } from "../types.ts";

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

export interface WdHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const PAGE_LIMIT = 20;
const MAX_PAGES = 25;

// Workday fronts every career site with Cloudflare, which blocks Node's TLS
// fingerprint outright from datacenter IPs. Measured from one GitHub runner,
// same IP and same second:
//
//   node fetch            429 429 429 429  (1 req/s, and 0.5 req/s)
//   undici allowH2:true   429 429 429 429
//   curl --http1.1        200 200 200 200
//   curl (HTTP/2)         200 200 200 200
//
// So it is not the rate, not the headers and not the IP — it is the TLS
// ClientHello that Node's OpenSSL produces. No header or User-Agent change
// can fix it, and curl is the one transport that gets through. Keep the
// pacing below anyway: it is cheap, and it keeps us polite rather than
// leaning on the fact that curl currently slips past the bot check.
//
// Exported so tests can shrink the delays and stub the transport.
export const workdayTiming = {
  minIntervalMs: 400,
  baseBackoffMs: 750,
  maxBackoffMs: 20_000,
  maxAttempts: 5,
  // Every Workday request shares one gate, so a company can spend part of
  // this budget waiting for the big boards ahead of it. On expiry the
  // adapter returns the pages it has, so a small value would truncate.
  budgetMs: 180_000,
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// --- transport --------------------------------------------------------------

function parseCurlOutput(out: string): WdHttpResponse {
  // `curl -i` writes headers then a blank line then the body. The body is
  // JSON, so it never contains "\r\n\r\n" itself; split on the last one to
  // stay correct even if an interim header block is present.
  const sep = out.lastIndexOf("\r\n\r\n");
  const head = sep === -1 ? "" : out.slice(0, sep);
  const body = sep === -1 ? out : out.slice(sep + 4);

  const lines = head.split("\r\n");
  const statusLine =
    lines.filter((l) => l.startsWith("HTTP/")).pop() ?? "";
  const status = Number(statusLine.split(" ")[1] ?? 0);

  const headers: Record<string, string> = {};
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return { status, headers, body };
}

async function requestViaCurl(
  url: string,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
): Promise<WdHttpResponse> {
  const args = [
    "-sS",
    "--compressed",
    "-i",
    "--max-time",
    "45",
    "-X",
    "POST",
    url,
    ...Object.entries(headers).flatMap(([k, v]) => ["-H", `${k}: ${v}`]),
    "--data-binary",
    "@-",
  ];

  return new Promise<WdHttpResponse>((resolve, reject) => {
    const child = spawn("curl", args, { signal });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (out += chunk));
    child.stderr.on("data", (chunk: string) => (err += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`curl exited ${code}: ${err.trim().slice(0, 120)}`));
        return;
      }
      resolve(parseCurlOutput(out));
    });
    child.stdin.end(body);
  });
}

async function requestViaFetch(
  url: string,
  headers: Record<string, string>,
  body: string,
  signal: AbortSignal,
): Promise<WdHttpResponse> {
  const res = await fetch(url, { method: "POST", headers, body, signal });
  const parsed: Record<string, string> = {};
  res.headers.forEach((v, k) => (parsed[k.toLowerCase()] = v));
  return { status: res.status, headers: parsed, body: await res.text() };
}

// One HTTP call. Prefers curl because Node's fetch is blocked by Workday's
// bot check from CI, but falls back if curl is missing from the machine.
export const workdayHttp = {
  async post(
    url: string,
    headers: Record<string, string>,
    body: string,
    signal: AbortSignal,
  ): Promise<WdHttpResponse> {
    try {
      return await requestViaCurl(url, headers, body, signal);
    } catch (e) {
      if (signal.aborted) throw e;
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      return requestViaFetch(url, headers, body, signal);
    }
  },
};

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
        netReadyAt = Date.now() + workdayTiming.minIntervalMs;
      }
    });
  // Keep the chain alive even if this task rejects, so the next caller runs.
  netTail = run.catch(() => {});
  return run;
}

// --- retry helpers ----------------------------------------------------------

function retryAfterMs(header: string | undefined): number | null {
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
  // Jitter keeps retries from lining up on the same tick.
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
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "Accept-Language": "en-US,en;q=0.9",
    // Origin must match the URL actually being called: shared-tenant sites
    // live on myworkdaysite.com, not <slug>.<cluster>.
    Origin: origin,
    Referer: `${viewBase}/`,
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  };
  const body = JSON.stringify({
    appliedFacets: {},
    limit: PAGE_LIMIT,
    offset,
    searchText: "",
  });

  let lastError = "";

  for (let attempt = 1; attempt <= workdayTiming.maxAttempts; attempt++) {
    if (signal.aborted) throw new Error(`workday ${company.slug}: ${lastError || "budget exhausted"}`);

    let res: WdHttpResponse;
    try {
      res = await onWorkdayNet(() => workdayHttp.post(apiUrl, headers, body, signal));
    } catch (e) {
      if (signal.aborted) throw e;
      lastError = `fetch failed: ${(e as Error).message}`;
      if (attempt < workdayTiming.maxAttempts) await sleep(backoffMs(attempt, null));
      continue;
    }

    if (res.status < 200 || res.status >= 300) {
      lastError = `HTTP ${res.status}`;
      if (!isRetryable(res.status)) break;
      if (attempt < workdayTiming.maxAttempts) {
        await sleep(backoffMs(attempt, retryAfterMs(res.headers["retry-after"])));
      }
      continue;
    }

    const contentType = res.headers["content-type"] ?? "";
    if (!contentType.includes("application/json")) {
      lastError = `expected JSON, got ${contentType || "unknown content type"}: ${res.body.slice(0, 80)}`;
      // A WAF interstitial is usually HTML served with a 200/403; give it
      // another go before treating the board as broken.
      if (attempt < workdayTiming.maxAttempts) await sleep(backoffMs(attempt, null));
      continue;
    }

    try {
      return JSON.parse(res.body) as WdResponse;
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

  // Bound the whole fetch with one signal so retries and gate waits can't run
  // past the caller's budget, and an aborted run actually stops its requests.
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
        // Losing one later page shouldn't throw away everything already
        // fetched. If even the first page fails there is nothing to salvage.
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
