import { describe, expect, test } from "bun:test";
import { parseLumaEntries } from "./luma.ts";
import type { Company } from "../types.ts";

const company: Company = { name: "Luma Singapore", ats: "luma", slug: "singapore" };
const center = { latitude: 1.29027, longitude: 103.851959 };

function entry(overrides: { name?: string; calendar?: string; coordinate?: { latitude: number; longitude: number } } = {}) {
  return {
    event: {
      api_id: "evt-2yqzMKPD0NgUdUk",
      name: overrides.name ?? "Projet: Hack & Hire",
      url: "afv98viu",
      start_at: "2026-10-10T04:00:00.000Z",
      timezone: "Asia/Singapore",
      coordinate: overrides.coordinate ?? { latitude: 1.3062, longitude: 103.7719 },
      geo_address_info: { city: "Singapore", sublocality: "Queenstown" },
    },
    calendar: { name: overrides.calendar ?? "Lorong AI" },
  };
}

describe("parseLumaEntries", () => {
  test("maps an event to a dated job row", () => {
    const [job] = parseLumaEntries(company, center, [entry()]);
    expect(job).toEqual({
      id: "luma:evt-2yqzMKPD0NgUdUk",
      title: "Projet: Hack & Hire (Sat 10 Oct, 12:00)",
      url: "https://luma.com/afv98viu",
      location: "Queenstown, Singapore",
      department: "Lorong AI",
      company: "Luma Singapore",
      kind: "event",
    });
  });

  test("leaves out the placeholder 'Personal' calendar", () => {
    const [job] = parseLumaEntries(company, center, [entry({ calendar: "Personal" })]);
    expect(job!.department).toBe("");
  });

  test("drops events far from the city, such as Johor Bahru", () => {
    const far = entry({ coordinate: { latitude: 1.4927, longitude: 103.7414 } });
    const jb = entry({ coordinate: { latitude: 1.85, longitude: 103.3 } });
    expect(parseLumaEntries(company, center, [far, jb])).toHaveLength(1);
  });

  test("drops the same event listed under two categories", () => {
    expect(parseLumaEntries(company, center, [entry(), entry()])).toHaveLength(1);
  });
});
