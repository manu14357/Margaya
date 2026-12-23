import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { createChangeRequest } from "../change-request/service";
import { MAX_TITLE } from "../change-request/types";
import db from "../database";
import { qualityIssueLineTable, taskTable } from "../database/schema";
import type { TaskCreateProbe } from "../inspection/follow-up";
import type { AppLocale } from "../project-template/text";
import { linkRecordToTask } from "../record-link/service";
import type { IssueRow } from "./access";
import { history, type IssueCaller, publishIssue } from "./issues";
import { RECORD_TYPE } from "./platform";
import { issueDetail } from "./queries";

// A change request started from an NCR: the request's task links to the NCR
// as made from it, so the NCR lists the request and the request's task lists
// the NCR. Only items on the NCR's lines can be attached from here.

export async function startChangeRequest(
  issue: IssueRow,
  caller: IssueCaller,
  input: {
    locale: AppLocale;
    canCreateLabels: boolean;
    probe: TaskCreateProbe;
    title?: string;
    reason?: string | null;
    itemIds?: string[];
  },
) {
  const itemIds = [...new Set(input.itemIds ?? [])];
  if (itemIds.length > 0) {
    const onLines = await db
      .selectDistinct({ itemId: qualityIssueLineTable.itemId })
      .from(qualityIssueLineTable)
      .where(
        and(
          eq(qualityIssueLineTable.issueId, issue.id),
          inArray(qualityIssueLineTable.itemId, itemIds),
        ),
      );
    if (onLines.length !== itemIds.length) {
      throw new HTTPException(400, {
        message: "Only items on the NCR's lines can be attached",
      });
    }
  }
  const [task] = await db
    .select({ title: taskTable.title })
    .from(taskTable)
    .where(eq(taskTable.id, issue.taskId))
    .limit(1);
  const title = (
    input.title?.trim() || `${issue.number} ${task?.title ?? ""}`.trim()
  ).slice(0, MAX_TITLE);

  const created = await createChangeRequest({
    workspaceId: issue.workspaceId,
    userId: caller.userId,
    locale: input.locale,
    canCreateLabels: input.canCreateLabels,
    probe: input.probe,
    body: {
      title,
      reason: input.reason?.trim() || null,
      items: itemIds.map((itemId) => ({ itemId, changeType: "revision" })),
    },
  });

  const { task: crTask } = await db.transaction(async (tx) => {
    const linked = await linkRecordToTask(tx, {
      workspaceId: issue.workspaceId,
      recordType: RECORD_TYPE.issue,
      recordId: issue.id,
      taskId: created.taskId,
      userId: caller.userId,
      role: "created_from",
    });
    await history(tx, issue, "change_request_started", caller.userId, {
      changeRequestId: created.id,
      number: created.number,
    });
    return linked;
  });
  await publishIssue("quality.issue_updated", issue, caller.userId, {
    changed: ["changeRequests"],
  });
  return {
    changeRequest: {
      id: created.id,
      number: created.number,
      taskId: created.taskId,
      projectId: crTask.projectId,
    },
    issue: await issueDetail(issue.id, caller.hidden),
  };
}
