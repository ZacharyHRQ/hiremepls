// Runs under `bun` on your own machine (Bun.WebView drives the browser, and a
// residential IP gets past form CAPTCHAs far more often than CI does).
//
//   npm run apply-bot
//
// Long-polls the Telegram bot for:
//   • taps on the 🚀 Apply button the CI alerts carry,
//   • a Greenhouse/Ashby job link pasted into the chat,
//   • `N: answer` replies correcting field N of a pending application,
//   • ✅ Submit / ❌ Cancel taps.
// Nothing is submitted without a ✅ Submit tap.

import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { applyTargetFromUrl, decodeApplyTarget, fetchApplicationForm, type ApplyTarget } from "../src/apply/form.ts";
import { draftAnswers } from "../src/apply/draft.ts";
import { fillApplication } from "../src/apply/fill.ts";
import { planFromProfile } from "../src/apply/plan.ts";
import { loadProfile, type Profile } from "../src/apply/profile.ts";
import {
  applyOverride,
  canSubmit,
  loadState,
  saveState,
  targetKey,
  type ApplyState,
  type Session,
} from "../src/apply/session.ts";
import { chunkMessage, escapeHtml, formatSummary, parseOverride } from "../src/apply/summary.ts";
import { Telegram, type InlineButton, type TgMessage } from "../src/apply/telegram.ts";
import type { Company } from "../src/types.ts";

const token = process.env.TELEGRAM_BOT_TOKEN;
const allowedChats = new Set((process.env.TELEGRAM_CHAT_ID ?? "").split(",").map((s) => s.trim()).filter(Boolean));
if (!token || allowedChats.size === 0) {
  console.error("Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID (in .env) first.");
  process.exit(1);
}

const tg = new Telegram(token);
const profile: Profile = await loadProfile();
const companies = JSON.parse(await readFile("companies.json", "utf8")) as Company[];
const state: ApplyState = await loadState();

function buttonsFor(session: Session): InlineButton[][] {
  const cancel = { text: "❌ Cancel", callback_data: `can|${session.id}` };
  return canSubmit(session)
    ? [[{ text: "✅ Submit application", callback_data: `sub|${session.id}` }], [cancel]]
    : [[cancel]];
}

async function sendSummary(session: Session): Promise<void> {
  for (const id of session.messageIds) await tg.clearButtons(session.chatId, id);
  const chunks = chunkMessage(formatSummary(session));
  if (!canSubmit(session)) chunks[chunks.length - 1] += "\n\n❗ Answer the fields marked ❗ before submitting.";
  for (const [i, chunk] of chunks.entries()) {
    const id = await tg.send(session.chatId, chunk, i === chunks.length - 1 ? buttonsFor(session) : undefined);
    session.messageIds.push(id);
  }
  await saveState(state);
}

async function startApplication(chatId: string, target: ApplyTarget): Promise<void> {
  const key = targetKey(target);
  if (state.applied[key]) {
    await tg.send(chatId, `Already applied to this one (${state.applied[key]}).`);
    return;
  }
  const existing = Object.values(state.sessions).find((s) => s.status === "pending" && targetKey(s.form) === key);
  if (existing) {
    await sendSummary(existing);
    return;
  }

  await tg.send(chatId, "⏳ Reading the application form…");
  const form = await fetchApplicationForm(target, companies);
  const plan = planFromProfile(form, profile);
  if (plan.needsDraft.length > 0) {
    await tg.send(chatId, `✍️ Drafting ${plan.needsDraft.length} answer(s) with Claude…`);
  }
  const draft = await draftAnswers(form, plan.needsDraft, profile);

  const session: Session = {
    id: randomBytes(4).toString("hex"),
    chatId,
    form,
    answers: [...plan.answers, ...draft.answers],
    unresolved: draft.unresolved.map((u) => ({ key: u.field.key, reason: u.reason })),
    problems: [],
    status: "pending",
    createdAt: new Date().toISOString(),
    messageIds: [],
  };

  // Dry fill: proves every answer can actually be entered on the page, and
  // gives the applicant a screenshot of exactly what will be sent.
  const preview = await fillApplication(form, session.answers, { submit: false, country: profile.country });
  session.problems = preview.problems;
  state.sessions[session.id] = session;
  await tg.sendScreenshot(chatId, preview.screenshot, `${form.company} — ${form.title} (preview, not submitted)`);
  await sendSummary(session);
}

async function submit(session: Session): Promise<void> {
  if (!canSubmit(session)) {
    await tg.send(session.chatId, "Some required fields still need answers.");
    return;
  }
  for (const id of session.messageIds) await tg.clearButtons(session.chatId, id);
  await tg.send(session.chatId, `🚀 Submitting to ${escapeHtml(session.form.company)}…`);

  const result = await fillApplication(session.form, session.answers, { submit: true, country: profile.country });
  const link = `<a href="${session.form.applyUrl}">open the form</a>`;

  if (!result.submitted) {
    session.problems = result.problems;
    await tg.sendScreenshot(session.chatId, result.screenshot, "Not submitted — some fields didn't fill");
    await sendSummary(session);
    return;
  }
  await tg.sendScreenshot(session.chatId, result.screenshot, `After submit: ${result.outcome}`);

  if (result.outcome === "confirmed" || result.outcome === "unknown") {
    session.status = "submitted";
    state.applied[targetKey(session.form)] = new Date().toISOString().slice(0, 10);
    await tg.send(
      session.chatId,
      result.outcome === "confirmed"
        ? `✅ Applied to <b>${escapeHtml(session.form.company)}</b> — ${escapeHtml(session.form.title)}.`
        : `🤔 Submitted to <b>${escapeHtml(session.form.company)}</b>, but the page didn't confirm it. Check your email; if nothing arrives, ${link}.`,
    );
  } else {
    session.status = "failed";
    const why = result.outcome === "captcha" ? "the form asked for a CAPTCHA" : "the form reported an error after submit";
    await tg.send(session.chatId, `⚠️ Not applied — ${why}. Your answers are above; ${link} to finish by hand.`);
  }
  await saveState(state);
}

function sessionForReply(msg: TgMessage): Session | undefined {
  const chatId = String(msg.chat.id);
  const replyTo = msg.reply_to_message?.message_id;
  const pending = Object.values(state.sessions).filter((s) => s.chatId === chatId && s.status === "pending");
  if (replyTo) {
    const hit = pending.find((s) => s.messageIds.includes(replyTo));
    if (hit) return hit;
  }
  return pending.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

async function handleMessage(msg: TgMessage): Promise<void> {
  const chatId = String(msg.chat.id);
  const text = msg.text?.trim() ?? "";
  const url = text.match(/https?:\/\/\S+/)?.[0];
  if (url) {
    const target = applyTargetFromUrl(url);
    if (!target) {
      await tg.send(chatId, "I can only apply on Greenhouse and Ashby job links.");
      return;
    }
    await startApplication(chatId, target);
    return;
  }

  const override = parseOverride(text);
  if (!override) return;
  const session = sessionForReply(msg);
  if (!session) {
    await tg.send(chatId, "No application is waiting for answers.");
    return;
  }
  const error = applyOverride(session, override.index, override.answer);
  if (error) {
    await tg.send(chatId, escapeHtml(error));
    return;
  }
  await sendSummary(session);
}

async function handleCallback(id: string, data: string, chatId: string): Promise<void> {
  const target = decodeApplyTarget(data);
  if (target) {
    await tg.answerCallback(id, "Preparing application…");
    await startApplication(chatId, target);
    return;
  }
  const [action, sessionId] = data.split("|");
  const session = sessionId ? state.sessions[sessionId] : undefined;
  if (!session || session.status !== "pending") {
    await tg.answerCallback(id, "That application is no longer pending.");
    return;
  }
  if (action === "sub") {
    await tg.answerCallback(id, "Submitting…");
    await submit(session);
  } else if (action === "can") {
    await tg.answerCallback(id, "Cancelled");
    session.status = "cancelled";
    for (const m of session.messageIds) await tg.clearButtons(session.chatId, m);
    await tg.send(session.chatId, `Cancelled ${escapeHtml(session.form.company)} — ${escapeHtml(session.form.title)}.`);
    await saveState(state);
  }
}

console.log(`apply-bot: listening (profile ${profile.firstName} ${profile.lastName}, chats ${[...allowedChats].join(", ")})`);
for (;;) {
  let updates;
  try {
    updates = await tg.getUpdates(state.telegramOffset);
  } catch (e) {
    console.error((e as Error).message);
    await new Promise((r) => setTimeout(r, 5000));
    continue;
  }
  for (const update of updates) {
    state.telegramOffset = update.update_id + 1;
    await saveState(state);
    const chatId = String(update.message?.chat.id ?? update.callback_query?.message?.chat.id ?? "");
    // Only the configured chats may drive applications under your name.
    if (!allowedChats.has(chatId)) continue;
    try {
      if (update.callback_query?.data) await handleCallback(update.callback_query.id, update.callback_query.data, chatId);
      else if (update.message) await handleMessage(update.message);
    } catch (e) {
      console.error(e);
      await tg.send(chatId, `⚠️ ${escapeHtml((e as Error).message)}`).catch(() => undefined);
    }
  }
}
