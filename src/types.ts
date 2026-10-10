export type AtsKind =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "workday"
  | "simplify"
  | "vanshb03"
  | "githubMarkdown"
  | "githubJson"
  | "careersGovSg"
  | "comeet"
  | "ripplingAlgolia"
  | "smartrecruiters"
  | "workable"
  | "amazon"
  | "recruitee"
  | "personio"
  | "webview"
  | "xAccount"
  | "luma"
  | "manual";

export interface Company {
  name: string;
  ats: AtsKind;
  slug: string;
  cluster?: string;
  site?: string;
  tenant?: string;
  sourceUrl?: string;
  handle?: string;
}

export interface Job {
  id: string;
  title: string;
  url: string;
  location: string;
  department: string;
  company: string;
  // Set on events (insight days, competitions, meetups) that ride the job
  // pipeline; absent on real postings.
  kind?: "event";
  // Extra identity keys (URLs, requisition ids, canonical hashes) this posting
  // was also seen under before duplicate rows were merged away. Persisted in
  // the snapshot so notify state can recognize it no matter which source wins
  // the merge next run.
  aliases?: string[];
  score?: number;
  scoreReasons?: string[];
}

export type SeenState = Record<string, string[]>;

export interface SnapshotError {
  company: string;
  message: string;
}

export interface CompanyHealthEntry {
  consecutiveFailures: number;
  lastError: string;
  alerted: boolean;
}

export type CompanyHealth = Record<string, CompanyHealthEntry>;

export interface JobsSnapshot {
  generatedAt: string;
  companyCount: number;
  okCount: number;
  jobCount: number;
  firstSeen: Record<string, string>;
  // Identity keys that were missing from this run, and when each was last
  // present. Keys outlive their postings for a retention window, so a source
  // that goes quiet for a run doesn't make everything it owns look new again
  // when it returns. A key absent here was present in this run. Optional:
  // snapshots written before this field existed have none.
  lastSeen?: Record<string, string>;
  jobs: Job[];
  errors: SnapshotError[];
}
