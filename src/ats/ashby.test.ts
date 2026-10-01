import { afterEach, describe, expect, mock, test } from "bun:test";
import { fetchAshby } from "./ashby.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("fetchAshby", () => {
  test("reads the posting's location from the public board API's `location` field", async () => {
    globalThis.fetch = mock(async () =>
      Response.json({
        jobs: [
          {
            id: "7888d7fd",
            title: "Account Executive, Enterprise",
            jobUrl: "https://jobs.ashbyhq.com/reducto/7888d7fd",
            location: "San Francisco Office",
            department: "Sales",
          },
        ],
      }),
    ) as unknown as typeof fetch;

    const jobs = await fetchAshby({ name: "Reducto", ats: "ashby", slug: "reducto" });
    expect(jobs).toEqual([
      {
        id: "7888d7fd",
        title: "Account Executive, Enterprise",
        url: "https://jobs.ashbyhq.com/reducto/7888d7fd",
        location: "San Francisco Office",
        department: "Sales",
        company: "Reducto",
      },
    ]);
  });
});
