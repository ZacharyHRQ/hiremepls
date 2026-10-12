import { afterEach, describe, expect, mock, test } from "bun:test";
import { sendJob } from "./notifier.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const job = { id: "1", title: "Software Engineering Intern", url: "https://x", location: "Singapore", department: "", company: "Google" };

describe("sendJob", () => {
  test("waits out a Telegram 429 and retries instead of dropping the alert", async () => {
    let calls = 0;
    globalThis.fetch = mock(async () => {
      calls++;
      if (calls === 1) {
        return Response.json({ ok: false, error_code: 429, parameters: { retry_after: 0 } }, { status: 429 });
      }
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;

    await sendJob("token", "chat", job);
    expect(calls).toBe(2);
  });

  test("still throws on non-rate-limit errors", async () => {
    globalThis.fetch = mock(async () => new Response("bad request", { status: 400 })) as unknown as typeof fetch;
    await expect(sendJob("token", "chat", job)).rejects.toThrow("400");
  });
});
