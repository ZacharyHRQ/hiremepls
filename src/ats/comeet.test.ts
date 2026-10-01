import { describe, expect, test } from "bun:test";
import { parseComeetPositions } from "./comeet.ts";
import type { Company } from "../types.ts";

const company: Company = {
  name: "VAST Data",
  ats: "comeet",
  slug: "vastdata",
  sourceUrl: "https://www.comeet.co/careers-api/2.0/company/43.001/positions?token=abc",
};

describe("parseComeetPositions", () => {
  test("maps positions to jobs, linking the comeet-hosted page", () => {
    const jobs = parseComeetPositions(company, [
      {
        uid: "6D.76F",
        name: "Software Engineer Intern",
        department: "R&D",
        location: { name: "Israel - Tel Aviv", city: "Tel Aviv", country: "IL" },
        url_active_page: "https://vastdata.com/careers/co/tel-aviv/6D.76F/software-engineer-intern/all",
        url_comeet_hosted_page: "https://www.comeet.com/jobs/vastdata/43.001/software-engineer-intern/6D.76F",
      },
      {
        uid: "7A.001",
        name: "Solutions Engineer",
        department: null,
        location: null,
        workplace_type: "Remote",
        url_active_page: null,
        url_comeet_hosted_page: "https://www.comeet.com/jobs/vastdata/43.001/solutions-engineer/7A.001",
      },
    ]);
    expect(jobs).toEqual([
      {
        id: "comeet:vastdata:6D.76F",
        title: "Software Engineer Intern",
        url: "https://www.comeet.com/jobs/vastdata/43.001/software-engineer-intern/6D.76F",
        location: "Israel - Tel Aviv",
        department: "R&D",
        company: "VAST Data",
      },
      {
        id: "comeet:vastdata:7A.001",
        title: "Solutions Engineer",
        url: "https://www.comeet.com/jobs/vastdata/43.001/solutions-engineer/7A.001",
        location: "Remote",
        department: "",
        company: "VAST Data",
      },
    ]);
  });

  test("skips positions without a title or link", () => {
    expect(parseComeetPositions(company, [{ uid: "1", name: "", url_active_page: "https://x" }])).toEqual([]);
  });
});
