import { describe, expect, test } from "bun:test";
import { buildTopTier, isTopTier } from "./tier.ts";
import type { Company } from "./types.ts";

const companies: Company[] = [
  { name: "Stripe", ats: "greenhouse", slug: "stripe" },
  { name: "Sierra", ats: "ashby", slug: "sierra" },
  { name: "Millennium Management", ats: "workday", slug: "mlp" },
];
const topTier = buildTopTier(companies);

describe("isTopTier", () => {
  test.each([
    "Stripe",
    "stripe, inc.",
    "TikTok",
    "ByteDance",
    "Susquehanna International Group (SIG)",
    "Susquehanna International Group",
    "Qualcomm Technologies, Inc.",
    "Millennium",
    "Meta",
  ])("accepts %p", (name) => {
    expect(isTopTier(name, topTier)).toBe(true);
  });

  test.each([
    "RTX",
    "Booz Allen",
    "Sierra Nevada Corporation",
    "Pennsylvania State University",
    "Jobsbridge",
    "",
  ])("rejects %p", (name) => {
    expect(isTopTier(name, topTier)).toBe(false);
  });
});
