import { describe, expect, test } from "bun:test";
import { reconcileCompanyNames } from "./reconcileCompany.ts";
import type { Company, Job } from "./types.ts";

const companies: Company[] = [
  { name: "Aquatic Capital Management", ats: "greenhouse", slug: "aquaticcapitalmanagement" },
  { name: "Citadel", ats: "webview", slug: "citadel" },
  { name: "Anthropic", ats: "greenhouse", slug: "anthropic" },
  { name: "Rippling", ats: "lever", slug: "rippling" },
  { name: "Ramp", ats: "ashby", slug: "ramp" },
  { name: "Unify", ats: "ashby", slug: "unify" },
  { name: "HappyRobot", ats: "ashby", slug: "happyrobot.ai" },
];

function job(overrides: Partial<Job>): Job {
  return {
    id: "1",
    title: "Software Engineer Intern",
    url: "",
    location: "Chicago, IL",
    department: "",
    company: "",
    ...overrides,
  };
}

describe("reconcileCompanyNames", () => {
  test("corrects a mislabeled company when the URL's ATS slug is tracked under a different name", () => {
    const jobs = [
      job({
        company: "Citadel",
        url: "https://job-boards.greenhouse.io/aquaticcapitalmanagement/jobs/8489226002",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Aquatic Capital Management");
  });

  test("leaves a job untouched when its company already matches the tracked slug's name", () => {
    const jobs = [
      job({
        company: "Anthropic",
        url: "https://job-boards.greenhouse.io/anthropic/jobs/123",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Anthropic");
  });

  test("leaves a job untouched when its URL's slug isn't tracked in companies.json", () => {
    const jobs = [
      job({
        company: "Some Startup",
        url: "https://job-boards.greenhouse.io/somerandomstartup/jobs/1",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Some Startup");
  });

  test("resolves the plain greenhouse job path", () => {
    const jobs = [
      job({
        company: "Citadel",
        url: "https://job-boards.greenhouse.io/aquaticcapitalmanagement/jobs/8489150002",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Aquatic Capital Management");
  });

  test("resolves the greenhouse embed job_app?for= variant", () => {
    const jobs = [
      job({
        company: "Citadel",
        url: "https://job-boards.greenhouse.io/embed/job_app?for=aquaticcapitalmanagement&jr_id=6a06fd77152f493123c4b595&token=8489233002",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Aquatic Capital Management");
  });

  test("resolves a lever URL", () => {
    const jobs = [
      job({
        company: "Wrong Name",
        url: "https://jobs.lever.co/rippling/abcd-1234-efgh",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Rippling");
  });

  test("resolves an ashby URL", () => {
    const jobs = [
      job({
        company: "Wrong Name",
        url: "https://jobs.ashbyhq.com/ramp/abcd-1234-efgh",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Ramp");
  });

  test("resolves an ashby slug containing a dot", () => {
    const jobs = [
      job({
        company: "Wrong Name",
        url: "https://jobs.ashbyhq.com/happyrobot.ai/abcd-1234-efgh",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("HappyRobot");
  });

  test("resolves a percent-encoded ashby slug containing a space", () => {
    const [result] = reconcileCompanyNames(
      [job({ company: "Flock", url: "https://jobs.ashbyhq.com/Flock%20Safety/417830d1-e891-44aa-bbfb-82f6e19841de" })],
      [...companies, { name: "Flock", ats: "ashby", slug: "flock" }, { name: "Flock Safety", ats: "ashby", slug: "Flock Safety" }],
    );
    expect(result.company).toBe("Flock Safety");
  });

  test("leaves a job untouched when its slug is tracked only on a different ATS", () => {
    const jobs = [
      job({
        company: "Unify Consulting",
        url: "https://jobs.lever.co/unify/abcd-1234-efgh",
      }),
    ];
    const [result] = reconcileCompanyNames(jobs, companies);
    expect(result.company).toBe("Unify Consulting");
  });
});
