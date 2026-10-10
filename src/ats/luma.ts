import type { Company, Job } from "../types.ts";

// Luma has no official public API, but its discover pages read from
// api.lu.ma: `/url` resolves a city slug ("singapore") to a place with a
// coordinate, and `get-paginated-events` searches upcoming events near a
// coordinate within one category. Only future events come back, so past ones
// drop out of the snapshot on their own.
const API = "https://api.lu.ma";
const CATEGORIES = ["cat-tech", "cat-ai", "cat-crypto"];
const PAGE_SIZE = 50;
const MAX_PAGES = 10;
// The geo search spills over borders (Johor Bahru shows up for Singapore).
const RADIUS_KM = 30;

interface Coordinate {
  latitude: number;
  longitude: number;
}

interface LumaEntry {
  event: {
    api_id: string;
    name: string;
    url: string;
    start_at: string;
    timezone?: string;
    coordinate?: Coordinate | null;
    geo_address_info?: { city?: string | null; sublocality?: string | null } | null;
  };
  calendar?: { name?: string | null } | null;
}

function distanceKm(a: Coordinate, b: Coordinate): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Recurring events reuse one name ("Founders' Mondays"), and dedupe keys on the
// title, so the date goes into it. Built from parts because the joining
// words ("," vs " at ") differ between Bun and Node.
function formatStart(startAt: string, timeZone = "UTC"): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(startAt));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  return `${part("weekday")} ${part("day")} ${part("month")}, ${part("hour")}:${part("minute")}`;
}

export function parseLumaEntries(company: Company, center: Coordinate, entries: LumaEntry[]): Job[] {
  const jobs = new Map<string, Job>();
  for (const { event, calendar } of entries) {
    if (jobs.has(event.api_id)) continue;
    if (event.coordinate && distanceKm(center, event.coordinate) > RADIUS_KM) continue;
    const geo = event.geo_address_info;
    const host = calendar?.name ?? "";
    jobs.set(event.api_id, {
      id: `luma:${event.api_id}`,
      title: `${event.name.trim()} (${formatStart(event.start_at, event.timezone)})`,
      url: `https://luma.com/${event.url}`,
      location: [geo?.sublocality, geo?.city].filter(Boolean).join(", "),
      department: host === "Personal" ? "" : host,
      company: company.name,
      kind: "event",
    });
  }
  return [...jobs.values()];
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { "User-Agent": "hireme-bot" } });
  if (!res.ok) throw new Error(`luma ${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function fetchLuma(company: Company): Promise<Job[]> {
  const place = await getJson<{ kind: string; data?: { place?: { coordinate?: Coordinate } } }>(
    `${API}/url?url=${encodeURIComponent(company.slug)}`,
  );
  const center = place.data?.place?.coordinate;
  if (place.kind !== "discover-place" || !center) {
    throw new Error(`luma ${company.slug}: not a Luma city page`);
  }

  const entries: LumaEntry[] = [];
  for (const category of CATEGORIES) {
    let cursor = "";
    for (let page = 0; page < MAX_PAGES; page++) {
      const params = new URLSearchParams({
        latitude: String(center.latitude),
        longitude: String(center.longitude),
        discover_category_api_id: category,
        pagination_limit: String(PAGE_SIZE),
      });
      if (cursor) params.set("pagination_cursor", cursor);
      const res = await getJson<{ entries: LumaEntry[]; has_more: boolean; next_cursor?: string }>(
        `${API}/discover/get-paginated-events?${params}`,
      );
      entries.push(...res.entries);
      if (!res.has_more || !res.next_cursor) break;
      cursor = res.next_cursor;
    }
  }
  return parseLumaEntries(company, center, entries);
}
