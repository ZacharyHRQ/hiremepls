import type { Job } from "./types.ts";

const TG_API = "https://api.telegram.org";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function formatJob(job: Job): string {
  const title = escapeHtml(job.title);
  const company = escapeHtml(job.company);
  const score = typeof job.score === "number" ? `\n⭐ ${job.score}/100` : "";
  const loc = job.location ? `\n📍 ${escapeHtml(job.location)}` : "";
  const dept = job.department ? `\n🏢 ${escapeHtml(job.department)}` : "";
  return `🆕 <b>${company}</b>\n<a href="${job.url}">${title}</a>${score}${loc}${dept}`;
}

const MAX_RATE_LIMIT_RETRIES = 5;

// A big posting wave can trip Telegram's flood limit. The job is marked seen
// either way, so a dropped message is lost for good — wait out `retry_after`
// and resend instead.
async function postMessage(token: string, payload: Record<string, unknown>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${TG_API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) return;

    const body = await res.text();
    if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      let retryAfter = 5;
      try {
        retryAfter = (JSON.parse(body) as { parameters?: { retry_after?: number } }).parameters?.retry_after ?? retryAfter;
      } catch {}
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }
    throw new Error(`telegram sendMessage failed: ${res.status} ${body}`);
  }
}

export async function sendJob(
  token: string,
  chatId: string,
  job: Job,
): Promise<void> {
  await postMessage(token, {
    chat_id: chatId,
    text: formatJob(job),
    parse_mode: "HTML",
    disable_web_page_preview: false,
  });
}

export async function sendText(
  token: string,
  chatId: string,
  text: string,
): Promise<void> {
  await postMessage(token, {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
  });
}
