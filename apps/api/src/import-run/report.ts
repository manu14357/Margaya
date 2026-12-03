import { WarningLog } from "../jira-import/warnings";
import type {
  ImportMappingPreview,
  ImportOutcome,
  ImportReport,
  ImportReportItem,
} from "./types";

// Collects what a run did (or, for a dry run, would do). Counts are always
// complete; the listed items are capped so a report stays small enough to
// store and download whatever the size of the import.

const MAX_PROBLEM_ITEMS = 1000;
const MAX_DONE_ITEMS = 1000;
const MAX_UNMATCHED = 500;
const MAX_TEXT = 300;

function clip(value: string) {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

export class ImportReportBuilder {
  readonly warnings = new WarningLog();
  mapping: ImportMappingPreview | null = null;
  private readonly counts: Record<ImportOutcome, number> = {
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
  };
  private readonly details = new Map<string, number>();
  private readonly unmatched = new Set<string>();
  // Skipped and failed items are what people read a report for: they keep
  // their own room, so thousands of created items can't push them out.
  private readonly problems: ImportReportItem[] = [];
  private readonly done: ImportReportItem[] = [];
  private truncated = false;

  add(outcome: ImportOutcome, ref: string, name: string, reason?: string) {
    this.counts[outcome] += 1;
    const problem = outcome === "skipped" || outcome === "failed";
    const list = problem ? this.problems : this.done;
    if (list.length >= (problem ? MAX_PROBLEM_ITEMS : MAX_DONE_ITEMS)) {
      this.truncated = true;
      return;
    }
    list.push({
      ref: clip(ref),
      name: clip(name),
      outcome,
      ...(reason ? { reason: clip(reason) } : {}),
    });
  }

  /** Counts something that came along: "comments", "files", "links"… */
  detail(name: string, count = 1) {
    if (count > 0)
      this.details.set(name, (this.details.get(name) ?? 0) + count);
  }

  unmatchedPerson(name: string) {
    const value = clip(name);
    if (value && this.unmatched.size < MAX_UNMATCHED) this.unmatched.add(value);
  }

  get failed() {
    return this.counts.failed;
  }

  build(): ImportReport {
    return {
      total:
        this.counts.created +
        this.counts.updated +
        this.counts.skipped +
        this.counts.failed,
      ...this.counts,
      details: Object.fromEntries(this.details),
      warnings: this.warnings.list(),
      unmatchedPeople: [...this.unmatched].sort((a, b) => a.localeCompare(b)),
      items: [...this.problems, ...this.done],
      itemsTruncated: this.truncated,
      mapping: this.mapping,
    };
  }
}
