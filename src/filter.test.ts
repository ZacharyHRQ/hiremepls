import { describe, expect, test } from "bun:test";
import { isEarlyCareer, isSoftwareEngineering } from "./filter.ts";
import type { Job } from "./types.ts";

function job(title: string, department = ""): Job {
  return { id: "1", title, url: "", location: "", department, company: "" };
}

describe("isSoftwareEngineering", () => {
  test.each([
    "DevOps/SRE Intern",
    "Site Reliability Engineering Intern",
    "Cybersecurity Internship (Summer 2027)",
    "Cyber Security Intern",
    "Data Science Machine Learning Internship (Summer 2027)",
    "Machine Learning Intern",
    "Information & Digital Technology (IDT) - Shell Graduate Programme 2027 - United Kingdom",
    "Software Engineering Intern, Nsight Systems - 2026",
  ])("accepts tech role %p", (title) => {
    expect(isSoftwareEngineering(job(title))).toBe(true);
  });

  test.each([
    "Shell Graduate Programme 2027 - Singapore",
    "Finance - Shell Graduate Programme 2027 - United Kingdom",
    "Quantitative Trader Intern",
    "Discretionary Trading Internship - Summer 2027",
    "Shipping Operations Intern",
    "2027 Summer Internship",
  ])("rejects non-tech role %p", (title) => {
    expect(isSoftwareEngineering(job(title))).toBe(false);
  });

  test("ignores a tech department on a non-tech title", () => {
    expect(isSoftwareEngineering(job("Business Graduate in Shipping", "Information Technology"))).toBe(false);
  });
});

describe("isEarlyCareer", () => {
  test("recognises internships and graduate programmes", () => {
    expect(isEarlyCareer(job("Cybersecurity Internship (Summer 2027)"))).toBe(true);
    expect(isEarlyCareer(job("Shell Graduate Programme 2027 - Singapore"))).toBe(true);
  });
});
