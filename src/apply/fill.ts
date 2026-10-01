// Runs under `bun` only — drives a real browser via Bun.WebView (WebKit on
// macOS). Fills an application form from planned answers and optionally
// submits it. Both supported ATSes key their inputs by the same field key the
// form API returns (Greenhouse: `id="question_123"`, Ashby: `id`/`name` = field
// path), so one filler handles both; widgets differ only in how a choice is
// made (combobox vs Yes/No buttons vs radios).

import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { ApplicationForm, FormField } from "./form.ts";
import type { PlannedAnswer } from "./plan.ts";

export interface FillResult {
  // Fields the page didn't let us set, with why.
  problems: { key: string; label: string; reason: string }[];
  screenshot: Buffer;
  submitted: boolean;
  // After a submit attempt: what the page said happened.
  outcome?: "confirmed" | "captcha" | "validation-error" | "unknown";
  finalUrl?: string;
}

const RENDER_WAIT_MS = 6000;
const COMBOBOX_WAIT_MS = 1200;
const LOCATION_WAIT_MS = 2500;
const SUBMIT_WAIT_MS = 10000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Greenhouse boards with their own career site redirect the plain job URL
// there; the embed form always renders the application itself.
function formUrl(form: ApplicationForm): string {
  return form.ats === "greenhouse"
    ? `https://job-boards.greenhouse.io/embed/job_app?for=${encodeURIComponent(form.slug)}&token=${form.jobId}`
    : form.applyUrl;
}

type View = InstanceType<typeof Bun.WebView>;

// Tags the field's control with data-hireme so later clicks can target it by
// selector. Finds it by id, then name, then the label text; returns what kind
// of control it is.
async function locate(view: View, field: FormField): Promise<string> {
  return (await view.evaluate(`(() => {
    const key = ${JSON.stringify(field.key)};
    const label = ${JSON.stringify(field.label)};
    document.querySelectorAll('[data-hireme]').forEach((el) => el.removeAttribute('data-hireme'));
    // Greenhouse renders its \`location\` question as the candidate-location autocomplete.
    let el = document.getElementById(key) || document.querySelector('[name="' + CSS.escape(key) + '"]')
      || (key === 'location' ? document.getElementById('candidate-location') : null);
    if (!el) {
      const lab = Array.from(document.querySelectorAll('label')).find((l) => l.textContent.trim().replace(/\\*$/, '').trim() === label);
      if (lab) el = (lab.htmlFor && document.getElementById(lab.htmlFor)) || lab.parentElement.querySelector('input, textarea, select');
    }
    if (!el) return 'missing';
    el.setAttribute('data-hireme', key);
    el.scrollIntoView({ block: 'center' });
    if (el.type === 'file') return 'file';
    if (el.type === 'checkbox' || el.type === 'radio') return el.type;
    if (el.getAttribute('role') === 'combobox') return 'combobox';
    if (el.tagName === 'SELECT') return 'select';
    return 'text';
  })()`)) as string;
}

// React tracks input values through the native setter; assigning .value
// directly is ignored. Set through the prototype setter and fire the events
// React listens for.
async function setText(view: View, value: string): Promise<boolean> {
  return (await view.evaluate(`(() => {
    const el = document.querySelector('[data-hireme]');
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return el.value === ${JSON.stringify(value)};
  })()`)) as boolean;
}

async function setFile(view: View, path: string): Promise<boolean> {
  const data = (await readFile(path)).toString("base64");
  const mime = extname(path).toLowerCase() === ".pdf" ? "application/pdf" : "application/octet-stream";
  return (await view.evaluate(`(() => {
    const el = document.querySelector('[data-hireme]');
    if (!el) return false;
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], ${JSON.stringify(basename(path))}, { type: ${JSON.stringify(mime)} }));
    el.files = dt.files;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.files.length === 1;
  })()`)) as boolean;
}

// Typing into a combobox filters its options, then the matching option is
// clicked (Enter doesn't reliably select in headless WebKit). The option list
// is the listbox the combobox controls — other listboxes on the page (the phone
// country picker keeps all ~240 countries in the DOM) must not match.
// `anyOption` takes the first suggestion, for location autocompletes whose
// labels never equal what was typed.
async function chooseFromCombobox(view: View, text: string, waitMs: number, anyOption = false): Promise<boolean> {
  await view.click("[data-hireme]");
  await view.type(text);
  await sleep(waitMs);
  const found = (await view.evaluate(`(() => {
    const el = document.querySelector('[data-hireme]');
    const listId = el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || ('react-select-' + el.id + '-listbox');
    const list = document.getElementById(listId) || el.closest('div[class*="container"], div[class*="field"]')?.querySelector('[role=listbox]');
    if (!list) return false;
    const options = Array.from(list.querySelectorAll('[role=option]'));
    const want = ${JSON.stringify(text.trim().toLowerCase())};
    const norm = (o) => o.textContent.trim().toLowerCase();
    const hit = ${anyOption} ? options[0] : (options.find((o) => norm(o) === want) || options.find((o) => norm(o).startsWith(want)));
    if (!hit) return false;
    document.querySelectorAll('[data-hireme-option]').forEach((o) => o.removeAttribute('data-hireme-option'));
    hit.setAttribute('data-hireme-option', '1');
    return hit.textContent.trim();
  })()`)) as string | false;
  if (!found) return false;
  await view.click("[data-hireme-option]");
  await sleep(300);
  // The chosen label now shows in the control's container. Phone country
  // options read "United States+1" but display only the dialing code.
  const shown = [found, found.match(/\+\d+$/)?.[0]].filter(Boolean);
  return (await view.evaluate(`(() => {
    const el = document.querySelector('[data-hireme]');
    if (!el) return false;
    let box = el;
    for (let i = 0; i < 4 && box.parentElement; i++) box = box.parentElement;
    return ${JSON.stringify(shown)}.some((t) => box.textContent.includes(t) || el.value.includes(t));
  })()`)) as boolean;
}

// Choices rendered as buttons or labelled radios/checkboxes near the field
// (Ashby's Yes/No, its ValueSelect radios). Clicks each wanted label.
async function clickChoices(view: View, labels: string[]): Promise<boolean> {
  return (await view.evaluate(`(() => {
    const el = document.querySelector('[data-hireme]');
    if (!el) return false;
    const wanted = ${JSON.stringify(labels.map((l) => l.trim().toLowerCase()))};
    let box = el.parentElement;
    for (let i = 0; i < 6 && box; i++, box = box.parentElement) {
      const clickable = Array.from(box.querySelectorAll('button, label'));
      const hits = wanted.map((w) => clickable.find((c) => c.textContent.trim().toLowerCase() === w));
      if (hits.every(Boolean)) {
        hits.forEach((h) => h.click());
        return true;
      }
    }
    return false;
  })()`)) as boolean;
}

async function fillField(view: View, field: FormField, answer: PlannedAnswer): Promise<string | null> {
  const control = await locate(view, field);
  if (control === "missing") return "field not found on the page";

  const value = answer.value;
  if (field.kind === "file") {
    return control === "file" && (await setFile(view, String(value))) ? null : "couldn't attach file";
  }
  if (typeof value === "boolean") {
    const label = value ? "Yes" : "No";
    if (control === "combobox") return (await chooseFromCombobox(view, label, COMBOBOX_WAIT_MS)) ? null : `couldn't choose "${label}"`;
    return (await clickChoices(view, [label])) ? null : `couldn't click "${label}"`;
  }
  if (Array.isArray(value)) {
    if (control === "combobox") {
      for (const v of value) {
        if (!(await chooseFromCombobox(view, v, COMBOBOX_WAIT_MS))) return `couldn't choose "${v}"`;
        await locate(view, field);
      }
      return null;
    }
    return (await clickChoices(view, value)) ? null : `couldn't choose ${value.join(", ")}`;
  }
  if (field.kind === "location" && control === "combobox") {
    return (await chooseFromCombobox(view, value, LOCATION_WAIT_MS, true)) ? null : "no matching location suggestion";
  }
  if (field.kind === "select") {
    if (control === "combobox") return (await chooseFromCombobox(view, value, COMBOBOX_WAIT_MS)) ? null : `couldn't choose "${value}"`;
    return (await clickChoices(view, [value])) ? null : `couldn't choose "${value}"`;
  }
  return (await setText(view, value)) ? null : "value didn't stick";
}

async function fullPageScreenshot(view: View): Promise<Buffer> {
  const height = (await view.evaluate("document.documentElement.scrollHeight")) as number;
  await view.resize(1280, Math.min(Math.max(height, 900), 6000));
  await sleep(500);
  return view.screenshot({ encoding: "buffer", format: "png" });
}

async function submitAndWait(view: View): Promise<{ outcome: FillResult["outcome"]; finalUrl: string }> {
  const clicked = (await view.evaluate(`(() => {
    const btn = Array.from(document.querySelectorAll('button, input[type=submit]'))
      .find((b) => /submit( application)?/i.test(b.textContent || b.value || ''));
    if (!btn) return false;
    btn.setAttribute('data-hireme-submit', '1');
    btn.scrollIntoView({ block: 'center' });
    return true;
  })()`)) as boolean;
  if (!clicked) return { outcome: "unknown", finalUrl: view.url };
  await view.click("[data-hireme-submit]");
  await sleep(SUBMIT_WAIT_MS);

  const outcome = (await view.evaluate(`(() => {
    const text = document.body.innerText.toLowerCase();
    if (/thank you for applying|application (has been |was )?(successfully )?(submitted|received)|thanks for applying/.test(text) || /confirmation/.test(location.href)) return 'confirmed';
    const challenge = Array.from(document.querySelectorAll('iframe[src*="recaptcha"][src*="bframe"], iframe[src*="hcaptcha"]'))
      .some((f) => f.getBoundingClientRect().height > 50);
    if (challenge) return 'captcha';
    if (document.querySelector('[aria-invalid="true"], .error, [class*="error"]:not(:empty)')) return 'validation-error';
    return 'unknown';
  })()`)) as FillResult["outcome"];
  return { outcome, finalUrl: view.url };
}

export async function fillApplication(
  form: ApplicationForm,
  answers: PlannedAnswer[],
  options: { submit: boolean; country?: string },
): Promise<FillResult> {
  const view = new Bun.WebView({ headless: true, width: 1280, height: 1600 });
  try {
    await view.navigate(formUrl(form));
    await sleep(RENDER_WAIT_MS);

    const byKey = new Map(answers.map((a) => [a.key, a]));
    const problems: FillResult["problems"] = [];
    for (const field of form.fields) {
      const answer = byKey.get(field.key);
      if (!answer) continue;
      const reason = await fillField(view, field, answer).catch((e: Error) => e.message);
      if (reason) problems.push({ key: field.key, label: field.label, reason });
    }

    // Greenhouse's phone widget adds a required Country picker that isn't in
    // the form API.
    if (form.ats === "greenhouse" && options.country) {
      const country: FormField = { key: "country", label: "Country", kind: "select", required: true };
      if ((await locate(view, country)) === "combobox" && !(await chooseFromCombobox(view, options.country, COMBOBOX_WAIT_MS))) {
        problems.push({ key: "country", label: "Country", reason: `couldn't choose "${options.country}"` });
      }
    }

    // Never submit a form we couldn't fill completely.
    if (!options.submit || problems.length > 0) {
      return { problems, screenshot: await fullPageScreenshot(view), submitted: false };
    }
    const { outcome, finalUrl } = await submitAndWait(view);
    return { problems, screenshot: await fullPageScreenshot(view), submitted: true, outcome, finalUrl };
  } finally {
    view.close();
  }
}
