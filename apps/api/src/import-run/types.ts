// Vocabulary of the import runs started from a project's import dialog:
// pages from a Markdown or HTML export, GitHub issues, and tracker exports.

export const IMPORT_RUN_KINDS = ["pages", "github", "jira"] as const;
export type ImportRunKind = (typeof IMPORT_RUN_KINDS)[number];

export const IMPORT_RUN_STATUSES = ["running", "completed", "failed"] as const;
export type ImportRunStatus = (typeof IMPORT_RUN_STATUSES)[number];

export const IMPORT_OUTCOMES = [
  "created",
  "updated",
  "skipped",
  "failed",
] as const;
export type ImportOutcome = (typeof IMPORT_OUTCOMES)[number];

export type ImportReportItem = {
  /** Where the item sits in the source: a path, an issue number or key. */
  ref: string;
  name: string;
  outcome: ImportOutcome;
  /** Why it was skipped or failed. */
  reason?: string;
};

/** What the mapping step of a task import offers; null for page imports. */
export type ImportMappingPreview = {
  statuses: Array<{
    name: string;
    category: string | null;
    count: number;
    suggestedStatus: string;
  }>;
  priorities: Array<{
    name: string;
    count: number;
    suggestedPriority: string;
  }>;
  /** What the importer may turn on: the project's features and their rights. */
  available: {
    update: boolean;
    comments: boolean;
    cycles: boolean;
    modules: boolean;
  };
};

/**
 * The outcome of a run. A dry run fills it with what a real run would do
 * ("created" reads as "will be created") and writes nothing.
 */
export type ImportReport = {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  /** What came along: comments, files, links, history entries… by name. */
  details: Record<string, number>;
  warnings: Array<{ message: string; count: number }>;
  /** People of the source with no matching workspace member. */
  unmatchedPeople: string[];
  /** Every skipped or failed item and the first created ones, capped. */
  items: ImportReportItem[];
  itemsTruncated: boolean;
  mapping: ImportMappingPreview | null;
};

/** How long a run may go without a heartbeat before it counts as crashed. */
export const IMPORT_RUN_STALE_MS = 5 * 60 * 1000;
export const IMPORT_RUN_HISTORY_DAYS = 90;
