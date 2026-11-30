import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fetchWorkday, workdayTiming } from "./workday.ts";

const realFetch = globalThis.fetch;
const defaults = { ...workdayTiming };

beforeEach(() => {
  // Keep the pacing/backoff real in production but instant in tests.
  workdayTiming.hostMinIntervalMs = 0;
  workdayTiming.baseBackoffMs = 1;
  workdayTiming.maxBackoffMs = 5;
  workdayTiming.maxAttempts = 5;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(workdayTiming, defaults);
});

function posting(n: number) {
  return { title: `Job ${n}`, externalPath: `/job/Somewhere/Job-${n}_R${n}`, locationsText: "Singapore" };
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

describe("fetchWorkday", () => {
  test("keeps paging past the first page even though later pages report total 0", async () => {
    // Workday only fills in `total` on the first page.
    const all = Array.from({ length: 45 }, (_, i) => posting(i));
    globalThis.fetch = mock(async (_url: string | URL | Request, init?: RequestInit) => {
      const { offset, limit } = JSON.parse(String(init!.body)) as { offset: number; limit: number };
      return jsonResponse({ total: offset === 0 ? all.length : 0, jobPostings: all.slice(offset, offset + limit) });
    }) as unknown as typeof fetch;

    const jobs = await fetchWorkday({ name: "Trafigura", ats: "workday", slug: "trafigura", cluster: "wd3", site: "Careers" });
    expect(jobs).toHaveLength(45);
  });

  test("maps a hyphenated subdomain to its underscored tenant", async () => {
    const urls: string[] = [];
    globalThis.fetch = mock(async (url: string | URL | Request) => {
      urls.push(String(url));
      return jsonResponse({ total: 1, jobPostings: [posting(1)] });
    }) as unknown as typeof fetch;

    const [job] = await fetchWorkday({ name: "Castleton", ats: "workday", slug: "osv-cci", cluster: "wd1", site: "CCICareers" });
    expect(urls[0]).toBe("https://osv-cci.wd1.myworkdayjobs.com/wday/cxs/osv_cci/CCICareers/jobs");
    expect(job!.url).toBe("https://osv-cci.wd1.myworkdayjobs.com/en-US/CCICareers/job/Somewhere/Job-1_R1");
  });

  test("retries a 429 instead of failing the whole board", async () => {
    let calls = 0;
    globalThis.fetch = mock(async () => {
      calls++;
      if (calls === 1) {
        return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
      }
      return jsonResponse({ total: 1, jobPostings: [posting(1)] });
    }) as unknown as typeof fetch;

    const jobs = await fetchWorkday({ name: "Shell", ats: "workday", slug: "shell", cluster: "wd3", site: "ShellCareers" });
    expect(calls).toBe(2);
    expect(jobs).toHaveLength(1);
  });

  test("gives up after maxAttempts and reports the status", async () => {
    let calls = 0;
    globalThis.fetch = mock(async () => {
      calls++;
      return new Response("slow down", { status: 429 });
    }) as unknown as typeof fetch;

    await expect(
      fetchWorkday({ name: "Shell", ats: "workday", slug: "shell", cluster: "wd3", site: "ShellCareers" }),
    ).rejects.toThrow("workday shell: HTTP 429");
    expect(calls).toBe(workdayTiming.maxAttempts);
  });

  test("keeps the pages it already fetched when a later page is rate-limited", async () => {
    let calls = 0;
    globalThis.fetch = mock(async (_url: string | URL | Request, init?: RequestInit) => {
      calls++;
      if (calls > 1) return new Response("slow down", { status: 429 });
      const { offset, limit } = JSON.parse(String(init!.body)) as { offset: number; limit: number };
      const all = Array.from({ length: 60 }, (_, i) => posting(i));
      return jsonResponse({ total: 60, jobPostings: all.slice(offset, offset + limit) });
    }) as unknown as typeof fetch;

    const jobs = await fetchWorkday({ name: "Shell", ats: "workday", slug: "shell", cluster: "wd3", site: "ShellCareers" });
    expect(jobs).toHaveLength(20);
  });

  test("serializes requests to the same Workday host", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    globalThis.fetch = mock(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return jsonResponse({ total: 20, jobPostings: [posting(1)] });
    }) as unknown as typeof fetch;

    // Two companies on the same cluster would previously race; now they queue.
    await Promise.all([
      fetchWorkday({ name: "Shell", ats: "workday", slug: "shell", cluster: "wd3", site: "ShellCareers" }),
      fetchWorkday({ name: "Gunvor", ats: "workday", slug: "gunvor", cluster: "wd3", site: "Gunvor_Careers" }),
    ]);
    expect(maxInFlight).toBe(1);
  });
});
