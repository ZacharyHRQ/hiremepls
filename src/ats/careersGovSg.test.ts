import { describe, expect, test } from "bun:test";
import { parseCareersGovSgListings } from "./careersGovSg.ts";
import type { Company } from "../types.ts";

const company: Company = { name: "Careers@Gov", ats: "careersGovSg", slug: "careersgovsg" };

function listing(overrides: Record<string, unknown>) {
  return {
    platform: "hrp",
    postingNo: "",
    jobId: "",
    jobTitle: "",
    agency: "",
    location: "",
    functionalArea: "",
    experienceRequired: "",
    ...overrides,
  };
}

describe("parseCareersGovSgListings", () => {
  test("builds per-platform job URLs and uses the agency as the company", () => {
    const jobs = parseCareersGovSgListings(company, [
      listing({
        platform: "hrp",
        jobId: "17038303",
        postingNo: "005056a3-53e2-1fd1-afa1-cc7b8fa9b40b",
        jobTitle: "Software Engineer (Graduate)",
        agency: "Civil Aviation Authority of Singapore",
        functionalArea: "Infocomm Technology",
        experienceRequired: "Entry level",
      }),
      listing({
        platform: "greenhouse",
        jobId: "4004028201",
        jobTitle: "Software Engineer Intern",
        agency: "",
        location: "Singapore",
      }),
      listing({
        platform: "workable",
        jobId: "psd-sg",
        postingNo: "69C959EF15",
        jobTitle: "Data Analyst Intern",
        agency: "Public Service Division",
        location: "singapore",
      }),
    ]);

    expect(jobs).toEqual([
      {
        id: "careersgovsg:hrp:17038303:005056a3-53e2-1fd1-afa1-cc7b8fa9b40b",
        title: "Software Engineer (Graduate)",
        url: "https://jobs.careers.gov.sg/jobs/hrp/17038303/005056a3-53e2-1fd1-afa1-cc7b8fa9b40b",
        location: "Singapore",
        department: "Infocomm Technology / Entry level",
        company: "Civil Aviation Authority of Singapore",
      },
      {
        id: "careersgovsg:greenhouse:4004028201",
        title: "Software Engineer Intern",
        url: "https://jobs.careers.gov.sg/jobs/greenhouse/4004028201?gh_jid=4004028201",
        location: "Singapore",
        department: "",
        company: "Careers@Gov",
      },
      {
        id: "careersgovsg:workable:psd-sg:69C959EF15",
        title: "Data Analyst Intern",
        url: "https://apply.workable.com/j/69C959EF15",
        location: "singapore",
        department: "",
        company: "Public Service Division",
      },
    ]);
  });

  test("skips listings with no title or an unknown platform", () => {
    const jobs = parseCareersGovSgListings(company, [
      listing({ platform: "hrp", jobId: "1", postingNo: "a", jobTitle: "" }),
      listing({ platform: "mystery", jobId: "2", jobTitle: "Engineer" }),
    ]);
    expect(jobs).toEqual([]);
  });
});
