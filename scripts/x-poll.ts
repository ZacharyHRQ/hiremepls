// Runs under `bun`, on your own machine, on your own schedule (cron/launchd)
// — NOT part of .github/workflows/check.yml. X permanently blocks datacenter
// IPs (GitHub Actions runners included), so this only works from an ordinary
// residential connection. It drives a real headless browser via Bun.WebView
// against each `ats: "xAccount"` company in companies.json, scrapes recent
// posts, and writes a consolidated snapshot to data/x-jobs.json that
// src/ats/xFeed.ts reads during the normal (CI) `npm run check` pipeline.
//
// After running this, commit and push the updated snapshot so the next CI
// run picks it up:
//   git add data/x-jobs.json && git commit -m "chore: poll X sources" && git push

import { readFile, writeFile } from "node:fs/promises";
import type { Company, Job } from "../src/types.ts";

interface RawPost {
  id: string;
  text: string;
  permalink: string;
  link: string | null;
}

const COMPANIES_PATH = new URL("../companies.json", import.meta.url).pathname;
const SNAPSHOT_PATH = new URL("../data/x-jobs.json", import.meta.url).pathname;
const MAX_SCROLLS = Number(process.env.X_POLL_MAX_SCROLLS ?? 6);
const RENDER_WAIT_MS = 3000;

async function scrapeAccount(
  view: InstanceType<typeof Bun.WebView>,
  handle: string,
): Promise<RawPost[]> {
  await view.navigate(`https://x.com/${handle}`);
  await new Promise((r) => setTimeout(r, RENDER_WAIT_MS));

  const seen = new Map<string, RawPost>();
  for (let i = 0; i < MAX_SCROLLS; i++) {
    const posts = (await view.evaluate(`
      Array.from(document.querySelectorAll("article[data-testid='tweet']")).map((article) => {
        const permalinkEl = Array.from(article.querySelectorAll("a[href*='/status/']"))
          .find((a) => /\\/status\\/\\d+$/.test(a.getAttribute("href") || ""));
        const textEl = article.querySelector("[data-testid='tweetText']");
        if (!permalinkEl || !textEl) return null;
        const permalink = new URL(permalinkEl.getAttribute("href"), location.origin).href;
        const idMatch = permalink.match(/\\/status\\/(\\d+)$/);
        const outboundLink = Array.from(article.querySelectorAll("a[href^='http']"))
          .map((a) => a.getAttribute("href"))
          .find((href) => href && !href.includes("x.com/") && !href.includes("twitter.com/"));
        return {
          id: idMatch ? idMatch[1] : permalink,
          text: textEl.textContent.trim(),
          permalink,
          link: outboundLink || null,
        };
      }).filter(Boolean)
    `)) as RawPost[];

    console.error(`x-poll: @${handle} — pass ${i + 1}: ${posts.length} post(s) visible`);
    if (posts.length === 0) break;
    for (const p of posts) seen.set(p.id, p);

    await view.evaluate("window.scrollTo(0, document.body.scrollHeight)");
    await new Promise((r) => setTimeout(r, RENDER_WAIT_MS));
  }

  return Array.from(seen.values());
}

function toJob(post: RawPost, company: Company): Job {
  return {
    id: post.id,
    title: post.text,
    url: post.link ?? post.permalink,
    location: "",
    department: "",
    company: company.name,
  };
}

async function main() {
  const companies = JSON.parse(await readFile(COMPANIES_PATH, "utf8")) as Company[];
  const accounts = companies.filter((c) => c.ats === "xAccount" && c.handle);

  if (accounts.length === 0) {
    console.error("x-poll: no companies.json entries with ats: \"xAccount\" — nothing to do");
    return;
  }

  const snapshot: Record<string, { scrapedAt: string; jobs: Job[] }> = {};
  const view = new Bun.WebView({ headless: true });

  try {
    for (const company of accounts) {
      try {
        const posts = await scrapeAccount(view, company.handle!);
        snapshot[company.slug] = {
          scrapedAt: new Date().toISOString(),
          jobs: posts.map((p) => toJob(p, company)),
        };
        console.error(`x-poll: @${company.handle} — ${posts.length} post(s) captured`);
      } catch (e) {
        console.error(`x-poll: @${company.handle} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await view.close?.();
  }

  await writeFile(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2) + "\n");
  console.error(`x-poll: wrote ${SNAPSHOT_PATH}`);
  console.error(
    'x-poll: done — now run: git add data/x-jobs.json && git commit -m "chore: poll X sources" && git push',
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
