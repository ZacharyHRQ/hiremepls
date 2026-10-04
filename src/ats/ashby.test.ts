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

  test("falls back to the hosted board's GraphQL API when the public posting API is disabled", async () => {
    const calls: string[] = [];
    globalThis.fetch = mock(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("posting-api")) return new Response("Not Found", { status: 404 });
      return Response.json({
        data: {
          jobBoard: {
            teams: [{ id: "t1", name: "Engineering" }],
            jobPostings: [
              { id: "c7509615", title: "Software Engineer", teamId: "t1", locationName: "San Francisco, CA" },
              { id: "584dce09", title: "Account Executive, UK", teamId: "missing", locationName: null },
            ],
          },
        },
      });
    }) as unknown as typeof fetch;

    const jobs = await fetchAshby({ name: "Whatnot", ats: "ashby", slug: "whatnot" });
    expect(calls[1]).toContain("jobs.ashbyhq.com/api/non-user-graphql");
    expect(jobs).toEqual([
      {
        id: "c7509615",
        title: "Software Engineer",
        url: "https://jobs.ashbyhq.com/whatnot/c7509615",
        location: "San Francisco, CA",
        department: "Engineering",
        company: "Whatnot",
      },
      {
        id: "584dce09",
        title: "Account Executive, UK",
        url: "https://jobs.ashbyhq.com/whatnot/584dce09",
        location: "",
        department: "",
        company: "Whatnot",
      },
    ]);
  });

  test("still throws when neither API knows the board", async () => {
    globalThis.fetch = mock(async (input: string | URL | Request) =>
      String(input).includes("posting-api")
        ? new Response("Not Found", { status: 404 })
        : Response.json({ data: { jobBoard: null } }),
    ) as unknown as typeof fetch;

    await expect(fetchAshby({ name: "Nope", ats: "ashby", slug: "nope" })).rejects.toThrow("ashby nope: HTTP 404");
  });
});
