import { createHash } from "node:crypto";
import type { Job } from "./types.ts";

function fold(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function normalize(value: string): string {
  return fold(value)
    .replace(/&/g, " and ")
    .replace(/\b(inc|incorporated|llc|ltd|corp|corporation|co|company)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeTitle(value: string): string {
  return normalize(value)
    .replace(/\b(2026|2027|summer|fall|spring|winter)\b/g, "")
    .replace(/\b(internship|intern|co op|coop)\b/g, "intern")
    .trim();
}

// Sources spell the same place a dozen ways ("NYC", "New York, NY", "New
// York, New York, United States"), and the canonical id hashes the location —
// so every spelling used to look like a separate posting and alert separately.
// Only shorthand with one unambiguous reading is listed here: "Dublin" and
// "Cambridge" are deliberately absent because Dublin, CA and Cambridge, MA are
// real postings in the feed and must not collapse into their namesakes.
const LOCATION_ALIASES: Record<string, string> = {
  nyc: "new york ny",
  "new york": "new york ny",
  "new york city": "new york ny",
  "new york new york": "new york ny",
  sf: "san francisco ca",
  "san francisco": "san francisco ca",
  "san francisco bay area": "san francisco ca",
  la: "los angeles ca",
  "los angeles": "los angeles ca",
  dc: "washington dc",
  "washington d c": "washington dc",
  washington: "washington dc",
  london: "london uk",
  "london england": "london uk",
  "london united kingdom": "london uk",
  "london england united kingdom": "london uk",
  montreal: "montreal qc",
  "montreal quebec": "montreal qc",
  toronto: "toronto on",
  "toronto ontario": "toronto on",
  vancouver: "vancouver bc",
  "british columbia": "bc",
  seattle: "seattle wa",
  chicago: "chicago il",
  austin: "austin tx",
  boston: "boston ma",
  denver: "denver co",
  atlanta: "atlanta ga",
  houston: "houston tx",
  dallas: "dallas tx",
  paris: "paris france",
  amsterdam: "amsterdam netherlands",
  "hong kong hong kong": "hong kong",
};

const US_STATES: Record<string, string> = {
  alabama: "al", alaska: "ak", arizona: "az", arkansas: "ar", california: "ca",
  colorado: "co", connecticut: "ct", delaware: "de", florida: "fl", georgia: "ga",
  hawaii: "hi", idaho: "id", illinois: "il", indiana: "in", iowa: "ia",
  kansas: "ks", kentucky: "ky", louisiana: "la", maine: "me", maryland: "md",
  massachusetts: "ma", michigan: "mi", minnesota: "mn", mississippi: "ms",
  missouri: "mo", montana: "mt", nebraska: "ne", nevada: "nv",
  "new hampshire": "nh", "new jersey": "nj", "new mexico": "nm",
  "north carolina": "nc", "north dakota": "nd", ohio: "oh", oklahoma: "ok",
  oregon: "or", pennsylvania: "pa", "rhode island": "ri", "south carolina": "sc",
  "south dakota": "sd", tennessee: "tn", texas: "tx", utah: "ut", vermont: "vt",
  virginia: "va", washington: "wa", "west virginia": "wv", wisconsin: "wi",
  wyoming: "wy",
  ontario: "on", quebec: "qc", alberta: "ab",
};

const COUNTRY_SUFFIX =
  /,\s*(usa?|u\.s\.(a\.)?|united states(\s+of\s+america)?|america|canada)\s*$/i;

function normalizeLocationPart(part: string): string {
  const text = fold(part.replace(COUNTRY_SUFFIX, ""))
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  if (!text) return "";

  // "Chicago, Illinois" and "Chicago, IL" are one place; normalize the tail
  // before the alias lookup so both reach the same key.
  const expanded = text.replace(
    /\s(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|ontario|quebec|alberta|british columbia)$/,
    (_, state: string) => ` ${US_STATES[state] ?? state}`,
  );

  return LOCATION_ALIASES[expanded] ?? expanded;
}

// A posting listed for several offices is one posting, and sources disagree on
// both the separator and the order ("Chicago; New York" vs "Chicago, IL / NYC"),
// so compare the set rather than the string. Commas are *not* split on: they
// separate city from state far more often than they separate two offices.
export function normalizeLocation(value: string): string {
  const parts = String(value ?? "")
    .split(/\s*[/;|•·]\s*|\s+\bor\b\s+/)
    .map(normalizeLocationPart)
    .filter(Boolean);
  return [...new Set(parts)].sort().join("/");
}

export function stripTracking(url: string): string {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (
        key.startsWith("utm_") ||
        key === "gh_src" ||
        key === "lever-source" ||
        key === "source"
      ) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = "";
    if (parsed.hostname.endsWith("greenhouse.io")) {
      parsed.hostname = "greenhouse.io";
    }
    return parsed.toString();
  } catch {
    return url.trim();
  }
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// The single most reliable duplicate signal: the requisition id the ATS itself
// assigned. The same Greenhouse posting reaches us as a company career page
// (`?gh_jid=`), an embedded application form (`?token=`) and a direct board
// link — three URLs, three different title/location spellings, one job. Title
// and company text can't be trusted to tie those together, but the id can.
export function sourceJobId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
  const path = parsed.pathname;
  let match: RegExpMatchArray | null;

  const greenhouseParam = parsed.searchParams.get("gh_jid") ?? parsed.searchParams.get("token");
  if (greenhouseParam && /^\d+$/.test(greenhouseParam)) return `greenhouse:${greenhouseParam}`;
  if (host.endsWith("greenhouse.io") && (match = path.match(/\/jobs\/(\d+)/))) {
    return `greenhouse:${match[1]}`;
  }
  if (host === "jobs.lever.co" && (match = path.match(new RegExp(`^/[^/]+/(${UUID})`, "i")))) {
    return `lever:${match[1]!.toLowerCase()}`;
  }
  if (host === "jobs.ashbyhq.com" && (match = path.match(new RegExp(`/(${UUID})`, "i")))) {
    return `ashby:${match[1]!.toLowerCase()}`;
  }
  if (host === "jobs.smartrecruiters.com" && (match = path.match(/^\/[^/]+\/(\d+)/))) {
    return `smartrecruiters:${match[1]}`;
  }
  // Workday ends the slug in the requisition: `_R6557`, `_JR340771`, `_RP1038826`, bare
  // `_2641392`, or year-prefixed `_2026-01714`. Publishing one requisition on a
  // second career site appends `-1`, `-2`, ... — the same posting, so the
  // suffix is dropped. Tenants number independently and small `R` ids repeat
  // across them, so the tenant is part of the identity.
  if (
    host.includes("myworkdayjobs.com") &&
    (match = path.match(/_([A-Z]{0,4}[-_]?\d{3,}(?:-\d{3,})?)(?:-\d{1,2})?\/?$/i))
  ) {
    return `workday:${host.split(".")[0]}:${match[1]!.toUpperCase()}`;
  }
  if (host === "apply.workable.com" && (match = path.match(/\/j\/([0-9A-Z]+)/i))) {
    return `workable:${match[1]!.toUpperCase()}`;
  }
  if (host === "amazon.jobs" && (match = path.match(/\/jobs\/(\d+)/))) {
    return `amazon:${match[1]}`;
  }
  if (host === "ats.rippling.com" && (match = path.match(new RegExp(`/jobs/(${UUID})`, "i")))) {
    return `rippling:${match[1]!.toLowerCase()}`;
  }
  if (host === "comeet.com" && (match = path.match(/^\/jobs\/[^/]+\/([^/]+)\/[^/]+\/([0-9A-F]+\.[0-9A-F]+)/i))) {
    return `comeet:${match[1]}:${match[2]!.toUpperCase()}`;
  }
  if (host.endsWith("icims.com") && (match = path.match(/\/jobs\/(\d+)/))) {
    return `icims:${match[1]}`;
  }
  return null;
}

export function canonicalJobId(job: Job): string {
  const key = [
    normalize(job.company),
    normalizeTitle(job.title),
    normalizeLocation(job.location),
  ].join("|");
  const hash = createHash("sha1").update(key).digest("hex").slice(0, 16);
  return `canonical:${hash}`;
}

// Plenty of employers publish a posting on their own career site as well as the
// ATS board, with the requisition id sitting bare in the career-site path
// (janestreet.com/join-jane-street/position/8419303002) where no board-specific
// rule can find it. The number alone is not an identity — Apple hangs a per-city
// suffix off one requisition (`200676912-3715`), and any site has page numbers —
// so this only accepts a path segment that is *entirely* digits and long enough
// to be a requisition rather than a page or category id.
const REQUISITION_DIGITS = 6;

function pathRequisitionId(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i]!;
    if (new RegExp(`^\\d{${REQUISITION_DIGITS},}$`).test(segment)) return segment;
  }
  return null;
}

// Every way we know to recognize one posting. Two rows sharing *any* of these
// are the same job, so they're matched independently rather than as a compound
// key — a source that mangles the title still matches on its requisition id.
export function identityKeys(job: Job): string[] {
  const keys = [stripTracking(job.url), canonicalJobId(job)];
  const source = sourceJobId(job.url);
  if (source) keys.push(source);

  // Scoped to the company: a bare number is only trustworthy as an identity
  // within one employer's own site, where two boards could otherwise collide on
  // an unrelated id that happens to match.
  // The ATS's own id counts too when it is a long bare number, so a career-site
  // copy (careers.cisco.com/.../2025313) meets its Workday original (`_2025313`).
  const requisitions = [pathRequisitionId(job.url), source?.slice(source.lastIndexOf(":") + 1)];
  for (const requisition of requisitions) {
    if (requisition && new RegExp(`^\\d{${REQUISITION_DIGITS},}$`).test(requisition)) {
      keys.push(`req:${normalize(job.company)}:${requisition}`);
    }
  }

  return [...new Set(keys)];
}

// One role, as distinct from one posting. Employers like Goldman open a separate
// requisition per city for the same role, so every posting identity differs and
// each city used to alert on its own. This is deliberately looser than any
// identity key — word order, season and engineer/engineering are ignored — and
// is only used to decide what to *notify*, never to merge rows in the snapshot.
export function roleKey(job: Job): string {
  const words = normalizeTitle(job.title)
    .replace(/\bengineering\b/g, "engineer")
    .split(" ")
    .filter(Boolean);
  return `role:${normalize(job.company)}:${[...new Set(words)].sort().join(" ")}`;
}

function score(job: Job): number {
  let value = 0;
  if (job.url.includes("greenhouse.io") || job.url.includes("ashbyhq.com")) value += 3;
  if (job.url.includes("lever.co")) value += 3;
  if (job.url.includes("workdayjobs.com")) value += 2;
  if (job.department) value += 1;
  if (job.location) value += 1;
  if (!job.url.includes("linkedin.com")) value += 1;
  return value;
}

function mergeJobs(existing: Job, incoming: Job): Job {
  const primary = score(incoming) > score(existing) ? incoming : existing;
  const fallback = primary === incoming ? existing : incoming;

  return {
    ...primary,
    id: existing.id,
    location: primary.location || fallback.location,
    department: primary.department || fallback.department,
  };
}

interface Group {
  job: Job;
  keys: Set<string>;
  merged: boolean;
}

export function dedupeJobs(jobs: Job[]): Job[] {
  const groups: Group[] = [];
  const index = new Map<string, Group>();

  const claim = (group: Group, keys: Iterable<string>) => {
    for (const key of keys) {
      group.keys.add(key);
      index.set(key, group);
    }
  };

  for (const job of jobs) {
    const keys = identityKeys(job);
    const matches = [...new Set(keys.map((k) => index.get(k)).filter((g): g is Group => !!g))];

    const target = matches[0];
    if (!target) {
      const group: Group = { job, keys: new Set(), merged: false };
      groups.push(group);
      claim(group, keys);
      continue;
    }

    target.job = mergeJobs(target.job, job);
    claim(target, keys);

    // This job bridges groups that looked unrelated until now (matched one on
    // its URL, another on its requisition id) — fold them into one.
    for (const other of matches.slice(1)) {
      target.job = mergeJobs(target.job, other.job);
      claim(target, other.keys);
      other.merged = true;
    }

    // Merging can backfill an empty location or department, which changes the
    // canonical hash — index the merged row's own keys too, or a later
    // duplicate matching only that hash would start its own group.
    claim(target, identityKeys(target.job));
  }

  return groups
    .filter((group) => !group.merged)
    .map((group) => {
      const id = canonicalJobId(group.job);
      const job: Job = { ...group.job, id };
      // Keys the merged row no longer advertises — the dropped rows' URLs,
      // requisition ids and canonical hashes. Persisting them is what stops
      // the posting re-alerting if a future run keeps a different source's
      // copy instead of this one.
      const derivable = new Set(identityKeys(job));
      const aliases = [...group.keys].filter((key) => !derivable.has(key)).sort();
      return aliases.length > 0 ? { ...job, aliases } : job;
    });
}
