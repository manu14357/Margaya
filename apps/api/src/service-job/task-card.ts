import type { ServiceJobStatus } from "../database/schema";
import { type LandingColumn, landingColumns } from "../task/landing";
import { moveRecordCard } from "../task/move-card";
import { completedColumn, entryColumn } from "../task/scope";
import type { PostingContext, Transaction } from "../utils/posting";

// The job's card on the board. It follows the job; dragging it never
// changes the job.

/** The first column of the kind that fits; null leaves the card. */
export function columnForStatus(
  columns: readonly LandingColumn[],
  status: ServiceJobStatus,
): LandingColumn | null {
  const first = (group: string) =>
    [...columns]
      .sort((a, b) => a.position - b.position)
      .find((column) => column.group === group) ?? null;
  switch (status) {
    case "open":
      return entryColumn(columns);
    case "in_progress":
      return first("started");
    case "completed":
      return completedColumn(columns);
    case "cancelled":
      return first("cancelled");
    default:
      return null;
  }
}

/** A column that asks for an approval is never entered this way. */
export async function jobColumn(
  tx: Pick<Transaction, "select">,
  projectId: string,
  status: ServiceJobStatus,
): Promise<LandingColumn | null> {
  const columns = await landingColumns(tx, projectId);
  return columnForStatus(
    columns.filter((column) => !column.requiresApproval),
    status,
  );
}

export async function moveJobCard(
  context: PostingContext,
  input: {
    taskId: string;
    projectId: string;
    status: ServiceJobStatus;
    userId: string | null;
  },
): Promise<void> {
  await moveRecordCard(context, {
    taskId: input.taskId,
    projectId: input.projectId,
    userId: input.userId,
    column: await jobColumn(context.tx, input.projectId, input.status),
    stayInGroup: true,
  });
}
