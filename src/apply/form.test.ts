import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  applyTargetForJob,
  applyTargetFromUrl,
  decodeApplyTarget,
  encodeApplyTarget,
  parseAshbyForm,
  parseGreenhouseForm,
} from "./form.ts";
import type { Company, Job } from "../types.ts";

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("applyTargetFromUrl", () => {
  test("reads greenhouse board URLs", () => {
    expect(applyTargetFromUrl("https://job-boards.greenhouse.io/goodfire/jobs/5282650008")).toEqual({
      ats: "greenhouse",
      slug: "goodfire",
      jobId: "5282650008",
    });
    expect(applyTargetFromUrl("https://boards.greenhouse.io/embed/job_app?for=stripe&token=7123456")).toEqual({
      ats: "greenhouse",
      slug: "stripe",
      jobId: "7123456",
    });
  });

  test("reads ashby URLs, with or without the /application suffix", () => {
    const target = { ats: "ashby" as const, slug: "happyrobot.ai", jobId: "64088355-5fe7-44b2-86d8-0cfba391f052" };
    expect(applyTargetFromUrl("https://jobs.ashbyhq.com/happyrobot.ai/64088355-5fe7-44b2-86d8-0cfba391f052")).toEqual(target);
    expect(
      applyTargetFromUrl("https://jobs.ashbyhq.com/happyrobot.ai/64088355-5fe7-44b2-86d8-0cfba391f052/application?src=x"),
    ).toEqual(target);
  });

  test("returns null for boards it can't apply on", () => {
    expect(applyTargetFromUrl("https://jobs.lever.co/acme/64088355-5fe7-44b2-86d8-0cfba391f052")).toBeNull();
    expect(applyTargetFromUrl("https://hex.tech/careers/5262214004/?gh_jid=5262214004")).toBeNull();
  });
});

describe("applyTargetForJob", () => {
  const companies: Company[] = [{ name: "Hex", ats: "greenhouse", slug: "hextechnologies" }];
  const job = (url: string, company = "Hex"): Job => ({ id: "x", title: "SWE", url, location: "", department: "", company });

  test("resolves a career-site gh_jid link through the company's tracked greenhouse board", () => {
    expect(applyTargetForJob(job("https://hex.tech/careers/5262214004/?gh_jid=5262214004"), companies)).toEqual({
      ats: "greenhouse",
      slug: "hextechnologies",
      jobId: "5262214004",
    });
  });

  test("gives up on a gh_jid link from a company not tracked on greenhouse", () => {
    expect(applyTargetForJob(job("https://acme.com/jobs?gh_jid=123", "Acme"), companies)).toBeNull();
  });
});

describe("apply target callback data", () => {
  test("round-trips and stays within Telegram's 64-byte limit", () => {
    const target = { ats: "ashby" as const, slug: "happyrobot.ai", jobId: "64088355-5fe7-44b2-86d8-0cfba391f052" };
    const data = encodeApplyTarget(target)!;
    expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
    expect(decodeApplyTarget(data)).toEqual(target);
  });

  test("refuses targets too long to fit", () => {
    expect(
      encodeApplyTarget({ ats: "ashby", slug: "a-very-long-organization-slug", jobId: "64088355-5fe7-44b2-86d8-0cfba391f052" }),
    ).toBeNull();
  });
});

describe("parseGreenhouseForm", () => {
  const form = parseGreenhouseForm(fixture("greenhouse-job.json"), "hextechnologies");

  test("captures job metadata with a plain-text description", () => {
    expect(form.ats).toBe("greenhouse");
    expect(form.company).toBe("Hex Technologies");
    expect(form.title).toBe("Account Executive, Commercial");
    expect(form.applyUrl).toBe("https://job-boards.greenhouse.io/hextechnologies/jobs/5262214004");
    expect(form.description).not.toMatch(/<|&lt;/);
  });

  test("maps questions to typed fields, preferring the file input for resumes", () => {
    const byKey = Object.fromEntries(form.fields.map((f) => [f.key, f]));
    expect(byKey.first_name).toMatchObject({ label: "First Name", kind: "text", required: true });
    expect(byKey.email).toMatchObject({ kind: "email" });
    expect(byKey.phone).toMatchObject({ kind: "phone" });
    expect(byKey.resume).toMatchObject({ kind: "file", required: true });
    expect(byKey.resume_text).toBeUndefined();
    expect(byKey.question_11584414004).toMatchObject({
      kind: "select",
      required: true,
      options: [
        { label: "Yes", value: "1" },
        { label: "No", value: "0" },
      ],
    });
  });

  test("includes EEO compliance questions as optional selects", () => {
    const gender = form.fields.find((f) => f.key === "gender");
    expect(gender).toMatchObject({ kind: "select", required: false, eeo: true });
    expect(gender!.options!.length).toBeGreaterThan(1);
  });
});

describe("parseAshbyForm", () => {
  const form = parseAshbyForm(fixture("ashby-posting.json"), {
    slug: "reducto",
    jobId: "64088355-5fe7-44b2-86d8-0cfba391f052",
    company: "Reducto",
    description: "Build document parsing.",
  });

  test("captures job metadata", () => {
    expect(form).toMatchObject({
      ats: "ashby",
      company: "Reducto",
      title: "Founding Product Manager",
      applyUrl: "https://jobs.ashbyhq.com/reducto/64088355-5fe7-44b2-86d8-0cfba391f052/application",
      description: "Build document parsing.",
    });
  });

  test("maps ashby field types", () => {
    const byKey = Object.fromEntries(form.fields.map((f) => [f.key, f]));
    expect(byKey._systemfield_name).toMatchObject({ kind: "text", required: true, label: "Name" });
    expect(byKey._systemfield_email).toMatchObject({ kind: "email" });
    expect(byKey._systemfield_location).toMatchObject({ kind: "location" });
    expect(byKey._systemfield_resume).toMatchObject({ kind: "file" });
    expect(form.fields.filter((f) => f.kind === "boolean").length).toBeGreaterThan(0);
  });
});
