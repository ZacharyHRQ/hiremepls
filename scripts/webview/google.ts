// Runs under `bun`, not Node/tsx — Google's careers board is a client-rendered
// SPA with no public JSON API, so this drives a real headless browser via
// Bun.WebView (WebKit on macOS, Chrome/CDP on Linux) instead of fetch().
// Invoked as a subprocess by src/ats/webview.ts; must print ONLY the JSON
// job array to stdout (all logging goes to stderr) so the parent can parse it.

export {};

interface RawCard {
  id: string;
  title: string;
  url: string;
  location: string;
}

const RESULTS_URL =
  "https://www.google.com/about/careers/applications/jobs/results/?target_level=EARLY&target_level=INTERN&sort_by=date";
// The full early-career board runs to several hundred roles, more during
// recruiting season. Newest-first plus paging to the end means a fresh wave
// can't sit past the cutoff. Singapore gets its own pass so a stall deep in
// the global list never hides local roles.
const SEARCHES = [RESULTS_URL, `${RESULTS_URL}&location=Singapore`];
const MAX_PAGES = Number(process.env.WEBVIEW_MAX_PAGES ?? 60);
const PAGE_SIZE = 20;
const RENDER_WAIT_MS = 3000;

async function scrapePage(view: InstanceType<typeof Bun.WebView>, baseUrl: string, page: number): Promise<RawCard[]> {
  const url = page === 1 ? baseUrl : `${baseUrl}&page=${page}`;
  await view.navigate(url);
  await new Promise((r) => setTimeout(r, RENDER_WAIT_MS));

  const cards = (await view.evaluate(`
    Array.from(document.querySelectorAll(".Ln1EL")).map((card) => {
      const titleEl = card.querySelector("h3.QJPWVe");
      const locEl = card.querySelector(".wVoYLb .pwO9Dc .r0wTof");
      const linkEl = Array.from(card.querySelectorAll("a[href]")).find((a) =>
        /\\/jobs\\/results\\/\\d+-/.test(a.href)
      );
      if (!titleEl || !linkEl) return null;
      const match = linkEl.href.match(/\\/jobs\\/results\\/(\\d+)-/);
      return {
        id: match ? match[1] : linkEl.href,
        title: titleEl.textContent.trim(),
        url: linkEl.href,
        location: locEl ? locEl.textContent.trim() : "",
      };
    }).filter(Boolean)
  `)) as RawCard[];

  return cards;
}

async function main() {
  const view = new Bun.WebView({ headless: true });
  const seen = new Map<string, RawCard>();

  try {
    for (const baseUrl of SEARCHES) {
      const fromThisSearch = new Set<string>();
      for (let page = 1; page <= MAX_PAGES; page++) {
        const cards = await scrapePage(view, baseUrl, page);
        // Past the last page Google may repeat the final page instead of
        // returning nothing, so stop once a page adds no new ids.
        const fresh = cards.filter((c) => !fromThisSearch.has(c.id));
        console.error(`google: ${baseUrl.includes("location=") ? "singapore" : "all"} page ${page} — ${cards.length} card(s), ${fresh.length} new`);
        for (const c of cards) {
          fromThisSearch.add(c.id);
          seen.set(c.id, c);
        }
        if (fresh.length === 0 || cards.length < PAGE_SIZE) break;
      }
    }
  } finally {
    await view.close?.();
  }

  const jobs = Array.from(seen.values()).map((c) => ({
    id: c.id,
    title: c.title,
    // Drop the sort/location params so a role keeps one URL whichever pass found it.
    url: `${c.url.split("?")[0]}?target_level=EARLY&target_level=INTERN`,
    location: c.location,
    department: "",
    company: "Google",
  }));

  process.stdout.write(JSON.stringify(jobs));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
