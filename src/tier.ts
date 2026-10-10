import { normalize } from "./dedupe.ts";
import type { Company } from "./types.ts";

// Aggregator feeds (SimplifyJobs, vanshb03, ...) list postings from ~1,000
// employers — defense contractors, universities, insurers, staffing agencies.
// Their jobs only count when the employer is one we track directly in
// companies.json or is named here. Matching is exact after normalization, not
// by prefix: a prefix match on the tracked "Sierra" would let "Sierra Nevada
// Corporation" through.
const EXTRA_TOP_TIER = [
  // Big tech and consumer tech not tracked directly
  "Meta", "TikTok", "ByteDance", "Uber", "Tesla", "LinkedIn", "Bloomberg",
  "Salesforce", "Adobe", "Atlassian", "Shopify", "Intuit", "Autodesk", "Oracle",
  "ServiceNow", "Roblox", "Electronic Arts", "Riot Games", "Tencent", "Unity Technologies",
  "Palo Alto Networks", "Nutanix", "Samsara", "Verkada", "Tanium", "Workato",
  // Semiconductors
  "Qualcomm", "Qualcomm Technologies", "AMD", "Intel", "Micron Technology", "Marvell",
  "Arm", "Broadcom", "Cadence Design Systems", "Synopsys", "Applied Materials",
  "KLA", "KLA Corporation",
  // Autonomy, robotics, space and defense-tech startups
  "Zoox", "Aurora Innovation", "Applied Intuition", "Neuralink", "X Development",
  "Blue Origin", "Skydio", "Shield AI", "Saronic", "Zipline", "Astranis", "Hadrian", "Stoke Space",
  "K2 Space", "Northwood Space", "Reflect Orbital", "Field AI", "Bedrock Robotics",
  "Gecko Robotics", "Atomic Semi", "Hermeus", "Base Power", "Formlabs", "pony.ai",
  // AI and software startups
  "Deepgram", "EvenUp", "Superhuman", "incident.io", "Zip", "Valon", "Surge AI",
  "TRM Labs", "Composio", "Commure", "Candid Health", "Luminance", "Graphcore",
  // Quant and trading firms, including the aggregators' spellings of tracked ones
  "Susquehanna International Group", "Susquehanna", "Akuna Capital University",
  "Millennium", "AQR Capital Management", "Five Rings Capital", "Arrowstreet Capital",
  "The Voleon Group", "Trexquant", "Quantbot Technologies", "Wolverine Trading",
  "Verition Fund Management", "Dimensional Fund Advisors", "Bridgewater Associates",
  "Renaissance Technologies", "WorldQuant", "Cubist Systematic Strategies",
  "Balyasny Asset Management", "Headlands Technologies", "Radix Trading", "PEAK6",
  "Maven Securities", "Da Vinci", "XR Trading", "Hudson Bay Capital",
  "Castleton Commodities International",
];

function key(name: string): string {
  return normalize(name.replace(/\([^)]*\)/g, ""));
}

export function buildTopTier(companies: Company[]): Set<string> {
  return new Set([...companies.map((c) => c.name), ...EXTRA_TOP_TIER].map(key));
}

export function isTopTier(company: string, topTier: Set<string>): boolean {
  const k = key(company);
  return k !== "" && topTier.has(k);
}
