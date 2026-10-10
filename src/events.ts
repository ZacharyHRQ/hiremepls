import type { Job } from "./types.ts";

// Quant and trading firms post insight programmes, open days and competitions
// on their job boards next to real roles. None of them read as early-career
// SWE postings, so the job filters drop them; this picks them back out.
const BOARD_EVENT_PATTERNS = [
  /\binsight\s+(program(me)?|days?|weeks?|series|events?)\b/i,
  // Jane Street brands its programme in capitals: "Jane Street INSIGHT 2027".
  /\bINSIGHT\b/,
  /\bdiscovery\s+(days?|week|program(me)?)\b/i,
  /\bopen\s+house\b/i,
  /\binfo(rmation)?\s+sessions?\b/i,
  /\bnetworking\s+event\b/i,
  /\bcareers?\s+(day|fair)\b/i,
  /\bcoffee\s+chats?\b/i,
  /\bspring\s+week\b/i,
  /\b(hackathon|datathon|estimathon|competition|challenge)\b/i,
  /\bprosperity\b/i,
  /\bchess\s+academy\b/i,
  /\bwomen\s+in\s+(trading|tech|technology|quant)/i,
];

// Staff who run those programmes, and job titles that merely contain the words.
const BOARD_EVENT_EXCLUSIONS = [
  /\b(manager|coordinator|director|recruiter|instructor|assistant|dean|associates?)\b/i,
  /\b(counsel|specialist|analyst|analysis|engineer|trader|researcher|developer)\b/i,
  /\b(graduate|internship|rotation(al)?)\s+program(me)?\b/i,
  /\bevent[- ]driven\b/i,
];

export function isBoardEvent(job: Job): boolean {
  const title = job.title;
  if (BOARD_EVENT_EXCLUSIONS.some((p) => p.test(title))) return false;
  return BOARD_EVENT_PATTERNS.some((p) => p.test(title));
}

// Luma's tech/AI/crypto categories also carry marketing talks, executive
// courses and parties. Keep events for people who build things.
const TECH_EVENT_PATTERNS = [
  /hack/i,
  /\b(build(ers?|ing)?|makeathon|ship\s+it)\b/i,
  /\b(workshop|meetup|conference|tech\s+talk|demo\s+(day|night))\b/i,
  /\bdev\w*/i,
  /\b(swe|developers?|engineers?|engineering|coding|code|open[- ]source|js|roscon|techstack)\b/i,
  /\b(agents?|agentic|llms?|gpus?|inference|robotics|cybersecurity|containers?\w*)\b/i,
  /\b(claude|gemini|openai)\b/i,
  /\b(quant|trading|hedge\s+fund)\b/i,
  /\b(solana|ethereum|web3|blockchain|defi|zk)\b/i,
  /\b(hiring|careers?)\b/i,
];

const TECH_EVENT_EXCLUSIONS = [
  /\b(marketing|sales|seo|content|brand|ads|business\s+development)\b/i,
  /\b(business\s+leaders?|for\s+leaders|smes?|certification|non[- ]technical|invest(ment|ing|ors?))\b/i,
  /\b(penthouse|grand\s+prix|rave|party|exhibition|book|padel|lunch|dinner|breakfast|waitlist)\b/i,
];

export function isTechEvent(job: Job): boolean {
  const title = job.title;
  if (TECH_EVENT_EXCLUSIONS.some((p) => p.test(title))) return false;
  return TECH_EVENT_PATTERNS.some((p) => p.test(title));
}
