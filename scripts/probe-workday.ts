// Temporary diagnostic: reproduce Workday 429s with the exact client the
// scraper uses, from a GitHub-hosted runner.
const companies = [
  ["trafigura", "wd3", "TrafiguraCareerSite"],
  ["gunvor", "wd3", "Gunvor_Careers"],
  ["shell", "wd3", "ShellCareers"],
  ["tmx", "wd3", "Trayport_Careers"],
  ["nvidia", "wd5", "NVIDIAExternalCareerSite"],
  ["blackrock", "wd1", "BlackRock_Professional"],
  ["rappi", "wd12", "Rappi_jobs"],
  ["freepoint", "wd12", "Freepoint_Commodities"],
  ["snap", "wd1", "snap"],
] as const;

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

async function hit(slug: string, cluster: string, site: string) {
  const base = `https://${slug}.${cluster}.myworkdayjobs.com`;
  const res = await fetch(`${base}/wday/cxs/${slug}/${site}/jobs`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "en-US,en;q=0.9",
      Origin: base,
      Referer: `${base}/en-US/${site}/`,
      "User-Agent": UA,
    },
    body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "" }),
  });
  await res.text();
  return res;
}

console.log("runner IP:", await (await fetch("https://api.ipify.org")).text());

console.log("\n=== pass 1: one request per company, sequential ===");
for (const [slug, cluster, site] of companies) {
  const res = await hit(slug, cluster, site);
  console.log(`${slug}: ${res.status} cf-ray=${res.headers.get("cf-ray")} retry-after=${res.headers.get("retry-after")} server=${res.headers.get("server")}`);
  await new Promise((r) => setTimeout(r, 1000));
}

console.log("\n=== pass 2: 16 concurrent to shell ===");
const burst = await Promise.all(Array.from({ length: 16 }, () => hit("shell", "wd3", "ShellCareers")));
console.log(burst.map((r) => r.status).join(" "));

console.log("\n=== pass 3: 16 concurrent to shell, HTTP/2 curl ===");
