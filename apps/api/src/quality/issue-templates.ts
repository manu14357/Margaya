import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  qualityIssueTemplateTable,
  qualityIssueTypeTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { eligibleApprovers } from "../task-approval/approvers";
import requestApproval, {
  uniqueApproverIds,
} from "../task-approval/controllers/request-approval";
import { uniqueViolation } from "./issues";
import type { ActionKind, IssueSeverity, IssueSource } from "./types";

// NCR templates: presets that fill a new NCR. Creating an NCR with a
// templateId takes what the body leaves out from the template, so the web,
// the API and MCP fill an NCR the same way. An NCR keeps its own values:
// changing a template later changes no NCR made from it.

export const TEMPLATE_NOT_FOUND = "NCR template not found";
const NAME_TAKEN = "An NCR template with this name exists";
export const INVALID_REVIEWERS =
  "Each reviewer must be a person in this workspace.";

export type TemplateAction = {
  kind: ActionKind;
  title: string;
  dueInDays?: number | null;
};

export type TemplateInput = {
  name?: string;
  title?: string | null;
  description?: string | null;
  source?: IssueSource | null;
  severity?: IssueSeverity | null;
  issueTypeId?: string | null;
  lineDescription?: string | null;
  actions?: TemplateAction[];
  reviewerIds?: string[];
  reviewersOrdered?: boolean;
};

const columns = {
  id: qualityIssueTemplateTable.id,
  workspaceId: qualityIssueTemplateTable.workspaceId,
  name: qualityIssueTemplateTable.name,
  title: qualityIssueTemplateTable.title,
  description: qualityIssueTemplateTable.description,
  source: qualityIssueTemplateTable.source,
  severity: qualityIssueTemplateTable.severity,
  issueTypeId: qualityIssueTemplateTable.issueTypeId,
  lineDescription: qualityIssueTemplateTable.lineDescription,
  actions: qualityIssueTemplateTable.actions,
  reviewerIds: qualityIssueTemplateTable.reviewerIds,
  reviewersOrdered: qualityIssueTemplateTable.reviewersOrdered,
  updatedAt: qualityIssueTemplateTable.updatedAt,
};

export type IssueTemplate = Omit<
  typeof qualityIssueTemplateTable.$inferSelect,
  "createdBy" | "createdAt"
>;

const show = ({ workspaceId: _, ...row }: IssueTemplate) => row;

export async function listIssueTemplates(workspaceId: string) {
  const rows = await db
    .select(columns)
    .from(qualityIssueTemplateTable)
    .where(eq(qualityIssueTemplateTable.workspaceId, workspaceId))
    .orderBy(asc(qualityIssueTemplateTable.name));
  return { templates: rows.map(show) };
}

/** One template of the workspace; 404 for another workspace's. */
export async function loadIssueTemplate(
  workspaceId: string,
  templateId: string,
): Promise<IssueTemplate> {
  const [row] = await db
    .select(columns)
    .from(qualityIssueTemplateTable)
    .where(
      and(
        eq(qualityIssueTemplateTable.id, templateId),
        eq(qualityIssueTemplateTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: TEMPLATE_NOT_FOUND });
  return row;
}

async function assertNameFree(
  workspaceId: string,
  name: string,
  exceptId?: string,
) {
  const [clash] = await db
    .select({ id: qualityIssueTemplateTable.id })
    .from(qualityIssueTemplateTable)
    .where(
      and(
        eq(qualityIssueTemplateTable.workspaceId, workspaceId),
        sql`lower(${qualityIssueTemplateTable.name}) = lower(${name})`,
        exceptId ? ne(qualityIssueTemplateTable.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (clash) throw new HTTPException(409, { message: NAME_TAKEN });
}

/** An NCR type of the workspace that is not archived. */
async function assertType(workspaceId: string, typeId?: string | null) {
  if (!typeId) return;
  const [type] = await db
    .select({ id: qualityIssueTypeTable.id })
    .from(qualityIssueTypeTable)
    .where(
      and(
        eq(qualityIssueTypeTable.id, typeId),
        eq(qualityIssueTypeTable.workspaceId, workspaceId),
        isNull(qualityIssueTypeTable.archivedAt),
      ),
    )
    .limit(1);
  if (!type) throw new HTTPException(400, { message: "Unknown NCR type" });
}

/**
 * Reviewers must be people of the workspace (never AI agents). Whether they
 * may approve is checked again on each NCR's project when it is created.
 */
async function assertReviewers(workspaceId: string, ids?: string[]) {
  if (!ids?.length) return;
  const rows = await db
    .select({ id: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        inArray(workspaceUserTable.userId, ids),
        sql`${userTable.kind} <> 'agent'`,
      ),
    );
  if (rows.length !== ids.length) {
    throw new HTTPException(400, { message: INVALID_REVIEWERS });
  }
}

const blank = (value: string | null | undefined) =>
  value === undefined ? undefined : value?.trim() || null;

function values(input: TemplateInput) {
  return {
    ...(input.name !== undefined ? { name: input.name.trim() } : {}),
    ...(input.title !== undefined ? { title: blank(input.title) } : {}),
    ...(input.description !== undefined
      ? { description: blank(input.description) }
      : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
    ...(input.severity !== undefined ? { severity: input.severity } : {}),
    ...(input.issueTypeId !== undefined
      ? { issueTypeId: input.issueTypeId || null }
      : {}),
    ...(input.lineDescription !== undefined
      ? { lineDescription: blank(input.lineDescription) }
      : {}),
    ...(input.actions !== undefined
      ? {
          actions: input.actions.map((action) => ({
            kind: action.kind,
            title: action.title.trim(),
            dueInDays: action.dueInDays ?? null,
          })),
        }
      : {}),
    ...(input.reviewerIds !== undefined
      ? { reviewerIds: uniqueApproverIds(input.reviewerIds) }
      : {}),
    ...(input.reviewersOrdered !== undefined
      ? { reviewersOrdered: input.reviewersOrdered }
      : {}),
  };
}

const announce = (workspaceId: string, userId: string) =>
  publishEvent("quality.issue_templates_changed", { workspaceId, userId });

export async function createIssueTemplate(
  workspaceId: string,
  userId: string,
  input: TemplateInput & { name: string },
) {
  await assertNameFree(workspaceId, input.name.trim());
  await assertType(workspaceId, input.issueTypeId);
  await assertReviewers(
    workspaceId,
    input.reviewerIds && uniqueApproverIds(input.reviewerIds),
  );
  try {
    const [row] = await db
      .insert(qualityIssueTemplateTable)
      .values({
        workspaceId,
        createdBy: userId,
        ...values(input),
        name: input.name.trim(),
      })
      .returning({ id: qualityIssueTemplateTable.id });
    if (!row) throw new HTTPException(500, { message: "Failed to create" });
    await announce(workspaceId, userId);
    return show(await loadIssueTemplate(workspaceId, row.id));
  } catch (error) {
    if (uniqueViolation(error)) {
      throw new HTTPException(409, { message: NAME_TAKEN });
    }
    throw error;
  }
}

export async function updateIssueTemplate(
  workspaceId: string,
  templateId: string,
  userId: string,
  input: TemplateInput,
) {
  const template = await loadIssueTemplate(workspaceId, templateId);
  if (input.name !== undefined) {
    await assertNameFree(workspaceId, input.name.trim(), template.id);
  }
  if (input.issueTypeId !== template.issueTypeId) {
    await assertType(workspaceId, input.issueTypeId);
  }
  // Reviewers kept from before stay, even if they left the workspace since:
  // they are skipped when an NCR is created.
  const kept = new Set(template.reviewerIds);
  await assertReviewers(
    workspaceId,
    input.reviewerIds &&
      uniqueApproverIds(input.reviewerIds).filter((id) => !kept.has(id)),
  );
  const changes = values(input);
  if (Object.keys(changes).length > 0) {
    try {
      await db
        .update(qualityIssueTemplateTable)
        .set(changes)
        .where(eq(qualityIssueTemplateTable.id, template.id));
    } catch (error) {
      if (uniqueViolation(error)) {
        throw new HTTPException(409, { message: NAME_TAKEN });
      }
      throw error;
    }
    await announce(workspaceId, userId);
  }
  return show(await loadIssueTemplate(workspaceId, template.id));
}

export async function deleteIssueTemplate(
  workspaceId: string,
  templateId: string,
  userId: string,
) {
  const template = await loadIssueTemplate(workspaceId, templateId);
  await db
    .delete(qualityIssueTemplateTable)
    .where(eq(qualityIssueTemplateTable.id, template.id));
  await announce(workspaceId, userId);
  return { id: template.id };
}

/**
 * The body of a new NCR with what it leaves out taken from the template. A
 * value the body gives always wins; an archived type is left out.
 */
export async function withTemplate<
  Body extends {
    templateId?: string;
    title?: string;
    description?: string;
    source?: IssueSource;
    severity?: IssueSeverity;
    issueTypeId?: string | null;
    lines?: { description: string }[];
    actions?: { kind: ActionKind; title: string; dueDate?: string }[];
    taskId?: string;
  },
>(workspaceId: string, body: Body, now = new Date()): Promise<Body> {
  if (!body.templateId) return body;
  const template = await loadIssueTemplate(workspaceId, body.templateId);
  let issueTypeId = body.issueTypeId;
  if (issueTypeId === undefined && template.issueTypeId) {
    const [type] = await db
      .select({ archivedAt: qualityIssueTypeTable.archivedAt })
      .from(qualityIssueTypeTable)
      .where(eq(qualityIssueTypeTable.id, template.issueTypeId))
      .limit(1);
    if (type && !type.archivedAt) issueTypeId = template.issueTypeId;
  }
  return {
    ...body,
    // A title only names a new task; an existing task keeps its own.
    title:
      body.title ?? (body.taskId ? undefined : (template.title ?? undefined)),
    description: body.description ?? template.description ?? undefined,
    source: body.source ?? template.source ?? undefined,
    severity: body.severity ?? template.severity ?? undefined,
    issueTypeId,
    lines:
      body.lines ??
      (template.lineDescription
        ? [{ description: template.lineDescription }]
        : undefined),
    actions:
      body.actions ??
      (template.actions.length
        ? template.actions.map((action) => ({
            kind: action.kind,
            title: action.title,
            ...(action.dueInDays != null
              ? { dueDate: daysAfter(now, action.dueInDays) }
              : {}),
          }))
        : undefined),
  } as Body;
}

const daysAfter = (from: Date, days: number) =>
  new Date(from.getTime() + days * 86_400_000).toISOString();

/**
 * Asks the template's reviewers to approve a new NCR's task. The creator
 * and anyone who can't approve tasks in the NCR's project are left out;
 * with nobody left, or a request already pending on the task, nothing is
 * asked. Returns the request id, or null.
 */
export async function askTemplateReviewers(
  workspaceId: string,
  templateId: string,
  issue: { taskId: string; projectId: string; number: string },
  userId: string,
): Promise<string | null> {
  const template = await loadIssueTemplate(workspaceId, templateId);
  const candidates = template.reviewerIds.filter((id) => id !== userId);
  if (candidates.length === 0) return null;
  const eligible = await eligibleApprovers(issue.projectId, candidates);
  const approverIds = candidates.filter((id) => eligible.has(id));
  if (approverIds.length === 0) return null;
  try {
    return await requestApproval({
      taskId: issue.taskId,
      userId,
      approverIds,
      ordered: template.reviewersOrdered,
      reason: `${issue.number} ${template.name}`,
    });
  } catch (error) {
    if (error instanceof HTTPException && error.status === 409) return null;
    throw error;
  }
}
