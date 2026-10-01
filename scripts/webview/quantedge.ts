// Runs under `bun`, invoked as a subprocess by src/ats/webview.ts; must print
// ONLY the JSON job array to stdout. Quantedge's careers page is a Next.js app
// that embeds its openings as `currentOpenings` in the RSC flight payload, so
// a plain fetch is enough — no headless browser needed.

export {};

interface Opening {
  role?: string;
  location?: string;
  applyLink?: string;
}

const CAREERS_URL = "https://www.quantedge.com/careers";

// The flight payload arrives as `self.__next_f.push([1,"<json string>"])`
// chunks; decode and join them, then pull out the currentOpenings array.
function extractOpenings(html: string): Opening[] {
  const chunks = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map(
    (m) => JSON.parse(m[1]) as string,
  );
  const flight = chunks.join("");
  const start = flight.indexOf('"currentOpenings":[');
  if (start === -1) throw new Error("currentOpenings not found");

  const open = flight.indexOf("[", start);
  let depth = 0;
  for (let i = open; i < flight.length; i++) {
    if (flight[i] === "[") depth++;
    else if (flight[i] === "]" && --depth === 0) {
      return JSON.parse(flight.slice(open, i + 1)) as Opening[];
    }
  }
  throw new Error("currentOpenings array is unterminated");
}

const res = await fetch(CAREERS_URL, { headers: { "User-Agent": "hireme-bot" } });
if (!res.ok) throw new Error(`quantedge: HTTP ${res.status}`);

const jobs = extractOpenings(await res.text())
  .filter((o) => o.role)
  .map((o) => ({
    id: `quantedge:${o.role}`,
    title: o.role!,
    url: o.applyLink || CAREERS_URL,
    location: o.location ?? "",
    department: "",
    company: "Quantedge",
  }));

console.log(JSON.stringify(jobs));
