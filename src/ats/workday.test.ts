import { afterEach, describe, expect, mock, test } from "bun:test";
import { fetchWorkday } from "./workday.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function posting(n: number) {
  return { title: `Job ${n}`, externalPath: `/job/Somewhere/Job-${n}_R${n}`, locationsText: "Singapore" };
}

describe("fetchWorkday", () => {
  test("keeps paging past the first page even though later pages report total 0", async () => {
    // Workday only fills in `total` on the first page.
    const all = Array.from({ length: 45 }, (_, i) => posting(i));
    globalThis.fetch = mock(async (_url: string | URL | Request, init?: RequestInit) => {
      const { offset, limit } = JSON.parse(String(init!.body)) as { offset: number; limit: number };
      return Response.json({ total: offset === 0 ? all.length : 0, jobPostings: all.slice(offset, offset + limit) });
    }) as unknown as typeof fetch;

    const jobs = await fetchWorkday({ name: "Trafigura", ats: "workday", slug: "trafigura", cluster: "wd3", site: "Careers" });
    expect(jobs).toHaveLength(45);
  });

  test("maps a hyphenated subdomain to its underscored tenant", async () => {
    const urls: string[] = [];
    globalThis.fetch = mock(async (url: string | URL | Request) => {
      urls.push(String(url));
      return Response.json({ total: 1, jobPostings: [posting(1)] });
    }) as unknown as typeof fetch;

    const [job] = await fetchWorkday({ name: "Castleton", ats: "workday", slug: "osv-cci", cluster: "wd1", site: "CCICareers" });
    expect(urls[0]).toBe("https://osv-cci.wd1.myworkdayjobs.com/wday/cxs/osv_cci/CCICareers/jobs");
    expect(job!.url).toBe("https://osv-cci.wd1.myworkdayjobs.com/en-US/CCICareers/job/Somewhere/Job-1_R1");
  });
});
