import { createHash } from "node:crypto";
import { and, eq, ne, or } from "drizzle-orm";
import { recordFactType } from "../app-record/fact-types";
import { type Facts, pickFacts } from "../app-record/facts";
import db from "../database";
import { activityTable, timeEntryTable } from "../database/schema";
import type { AgentApi, ApiResult } from "./credential";
import type { PermissionMap } from "./rights";

// Changes an agent proposes to the records of the apps: a draft, edited
// fields, lines of a draft, a comment, a link to a task. They are applied
// through the same routes as the forms, always after a person approved them,
// and only what can be taken back exactly is offered. Nothing here posts
// stock, releases, approves, confirms, sends, closes or pays: there is no
// change for it, no right for it (rights.ts) and no route for it
// (record-routes.ts).

/** Records an agent may draft. */
export const DRAFT_TYPES = [
  "work_order",
  "purchase_order",
  "sales_quote",
  "quality_issue",
  "maintenance_order",
  "service_job",
] as const;
export type DraftType = (typeof DRAFT_TYPES)[number];

/** Records an agent may edit: the drafts, and the dates of a sales order. */
export const EDIT_TYPES = [...DRAFT_TYPES, "sales_order"] as const;
export type EditType = (typeof EDIT_TYPES)[number];

export const LINE_TYPES = [
  "purchase_order",
  "sales_quote",
  "quality_issue",
] as const;
export type LineType = (typeof LINE_TYPES)[number];

/** The permission resource of each type. */
export const TYPE_RESOURCE: Record<EditType, string> = {
  work_order: "work_order",
  purchase_order: "purchase_order",
  sales_quote: "sales_quote",
  sales_order: "sales_order",
  quality_issue: "quality_issue",
  maintenance_order: "maintenance",
  service_job: "service_job",
};

/** Types whose title, dates and people live on a task. */
export const TASK_BACKED: ReadonlySet<EditType> = new Set([
  "work_order",
  "quality_issue",
  "maintenance_order",
  "service_job",
]);

export type RecordField = {
  /** Where the value is written: the record's own route or its task's. */
  on: "record" | "task";
  /** The key in the route's body. */
  key: string;
  kind: "text" | "day" | "instant" | "decimal" | "choice" | "person";
  /** Where the record's answer holds the value now. */
  at: string;
  choices?: readonly string[];
  /** The value can't be emptied. */
  required?: boolean;
};

const text = (key: string, at = key): RecordField => ({
  on: "record",
  key,
  kind: "text",
  at,
});
const day = (key: string, at = key): RecordField => ({
  on: "record",
  key,
  kind: "day",
  at,
});
const onTask = (
  key: string,
  kind: RecordField["kind"],
  at: string,
  more: Partial<RecordField> = {},
): RecordField => ({ on: "task", key, kind, at, ...more });

const TASK_PRIORITIES = ["no-priority", "low", "medium", "high", "urgent"];

/** The fields an agent may change, by the name the tool uses. */
export const EDIT_FIELDS: Record<EditType, Record<string, RecordField>> = {
  work_order: {
    quantity: {
      on: "record",
      key: "quantity",
      kind: "decimal",
      at: "quantity",
      required: true,
    },
    start_date: day("startDate"),
    due_date: day("dueDate"),
    priority: {
      on: "record",
      key: "priority",
      kind: "choice",
      at: "priority",
      choices: ["low", "normal", "high", "urgent"],
      required: true,
    },
    reference: text("reference"),
    notes: text("notes"),
    owner: onTask("assignees", "person", "task.id"),
  },
  purchase_order: {
    required_date: day("requiredDate"),
    promised_date: day("promisedDate"),
    reference: text("supplierReference"),
    notes: text("internalNotes"),
    owner: { on: "record", key: "buyerId", kind: "person", at: "buyer.id" },
  },
  sales_order: {
    promised_date: day("promisedDate"),
    reference: text("customerPo"),
    notes: text("internalNotes"),
    owner: { on: "record", key: "ownerId", kind: "person", at: "owner.id" },
  },
  sales_quote: {
    expires_on: day("expiresOn"),
    reference: text("reference"),
    notes: text("internalNotes"),
    owner: { on: "record", key: "ownerId", kind: "person", at: "owner.id" },
  },
  quality_issue: {
    title: onTask("title", "text", "task.title", { required: true }),
    due_date: onTask("due-date", "day", "task.dueDate"),
    severity: {
      on: "record",
      key: "severity",
      kind: "choice",
      at: "severity",
      choices: ["minor", "major", "critical"],
      required: true,
    },
    owner: onTask("assignees", "person", "task.id"),
  },
  maintenance_order: {
    title: onTask("title", "text", "task.title", { required: true }),
    due_date: onTask("due-date", "day", "task.dueDate"),
    priority: onTask("priority", "choice", "task.priority", {
      choices: TASK_PRIORITIES,
      required: true,
    }),
    planned_start: {
      on: "record",
      key: "plannedStart",
      kind: "instant",
      at: "plannedStart",
    },
    planned_end: {
      on: "record",
      key: "plannedEnd",
      kind: "instant",
      at: "plannedEnd",
    },
    owner: onTask("assignees", "person", "task.id"),
  },
  service_job: {
    title: {
      on: "record",
      key: "title",
      kind: "text",
      at: "title",
      required: true,
    },
    due_date: day("dueDate"),
    priority: onTask("priority", "choice", "priority", {
      choices: TASK_PRIORITIES,
      required: true,
    }),
    reference: text("customerReference"),
    notes: text("problem"),
    owner: onTask("assignees", "person", "task.id"),
  },
};

/** What a reviewer reads: a field's name and its value as people see it. */
export type ShownField = { name: string; value: string };
export type ShownLine = ShownField[];

/** A value as stored, and as shown when it is an id. */
export type FieldValue = { value: string | null; label?: string | null };

type RecordTarget = {
  workspaceId: string;
  /** The record's project, or the run's when it has none. */
  projectId: string;
  taskId: null;
  /** The record's number and title. */
  taskLabel: string;
  recordType: EditType;
  recordId: string;
  /** Web path below /dashboard/workspace/{workspaceId}/. */
  path: string;
};

export type RecordChange =
  | {
      op: "create_record";
      workspaceId: string;
      projectId: string;
      taskId: null;
      taskLabel: string;
      recordType: DraftType;
      body: Record<string, unknown>;
      fields: ShownField[];
      lines: ShownLine[];
    }
  | (RecordTarget & {
      op: "update_record";
      /** The task the title, dates or people are written to. */
      recordTaskId: string | null;
      before: Record<string, FieldValue>;
      after: Record<string, FieldValue>;
    })
  | (RecordTarget & {
      op: "add_record_lines";
      recordType: LineType;
      body: Record<string, unknown>[];
      lines: ShownLine[];
    })
  | (RecordTarget & { op: "comment_record"; content: string })
  | (RecordTarget & {
      op: "link_record_task";
      linkedTaskId: string;
      linkedTaskLabel: string;
      linkedProjectId: string;
    });

export const RECORD_OPS = [
  "create_record",
  "update_record",
  "add_record_lines",
  "comment_record",
  "link_record_task",
] as const;

export const isRecordChange = (change: { op: string }): boolean =>
  (RECORD_OPS as readonly string[]).includes(change.op);

export type RecordAppliedRef = {
  recordId?: string;
  recordNumber?: string;
  recordPath?: string;
  /** The task made with a new record. */
  recordTaskId?: string;
  /** recordStamp right after the change. */
  recordStamp?: string;
  recordLineIds?: string[];
  recordLineStamp?: string;
  recordCommentId?: string;
  recordLinked?: boolean;
};

/** Raised with the status the desk answers with. */
export type RecordFail = (message: string, status: number) => Error;

const e = encodeURIComponent;
type Json = Record<string, unknown>;

function at(value: unknown, path: string): unknown {
  let current = value;
  for (const part of path.split(".")) {
    if (!current || typeof current !== "object") return null;
    current = (current as Json)[part];
  }
  return current ?? null;
}

/** One spelling per value, so "10" and "10.000000" compare equal. */
export function normalValue(
  kind: RecordField["kind"],
  value: unknown,
): string | null {
  if (value === null || value === undefined || value === "") return null;
  const raw = String(value);
  switch (kind) {
    case "day":
      return raw.slice(0, 10);
    case "instant": {
      const time = Date.parse(raw);
      return Number.isNaN(time) ? raw : new Date(time).toISOString();
    }
    case "decimal": {
      if (!raw.includes(".")) return raw;
      return raw.replace(/0+$/, "").replace(/\.$/, "");
    }
    default:
      return raw;
  }
}

function getPath(workspaceId: string, type: EditType, id: string): string {
  const facts = recordFactType(type);
  if (!facts?.get) throw new Error(`No route for ${type}`);
  return facts.get(workspaceId, id);
}

/** The record's own route, which takes PATCH too. */
const ownPath = getPath;

const CREATE_PATH: Record<DraftType, (ws: string) => string> = {
  work_order: (ws) => `/production/${e(ws)}/orders`,
  purchase_order: (ws) => `/purchasing/${e(ws)}/orders`,
  sales_quote: (ws) => `/sales/${e(ws)}/quotes`,
  quality_issue: (ws) => `/quality/workspace/${e(ws)}/issues`,
  maintenance_order: () => "/maintenance/orders",
  service_job: (ws) => `/service/${e(ws)}/jobs`,
};

const LINES_AT: Record<LineType, string> = {
  purchase_order: "lines",
  sales_quote: "lines",
  quality_issue: "lineItems",
};

const recordRoute = (change: {
  workspaceId: string;
  recordType: string;
  recordId: string;
}) =>
  `/workspace/${e(change.workspaceId)}/records/${e(change.recordType)}/${e(change.recordId)}`;

/** The people assigned to a task, main person first. */
async function assigneesOf(api: AgentApi, taskId: string) {
  return api<{ assigneeIds: string[] }>("GET", `/task/${e(taskId)}`);
}

/** Values of the named fields now, as the agent (or its approver) sees them. */
export async function currentValues(
  api: AgentApi,
  record: Json,
  type: EditType,
  names: readonly string[],
): Promise<Record<string, string | null> | null> {
  const values: Record<string, string | null> = {};
  for (const name of names) {
    const field = EDIT_FIELDS[type][name];
    if (!field) return null;
    if (field.on === "task" && field.kind === "person") {
      const taskId = at(record, field.at);
      if (typeof taskId !== "string") return null;
      const task = await assigneesOf(api, taskId);
      if (!task.ok) return null;
      values[name] = task.data.assigneeIds.join(",") || null;
      continue;
    }
    values[name] = normalValue(field.kind, at(record, field.at));
  }
  return values;
}

const VOLATILE = ["late", "overdue", "projected"];

/**
 * What the record says and when it was last written. Prices are left out:
 * whoever undoes may not see them, and changing one is a write that shows.
 */
export function recordStamp(type: EditType, record: Json): string {
  const paths = (recordFactType(type)?.fields ?? []).filter(
    (path) => !VOLATILE.includes(path),
  );
  const facts: Facts = pickFacts(record, paths);
  return createHash("sha256")
    .update(JSON.stringify([facts, record.updatedAt ?? null]))
    .digest("hex")
    .slice(0, 32);
}

function lineStamp(type: LineType, record: Json, ids: readonly string[]) {
  const rows = (at(record, LINES_AT[type]) as Json[] | null) ?? [];
  const lines = ids.map((id) => rows.find((row) => row.id === id) ?? null);
  if (lines.includes(null)) return null;
  const prefix = `${LINES_AT[type]}.`;
  const paths = (recordFactType(type)?.fields ?? [])
    .filter((path) => path.startsWith(prefix) && !path.endsWith(".late"))
    .map((path) => path.slice(prefix.length));
  return createHash("sha256")
    .update(JSON.stringify(lines.map((line) => pickFacts(line, paths))))
    .digest("hex")
    .slice(0, 32);
}

export function recordChangePermissions(
  change: RecordChange,
  direction: "apply" | "undo",
): PermissionMap {
  const resource = TYPE_RESOURCE[change.recordType];
  switch (change.op) {
    case "create_record":
      return {
        [resource]: ["create", "read"],
        ...(TASK_BACKED.has(change.recordType)
          ? { task: [direction === "apply" ? "create" : "update"] }
          : {}),
      };
    case "update_record": {
      const fields = Object.keys(change.after).map(
        (name) => EDIT_FIELDS[change.recordType][name],
      );
      const task = [
        ...(fields.some((field) => field?.on === "task") ? ["update"] : []),
        ...(fields.some(
          (field) => field?.on === "task" && field.kind === "person",
        )
          ? ["assign"]
          : []),
      ];
      return {
        [resource]: fields.some((field) => field?.on === "record")
          ? ["read", "update"]
          : ["read"],
        ...(task.length > 0 ? { task } : {}),
      };
    }
    case "link_record_task":
      return { [resource]: ["read", "update"], task: ["update"] };
    default:
      return { [resource]: ["read", "update"] };
  }
}

const TYPE_NAMES: Record<EditType, string> = {
  work_order: "work order",
  purchase_order: "purchase order",
  sales_quote: "quote",
  sales_order: "sales order",
  quality_issue: "quality issue",
  maintenance_order: "maintenance order",
  service_job: "service job",
};

export const recordTypeName = (type: EditType) => TYPE_NAMES[type];

export function describeRecordChange(change: RecordChange): string {
  switch (change.op) {
    case "create_record":
      return `Draft a ${TYPE_NAMES[change.recordType]}: ${change.taskLabel}`;
    case "update_record":
      return `Update ${Object.keys(change.after)
        .map((name) => name.replace(/_/g, " "))
        .join(", ")} of ${change.taskLabel}`;
    case "add_record_lines":
      return `Add ${change.lines.length} ${change.lines.length === 1 ? "line" : "lines"} to ${change.taskLabel}`;
    case "comment_record":
      return `Comment on ${change.taskLabel}`;
    case "link_record_task":
      return `Link ${change.taskLabel} to ${change.linkedTaskLabel}`;
  }
}

/** Deletes an untouched draft the way its route does (record-undo.ts). */
export type RecordUndoer = {
  agentUserId: string;
  remove: (input: {
    workspaceId: string;
    recordType: DraftType;
    recordId: string;
  }) => Promise<void>;
};

type Tools = {
  must: <T>(result: ApiResult<T>) => T;
  fail: RecordFail;
};

async function writeFields(
  api: AgentApi,
  change: Extract<RecordChange, { op: "update_record" }>,
  values: Record<string, FieldValue>,
  { must }: Tools,
) {
  const body: Record<string, string | null> = {};
  const fields = EDIT_FIELDS[change.recordType];
  for (const [name, { value }] of Object.entries(values)) {
    const field = fields[name];
    if (field?.on === "record") body[field.key] = value;
  }
  // The record first: it refuses more than its task does.
  if (Object.keys(body).length > 0) {
    must(
      await api(
        "PATCH",
        ownPath(change.workspaceId, change.recordType, change.recordId),
        body,
      ),
    );
  }
  const task = change.recordTaskId ? e(change.recordTaskId) : null;
  for (const [name, { value }] of Object.entries(values)) {
    const field = fields[name];
    if (field?.on !== "task" || !task) continue;
    const sent =
      field.key === "assignees"
        ? { assigneeIds: value ? value.split(",") : [] }
        : field.key === "due-date"
          ? value
            ? { dueDate: `${value}T12:00:00.000Z` }
            : {}
          : { [field.key]: value };
    must(await api("PUT", `/task/${field.key}/${task}`, sent));
  }
}

const CHANGED =
  "This record changed since the agent read it. Ask the agent again.";
const CHANGED_AFTER =
  "This was changed after the agent's change, so it can't be undone. Change it on the record instead.";

async function sameValues(
  api: AgentApi,
  change: Extract<RecordChange, { op: "update_record" }>,
  expected: Record<string, FieldValue>,
  { must }: Tools,
) {
  const record = must(
    await api<Json>(
      "GET",
      getPath(change.workspaceId, change.recordType, change.recordId),
    ),
  );
  const now = await currentValues(
    api,
    record,
    change.recordType,
    Object.keys(expected),
  );
  return Object.entries(expected).every(
    ([name, { value }]) => now?.[name] === value,
  );
}

export async function applyRecordChange(
  api: AgentApi,
  change: RecordChange,
  tools: Tools,
): Promise<RecordAppliedRef> {
  const { must, fail } = tools;
  switch (change.op) {
    case "create_record": {
      const type = change.recordType;
      const created = must(
        await api<Json>(
          "POST",
          CREATE_PATH[type](change.workspaceId),
          change.body,
        ),
      );
      const id = String(created.id);
      const ref: RecordAppliedRef = {
        recordId: id,
        recordNumber: String(created.number ?? ""),
      };
      const detail = await api<Json>(
        "GET",
        getPath(change.workspaceId, type, id),
      );
      if (detail.ok) {
        ref.recordStamp = recordStamp(type, detail.data);
        const taskId = at(detail.data, "task.id");
        if (typeof taskId === "string") ref.recordTaskId = taskId;
      }
      return ref;
    }
    case "update_record": {
      if (!(await sameValues(api, change, change.before, tools))) {
        throw fail(CHANGED, 409);
      }
      await writeFields(api, change, change.after, tools);
      return { recordId: change.recordId };
    }
    case "add_record_lines": {
      const type = change.recordType;
      const path = getPath(change.workspaceId, type, change.recordId);
      const idsOf = (record: Json) =>
        ((at(record, LINES_AT[type]) as Json[] | null) ?? []).map((row) =>
          String(row.id),
        );
      const before = new Set(idsOf(must(await api<Json>("GET", path))));
      if (type === "quality_issue") {
        for (const line of change.body) {
          must(await api("POST", `${path}/lines`, line));
        }
      } else {
        must(await api("POST", `${path}/lines`, { lines: change.body }));
      }
      const record = must(await api<Json>("GET", path));
      const added = idsOf(record).filter((id) => !before.has(id));
      return {
        recordId: change.recordId,
        recordLineIds: added,
        recordLineStamp: lineStamp(type, record, added) ?? undefined,
      };
    }
    case "comment_record": {
      const comment = must(
        await api<{ id: string }>("POST", `${recordRoute(change)}/comments`, {
          content: change.content,
        }),
      );
      return { recordId: change.recordId, recordCommentId: comment.id };
    }
    case "link_record_task": {
      const { linked } = must(
        await api<{ linked: boolean }>("POST", `${recordRoute(change)}/tasks`, {
          taskId: change.linkedTaskId,
        }),
      );
      return { recordId: change.recordId, recordLinked: linked };
    }
  }
}

/** Whether a person did anything on the task: comments, edits or time. */
async function taskWasTouched(
  taskId: string,
  agentUserId: string,
): Promise<boolean> {
  const [activity, time] = await Promise.all([
    db
      .select({ id: activityTable.id })
      .from(activityTable)
      .where(
        and(
          eq(activityTable.taskId, taskId),
          or(
            eq(activityTable.type, "comment"),
            ne(activityTable.userId, agentUserId),
          ),
        ),
      )
      .limit(1),
    db
      .select({ id: timeEntryTable.id })
      .from(timeEntryTable)
      .where(eq(timeEntryTable.taskId, taskId))
      .limit(1),
  ]);
  return activity.length > 0 || time.length > 0;
}

export async function undoRecordChange(
  api: AgentApi,
  change: RecordChange,
  ref: RecordAppliedRef,
  undoer: RecordUndoer,
  tools: Tools,
): Promise<void> {
  const { must, fail } = tools;
  switch (change.op) {
    case "create_record": {
      if (!ref.recordId || !ref.recordStamp) throw fail("Nothing to undo", 409);
      const type = change.recordType;
      const record = must(
        await api<Json>("GET", getPath(change.workspaceId, type, ref.recordId)),
      );
      const comments = must(
        await api<{ comments: unknown[] }>(
          "GET",
          `${recordRoute({ ...change, recordId: ref.recordId })}/comments`,
        ),
      );
      if (
        recordStamp(type, record) !== ref.recordStamp ||
        comments.comments.length > 0 ||
        (ref.recordTaskId &&
          (await taskWasTouched(ref.recordTaskId, undoer.agentUserId)))
      ) {
        throw fail(
          "Somebody worked on this draft since. Delete or cancel it on its page instead.",
          409,
        );
      }
      await undoer.remove({
        workspaceId: change.workspaceId,
        recordType: type,
        recordId: ref.recordId,
      });
      // The task made with it goes to the archive, as an agent's own new
      // task does when its creation is undone.
      if (ref.recordTaskId) {
        must(await api("POST", `/task/archive/${e(ref.recordTaskId)}`));
      }
      return;
    }
    case "update_record":
      if (!(await sameValues(api, change, change.after, tools))) {
        throw fail(CHANGED_AFTER, 409);
      }
      return writeFields(api, change, change.before, tools);
    case "add_record_lines": {
      const type = change.recordType;
      const ids = ref.recordLineIds ?? [];
      if (ids.length === 0 || !ref.recordLineStamp) {
        throw fail("Nothing to undo", 409);
      }
      const path = getPath(change.workspaceId, type, change.recordId);
      const record = must(await api<Json>("GET", path));
      if (lineStamp(type, record, ids) !== ref.recordLineStamp) {
        throw fail(CHANGED_AFTER, 409);
      }
      for (const id of ids) {
        must(await api("DELETE", `${path}/lines/${e(id)}`));
      }
      return;
    }
    case "comment_record":
      if (!ref.recordCommentId) throw fail("Nothing to undo", 409);
      must(
        await api(
          "DELETE",
          `${recordRoute(change)}/comments/${e(ref.recordCommentId)}`,
        ),
      );
      return;
    case "link_record_task":
      // Linked before the agent: that link is not the agent's to remove.
      if (!ref.recordLinked) throw fail("Nothing to undo", 409);
      must(
        await api(
          "DELETE",
          `${recordRoute(change)}/tasks/${e(change.linkedTaskId)}`,
        ),
      );
  }
}
