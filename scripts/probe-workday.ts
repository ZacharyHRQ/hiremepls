// Temporary diagnostic: is the 429 the client (Node/undici) or the runner IP?
const url = "https://shell.wd3.myworkdayjobs.com/wday/cxs/shell/ShellCareers/jobs";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const body = JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function nodeHit(extra: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "en-US,en;q=0.9",
      Origin: "https://shell.wd3.myworkdayjobs.com",
      Referer: "https://shell.wd3.myworkdayjobs.com/en-US/ShellCareers/",
      "User-Agent": UA,
      ...extra,
    },
    body,
  });
  await res.text();
  return res.status;
}

async function curlHit() {
  const { execFile } = await import("node:child_process");
  return new Promise<string>((resolve) => {
    execFile(
      "curl",
      ["-s", "-o", "/dev/null", "-w", "%{http_code}", "-X", "POST", url,
       "-H", "Content-Type: application/json", "-H", "Accept: application/json",
       "-H", `Origin: https://shell.wd3.myworkdayjobs.com`,
       "-H", `Referer: https://shell.wd3.myworkdayjobs.com/en-US/ShellCareers/`,
       "-H", `User-Agent: ${UA}`, "-d", body],
      (_e, stdout) => resolve(stdout.trim()),
    );
  });
}

console.log("runner IP:", await (await fetch("https://api.ipify.org")).text());

console.log("\n=== A: node fetch, 1 req/s x 12 ===");
const a: number[] = [];
for (let i = 0; i < 12; i++) { a.push(await nodeHit()); await sleep(1000); }
console.log(a.join(" "));
await sleep(20000);

console.log("\n=== B: curl, 1 req/s x 12 (same IP) ===");
const b: string[] = [];
for (let i = 0; i < 12; i++) { b.push(await curlHit()); await sleep(1000); }
console.log(b.join(" "));
await sleep(20000);

console.log("\n=== C: node fetch, no Origin/Referer/Accept-Language, 1 req/s x 12 ===");
const c: number[] = [];
for (let i = 0; i < 12; i++) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json", "User-Agent": UA },
    body,
  });
  await res.text();
  c.push(res.status);
  await sleep(1000);
}
console.log(c.join(" "));

console.log("\n=== D: node, 0.5 req/s x 8 ===");
const d: number[] = [];
for (let i = 0; i < 8; i++) { d.push(await nodeHit()); await sleep(2000); }
console.log(d.join(" "));
