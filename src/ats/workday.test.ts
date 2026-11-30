import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fetchWorkday, workdayHttp, workdayTiming } from "./workday.ts";

const realPost = workdayHttp.post;
const defaults = { ...workdayTiming };

beforeEach(() => {
  // Keep pacing/backoff real in production but instant in tests.
  workdayTiming.minIntervalMs = 0;
  workdayTiming.baseBackoffMs = 1;
  workdayTiming.maxBackoffMs = 5;
  workdayTiming.maxAttempts = 5;
});

afterEach(() => {
  workdayHttp.post = realPost;
  Object.assign(workdayTiming, defaults);
});

function posting(n: number) {
  return { title: `Job ${n}`, externalPath: `/job/Somewhere/Job-${n}_R${n}`, locationsText: "Singapore" };
}

function ok(body: unknown) {
  return {
    status: 200,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}

const trafigura = { name: "Trafigura", ats: "workday" as const, slug: "trafigura", cluster: "wd3", site: "Careers" };
const shell = { name: "Shell", ats: "workday" as const, slug: "shell", cluster: "wd3", site: "ShellCareers" };

describe("fetchWorkday", () => {
  test("keeps paging past the first page even though later pages report total 0", async () => {
    // Workday only fills in `total` on the first page.
    const all = Array.from({ length: 45 }, (_, i) => posting(i));
    workdayHttp.post = async (_url, _headers, body) => {
      const { offset, limit } = JSON.parse(body) as { offset: number; limit: number };
      return ok({ total: offset === 0 ? all.length : 0, jobPostings: all.slice(offset, offset + limit) });
    };

    expect(await fetchWorkday(trafigura)).toHaveLength(45);
  });

  test("maps a hyphenated subdomain to its underscored tenant", async () => {
    const urls: string[] = [];
    workdayHttp.post = async (url) => {
      urls.push(url);
      return ok({ total: 1, jobPostings: [posting(1)] });
    };

    const castleton = { name: "Castleton", ats: "workday" as const, slug: "osv-cci", cluster: "wd1", site: "CCICareers" };
    const [job] = await fetchWorkday(castleton);
    expect(urls[0]).toBe("https://osv-cci.wd1.myworkdayjobs.com/wday/cxs/osv_cci/CCICareers/jobs");
    expect(job!.url).toBe("https://osv-cci.wd1.myworkdayjobs.com/en-US/CCICareers/job/Somewhere/Job-1_R1");
  });

  test("retries a 429 instead of failing the whole board", async () => {
    let calls = 0;
    workdayHttp.post = async () => {
      calls++;
      if (calls === 1) {
        return { status: 429, headers: { "retry-after": "0" }, body: "slow down" };
      }
      return ok({ total: 1, jobPostings: [posting(1)] });
    };

    const jobs = await fetchWorkday(shell);
    expect(calls).toBe(2);
    expect(jobs).toHaveLength(1);
  });

  test("gives up after maxAttempts and reports the status", async () => {
    let calls = 0;
    workdayHttp.post = async () => {
      calls++;
      return { status: 429, headers: {}, body: "slow down" };
    };

    await expect(fetchWorkday(shell)).rejects.toThrow("workday shell: HTTP 429");
    expect(calls).toBe(workdayTiming.maxAttempts);
  });

  test("does not retry a 404", async () => {
    let calls = 0;
    workdayHttp.post = async () => {
      calls++;
      return { status: 404, headers: {}, body: "not found" };
    };

    await expect(fetchWorkday(shell)).rejects.toThrow("workday shell: HTTP 404");
    expect(calls).toBe(1);
  });

  test("keeps the pages it already fetched when a later page is rate-limited", async () => {
    let calls = 0;
    workdayHttp.post = async (_url, _headers, body) => {
      calls++;
      if (calls > 1) return { status: 429, headers: {}, body: "slow down" };
      const { offset, limit } = JSON.parse(body) as { offset: number; limit: number };
      const all = Array.from({ length: 60 }, (_, i) => posting(i));
      return ok({ total: 60, jobPostings: all.slice(offset, offset + limit) });
    };

    expect(await fetchWorkday(shell)).toHaveLength(20);
  });

  test("retries an HTML challenge served with a 200", async () => {
    let calls = 0;
    workdayHttp.post = async () => {
      calls++;
      if (calls === 1) {
        return { status: 200, headers: { "content-type": "text/html" }, body: "<html>checking your browser</html>" };
      }
      return ok({ total: 1, jobPostings: [posting(1)] });
    };

    expect(await fetchWorkday(shell)).toHaveLength(1);
    expect(calls).toBe(2);
  });

  test("serializes every Workday request, not just one subdomain", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    workdayHttp.post = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return ok({ total: 20, jobPostings: [posting(1)] });
    };

    // Different subdomains on the same CDN would previously race.
    await Promise.all([
      fetchWorkday(shell),
      fetchWorkday({ name: "Gunvor", ats: "workday" as const, slug: "gunvor", cluster: "wd3", site: "Gunvor_Careers" }),
    ]);
    expect(maxInFlight).toBe(1);
  });
});
