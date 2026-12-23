import { and, eq, inArray } from "drizzle-orm";
import { CONFIGURATOR_AUDIT_EVENTS } from "../configurator/audit";
import db from "../database";
import { pageTable, projectTable, whiteboardTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { MACHINE_AUDIT_EVENTS } from "../machine-signal/audit";
import { MAINTENANCE_AUDIT_EVENTS } from "../maintenance/audit";
import { PLANNING_AUDIT_EVENTS } from "../planning/audit";
import { SCHEDULE_AUDIT_EVENTS } from "../schedule/audit";
import { SERVICE_JOB_AUDIT_EVENTS } from "../service-job/audit";
import { SERVICE_RETURN_AUDIT_EVENTS } from "../service-return/audit";
import {
  BOARD_LIFECYCLE_EVENTS,
  boardLifecycleActions,
} from "../whiteboard/activity-map";
import { WORK_INSTRUCTION_AUDIT_EVENTS } from "../work-instruction/audit";
import { WORK_ORDER_AUDIT_EVENTS } from "../work-order/audit";
import type { AuditAction } from "./actions";
import { type AuditRequestStore, auditContext } from "./context";
import { type AuditInput, recordAudit, trackAudit } from "./record";

// Audit entries for actions that already publish an internal event. Each
// entry of EVENT_ACTIONS maps one event to the entry it writes; the actor,
// IP and user agent come from the request the event was published in.

type EventData = Record<string, unknown> & {
  workspaceId?: string;
  projectId?: string;
  userId?: string | null;
  name?: string;
};

type Mapper = (data: EventData) => Promise<AuditInput | AuditInput[] | null>;

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

async function projectInfo(projectId: string) {
  const [row] = await db
    .select({ workspaceId: projectTable.workspaceId, name: projectTable.name })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  return row ?? null;
}

/** An entry about the event's project; metadata keys are explicit. */
function project(
  action: AuditAction,
  metadata?: (data: EventData) => Record<string, unknown>,
): Mapper {
  return async (data) => {
    const projectId = str(data.projectId);
    if (!projectId) return null;
    let workspaceId = str(data.workspaceId);
    let label = str(data.name);
    if (!workspaceId || !label) {
      const info = await projectInfo(projectId);
      workspaceId ??= info?.workspaceId ?? null;
      label ??= info?.name ?? null;
    }
    if (!workspaceId) return null;
    return {
      workspaceId,
      action,
      target: { type: "project", id: projectId, label },
      metadata: metadata?.(data) ?? null,
      actor: { userId: str(data.userId) },
    };
  };
}

const list = (value: unknown) =>
  Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];

/** An entry about the event's workspace (deletion, settings). */
function workspaceEntry(
  action: AuditAction,
  data: EventData,
  metadata?: Record<string, unknown>,
): AuditInput | null {
  const workspaceId = str(data.workspaceId);
  if (!workspaceId) return null;
  return {
    workspaceId,
    action,
    target: {
      type: "workspace",
      id: workspaceId,
      label: str(data.workspaceName),
    },
    metadata: metadata ?? null,
    actor: { userId: str(data.userId) },
  };
}

const COST_RATE_ACTIONS = {
  created: "costing.rate_created",
  updated: "costing.rate_updated",
  deleted: "costing.rate_deleted",
} as const satisfies Record<string, AuditAction>;

/** A cost rate change: the rate's id only, never its amount (it reveals pay). */
async function costRateEntry(data: EventData): Promise<AuditInput | null> {
  const workspaceId = str(data.workspaceId);
  const rateId = str(data.rateId);
  const kind = str(data.action);
  if (
    !workspaceId ||
    !rateId ||
    !kind ||
    !Object.hasOwn(COST_RATE_ACTIONS, kind)
  )
    return null;
  return {
    workspaceId,
    action: COST_RATE_ACTIONS[kind as keyof typeof COST_RATE_ACTIONS],
    target: { type: "cost_rate", id: rateId },
    actor: { userId: str(data.userId) },
  };
}

/**
 * An expense decision: the claim's id and project (which keeps a restricted
 * project's claims out of the log for readers who can't see it); never the
 * amount or description.
 */
function expenseEntry(action: AuditAction): Mapper {
  return async (data) => {
    const workspaceId = str(data.workspaceId);
    const expenseId = str(data.expenseId);
    if (!workspaceId || !expenseId) return null;
    return {
      workspaceId,
      action,
      target: { type: "expense", id: expenseId },
      metadata: { projectId: str(data.projectId) },
      actor: { userId: str(data.userId) },
    };
  };
}

/** A workspace site, labelled with its code. */
function siteEntry(
  action: AuditAction,
  metadata?: (data: EventData) => Record<string, unknown>,
): Mapper {
  return async (data) => {
    const workspaceId = str(data.workspaceId);
    const siteId = str(data.siteId);
    if (!workspaceId || !siteId) return null;
    return {
      workspaceId,
      action,
      target: { type: "site", id: siteId, label: str(data.code) },
      metadata: metadata?.(data) ?? null,
      actor: { userId: str(data.userId) },
    };
  };
}

// wave2-I: an entry about an approval policy (ids, names and field names).
function approvalPolicyEntry(action: AuditAction): Mapper {
  return async (data) => {
    const workspaceId = str(data.workspaceId);
    const policyId = str(data.policyId);
    if (!workspaceId || !policyId) return null;
    return {
      workspaceId,
      action,
      target: { type: "approval_policy", id: policyId, label: str(data.name) },
      metadata: {
        recordType: str(data.recordType),
        ...(data.changed ? { changed: list(data.changed) } : {}),
      },
      actor: { userId: str(data.userId) },
    };
  };
}

/** Names of the numbering fields whose value differs between two states. */
function changedSequenceFields(before: unknown, after: unknown): string[] {
  if (!before || !after || typeof before !== "object") return [];
  if (typeof after !== "object") return [];
  const old = before as Record<string, unknown>;
  const now = after as Record<string, unknown>;
  return [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(
    (key) => old[key] !== now[key],
  );
}

/** An entry about a page (publishing); the title is the label. */
function pageEntry(action: AuditAction, data: EventData): AuditInput | null {
  const workspaceId = str(data.workspaceId);
  const pageId = str(data.pageId);
  if (!workspaceId || !pageId) return null;
  return {
    workspaceId,
    action,
    target: { type: "page", id: pageId, label: str(data.title) },
    actor: { userId: str(data.userId) },
  };
}

async function whiteboardTitle(whiteboardId: string) {
  const [row] = await db
    .select({ title: whiteboardTable.title })
    .from(whiteboardTable)
    .where(eq(whiteboardTable.id, whiteboardId))
    .limit(1);
  return row ? row.title : null;
}

/** Whether the board is a private page's canvas (page-canvas/). */
async function isPrivatePageCanvas(whiteboardId: string) {
  const [row] = await db
    .select({ id: pageTable.id })
    .from(pageTable)
    .where(
      and(
        eq(pageTable.canvasWhiteboardId, whiteboardId),
        eq(pageTable.access, "private"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/**
 * Entries about a whiteboard's lifecycle (whiteboard/activity-map.ts): the
 * title is the label, and metadata.projectId keeps restricted projects'
 * boards out of the log for readers who can't see them. Never content. A
 * private page's canvas is as private as the page: no title (the event says
 * so with `privateCanvas` once the page is gone).
 */
function whiteboardEntries(eventName: string): Mapper {
  return async (data) => {
    const workspaceId = str(data.workspaceId);
    const whiteboardId = str(data.whiteboardId);
    const actions = boardLifecycleActions(eventName, data);
    if (!workspaceId || !whiteboardId || actions.length === 0) return null;
    const hidden =
      data.privateCanvas === true || (await isPrivatePageCanvas(whiteboardId));
    const title = hidden
      ? null
      : typeof data.title === "string"
        ? data.title
        : await whiteboardTitle(whiteboardId);
    return actions.map((action) => ({
      workspaceId,
      action: `whiteboard.${action}` as const,
      target: { type: "whiteboard", id: whiteboardId, label: title || null },
      metadata: { projectId: str(data.projectId), title },
      actor: { userId: str(data.userId) },
    }));
  };
}

export const EVENT_ACTIONS: Record<string, Mapper> = {
  ...Object.fromEntries(
    BOARD_LIFECYCLE_EVENTS.map((name) => [name, whiteboardEntries(name)]),
  ),
  // Maintenance orders (maintenance/audit.ts).
  ...MAINTENANCE_AUDIT_EVENTS,
  // Machines that send signals (machine-signal/audit.ts).
  ...MACHINE_AUDIT_EVENTS,
  // Engineering settings, imports and compliance (configurator/audit.ts).
  ...CONFIGURATOR_AUDIT_EVENTS,
  // Service jobs and the Service settings (service-job/audit.ts).
  ...SERVICE_JOB_AUDIT_EVENTS,
  // Customer units and returns (service-return/audit.ts).
  ...SERVICE_RETURN_AUDIT_EVENTS,
  // Work instructions (work-instruction/audit.ts).
  ...WORK_INSTRUCTION_AUDIT_EVENTS,
  ...WORK_ORDER_AUDIT_EVENTS,
  // The plan's settings and hours (schedule/audit.ts).
  ...SCHEDULE_AUDIT_EVENTS,
  // Planning settings and decided suggestions (planning/audit.ts).
  ...PLANNING_AUDIT_EVENTS,
  "workspace.created": async (data) => {
    const workspaceId = str(data.workspaceId);
    if (!workspaceId) return null;
    return {
      workspaceId,
      action: "workspace.created",
      target: {
        type: "workspace",
        id: workspaceId,
        label: str(data.workspaceName),
      },
      actor: { userId: str(data.ownerId) },
    };
  },
  "workspace.deletion_scheduled": async (data) =>
    workspaceEntry("workspace.deletion_scheduled", data, {
      dueAt: data.dueAt ?? null,
    }),
  "workspace.deletion_cancelled": async (data) =>
    workspaceEntry("workspace.deletion_cancelled", data),
  "workspace.public_pages_changed": async (data) =>
    workspaceEntry("workspace.public_pages_changed", data, {
      allowPublicPages: data.allowPublicPages ?? null,
      revokedLinks: list(data.revokedPageIds).length,
    }),
  // Customize sidebar → Modules (workspace-app/service.ts).
  "workspace.app_enabled": async (data) =>
    workspaceEntry("workspace.app_enabled", data, {
      appKey: data.appKey ?? null,
    }),
  "workspace.app_disabled": async (data) =>
    workspaceEntry("workspace.app_disabled", data, {
      appKey: data.appKey ?? null,
    }),
  "workspace.app_settings_updated": async (data) =>
    workspaceEntry("workspace.app_settings_changed", data, {
      appKey: data.appKey ?? null,
      changed: list(data.changes),
    }),
  // A module's intro card → Load / Remove sample data (module-help/).
  "module.sample_data_loaded": async (data) =>
    workspaceEntry("workspace.sample_data_loaded", data, {
      appKey: data.appKey ?? null,
      records: typeof data.records === "number" ? data.records : null,
    }),
  "module.sample_data_removed": async (data) =>
    workspaceEntry("workspace.sample_data_removed", data, {
      appKey: data.appKey ?? null,
      removed: typeof data.removed === "number" ? data.removed : null,
      kept: typeof data.kept === "number" ? data.kept : null,
    }),
  "page.published": async (data) => pageEntry("page.published", data),
  "page.unpublished": async (data) => pageEntry("page.unpublished", data),
  "project.created": project("project.created", (data) => ({
    slug: data.slug ?? null,
    ...(data.templateId
      ? {
          templateId: data.templateId,
          templateVersion: data.templateVersion ?? null,
        }
      : {}),
  })),
  // With the trash, deleting a project moves it there (taskCount tasks).
  "project.deleted": project("project.trashed", (data) => ({
    taskCount: data.taskCount ?? null,
  })),
  "project.restored": project("project.restored", (data) => ({
    taskCount: data.taskCount ?? null,
  })),
  "project.purged": project("project.purged"),
  "project.archived": project("project.archived"),
  "project.unarchived": project("project.unarchived"),
  "project.updated": project("project.settings_changed", (data) => ({
    changed: list(data.changed),
  })),
  // Restricted projects: the visibility switch and member changes.
  "project.access_changed": project("project.settings_changed", (data) => ({
    changed: [data.action === "visibility" ? "visibility" : "members"],
    action: data.action ?? null,
    visibility: data.visibility ?? null,
    memberUserId: data.memberUserId ?? null,
    role: data.role ?? null,
  })),
  // Approval and locking settings of the project's columns; nothing is
  // recorded when a save changed nothing.
  "project.approval_settings_changed": async (data) =>
    Array.isArray(data.columns) && data.columns.length > 0
      ? project("project.settings_changed", (event) => ({
          changed: ["approvals"],
          columns: event.columns,
        }))(data)
      : null,
  "project.features_updated": project("project.feature_toggled", (data) => ({
    enabled: list(data.enabled),
    disabled: list(data.disabled),
  })),
  "project.automations_updated": project(
    "project.settings_changed",
    (data) => ({
      changed: ["automations", ...list(data.changed)],
    }),
  ),
  "project.task_templates_updated": project(
    "project.settings_changed",
    (data) => ({
      changed: ["taskTemplates"],
      action: data.action ?? null,
      templateId: data.templateId ?? null,
    }),
  ),
  "project.wallboards_updated": project("project.settings_changed", (data) => ({
    changed: ["wallboards"],
    action: data.action ?? null,
    wallboardId: data.wallboardId ?? null,
    wallboardName: data.wallboardName ?? null,
  })),
  "project.held": project("project.held"),
  "project.resumed": project("project.resumed"),
  "site.created": siteEntry("site.created"),
  "site.updated": siteEntry("site.updated", (data) => ({
    changed: list(data.changes),
  })),
  "site.archived": siteEntry("site.updated", () => ({
    changed: ["archived"],
    archived: true,
  })),
  "site.unarchived": siteEntry("site.updated", () => ({
    changed: ["archived"],
    archived: false,
  })),
  "site.deleted": siteEntry("site.deleted"),
  "unit.changed": async (data) => workspaceEntry("unit.changed", data),
  "numbering.sequence_updated": async (data) =>
    workspaceEntry("numbering.sequence_updated", data, {
      sequenceKey: str(data.sequenceKey),
      changed: changedSequenceFields(data.before, data.after),
    }),
  "record.list_exported": async (data) =>
    workspaceEntry("record.list_exported", data, {
      recordType: str(data.recordType),
      rows: typeof data.rows === "number" ? data.rows : null,
    }),
  "costing.rate_changed": costRateEntry,
  // Finance settings name what changed, never an amount.
  "finance.settings_changed": async (data) =>
    workspaceEntry("finance.settings_changed", data, {
      changed: list(data.changed),
      methodChanged: data.methodChanged === true,
    }),
  "finance.tax_codes_changed": async (data) =>
    workspaceEntry("finance.tax_codes_changed", data, {
      taxCodeId: str(data.taxCodeId),
      code: str(data.code),
      change: str(data.change),
      changed: list(data.changed),
    }),
  "costing.settings_updated": async (data) =>
    workspaceEntry("costing.settings_changed", data, {
      changed: list(data.changed),
      lockDate: str(data.lockDate),
      previousLockDate: str(data.previousLockDate),
    }),
  "costing.exported": async (data) => {
    const workspaceId = str(data.workspaceId);
    const exportId = str(data.exportId);
    if (!workspaceId || !exportId) return null;
    return {
      workspaceId,
      action: "costing.exported",
      target: { type: "export", id: exportId },
      metadata: {
        format: str(data.format),
        from: str(data.from),
        to: str(data.to),
        lockedThrough: str(data.lockedThrough),
      },
      actor: { userId: str(data.userId) },
    };
  },
  "costing.expense_approved": expenseEntry("costing.expense_approved"),
  "costing.expense_rejected": expenseEntry("costing.expense_rejected"),
  "costing.expense_voided": expenseEntry("costing.expense_voided"),
  "publication.published": project("public_board.published"),
  "publication.unpublished": project("public_board.unpublished"),
  "publication.link_rotated": project("public_board.link_rotated"),
  "publication.updated": project("public_board.settings_changed", (data) => ({
    changed: list(data.changes),
  })),
  // wave2-I: approval policies.
  "approval_policy.created": approvalPolicyEntry("approval_policy.created"),
  "approval_policy.updated": approvalPolicyEntry("approval_policy.updated"),
  "approval_policy.deleted": approvalPolicyEntry("approval_policy.deleted"),
};

for (const [eventName, map] of Object.entries(EVENT_ACTIONS)) {
  void subscribeToEvent<EventData>(eventName, async (data) => {
    if (typeof data !== "object" || data === null) return;
    await trackAudit(async () => recordAudit(await map(data)));
  });
}

// Permanent task deletes publish task.purged per task. Within a request they
// are collected and written as one entry per project when it ends (see
// flushPurgedTasks); background purges are not audited one by one.
void subscribeToEvent<EventData>("task.purged", async (data) => {
  const store = auditContext.getStore();
  const projectId = str(data?.projectId);
  if (!store || !projectId) return;
  store.purgedTasks ??= [];
  store.purgedTasks.push({ projectId, title: str(data.title) });
});

const MAX_TITLES = 10;

/** Writes the request's collected task purges as one entry per project. */
export async function flushPurgedTasks(
  store: AuditRequestStore,
  action: AuditAction,
): Promise<void> {
  const purged = store.purgedTasks ?? [];
  store.purgedTasks = [];
  if (purged.length === 0) return;
  const byProject = new Map<string, (string | null)[]>();
  for (const { projectId, title } of purged) {
    byProject.set(projectId, [...(byProject.get(projectId) ?? []), title]);
  }
  const projects = await db
    .select({
      id: projectTable.id,
      workspaceId: projectTable.workspaceId,
      name: projectTable.name,
    })
    .from(projectTable)
    .where(inArray(projectTable.id, [...byProject.keys()]));
  await recordAudit(
    projects.map((row) => {
      const titles = byProject.get(row.id) ?? [];
      return {
        workspaceId: row.workspaceId,
        action,
        target: { type: "project", id: row.id, label: row.name },
        metadata: {
          count: titles.length,
          tasks: titles.filter(Boolean).slice(0, MAX_TITLES),
        },
      };
    }),
  );
}
