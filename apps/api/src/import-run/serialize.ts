import type { ImportRunRow } from "./runs";

/** The run as its requester reads it. */
export function toImportRun(row: ImportRunRow) {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    projectId: row.projectId,
    kind: row.kind,
    dryRun: row.dryRun,
    status: row.status,
    source: row.source,
    done: row.done,
    total: row.total,
    error: row.error,
    report: row.report,
    createdAt: row.createdAt,
    completedAt: row.completedAt,
  };
}

/** The run without its item list, for the history. */
export function toImportRunSummary(row: ImportRunRow) {
  const { report, ...run } = toImportRun(row);
  return {
    ...run,
    counts: report
      ? {
          total: report.total,
          created: report.created,
          updated: report.updated,
          skipped: report.skipped,
          failed: report.failed,
        }
      : null,
  };
}
