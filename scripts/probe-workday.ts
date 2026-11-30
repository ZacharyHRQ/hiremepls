// Temporary diagnostic: which transport property gets through Cloudflare?
const url = "https://shell.wd3.myworkdayjobs.com/wday/cxs/shell/ShellCareers/jobs";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const body = JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const headers = {
  "Content-Type": "application/json",
  Accept: "application/json",
  "Accept-Language": "en-US,en;q=0.9",
  Origin: "https://shell.wd3.myworkdayjobs.com",
  Referer: "https://shell.wd3.myworkdayjobs.com/en-US/ShellCareers/",
  "User-Agent": UA,
};

async function curlHit(h1: boolean) {
  const { execFile } = await import("node:child_process");
  const args = ["-s", "-o", "/dev/null", "-w", "%{http_code} %{http_version}"];
  if (h1) args.push("--http1.1");
  args.push("-X", "POST", url, "-H", "Content-Type: application/json", "-H", "Accept: application/json",
    "-H", "Origin: https://shell.wd3.myworkdayjobs.com",
    "-H", "Referer: https://shell.wd3.myworkdayjobs.com/en-US/ShellCareers/",
    "-H", `User-Agent: ${UA}`, "-d", body);
  return new Promise<string>((resolve) => {
    execFile("curl", args, (_e, stdout) => resolve(stdout.trim()));
  });
}

console.log("runner IP:", await (await fetch("https://api.ipify.org")).text());

console.log("\n=== E: curl --http1.1, 1 req/s x 6 ===");
const e: string[] = [];
for (let i = 0; i < 6; i++) { e.push(await curlHit(true)); await sleep(1000); }
console.log(e.join(" | "));

console.log("\n=== F: curl default (h2), 1 req/s x 6 ===");
const f: string[] = [];
for (let i = 0; i < 6; i++) { f.push(await curlHit(false)); await sleep(1000); }
console.log(f.join(" | "));

console.log("\n=== G: undici fetch with allowH2, 1 req/s x 6 ===");
try {
  const { Agent, fetch: undiciFetch } = await import("undici");
  const dispatcher = new Agent({ allowH2: true, connect: { rejectUnauthorized: true } });
  const g: number[] = [];
  for (let i = 0; i < 6; i++) {
    const res = await undiciFetch(url, { method: "POST", headers, body, dispatcher } as any);
    await res.text();
    g.push(res.status);
    await sleep(1000);
  }
  console.log(g.join(" "));
  await dispatcher.close();
} catch (err) {
  console.log("undici test skipped:", (err as Error).message);
}
