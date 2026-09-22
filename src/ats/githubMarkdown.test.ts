import { describe, expect, test } from "bun:test";
import { parseMarkdownListings } from "./githubMarkdown.ts";

describe("parseMarkdownListings", () => {
  test("parses the original link/apply header shape", () => {
    const markdown = `
| Company | Role | Location | Link |
|---|---|---|---|
| Foo | Software Engineer Intern | Remote | [Apply](https://foo.com/apply/1) |
`;
    const rows = parseMarkdownListings(markdown);
    expect(rows).toEqual([
      {
        company: "Foo",
        title: "Software Engineer Intern",
        location: "Remote",
        url: "https://foo.com/apply/1",
      },
    ]);
  });

  test("parses SpeedyApply's Company/Position/Location/Salary/Posting/Age shape", () => {
    const markdown = `
### FAANG+

<!-- TABLE_FAANG_START -->
| Company | Position | Location | Salary | Posting | Age |
|---|---|---|---|---|---|
| <a href="https://www.microsoft.com"><strong>Microsoft</strong></a> | Firmware Engineering INTERN | Washington, DC +1 | $52/hr | <a href="https://apply.careers.microsoft.com/careers/job/1970393556981972"><img src="https://i.imgur.com/JpkfjIq.png" alt="Apply" width="70"/></a> | 0d |
<!-- TABLE_FAANG_END -->

### Quant

<!-- TABLE_QUANT_START -->
| Company | Position | Location | Salary | Posting | Age |
|---|---|---|---|---|---|
| <a href="https://www.example.com"><strong>Example Capital</strong></a> | Quant Researcher Intern | Chicago, IL | $60/hr | <a href="https://job-boards.greenhouse.io/example/jobs/1"><img src="https://i.imgur.com/JpkfjIq.png" alt="Apply" width="70"/></a> | 1d |
<!-- TABLE_QUANT_END -->
`;
    const rows = parseMarkdownListings(markdown);
    expect(rows).toEqual([
      {
        company: "Microsoft",
        title: "Firmware Engineering INTERN",
        location: "Washington, DC +1",
        url: "https://apply.careers.microsoft.com/careers/job/1970393556981972",
      },
      {
        company: "Example Capital",
        title: "Quant Researcher Intern",
        location: "Chicago, IL",
        url: "https://job-boards.greenhouse.io/example/jobs/1",
      },
    ]);
  });
});
