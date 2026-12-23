import type { WebhookEntityType } from "./types";

// The public webhook contract (B13a §2.5): which internal bus events become
// which public events, how each locates its workspace, who the actor is,
// what `changes` carries and which privacy filter applies. Pure data and
// functions; the enqueue step does the database work.
//
// Public names stay stable when internal names change. Names the per-project
// generic webhook already uses (task.created, task.status_changed, ...) are
// kept so consumers can switch without renaming.

export const WEBHOOK_FAMILIES = [
  "project",
  "column",
  "task",
  "comment",
  "reaction",
  "time_entry",
  "cycle",
  "module",
  "page",
  "view",
  "intake",
  "estimate",
  "inspection",
  "quality",
  "change_request",
  "work_instruction",
  "lot",
  "work_order",
  "customer",
  "sales_opportunity",
  "sales_quote",
  "sales_order",
  "sales_invoice",
  "service_unit",
  "service_return",
  "service_job",
  "machine",
  "attendance",
  "time_week",
  "person",
  "member_absence",
  "member_skill",
  // ---- wave7-B: start ----
  "purchase_order",
  "supplier",
  "item",
  "stock",
  "record",
  "maintenance",
  // ---- wave7-B: end ----
  // Supplier bills (ids and statuses, never amounts).
  "supplier_bill",
  // Supplier returns and handling units (ids and statuses).
  "supplier_return",
  "handling_unit",
  // Service contracts (numbers and statuses, never the rate).
  "service_contract",
] as const;
export type WebhookFamily = (typeof WEBHOOK_FAMILIES)[number];

export const WEBHOOK_PING_EVENT = "webhook.ping";

export type Payload = Record<string, unknown>;

/** Where an event happened; the enqueue step resolves it in one query. */
export type Locator = {
  workspaceId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
};

/**
 * Filters applied at enqueue time:
 * - `triage`: skipped while the task waits in intake (no fan-out until it
 *   is accepted, the same guard the project integrations use);
 * - `page`: only public pages leave Margaya (D14, P1);
 * - `view`: only shared views leave Margaya (D14, P2);
 * - `time_tracking`: only when the project's time tracking is on (P4).
 */
export type PrivacyRule = "triage" | "page" | "view" | "time_tracking";

export type ProjectRef = { id: string; name: string; slug: string };

export type SourceSpec = {
  /** The entity id the snapshot is loaded for. */
  entityId: (payload: Payload) => string | null;
  locate: (payload: Payload) => Locator;
  /** The acting user id; null for jobs and automation. */
  actor: (payload: Payload) => string | null;
  changes: (payload: Payload) => Record<string, unknown> | null;
  /** Data taken from the payload instead of a snapshot (deletions). */
  payloadData?: (payload: Payload) => Record<string, unknown>;
  /** Fields from the payload added to the snapshot (facts it does not hold). */
  dataExtras?: (payload: Payload) => Record<string, unknown>;
  /** The project when its row is already gone (project.deleted). */
  projectFromPayload?: (payload: Payload) => ProjectRef | null;
  privacy: PrivacyRule[];
  /** Deliveries that are rewritten while still waiting (K14). */
  coalesceKey?: (payload: Payload) => string | null;
  /** The payload says the change should not be announced at all. */
  skip?: (payload: Payload) => boolean;
};

export type CatalogEvent = {
  name: string;
  family: WebhookFamily;
  entity: WebhookEntityType;
};

// --- payload readers -------------------------------------------------------

function str(payload: Payload, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function list(payload: Payload, key: string): string[] {
  const value = payload[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function value(payload: Payload, key: string): unknown {
  return payload[key] === undefined ? null : payload[key];
}

/** `{ field: null }` for each name in a changed-fields list. */
function namesOnly(payload: Payload, key: string) {
  const names = list(payload, key);
  return names.length > 0
    ? Object.fromEntries(names.map((name) => [name, null]))
    : null;
}

function oldNew(payload: Payload, oldKey: string, newKey: string) {
  return { old: value(payload, oldKey), new: value(payload, newKey) };
}

const byUser = (payload: Payload) => str(payload, "userId");
const noActor = () => null;
const noChanges = () => null;
const inProject = (payload: Payload): Locator => ({
  projectId: str(payload, "projectId"),
  workspaceId: str(payload, "workspaceId"),
});
const onTask = (payload: Payload): Locator => ({
  projectId: str(payload, "projectId"),
  taskId: str(payload, "taskId"),
});

function source(spec: Partial<SourceSpec> & Pick<SourceSpec, "entityId">) {
  return {
    locate: inProject,
    actor: byUser,
    changes: noChanges,
    privacy: [],
    ...spec,
  } satisfies SourceSpec;
}

// --- per family -------------------------------------------------------------

/** `templateId` and `templateVersion` of a project created from a template. */
function templateOrigin(payload: Payload): Record<string, unknown> {
  const templateId = str(payload, "templateId");
  if (!templateId) return {};
  const version = payload.templateVersion;
  return {
    templateId,
    templateVersion: typeof version === "number" ? version : null,
  };
}

const projectSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "projectId"), ...spec });

const columnSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "columnId"), ...spec });

const taskSource = (spec: Partial<SourceSpec> = {}) =>
  source({
    entityId: (p) => str(p, "taskId"),
    locate: onTask,
    privacy: ["triage"],
    ...spec,
  });

const cycleSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "cycleId"), ...spec });

const moduleSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "moduleId"), ...spec });

const pageSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "pageId"), privacy: ["page"], ...spec });

const viewSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "viewId"), privacy: ["view"], ...spec });

const intakeSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "intakeItemId"), ...spec });

const estimateSource = (spec: Partial<SourceSpec> = {}) =>
  source({ entityId: (p) => str(p, "estimateId"), ...spec });

const commentSource = (spec: Partial<SourceSpec> = {}) =>
  source({
    entityId: (p) => str(p, "id"),
    locate: onTask,
    privacy: ["triage"],
    skip: (p) => !str(p, "id"),
    ...spec,
  });

const labelChange = (p: Payload) => {
  const label = p.label as { name?: unknown; color?: unknown } | undefined;
  return {
    label: {
      name: typeof label?.name === "string" ? label.name : null,
      color: typeof label?.color === "string" ? label.color : null,
    },
  };
};

const relationChange = (p: Payload) => ({
  relation: {
    type: value(p, "relationType"),
    sourceTaskId: value(p, "sourceTaskId"),
    targetTaskId: value(p, "targetTaskId"),
    sourceKey: value(p, "sourceTaskKey"),
    targetKey: value(p, "targetTaskKey"),
  },
});

const linkChange = (p: Payload) => ({
  link: {
    id: value(p, "linkId"),
    url: value(p, "url"),
    title: value(p, "title"),
    ...("oldUrl" in p || "oldTitle" in p
      ? { old: { url: value(p, "oldUrl"), title: value(p, "oldTitle") } }
      : {}),
  },
});

const attachmentChange = (p: Payload) => ({
  attachment: {
    id: value(p, "attachmentId"),
    filename: value(p, "filename"),
    size: value(p, "size"),
    mimeType: value(p, "mimeType"),
  },
});

function pointOf(p: Payload, prefix: "old" | "new") {
  const pointId = str(p, `${prefix}PointId`);
  return pointId
    ? {
        pointId,
        value: value(p, `${prefix}Value`),
        type: value(p, `${prefix}Type`),
      }
    : null;
}

function cycleOf(p: Payload, prefix: "old" | "new") {
  const id = str(p, `${prefix}CycleId`);
  return id ? { id, name: value(p, `${prefix}CycleName`) } : null;
}

// Inspections and the Quality app.
function inspectionData(p: Payload) {
  return {
    id: value(p, "runId"),
    projectId: value(p, "projectId"),
    taskId: value(p, "taskId"),
    checklistName: value(p, "checklistName"),
    outcome: value(p, "outcome"),
    score: value(p, "score"),
    failedCount: value(p, "failedCount"),
  };
}

function inspectionSource(spec: Partial<SourceSpec> = {}) {
  return source({
    entityId: (p) => str(p, "runId"),
    locate: onTask,
    payloadData: inspectionData,
    privacy: ["triage"],
    ...spec,
  });
}

function issueData(p: Payload) {
  return {
    id: value(p, "issueId"),
    number: value(p, "number"),
    projectId: value(p, "projectId"),
    taskId: value(p, "taskId"),
  };
}

/**
 * An NCR lives with its task: the delivery's project is the task's current
 * one (not a copy in the payload), and the task-event privacy rules apply,
 * so nothing fans out while the task waits in intake.
 */
function issueSource(spec: Partial<SourceSpec> = {}) {
  return source({
    entityId: (p) => str(p, "issueId"),
    locate: (p) => ({
      workspaceId: str(p, "workspaceId"),
      taskId: str(p, "taskId"),
    }),
    payloadData: issueData,
    privacy: ["triage"],
    ...spec,
  });
}

// ---- wave2-J: start ----
/**
 * A change request lives with its task: the delivery's project is the
 * task's current one. Data comes from the event: ids, the number and
 * stages; never the reason or anything about costs.
 */
function changeRequestSource(spec: Partial<SourceSpec> = {}) {
  return source({
    entityId: (p) => str(p, "changeRequestId"),
    locate: (p) => ({
      workspaceId: str(p, "workspaceId"),
      taskId: str(p, "taskId"),
    }),
    payloadData: (p) => ({
      id: value(p, "changeRequestId"),
      number: value(p, "number"),
      projectId: value(p, "projectId"),
      taskId: value(p, "taskId"),
    }),
    ...spec,
  });
}
// ---- wave2-J: end ----

/** Lots belong to no project: ids, the number and dates, no quantities. */
function lotSource(spec: Partial<SourceSpec> = {}) {
  return source({
    entityId: (p) => str(p, "lotId"),
    locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
    payloadData: (p) => ({
      id: value(p, "lotId"),
      number: value(p, "number"),
      itemId: value(p, "itemId"),
    }),
    ...spec,
  });
}

/** A recall's number, status and size; its title and note stay inside. */
function recallSource() {
  return source({
    entityId: (p) => str(p, "recallId"),
    locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
    payloadData: (p) => ({
      id: value(p, "recallId"),
      number: value(p, "number"),
      status: value(p, "status"),
      lots: value(p, "lots"),
    }),
  });
}

function gaugeSource(spec: Partial<SourceSpec> = {}) {
  return source({
    entityId: (p) => str(p, "registerItemId"),
    locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
    payloadData: (p) => ({
      id: value(p, "registerItemId"),
      number: value(p, "gaugeNumber"),
      result: value(p, "result"),
      calibrationRecordId: value(p, "recordId"),
      taskId: value(p, "taskId"),
    }),
    ...spec,
  });
}

// Inspection lots (Quality app): ids, the number, the status and the result;
// never a reading or a note.
function inspectionLotSource() {
  return source({
    entityId: (p) => str(p, "lotId"),
    locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
    payloadData: (p) => ({
      id: value(p, "lotId"),
      number: value(p, "number"),
      status: value(p, "status"),
      source: value(p, "source"),
      planId: value(p, "planId"),
      itemId: value(p, "itemId"),
      supplierId: value(p, "supplierId"),
      workOrderId: value(p, "workOrderId"),
      documentId: value(p, "documentId"),
      result: value(p, "result"),
      review: value(p, "review"),
    }),
  });
}

// Controlled documents, risks and FMEAs (Quality app). Ids, numbers,
// statuses and scores; never a title, a description or a body.
function controlledDocumentSource() {
  return source({
    entityId: (p) => str(p, "documentId"),
    locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
    changes: (p) => namesOnly(p, "changed"),
    payloadData: (p) => ({
      id: value(p, "documentId"),
      number: value(p, "number"),
      revisionId: value(p, "revisionId"),
      revision: value(p, "revision"),
      status: value(p, "status"),
    }),
  });
}

function riskSource(spec: Partial<SourceSpec> = {}) {
  return source({
    entityId: (p) => str(p, "riskId"),
    changes: (p) => namesOnly(p, "changed"),
    payloadData: (p) => ({
      id: value(p, "riskId"),
      number: value(p, "number"),
      status: value(p, "status"),
      score: value(p, "score"),
    }),
    ...spec,
  });
}

function fmeaSource() {
  return source({
    entityId: (p) => str(p, "fmeaId"),
    locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
    changes: (p) => namesOnly(p, "changed"),
    payloadData: (p) => ({
      id: value(p, "fmeaId"),
      number: value(p, "number"),
    }),
  });
}

// Supplier corrective action requests (Quality app): ids, numbers
// and the status; never the request, the supplier's answer or a note.
function scarSource() {
  return source({
    entityId: (p) => str(p, "scarId"),
    locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
    payloadData: (p) => ({
      id: value(p, "scarId"),
      number: value(p, "number"),
      status: value(p, "status"),
      issueId: value(p, "issueId"),
      issueNumber: value(p, "issueNumber"),
      supplierId: value(p, "supplierId"),
    }),
  });
}

// Work instructions (Production app): ids, numbers and counts; never a step's
// text, an answer or a note.
const instructionSource = source({
  entityId: (p) => str(p, "instructionId"),
  locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
  payloadData: (p) => ({
    id: value(p, "instructionId"),
    number: value(p, "number"),
    versionId: value(p, "versionId"),
    version: value(p, "version"),
  }),
});

/**
 * Work orders (Production app): the number, the status and the task; an
 * operation's name and the pieces reported at it. Never a cost.
 */
function workOrderSource(
  extra: (payload: Payload) => Record<string, unknown> = () => ({}),
): SourceSpec {
  const order = (p: Payload) =>
    typeof p.workOrder === "object" && p.workOrder !== null
      ? (p.workOrder as Payload)
      : {};
  return source({
    entityId: (p) => str(order(p), "id"),
    locate: (p) => ({
      workspaceId: str(p, "workspaceId"),
      taskId: str(p, "taskId"),
    }),
    payloadData: (p) => ({
      id: value(order(p), "id"),
      number: value(order(p), "number"),
      status: value(order(p), "status"),
      projectId: value(p, "projectId"),
      taskId: value(p, "taskId"),
      ...extra(p),
    }),
  });
}

const workOrderEntry = (
  name: string,
  extra?: (payload: Payload) => Record<string, unknown>,
): EntryInput => ({
  entity: "work_order",
  sources: { [name]: workOrderSource(extra) },
});

const orderChange = (p: Payload) => ({ changes: value(p, "changes") });
const orderOperation = (p: Payload) => ({ operation: value(p, "operation") });
/** The due date and when the plan finishes it (Scheduling app). */
const orderSchedule = (p: Payload) => ({ schedule: value(p, "schedule") });

/** A run lives with its task, or the task of its work order. */
const instructionRunSource = source({
  entityId: (p) => str(p, "runId"),
  locate: (p) => ({
    workspaceId: str(p, "workspaceId"),
    taskId: str(p, "taskId"),
  }),
  payloadData: (p) => ({
    id: value(p, "runId"),
    instructionId: value(p, "instructionId"),
    instructionNumber: value(p, "number"),
    version: value(p, "version"),
    projectId: value(p, "projectId"),
    taskId: value(p, "taskId"),
    operationId: value(p, "operationId"),
    failedChecks: value(p, "failedChecks"),
    overridden: p.overridden === true,
  }),
  privacy: ["triage"],
});

/**
 * Documents of the Sales app: the number, the status and the customer.
 * Never a price or a total.
 */
const salesEntry = (name: string, entity: WebhookEntityType): EntryInput => {
  const record = (p: Payload) =>
    typeof p.record === "object" && p.record !== null
      ? (p.record as Payload)
      : {};
  return {
    entity,
    sources: {
      [name]: source({
        entityId: (p) => str(record(p), "id"),
        locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
        payloadData: (p) => ({
          id: value(record(p), "id"),
          number: value(record(p), "number"),
          status: value(record(p), "status"),
          customer: value(p, "customer"),
        }),
      }),
    },
  };
};

/** A customer: its number, name and status, and which fields changed. */
const customerEntry = (name: string): EntryInput => {
  const customer = (p: Payload) =>
    typeof p.customer === "object" && p.customer !== null
      ? (p.customer as Payload)
      : {};
  return {
    entity: "customer",
    sources: {
      [name]: source({
        entityId: (p) => str(customer(p), "id"),
        locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
        payloadData: (p) => ({
          id: value(customer(p), "id"),
          number: value(customer(p), "number"),
          name: value(customer(p), "name"),
          status: value(customer(p), "status"),
          changed: value(p, "changed"),
          changes: value(p, "changes"),
        }),
      }),
    },
  };
};

/** A service job: as the sales records, with its task and what changed. */
const serviceJobEntry = (name: string): EntryInput => {
  const { payloadData } = salesEntry(name, "service_job").sources[
    name
  ] as SourceSpec;
  return {
    entity: "service_job",
    sources: {
      [name]: source({
        entityId: (p) => str((p.record ?? {}) as Payload, "id"),
        locate: (p) => ({
          workspaceId: str(p, "workspaceId"),
          taskId: str(p, "taskId"),
        }),
        payloadData: (p) => ({
          ...payloadData?.(p),
          projectId: value(p, "projectId"),
          taskId: value(p, "taskId"),
          changes: value(p, "changes"),
        }),
      }),
    },
  };
};

/** A person's clock: ids and times, never a note or why it was corrected. */
const attendanceEntry = (name: string): EntryInput => ({
  entity: "attendance",
  sources: {
    [name]: source({
      entityId: (p) => str(p, "entryId"),
      locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
      payloadData: (p) => ({
        id: value(p, "entryId"),
        userId: value(p, "personId"),
        clockIn: value(p, "clockIn"),
        clockOut: value(p, "clockOut"),
        voided: p.voided === true,
      }),
    }),
  },
});

/** A person's week: whose, which and its total, never a note or a reason. */
const timeWeekEntry = (name: string): EntryInput => ({
  entity: "time_week",
  sources: {
    [name]: source({
      entityId: (p) => str(p, "weekId"),
      locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
      payloadData: (p) => ({
        id: value(p, "weekId"),
        userId: value(p, "personId"),
        weekStart: value(p, "weekStart"),
        status: value(p, "status"),
        minutes: value(p, "minutes"),
        ...(p.timeEntryId ? { timeEntryId: value(p, "timeEntryId") } : {}),
      }),
    }),
  },
});

/** Days away: whose and which days, never why. */
const absenceEntry = (name: string): EntryInput => ({
  entity: "member_absence",
  sources: {
    [name]: source({
      entityId: (p) => str(p, "absenceId"),
      locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
      payloadData: (p) => ({
        id: value(p, "absenceId"),
        userId: value(p, "personId"),
        startsOn: value(p, "startsOn"),
        endsOn: value(p, "endsOn"),
      }),
    }),
  },
});

/** Who has which skill and until when, never the note on it. */
const heldSkillEntry = (name: string, hasActor = true): EntryInput => ({
  entity: "member_skill",
  sources: {
    [name]: source({
      entityId: (p) => str(p, "memberSkillId"),
      locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
      ...(hasActor ? {} : { actor: noActor }),
      payloadData: (p) => ({
        id: value(p, "memberSkillId"),
        userId: value(p, "personId"),
        skillId: value(p, "skillId"),
        skill: value(p, "skillName"),
        ...(p.level === undefined ? {} : { level: value(p, "level") }),
        expiresOn: value(p, "expiresOn"),
      }),
    }),
  },
});

// ---- wave7-B: start ----
// Records of the manufacturing apps: ids, numbers,
// statuses and the names of changed fields, taken from the bus payload,
// which never carries a price, a cost, a total or a quantity.

/** One record event whose data is the named payload fields. */
const idsEntry = (
  name: string,
  entity: WebhookEntityType,
  fields: Record<string, string>,
  locateBy: "workspace" | "task" = "workspace",
): EntryInput => {
  const idKey = fields.id ?? "id";
  return {
    entity,
    sources: {
      [name]: source({
        entityId: (p) => str(p, idKey),
        locate: (p) =>
          locateBy === "task"
            ? { workspaceId: str(p, "workspaceId"), taskId: str(p, "taskId") }
            : { workspaceId: str(p, "workspaceId") },
        payloadData: (p) =>
          Object.fromEntries(
            Object.entries(fields).map(([out, from]) => [out, value(p, from)]),
          ),
      }),
    },
  };
};

const purchaseOrderFields = {
  id: "purchaseOrderId",
  number: "number",
  projectId: "projectId",
  supplierId: "supplierId",
  from: "from",
  to: "to",
  revision: "revision",
};
const supplierFields = {
  id: "supplierId",
  number: "number",
  changed: "changed",
  from: "from",
  to: "to",
};
const itemFields = {
  id: "itemId",
  number: "number",
  revision: "revision",
  kind: "kind",
  changed: "changed",
  from: "from",
  to: "to",
  fromItemId: "fromItemId",
};
const methodFields = {
  id: "methodId",
  itemId: "itemId",
  version: "version",
  archivedMethodId: "archivedMethodId",
};
const stockDocumentFields = {
  id: "documentId",
  number: "number",
  kind: "kind",
  status: "status",
  siteId: "siteId",
  toSiteId: "toSiteId",
  itemIds: "itemIds",
};
const stockCountFields = {
  id: "countId",
  number: "number",
  siteId: "siteId",
  lines: "lines",
  changed: "changed",
};
const recordFields = (extra: Record<string, string>) => ({
  id: "recordId",
  recordType: "recordType",
  ...extra,
});
const maintenanceOrderFields = {
  id: "orderId",
  taskId: "taskId",
  number: "number",
  source: "source",
  impact: "impact",
  fromFloor: "fromFloor",
  changed: "changed",
  from: "from",
  to: "to",
};
const workCenterFields = { id: "workCenterId" };
// Supplier bills carry ids, number and status only: amounts, prices and the
// override reason stay in Margaya.
const supplierBillFields = {
  id: "billId",
  kind: "kind",
  number: "number",
  supplierId: "supplierId",
  status: "status",
  from: "from",
  matchResult: "matchResult",
  overridden: "overridden",
  paid: "paid",
};
const SUPPLIER_BILL_ENTRIES: Record<string, EntryInput> = Object.fromEntries(
  [
    "supplier_bill.created",
    "supplier_bill.updated",
    "supplier_bill.matched",
    "supplier_bill.approved",
    "supplier_bill.paid",
    "supplier_bill.voided",
  ].map((name) => [name, idsEntry(name, "supplier_bill", supplierBillFields)]),
);
// Supplier returns and handling units: ids, numbers and statuses; never a
// quantity, a price or a reason.
const supplierReturnFields = {
  id: "returnId",
  number: "number",
  supplierId: "supplierId",
  purchaseOrderId: "purchaseOrderId",
  status: "status",
};
const handlingUnitFields = {
  id: "unitId",
  number: "number",
  siteId: "siteId",
  status: "status",
  shipmentDocumentId: "shipmentDocumentId",
};
const LOGISTICS_ENTRIES: Record<string, EntryInput> = Object.fromEntries([
  ...[
    "supplier_return.created",
    "supplier_return.shipped",
    "supplier_return.unshipped",
    "supplier_return.cancelled",
    "supplier_return.reopened",
  ].map((name) => [
    name,
    idsEntry(name, "supplier_return", supplierReturnFields),
  ]),
  ...[
    "handling_unit.created",
    "handling_unit.closed",
    "handling_unit.reopened",
    "handling_unit.moved",
    "handling_unit.shipment_changed",
    "handling_unit.deleted",
  ].map((name) => [name, idsEntry(name, "handling_unit", handlingUnitFields)]),
]);

const MANUFACTURING_RECORD_ENTRIES: Record<string, EntryInput> = {
  "purchase_order.created": idsEntry(
    "purchase_order.created",
    "purchase_order",
    purchaseOrderFields,
  ),
  "purchase_order.status_changed": idsEntry(
    "purchase_order.status_changed",
    "purchase_order",
    purchaseOrderFields,
  ),
  "purchase_order.sent": idsEntry(
    "purchase_order.sent",
    "purchase_order",
    purchaseOrderFields,
  ),
  "purchase_order.confirmed": idsEntry(
    "purchase_order.confirmed",
    "purchase_order",
    purchaseOrderFields,
  ),
  "purchase_order.deleted": idsEntry(
    "purchase_order.deleted",
    "purchase_order",
    purchaseOrderFields,
  ),
  "supplier.created": idsEntry("supplier.created", "supplier", supplierFields),
  "supplier.updated": idsEntry("supplier.updated", "supplier", supplierFields),
  "supplier.status_changed": idsEntry(
    "supplier.status_changed",
    "supplier",
    supplierFields,
  ),
  "supplier.deleted": idsEntry("supplier.deleted", "supplier", supplierFields),
  "item.created": idsEntry("item.created", "item", itemFields),
  "item.updated": idsEntry("item.updated", "item", itemFields),
  "item.deleted": idsEntry("item.deleted", "item", itemFields),
  "item.revision_created": idsEntry(
    "item.revision_created",
    "item",
    itemFields,
  ),
  "item.status_changed": idsEntry("item.status_changed", "item", itemFields),
  "item.method_activated": {
    entity: "item_method",
    sources: {
      "item_method.activated": idsEntry(
        "item_method.activated",
        "item_method",
        methodFields,
      ).sources["item_method.activated"] as SourceSpec,
    },
  },
  "item.method_updated": {
    entity: "item_method",
    sources: {
      "item_method.updated": idsEntry(
        "item_method.updated",
        "item_method",
        methodFields,
      ).sources["item_method.updated"] as SourceSpec,
    },
  },
  ...Object.fromEntries(
    [
      ["stock.document_posted", "inventory.document_posted"],
      ["stock.document_voided", "inventory.document_voided"],
      ["stock.document_corrected", "inventory.document_corrected"],
      ["stock.transfer_shipped", "inventory.transfer_shipped"],
    ].map(([name, internal]) => [
      name,
      {
        entity: "stock_document" as const,
        sources: {
          [internal as string]: idsEntry(
            internal as string,
            "stock_document",
            stockDocumentFields,
          ).sources[internal as string] as SourceSpec,
        },
      },
    ]),
  ),
  ...Object.fromEntries(
    [
      ["stock.count_posted", "inventory.count_posted"],
      ["stock.count_cancelled", "inventory.count_cancelled"],
    ].map(([name, internal]) => [
      name,
      {
        entity: "stock_count" as const,
        sources: {
          [internal as string]: idsEntry(
            internal as string,
            "stock_count",
            stockCountFields,
          ).sources[internal as string] as SourceSpec,
        },
      },
    ]),
  ),
  "record.task_linked": idsEntry(
    "record.task_linked",
    "record",
    recordFields({ taskId: "taskId", projectId: "projectId" }),
  ),
  "record.task_unlinked": idsEntry(
    "record.task_unlinked",
    "record",
    recordFields({ taskId: "taskId", projectId: "projectId" }),
  ),
  "record.file_added": idsEntry(
    "record.file_added",
    "record",
    recordFields({ fileId: "fileId", kind: "kind" }),
  ),
  "record.file_removed": idsEntry(
    "record.file_removed",
    "record",
    recordFields({ fileId: "fileId" }),
  ),
  "record.comment_added": idsEntry(
    "record.comment_added",
    "record",
    recordFields({ commentId: "commentId" }),
  ),
  "record.comment_updated": idsEntry(
    "record.comment_updated",
    "record",
    recordFields({ commentId: "commentId" }),
  ),
  "record.comment_deleted": idsEntry(
    "record.comment_deleted",
    "record",
    recordFields({ commentId: "commentId" }),
  ),
  ...Object.fromEntries(
    [
      "maintenance.order_created",
      "maintenance.order_updated",
      "maintenance.order_status_changed",
      "maintenance.order_completed",
      "maintenance.order_deleted",
    ].map((name) => [
      name,
      idsEntry(name, "maintenance_order", maintenanceOrderFields, "task"),
    ]),
  ),
  "maintenance.work_center_down": idsEntry(
    "maintenance.work_center_down",
    "work_center",
    workCenterFields,
  ),
  "maintenance.work_center_up": idsEntry(
    "maintenance.work_center_up",
    "work_center",
    workCenterFields,
  ),
};
// ---- wave7-B: end ----

// --- the catalog --------------------------------------------------------------

type EntryInput = {
  entity: WebhookEntityType;
  sources: Record<string, SourceSpec>;
};

const ENTRIES: Record<string, EntryInput> = {
  "customer.created": customerEntry("customer.created"),
  "customer.updated": customerEntry("customer.updated"),
  "customer.deleted": customerEntry("customer.deleted"),
  "sales_opportunity.outcome_changed": {
    entity: "sales_opportunity",
    sources: {
      "sales_opportunity.outcome_changed": source({
        entityId: (p) => str(p, "taskId"),
        locate: (p) => ({
          workspaceId: str(p, "workspaceId"),
          projectId: str(p, "projectId"),
          taskId: str(p, "taskId"),
        }),
        payloadData: (p) => ({
          taskId: value(p, "taskId"),
          projectId: value(p, "projectId"),
          customerId: value(p, "customerId"),
          from: value(p, "from"),
          to: value(p, "to"),
        }),
      }),
    },
  },
  "sales_quote.sent": salesEntry("sales_quote.sent", "sales_quote"),
  "sales_quote.answered": salesEntry("sales_quote.answered", "sales_quote"),
  "sales_quote.expired": salesEntry("sales_quote.expired", "sales_quote"),
  "sales_order.created": salesEntry("sales_order.created", "sales_order"),
  "sales_order.confirmed": salesEntry("sales_order.confirmed", "sales_order"),
  "sales_order.status_changed": salesEntry(
    "sales_order.status_changed",
    "sales_order",
  ),
  "sales_order.late": salesEntry("sales_order.late", "sales_order"),
  "sales_invoice.sent": salesEntry("sales_invoice.sent", "sales_invoice"),
  "sales_invoice.paid": salesEntry("sales_invoice.paid", "sales_invoice"),
  "sales_invoice.voided": salesEntry("sales_invoice.voided", "sales_invoice"),
  // Customer units and returns: the number, the status and the customer.
  "service_unit.created": salesEntry("service_unit.created", "service_unit"),
  "service_unit.changed": salesEntry("service_unit.changed", "service_unit"),
  "service_return.received": salesEntry(
    "service_return.received",
    "service_return",
  ),
  "service_return.status_changed": salesEntry(
    "service_return.status_changed",
    "service_return",
  ),
  "service_job.created": serviceJobEntry("service_job.created"),
  "service_job.status_changed": serviceJobEntry("service_job.status_changed"),
  "service_job.estimate_answered": serviceJobEntry(
    "service_job.estimate_answered",
  ),
  "service_job.signed": serviceJobEntry("service_job.signed"),
  "service_contract.created": salesEntry(
    "service_contract.created",
    "service_contract",
  ),
  "service_contract.changed": salesEntry(
    "service_contract.changed",
    "service_contract",
  ),
  "work_order.created": workOrderEntry("work_order.created"),
  "work_order.released": workOrderEntry("work_order.released"),
  "work_order.status_changed": workOrderEntry(
    "work_order.status_changed",
    orderChange,
  ),
  "work_order.completed": workOrderEntry("work_order.completed"),
  "work_order.closed": workOrderEntry("work_order.closed"),
  "work_order.cancelled": workOrderEntry("work_order.cancelled"),
  "work_order.late": workOrderEntry("work_order.late", orderSchedule),
  "work_order.back_on_time": workOrderEntry(
    "work_order.back_on_time",
    orderSchedule,
  ),
  "work_order.operation_started": workOrderEntry(
    "work_order.operation_started",
    orderOperation,
  ),
  "work_order.operation_paused": workOrderEntry(
    "work_order.operation_paused",
    orderOperation,
  ),
  "work_order.operation_finished": workOrderEntry(
    "work_order.operation_finished",
    orderOperation,
  ),
  "work_order.operation_reported": workOrderEntry(
    "work_order.operation_reported",
    (p) => ({ ...orderOperation(p), report: value(p, "report") }),
  ),
  // Outside processing: the supplier's name and the pieces; never a price.
  "work_order.outside_ordered": workOrderEntry(
    "work_order.outside_ordered",
    (p) => ({ ...orderOperation(p), outside: value(p, "outside") }),
  ),
  "work_order.outside_received": workOrderEntry(
    "work_order.outside_received",
    (p) => ({ ...orderOperation(p), outside: value(p, "outside") }),
  ),
  "work_instruction.published": {
    entity: "work_instruction",
    sources: { "work_instruction.published": instructionSource },
  },
  "work_instruction.run_finished": {
    entity: "work_instruction_run",
    sources: { "work_instruction.run_finished": instructionRunSource },
  },
  // ---- wave2-J: start ----
  // Engineering change requests (Items app).
  "change_request.created": {
    entity: "change_request",
    sources: { "change_request.created": changeRequestSource() },
  },
  "change_request.stage_changed": {
    entity: "change_request",
    sources: {
      "change_request.stage_changed": changeRequestSource({
        changes: (p) => ({
          stage: { old: value(p, "from"), new: value(p, "to") },
        }),
      }),
    },
  },
  "change_request.released": {
    entity: "change_request",
    sources: { "change_request.released": changeRequestSource() },
  },
  "change_request.deleted": {
    entity: "change_request",
    sources: { "change_request.deleted": changeRequestSource() },
  },
  // ---- wave2-J: end ----
  // Projects
  "project.created": {
    entity: "project",
    sources: {
      // Which built-in template it started from, if any; the project row
      // does not say.
      "project.created": projectSource({ dataExtras: templateOrigin }),
    },
  },
  "project.updated": {
    entity: "project",
    sources: {
      "project.updated": projectSource({
        changes: (p) => namesOnly(p, "changed"),
      }),
      "project.features_updated": projectSource({
        changes: () => ({ features: null }),
      }),
      "project.automations_updated": projectSource({
        changes: () => ({ automations: null }),
      }),
    },
  },
  "project.archived": {
    entity: "project",
    sources: { "project.archived": projectSource() },
  },
  "project.unarchived": {
    entity: "project",
    sources: { "project.unarchived": projectSource() },
  },
  // The project's public board (B12). Never the link token or settings
  // values: the data is the project snapshot.
  "project.published": {
    entity: "project",
    sources: { "publication.published": projectSource() },
  },
  "project.unpublished": {
    entity: "project",
    sources: { "publication.unpublished": projectSource() },
  },
  "project.publication_updated": {
    entity: "project",
    sources: {
      "publication.updated": projectSource({
        changes: (p) => namesOnly(p, "changes"),
      }),
    },
  },
  "project.public_link_rotated": {
    entity: "project",
    sources: { "publication.link_rotated": projectSource() },
  },
  "project.deleted": {
    entity: "project",
    sources: {
      "project.deleted": projectSource({
        locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
        payloadData: (p) => ({
          id: value(p, "projectId"),
          name: value(p, "name"),
          slug: value(p, "slug"),
        }),
        projectFromPayload: (p) => {
          const id = str(p, "projectId");
          return id
            ? { id, name: String(p.name ?? ""), slug: String(p.slug ?? "") }
            : null;
        },
      }),
    },
  },
  // Trash (C7): project.deleted means "moved to the trash"; a restore brings
  // the project back, a purge deletes it for good.
  "project.restored": {
    entity: "project",
    sources: { "project.restored": projectSource() },
  },
  "project.purged": {
    entity: "project",
    sources: {
      "project.purged": projectSource({
        locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
        payloadData: (p) => ({
          id: value(p, "projectId"),
          name: value(p, "name"),
          slug: value(p, "slug"),
        }),
        projectFromPayload: (p) => {
          const id = str(p, "projectId");
          return id
            ? { id, name: String(p.name ?? ""), slug: String(p.slug ?? "") }
            : null;
        },
      }),
    },
  },

  // Statuses
  "column.created": {
    entity: "column",
    sources: { "column.created": columnSource() },
  },
  "column.updated": {
    entity: "column",
    sources: {
      "column.updated": columnSource({
        changes: (p) => namesOnly(p, "changed"),
      }),
    },
  },
  "column.deleted": {
    entity: "column",
    sources: {
      "column.deleted": columnSource({
        payloadData: (p) => ({
          id: value(p, "columnId"),
          projectId: value(p, "projectId"),
        }),
      }),
    },
  },

  // Tasks
  "task.created": {
    entity: "task",
    sources: {
      // The payload's userId is the first assignee; the creator is
      // currentUserId (absent for imports and synced issues).
      "task.created": taskSource({ actor: (p) => str(p, "currentUserId") }),
    },
  },
  "task.updated": {
    entity: "task",
    sources: { "task.updated": taskSource() },
  },
  "task.deleted": {
    entity: "task",
    sources: {
      "task.deleted": taskSource({
        payloadData: (p) => ({
          id: value(p, "taskId"),
          projectId: value(p, "projectId"),
          title: value(p, "title"),
        }),
      }),
    },
  },
  // Trash (C7): task.deleted means "moved to the trash"; a restore brings
  // the task back, a purge deletes it for good.
  "task.restored": {
    entity: "task",
    sources: { "task.restored": taskSource() },
  },
  "task.purged": {
    entity: "task",
    sources: {
      "task.purged": taskSource({
        payloadData: (p) => ({
          id: value(p, "taskId"),
          projectId: value(p, "projectId"),
          title: value(p, "title"),
        }),
      }),
    },
  },
  "task.moved": {
    entity: "task",
    sources: {
      "task.moved": taskSource({
        locate: (p) => ({
          projectId: str(p, "toProjectId"),
          taskId: str(p, "taskId"),
        }),
        changes: (p) => ({
          project: oldNew(p, "fromProjectId", "toProjectId"),
          status: oldNew(p, "oldStatus", "newStatus"),
        }),
      }),
    },
  },
  "task.status_changed": {
    entity: "task",
    sources: {
      "task.status_changed": taskSource({
        changes: (p) => ({ status: oldNew(p, "oldStatus", "newStatus") }),
      }),
    },
  },
  "task.priority_changed": {
    entity: "task",
    sources: {
      "task.priority_changed": taskSource({
        changes: (p) => ({
          priority: oldNew(p, "oldPriority", "newPriority"),
        }),
      }),
    },
  },
  "task.title_changed": {
    entity: "task",
    sources: {
      "task.title_changed": taskSource({
        changes: (p) => ({ title: oldNew(p, "oldTitle", "newTitle") }),
      }),
    },
  },
  "task.description_changed": {
    entity: "task",
    sources: {
      "task.description_changed": taskSource({
        changes: (p) => ({
          description: oldNew(p, "oldDescription", "newDescription"),
        }),
      }),
    },
  },
  "task.due_date_changed": {
    entity: "task",
    sources: {
      "task.due_date_changed": taskSource({
        changes: (p) => ({ dueDate: oldNew(p, "oldDueDate", "newDueDate") }),
      }),
    },
  },
  "task.start_date_changed": {
    entity: "task",
    sources: {
      "task.start_date_changed": taskSource({
        changes: (p) => ({
          startDate: oldNew(p, "oldStartDate", "newStartDate"),
        }),
      }),
    },
  },
  "task.parent_changed": {
    entity: "task",
    sources: {
      "task.parent_changed": taskSource({
        changes: (p) => ({ parent: oldNew(p, "oldParent", "newParent") }),
      }),
    },
  },
  "task.assignee_changed": {
    entity: "task",
    sources: {
      // One event per added user.
      "task.assignee_changed": taskSource({
        changes: (p) => ({
          assignee: {
            added: {
              id: value(p, "newAssigneeId"),
              name: value(p, "newAssignee"),
            },
          },
        }),
      }),
    },
  },
  "task.unassigned": {
    entity: "task",
    sources: {
      // One event per removed user.
      "task.unassigned": taskSource({
        changes: (p) => ({
          assignee: {
            removed: {
              id: value(p, "oldAssigneeId"),
              name: value(p, "oldAssignee"),
            },
          },
        }),
      }),
    },
  },
  "task.label_added": {
    entity: "task",
    sources: {
      "task.label_assigned": taskSource({ changes: labelChange }),
      "task.label_created": taskSource({ changes: labelChange }),
    },
  },
  "task.label_removed": {
    entity: "task",
    sources: {
      "task.label_unassigned": taskSource({ changes: labelChange }),
      "task.label_deleted": taskSource({ changes: labelChange }),
    },
  },
  "task.estimate_changed": {
    entity: "task",
    sources: {
      "task.estimate_changed": taskSource({
        changes: (p) => ({
          estimate: { old: pointOf(p, "old"), new: pointOf(p, "new") },
        }),
      }),
    },
  },
  "task.cycle_changed": {
    entity: "task",
    sources: {
      "task.cycle_changed": taskSource({
        changes: (p) => ({
          cycle: { old: cycleOf(p, "old"), new: cycleOf(p, "new") },
        }),
      }),
    },
  },
  "task.archived": {
    entity: "task",
    sources: { "task.archived": taskSource() },
  },
  "task.unarchived": {
    entity: "task",
    sources: { "task.unarchived": taskSource() },
  },
  "task.copied": {
    entity: "task",
    sources: {
      "task.copied": taskSource({
        changes: (p) => ({
          source: {
            taskId: value(p, "sourceTaskId"),
            key: value(p, "sourceTaskKey"),
            title: value(p, "sourceTaskTitle"),
          },
        }),
      }),
    },
  },
  "task.relation_created": {
    entity: "task",
    sources: {
      "task-relation.created": taskSource({ changes: relationChange }),
    },
  },
  "task.relation_deleted": {
    entity: "task",
    sources: {
      // A deleted task takes its relations along; task.deleted covers it.
      "task-relation.deleted": taskSource({
        changes: relationChange,
        skip: (p) => p.origin === "task_deleted",
      }),
    },
  },
  "task.link_created": {
    entity: "task",
    sources: { "task.link_created": taskSource({ changes: linkChange }) },
  },
  "task.link_updated": {
    entity: "task",
    sources: { "task.link_updated": taskSource({ changes: linkChange }) },
  },
  "task.link_deleted": {
    entity: "task",
    sources: { "task.link_deleted": taskSource({ changes: linkChange }) },
  },
  "task.attachment_added": {
    entity: "task",
    sources: {
      "task.attachment_added": taskSource({ changes: attachmentChange }),
    },
  },
  "task.attachment_removed": {
    entity: "task",
    sources: {
      "task.attachment_removed": taskSource({ changes: attachmentChange }),
    },
  },
  "task.vote_changed": {
    entity: "task",
    sources: {
      // The voter is the actor (a member or a public-board participant).
      "task.vote_changed": taskSource({
        changes: (p) => ({
          vote: {
            value: value(p, "value"),
            up: value(p, "up"),
            down: value(p, "down"),
          },
        }),
      }),
    },
  },
  // Approval records and reopening locked tasks (task-approval/). The
  // approver ids are member ids, as assignees are.
  "task.approval_requested": {
    entity: "task",
    sources: {
      "task.approval_requested": taskSource({
        changes: (p) => ({
          approval: {
            requestId: value(p, "requestId"),
            approverIds: list(p, "approverIds"),
            requiredCount: value(p, "requiredCount"),
            ordered: value(p, "ordered"),
            reason: value(p, "reason"),
          },
        }),
      }),
    },
  },
  "task.approval_decided": {
    entity: "task",
    sources: {
      "task.approval_decided": taskSource({
        changes: (p) => ({
          approval: {
            requestId: value(p, "requestId"),
            decision: value(p, "decision"),
            comment: value(p, "comment"),
            status: value(p, "status"),
          },
        }),
      }),
    },
  },
  "task.approval_resolved": {
    entity: "task",
    sources: {
      "task.approval_resolved": taskSource({
        changes: (p) => ({
          approval: {
            requestId: value(p, "requestId"),
            outcome: value(p, "outcome"),
          },
        }),
      }),
    },
  },
  "task.approval_cancelled": {
    entity: "task",
    sources: {
      "task.approval_cancelled": taskSource({
        changes: (p) => ({ approval: { requestId: value(p, "requestId") } }),
      }),
    },
  },
  "task.reopened": {
    entity: "task",
    sources: {
      "task.reopened": taskSource({
        changes: (p) => ({
          reopen: {
            reason: value(p, "reason"),
            from: value(p, "fromColumnName"),
            to: value(p, "toColumnName"),
          },
        }),
      }),
    },
  },
  "task.automation_applied": {
    entity: "project",
    sources: {
      "task.automation_applied": projectSource({
        actor: noActor,
        payloadData: (p) => ({
          projectId: value(p, "projectId"),
          rule: value(p, "rule"),
          taskIds: list(p, "taskIds"),
          count: value(p, "count"),
        }),
      }),
    },
  },

  // Comments (activity rows of type comment). Data carries `visibility`
  // (internal or public, B12 K10) and `origin` (app or public_board) so
  // consumers can tell internal discussion from public-board feedback.
  // Moderation's per-task refresh hints name no comment and are skipped.
  "comment.created": {
    entity: "comment",
    sources: { "comment.created": commentSource() },
  },
  "comment.updated": {
    entity: "comment",
    sources: {
      "comment.updated": commentSource({
        changes: (p) => namesOnly(p, "changes"),
      }),
    },
  },
  "comment.deleted": {
    entity: "comment",
    sources: {
      "comment.deleted": commentSource({
        payloadData: (p) => ({
          id: value(p, "id"),
          taskId: value(p, "taskId"),
          visibility: value(p, "visibility"),
          origin: value(p, "origin"),
        }),
      }),
    },
  },

  // Reactions (data is built from the payload and the actor)
  "reaction.added": {
    entity: "reaction",
    sources: {
      "reaction.added": source({
        entityId: (p) => str(p, "commentId") ?? str(p, "taskId"),
        locate: onTask,
        privacy: ["triage"],
      }),
    },
  },
  "reaction.removed": {
    entity: "reaction",
    sources: {
      "reaction.removed": source({
        entityId: (p) => str(p, "commentId") ?? str(p, "taskId"),
        locate: onTask,
        privacy: ["triage"],
      }),
    },
  },

  // Time tracking
  "time_entry.created": {
    entity: "time_entry",
    sources: {
      "time-entry.created": source({
        entityId: (p) => str(p, "timeEntryId"),
        locate: (p) => ({ taskId: str(p, "taskId") }),
        privacy: ["triage", "time_tracking"],
      }),
    },
  },

  // Cycles
  "cycle.created": {
    entity: "cycle",
    sources: { "cycle.created": cycleSource() },
  },
  "cycle.updated": {
    entity: "cycle",
    sources: {
      "cycle.updated": cycleSource({ changes: (p) => namesOnly(p, "changes") }),
    },
  },
  "cycle.archived": {
    entity: "cycle",
    sources: { "cycle.archived": cycleSource() },
  },
  "cycle.unarchived": {
    entity: "cycle",
    sources: { "cycle.unarchived": cycleSource() },
  },
  "cycle.deleted": {
    entity: "cycle",
    sources: {
      "cycle.deleted": cycleSource({
        payloadData: (p) => ({
          id: value(p, "cycleId"),
          projectId: value(p, "projectId"),
          name: value(p, "name"),
        }),
      }),
    },
  },
  "cycle.tasks_changed": {
    entity: "cycle",
    sources: {
      // Data: { cycleIds, taskIds, cycles } (snapshots loaded at enqueue).
      "cycle.tasks_changed": source({
        entityId: (p) => list(p, "cycleIds")[0] ?? null,
      }),
    },
  },

  // Modules
  "module.created": {
    entity: "module",
    sources: { "module.created": moduleSource() },
  },
  "module.updated": {
    entity: "module",
    sources: {
      "module.updated": moduleSource({
        changes: (p) => namesOnly(p, "changes"),
      }),
    },
  },
  "module.archived": {
    entity: "module",
    sources: { "module.archived": moduleSource() },
  },
  "module.unarchived": {
    entity: "module",
    sources: { "module.unarchived": moduleSource() },
  },
  "module.deleted": {
    entity: "module",
    sources: {
      "module.deleted": moduleSource({
        payloadData: (p) => ({
          id: value(p, "moduleId"),
          projectId: value(p, "projectId"),
          name: value(p, "name"),
        }),
      }),
    },
  },
  "module.tasks_changed": {
    entity: "module",
    sources: {
      "module.tasks_changed": moduleSource({
        changes: (p) => ({
          tasks: { added: list(p, "added"), removed: list(p, "removed") },
        }),
      }),
    },
  },
  "module.links_changed": {
    entity: "module",
    sources: {
      "module.links_changed": moduleSource({
        changes: (p) => ({
          link: { action: value(p, "action"), linkId: value(p, "linkId") },
        }),
      }),
    },
  },

  // Pages (public pages only)
  "page.created": {
    entity: "page",
    sources: { "page.created": pageSource() },
  },
  "page.updated": {
    entity: "page",
    sources: {
      "page.updated": pageSource({ changes: (p) => namesOnly(p, "changed") }),
    },
  },
  "page.content_updated": {
    entity: "page",
    sources: {
      "page.content_updated": pageSource({
        changes: () => ({ content: null }),
        coalesceKey: (p) => {
          const pageId = str(p, "pageId");
          return pageId ? `page:${pageId}` : null;
        },
      }),
    },
  },
  "page.locked": {
    entity: "page",
    sources: { "page.locked": pageSource() },
  },
  "page.unlocked": {
    entity: "page",
    sources: { "page.unlocked": pageSource() },
  },
  "page.access_changed": {
    entity: "page",
    sources: {
      "page.access_changed": pageSource({
        // Access is either public or private, so the old value is the other.
        changes: (p) => ({
          access: {
            old: p.access === "private" ? "public" : "private",
            new: value(p, "access"),
          },
        }),
      }),
    },
  },
  "page.archived": {
    entity: "page",
    sources: { "page.archived": pageSource() },
  },
  "page.unarchived": {
    entity: "page",
    sources: { "page.unarchived": pageSource() },
  },
  "page.moved": {
    entity: "page",
    sources: {
      "page.moved": pageSource({
        locate: (p) => ({
          projectId: str(p, "toProjectId") ?? str(p, "projectId"),
          workspaceId: str(p, "workspaceId"),
        }),
        changes: (p) => ({
          project: oldNew(p, "fromProjectId", "toProjectId"),
        }),
      }),
    },
  },
  "page.version_restored": {
    entity: "page",
    sources: {
      "page.version_restored": pageSource({
        changes: () => ({ content: null }),
      }),
    },
  },
  "page.deleted": {
    entity: "page",
    sources: {
      "page.deleted": pageSource({
        payloadData: (p) => ({
          id: value(p, "pageId"),
          projectId: value(p, "projectId"),
          title: value(p, "title"),
        }),
      }),
    },
  },
  "page.restored": {
    entity: "page",
    sources: { "page.restored": pageSource() },
  },
  "page.purged": {
    entity: "page",
    sources: {
      "page.purged": pageSource({
        payloadData: (p) => ({
          id: value(p, "pageId"),
          projectId: value(p, "projectId"),
          title: value(p, "title"),
        }),
      }),
    },
  },

  // Views (shared views only)
  "view.created": {
    entity: "view",
    sources: { "view.created": viewSource() },
  },
  "view.updated": {
    entity: "view",
    sources: {
      "view.updated": viewSource({ changes: (p) => namesOnly(p, "changes") }),
    },
  },
  "view.deleted": {
    entity: "view",
    sources: {
      "view.deleted": viewSource({
        payloadData: (p) => ({
          id: value(p, "viewId"),
          projectId: value(p, "projectId"),
        }),
      }),
    },
  },

  // Intake
  "intake.item_created": {
    entity: "intake_item",
    sources: { "intake.item_created": intakeSource() },
  },
  "intake.item_updated": {
    entity: "intake_item",
    sources: {
      "intake.item_updated": intakeSource({
        changes: (p) => ({
          action: value(p, "action"),
          status: oldNew(p, "previousStatus", "status"),
        }),
      }),
    },
  },
  "intake.item_deleted": {
    entity: "intake_item",
    sources: {
      "intake.item_deleted": intakeSource({
        payloadData: (p) => ({
          id: value(p, "intakeItemId"),
          projectId: value(p, "projectId"),
          taskId: value(p, "taskId"),
        }),
      }),
    },
  },

  // Estimates
  "estimate.created": {
    entity: "estimate",
    sources: { "estimate.created": estimateSource() },
  },
  "estimate.updated": {
    entity: "estimate",
    sources: { "estimate.updated": estimateSource() },
  },
  "estimate.deleted": {
    entity: "estimate",
    sources: {
      "estimate.deleted": estimateSource({
        payloadData: (p) => ({
          id: value(p, "estimateId"),
          projectId: value(p, "projectId"),
        }),
      }),
    },
  },
  "estimate.activated": {
    entity: "estimate",
    sources: { "estimate.activated": estimateSource() },
  },
  "estimate.tasks_remapped": {
    entity: "estimate",
    sources: {
      "estimate.tasks_remapped": estimateSource({
        changes: (p) => ({ changedTaskCount: value(p, "changedTaskCount") }),
      }),
    },
  },

  // Inspections. Data comes from the event: the run's outcome and figures,
  // never answers, notes, photos or amendment reasons.
  "inspection.completed": {
    entity: "inspection_run",
    sources: { "inspection.completed": inspectionSource() },
  },
  "inspection.amended": {
    entity: "inspection_run",
    sources: {
      "inspection.amended": inspectionSource({
        payloadData: (p) => ({
          ...inspectionData(p),
          itemId: value(p, "itemId"),
          itemLabel: value(p, "itemLabel"),
        }),
      }),
    },
  },
  "inspection.failed": {
    entity: "inspection_run",
    sources: {
      "inspection.failed": inspectionSource({
        payloadData: (p) => ({
          ...inspectionData(p),
          checklistId: value(p, "checklistId"),
          criticalFailed: value(p, "criticalFailed"),
          amended: p.amended === true,
        }),
      }),
    },
  },

  // Quality: NCRs and gauges. Data comes from the event: ids, numbers and
  // decided values; changed fields are listed by name only.
  "quality.issue_created": {
    entity: "quality_issue",
    sources: {
      "quality.issue_created": issueSource({
        payloadData: (p) => ({
          ...issueData(p),
          severity: value(p, "severity"),
          source: value(p, "source"),
          inspectionRunId: value(p, "inspectionRunId"),
        }),
      }),
    },
  },
  "quality.issue_updated": {
    entity: "quality_issue",
    sources: {
      "quality.issue_updated": issueSource({
        changes: (p) => namesOnly(p, "changed"),
      }),
    },
  },
  "quality.issue_closed": {
    entity: "quality_issue",
    sources: { "quality.issue_closed": issueSource() },
  },
  "quality.issue_reopened": {
    entity: "quality_issue",
    sources: { "quality.issue_reopened": issueSource() },
  },
  "quality.issue_deleted": {
    entity: "quality_issue",
    sources: { "quality.issue_deleted": issueSource() },
  },
  "quality.disposition_set": {
    entity: "quality_issue",
    sources: {
      "quality.disposition_set": issueSource({
        payloadData: (p) => ({ ...issueData(p), lineId: value(p, "lineId") }),
        changes: (p) => ({
          disposition: oldNew(p, "previousDisposition", "disposition"),
        }),
      }),
    },
  },
  "quality.calibration_recorded": {
    entity: "gauge",
    sources: { "quality.calibration_recorded": gaugeSource() },
  },
  "quality.inspection_lot_opened": {
    entity: "inspection_lot",
    sources: { "quality.inspection_lot_opened": inspectionLotSource() },
  },
  "quality.inspection_lot_decided": {
    entity: "inspection_lot",
    sources: { "quality.inspection_lot_decided": inspectionLotSource() },
  },
  "quality.inspection_lot_reviewed": {
    entity: "inspection_lot",
    sources: { "quality.inspection_lot_reviewed": inspectionLotSource() },
  },
  "quality.inspection_lot_cancelled": {
    entity: "inspection_lot",
    sources: { "quality.inspection_lot_cancelled": inspectionLotSource() },
  },
  // Supplier corrective action requests.
  "quality.scar_created": {
    entity: "supplier_car",
    sources: { "quality.scar_created": scarSource() },
  },
  "quality.scar_sent": {
    entity: "supplier_car",
    sources: { "quality.scar_sent": scarSource() },
  },
  "quality.scar_responded": {
    entity: "supplier_car",
    sources: { "quality.scar_responded": scarSource() },
  },
  "quality.scar_accepted": {
    entity: "supplier_car",
    sources: { "quality.scar_accepted": scarSource() },
  },
  "quality.scar_rejected": {
    entity: "supplier_car",
    sources: { "quality.scar_rejected": scarSource() },
  },
  "quality.scar_closed": {
    entity: "supplier_car",
    sources: { "quality.scar_closed": scarSource() },
  },
  "quality.scar_deleted": {
    entity: "supplier_car",
    sources: { "quality.scar_deleted": scarSource() },
  },
  "quality.gauge_failed": {
    entity: "gauge",
    sources: { "quality.gauge_failed": gaugeSource() },
  },
  "quality.gauge_due": {
    entity: "gauge",
    sources: {
      "quality.gauge_due": gaugeSource({
        actor: noActor,
        payloadData: (p) => ({
          id: value(p, "registerItemId"),
          number: value(p, "gaugeNumber"),
          dueAt: value(p, "dueAt"),
          overdue: p.overdue === true,
          taskId: value(p, "taskId"),
        }),
      }),
    },
  },
  // Controlled documents, risks and FMEAs.
  "quality.document_created": {
    entity: "controlled_document",
    sources: { "quality.document_created": controlledDocumentSource() },
  },
  "quality.document_updated": {
    entity: "controlled_document",
    sources: { "quality.document_updated": controlledDocumentSource() },
  },
  "quality.document_deleted": {
    entity: "controlled_document",
    sources: { "quality.document_deleted": controlledDocumentSource() },
  },
  "quality.document_revision_submitted": {
    entity: "controlled_document",
    sources: {
      "quality.document_revision_submitted": controlledDocumentSource(),
    },
  },
  "quality.document_revision_sent_back": {
    entity: "controlled_document",
    sources: {
      "quality.document_revision_sent_back": controlledDocumentSource(),
    },
  },
  "quality.document_revision_approved": {
    entity: "controlled_document",
    sources: {
      "quality.document_revision_approved": controlledDocumentSource(),
    },
  },
  "quality.document_revision_effective": {
    entity: "controlled_document",
    sources: {
      "quality.document_revision_effective": controlledDocumentSource(),
    },
  },
  "quality.document_retired": {
    entity: "controlled_document",
    sources: { "quality.document_retired": controlledDocumentSource() },
  },
  "quality.risk_created": {
    entity: "risk",
    sources: { "quality.risk_created": riskSource() },
  },
  "quality.risk_updated": {
    entity: "risk",
    sources: { "quality.risk_updated": riskSource() },
  },
  "quality.risk_deleted": {
    entity: "risk",
    sources: { "quality.risk_deleted": riskSource() },
  },
  "quality.risk_review_due": {
    entity: "risk",
    sources: { "quality.risk_review_due": riskSource({ actor: noActor }) },
  },
  "quality.fmea_created": {
    entity: "fmea",
    sources: { "quality.fmea_created": fmeaSource() },
  },
  "quality.fmea_updated": {
    entity: "fmea",
    sources: { "quality.fmea_updated": fmeaSource() },
  },
  "quality.fmea_deleted": {
    entity: "fmea",
    sources: { "quality.fmea_deleted": fmeaSource() },
  },

  // Lots and recalls.
  "lot.created": { entity: "lot", sources: { "lot.created": lotSource() } },
  "lot.status_changed": {
    entity: "lot",
    sources: {
      "lot.status_changed": lotSource({
        changes: (p) => ({ status: oldNew(p, "previousStatus", "status") }),
      }),
    },
  },
  "lot.expiring": {
    entity: "lot",
    sources: {
      "lot.expiring": lotSource({
        actor: noActor,
        payloadData: (p) => ({
          id: value(p, "lotId"),
          number: value(p, "number"),
          itemId: value(p, "itemId"),
          expiresOn: value(p, "expiresOn"),
        }),
      }),
    },
  },
  // Ids and states; a signal's note stays inside.
  "machine.state_changed": {
    entity: "machine",
    sources: {
      "machine.state_changed": source({
        entityId: (p) => str(p, "workCenterId"),
        locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
        actor: noActor,
        changes: (p) => ({ state: oldNew(p, "previousState", "state") }),
        payloadData: (p) => ({
          id: value(p, "workCenterId"),
          state: value(p, "state"),
          since: value(p, "since"),
        }),
      }),
    },
  },
  "attendance.clocked_in": attendanceEntry("attendance.clocked_in"),
  "attendance.clocked_out": attendanceEntry("attendance.clocked_out"),
  "attendance.corrected": attendanceEntry("attendance.corrected"),
  "time_week.submitted": timeWeekEntry("time_week.submitted"),
  "time_week.withdrawn": timeWeekEntry("time_week.withdrawn"),
  "time_week.approved": timeWeekEntry("time_week.approved"),
  "time_week.returned": timeWeekEntry("time_week.returned"),
  "time_week.reopened": timeWeekEntry("time_week.reopened"),
  "time_week.corrected": timeWeekEntry("time_week.corrected"),
  // Only that it changed: no field of a person leaves by webhook.
  "person.updated": {
    entity: "person",
    sources: {
      "person.updated": source({
        entityId: (p) => str(p, "personId"),
        locate: (p) => ({ workspaceId: str(p, "workspaceId") }),
        payloadData: (p) => ({ userId: value(p, "personId") }),
      }),
    },
  },
  "member_absence.created": absenceEntry("member_absence.created"),
  "member_absence.updated": absenceEntry("member_absence.updated"),
  "member_absence.deleted": absenceEntry("member_absence.deleted"),
  "member_skill.granted": heldSkillEntry("member_skill.granted"),
  "member_skill.updated": heldSkillEntry("member_skill.updated"),
  "member_skill.removed": heldSkillEntry("member_skill.removed"),
  "member_skill.expiring": heldSkillEntry("member_skill.expiring", false),
  "lot.recall_opened": {
    entity: "lot_recall",
    sources: { "lot.recall_opened": recallSource() },
  },
  "lot.recall_closed": {
    entity: "lot_recall",
    sources: { "lot.recall_closed": recallSource() },
  },
  ...MANUFACTURING_RECORD_ENTRIES,
  ...SUPPLIER_BILL_ENTRIES,
  ...LOGISTICS_ENTRIES,
};

/**
 * Internal events that never leave Margaya, with the reason. Listed so the
 * completeness test can tell a deliberate exclusion from a forgotten event.
 */
export const WEBHOOK_EXCLUDED_EVENTS: Readonly<Record<string, string>> = {
  "task-relation.refresh": "UI refresh hint, not a change",
  "quality.document_revision_changed":
    "draft edits of a document revision; its submit, approval and effective events are delivered",
  "quality.document_acknowledged":
    "one person's read receipt for a controlled document",
  "project.approval_settings_changed":
    "project approval and locking settings; recorded in the audit log",
  "ai.settings_updated": "workspace AI settings; recorded in the audit log",
  "ai.approval_requested":
    "internal agent approval, delivered to the inbox of the person asked",
  "ai.run_updated":
    "agent run progress; the resulting task changes have their own events",
  "agent.changed": "agent configuration; recorded in the audit log",
  "workspace.members_changed":
    "UI refresh hint; membership changes are in the audit log",
  "task.coding_handoff_updated":
    "UI refresh hint; the linked pull request and task changes carry the facts",
  "page.canvas_linked":
    "a page got its canvas board; the board's own whiteboard events carry the facts",
  "page_tag.changed":
    "page tags are workspace settings; tag assignment arrives as page.updated",
  "page_collection.changed": "collections are personal saved lists",
  "task.external_link_changed":
    "UI refresh hint for a task's issue, branch and pull request resources",
  "project.access_changed":
    "access control for restricted projects; recorded in the audit log",
  "task.recurrence_changed":
    "repeat settings; each new instance arrives as task.created",
  "project.task_templates_updated":
    "project settings; templates hold no task data until applied",
  "column.reordered": "ordering only",
  "module.reordered": "ordering only",
  "page.reordered": "ordering only",
  "page.comment_created": "page comments stay inside the workspace",
  "page.comment_updated": "page comments stay inside the workspace",
  "page.comment_deleted": "page comments stay inside the workspace",
  "page.comment_thread_resolved":
    "page comment threads stay inside the workspace",
  "page.comment_thread_reopened":
    "page comment threads stay inside the workspace",
  "page.comment_thread_deleted":
    "page comment threads stay inside the workspace",
  "page.comment_reaction_changed":
    "page comment threads stay inside the workspace",
  "whiteboard.comment_created":
    "whiteboard comment threads stay inside the workspace",
  "whiteboard.comment_updated":
    "whiteboard comment threads stay inside the workspace",
  "whiteboard.comment_deleted":
    "whiteboard comment threads stay inside the workspace",
  "whiteboard.comment_thread_resolved":
    "whiteboard comment threads stay inside the workspace",
  "whiteboard.comment_thread_reopened":
    "whiteboard comment threads stay inside the workspace",
  "whiteboard.comment_thread_deleted":
    "whiteboard comment threads stay inside the workspace",
  "whiteboard.comment_reaction_changed":
    "whiteboard comment threads stay inside the workspace",
  "project_update.created":
    "project status updates reach followers in the inbox; not yet a public event",
  "project_update.updated":
    "project status updates reach followers in the inbox; not yet a public event",
  "project_update.deleted":
    "project status updates reach followers in the inbox; not yet a public event",
  "project_update.comment_created":
    "comments on project updates stay inside the workspace",
  "project_update.comment_deleted":
    "comments on project updates stay inside the workspace",
  "project_update.reaction_changed":
    "reactions on project updates stay inside the workspace",
  "custom_field.created": "custom fields stay inside the workspace",
  "custom_field.updated": "custom fields stay inside the workspace",
  "custom_field.deleted": "custom fields stay inside the workspace",
  "custom_field.values_changed": "custom fields stay inside the workspace",
  "custom_field.task_values_changed":
    "custom fields stay inside the workspace; feeds automation rules",
  "custom_field.reordered": "ordering only",
  "whiteboard.created":
    "whiteboards stay inside the workspace; not yet a public event",
  "whiteboard.updated":
    "whiteboards stay inside the workspace; not yet a public event",
  "whiteboard.content_saved":
    "whiteboard content saves; drawing changes are not webhook events",
  "whiteboard.deleted":
    "whiteboards stay inside the workspace; not yet a public event",
  "whiteboard.restored":
    "whiteboards stay inside the workspace; not yet a public event",
  "whiteboard.purged":
    "whiteboards stay inside the workspace; not yet a public event",
  "whiteboard.versions_changed":
    "UI refresh hint for a board's version history",
  "whiteboard.version_restored":
    "whiteboard content changes are not webhook events",
  "project.reordered": "ordering only",
  "label.changed": "UI refresh hint; label edits stay inside the workspace",
  "user.profile_changed": "personal data",
  "workspace.updated": "workspace configuration",
  "entity_reference.removed": "UI refresh hint for favorites and recent visits",
  "task.custom_field_changed": "custom fields stay inside the workspace",
  "asset.changed":
    "the asset and location register stays inside the workspace; not yet a public event",
  "task.assets_changed":
    "asset links stay inside the workspace; not yet a public event",
  "inspection.changed": "UI refresh hint for inspection runs",
  "inspection.checklists_changed":
    "UI refresh hint for a project's inspection checklists",
  "inspection.follow_up_created":
    "the follow-up task has its own task.created event",
  "project.wallboards_updated": "wallboard settings; recorded in the audit log",
  "favorite.changed": "personal data",
  "sticky.changed": "personal data",
  "quick_link.changed": "personal data",
  "home_preferences.changed": "personal data",
  "task_draft.changed": "private drafts",
  "notification.created": "personal inbox state",
  "notification.updated": "personal inbox state",
  "notification.deliveries_released": "personal inbox state",
  "user.preferences_changed": "personal data",
  "task.subscription_changed": "personal inbox state",
  "mcp.authorization_code_issued": "internal",
  "workspace.created": "before any webhook can exist",
  "workspace.settings_updated": "workspace configuration",
  "workspace.public_pages_changed": "workspace configuration",
  "workspace.deletion_scheduled":
    "webhooks are paused while a deletion is pending",
  "workspace.deletion_cancelled":
    "webhooks are paused while a deletion is pending",
  "page.published": "public links are not shared with webhooks",
  "page.unpublished": "public links are not shared with webhooks",
  "page_template.changed": "template library configuration",
  "export.status_changed": "internal export progress (B13b)",
  "integration.created": "integration configuration",
  "integration.updated": "integration configuration",
  "integration.deleted": "integration configuration",
  "publication.participant_blocked": "concerns people outside the workspace",
  "publication.participant_unblocked": "concerns people outside the workspace",
  "instance.settings_updated": "instance-level, not a workspace event",
  "instance.admin_added": "instance-level, not a workspace event",
  "instance.admin_removed": "instance-level, not a workspace event",
  "quality.issue_types_changed": "Quality app configuration",
  "quality.gauge_types_changed": "Quality app configuration",
  "quality.issue_templates_changed": "Quality app configuration",
  "quality.settings_changed":
    "Quality app configuration; recorded in the audit log",
  "quality.gauge_changed": "UI refresh hint for the gauge list",
  "quality.inspection_plan_changed":
    "Quality app configuration; activations and archives are in the audit log",
  "quality.inspection_lot_changed": "UI refresh hint for an inspection lot",
  "quality.drawing_changed":
    "UI refresh hint for a drawing; the inspection plan carries the outcome",
  "quality.scar_updated":
    "edits to a SCAR's request text; sends and decisions have their own events",
  "quality.scar_links_changed": "UI refresh hint for a SCAR's supplier links",
  "quality.issue_supplier_set":
    "an NCR's supplier; arrives as quality.issue_updated",
  "quality.measurement_recorded":
    "readings stay in the lot; its decision carries the outcome",
  // ---- wave2-J: start ----
  "change_request.updated":
    "change request category or reason edits; the record history keeps them",
  "change_request.items_changed":
    "affected items of a change request; its release carries the outcome",
  "change_request.categories_changed": "Items app configuration",
  // ---- wave2-J: end ----
  // Items events are public (item.*); imports, task links and settings stay
  // inside.
  "item.imported": "Items app CSV import; not public yet",
  "item.task_items_changed": "item links on tasks; not public yet",
  "item.categories_changed": "Items app configuration",
  "item.settings_changed": "Items app configuration",
  "inventory.settings_changed": "Inventory app configuration",
  // Publishing is the event receivers act on; the rest is in the audit log.
  "work_instruction.created": "drafts; recorded in the audit log",
  "work_instruction.archived": "recorded in the audit log",
  "work_instruction.restored": "recorded in the audit log",
  "work_instruction.deleted":
    "only drafts can be deleted; recorded in the audit log",
  // Approval policies are workspace configuration.
  "approval_policy.created":
    "approval policy configuration; recorded in the audit log",
  "approval_policy.updated":
    "approval policy configuration; recorded in the audit log",
  "approval_policy.deleted":
    "approval policy configuration; recorded in the audit log",
  "notify_group.updated":
    "which groups hear of module events; workspace configuration",
  "inventory.below_minimum":
    "drives workspace rules; the stock lists and reorder tasks show it",
  "sales_invoice.overdue":
    "drives workspace rules; the invoice's people get a notice",
  // A machine's setup and the Maintenance app's configuration stay inside;
  // its orders and work centers going down or up are public.
  "machine.source_created": "a machine's setup; recorded in the audit log",
  "machine.source_updated": "a machine's setup; recorded in the audit log",
  "machine.source_key_replaced": "a machine's setup; recorded in the audit log",
  "machine.source_deleted": "a machine's setup; recorded in the audit log",
  "machine.time_decided":
    "a decision about running time; recorded in the audit log",
  "maintenance.work_center_created": "Maintenance app; not public yet",
  "maintenance.work_center_updated": "Maintenance app; not public yet",
  "maintenance.work_center_deleted": "Maintenance app; not public yet",
  "maintenance.work_centers_imported": "Maintenance app; not public yet",
  "maintenance.process_changed": "Maintenance app; not public yet",
  "maintenance.failure_modes_changed": "Maintenance app; not public yet",
  "maintenance.settings_updated": "Maintenance app; not public yet",
  "maintenance.plan_changed": "Maintenance app; not public yet",
  // What leaves stock is inventory.document_posted.
  "supplier_return.updated":
    "edits of a draft supplier return; shipping it is supplier_return.shipped",
  "handling_unit.contents_changed":
    "packing and unpacking moves no stock; recorded in the unit's history",
  "handling_unit.settings_changed":
    "handling unit numbering setting; recorded in the audit log",
  "maintenance.parts_changed":
    "spare parts on a maintenance plan or order; the stock they move is inventory.document_posted",
  // Platform frame: app switches, sites, units and numbering are workspace
  // settings, recorded in the audit log.
  "workspace.app_enabled": "workspace app switch; recorded in the audit log",
  "workspace.app_disabled": "workspace app switch; recorded in the audit log",
  "workspace.kind_changed": "workspace type switch; recorded in the audit log",
  "workspace.roles_changed": "workspace roles; recorded in the audit log",
  "production.reasons_changed": "Production app configuration",
  "costing.exchange_rates_changed": "Costing configuration; rates are money",
  "signature.signed":
    "electronic signature; shown on the record, its PDF and in the audit log",
  "signature.settings_updated": "signature settings; recorded in the audit log",
  "printing.changed":
    "printers, label designs and PDF layouts; recorded in the audit log",
  "print_job.changed": "print queue state; not a business change",
  "configurator.family_changed":
    "configurator questions and rules; item set-up, not a business change",
  "configurator.configuration_applied":
    "configured quote line or work order; the line and order events carry the change",
  "engineering.materials_changed": "material property lists; item set-up",
  "engineering.item_material_changed":
    "an item's material properties; item set-up",
  "engineering.settings_changed":
    "engineering settings; recorded in the audit log",
  "engineering.ebom_changed":
    "engineering BOM drafting; the make method events carry released BOMs",
  "engineering.mbom_built":
    "a draft make method built from the engineering BOM; drafts stay internal",
  "engineering.mbom_reviewed":
    "review mark on a BOM compare; not a business change",
  "engineering.imported":
    "bulk import counts; recorded in the audit log, the item events carry each item",
  "compliance.substances_changed": "substance lists; item set-up",
  "compliance.declaration_changed":
    "supplier compliance declarations; recorded in the audit log",
  "formula.changed": "batch size and outputs of a formula; item set-up",
  "work_order_output.received":
    "co-product receipt; shown on the work order and its stock document",
  "workspace_group.created":
    "workspace groups configuration; recorded in the audit log",
  "workspace_group.updated":
    "workspace groups configuration; recorded in the audit log",
  "workspace_group.members_changed":
    "workspace groups configuration; recorded in the audit log",
  "workspace_group.deleted":
    "workspace groups configuration; recorded in the audit log",
  "implementation.step_checked": "set-up checklist progress; not work data",
  "implementation.step_planned": "set-up checklist planning; not work data",
  "extension.created":
    "extension configuration (holds a signing secret); recorded in the audit log",
  "extension.updated":
    "extension configuration (holds a signing secret); recorded in the audit log",
  "extension.secret_rotated":
    "extension configuration (holds a signing secret); recorded in the audit log",
  "extension.deleted":
    "extension configuration (holds a signing secret); recorded in the audit log",
  "workspace.security_changed":
    "workspace sign-in security settings; recorded in the audit log",
  "workspace.domain_changed":
    "workspace email domains; recorded in the audit log",
  "oauth_app.changed": "workspace OAuth apps; recorded in the audit log",
  "workspace_automation.rule_changed":
    "workspace automation rule set-up; recorded in the audit log",
  "workspace_automation.run_logged":
    "automation run history; the changes a run makes carry their own events",
  "workspace_automation.rule_turned_off":
    "a failing automation rule turned off; recorded in the audit log",
  "workspace.app_settings_updated":
    "workspace app settings; recorded in the audit log",
  "site.created": "workspace sites; recorded in the audit log",
  "site.updated": "workspace sites; recorded in the audit log",
  "site.archived": "workspace sites; recorded in the audit log",
  "site.unarchived": "workspace sites; recorded in the audit log",
  "site.deleted": "workspace sites; recorded in the audit log",
  "unit.changed": "workspace units of measure; recorded in the audit log",
  "numbering.sequence_updated":
    "record numbering settings; recorded in the audit log",
  "record.list_exported": "export of an app list; recorded in the audit log",
  // wave2-H: record files, fields, tags and comments (ids only).
  "record.file_updated": "record file metadata; not public yet",
  "record.file_model_changed": "web model of a record file; not public yet",
  "task.attachment_model_changed":
    "web model of an attached 3D file; made by the server, nobody changed the task",
  "record.fields_updated":
    "record custom field values; values may hold prices or costs",
  "record.fields_changed": "record custom field settings; not public yet",
  "record.tags_updated": "record tags; not public yet",
  // Costing: costs are private to cost readers, so none of them leave
  // Margaya through webhooks.
  "costing.settings_updated":
    "costing settings; private, recorded in the audit log",
  "costing.rate_changed": "cost rates; private, recorded in the audit log",
  "costing.cost_entry_created": "cost ledger; private",
  "costing.cost_entry_reversed": "cost ledger; private",
  "costing.budget_updated": "project budgets; private",
  // Finance settings and tax codes are workspace configuration.
  "finance.settings_changed":
    "finance settings; configuration, recorded in the audit log",
  "finance.tax_codes_changed": "tax codes; workspace configuration",
  "pricing_rule.created": "pricing rules; prices are money",
  "pricing_rule.updated": "pricing rules; prices are money",
  "pricing_rule.deleted": "pricing rules; prices are money",
  "costing.exported": "cost export; private, recorded in the audit log",
  // Expense claims (costing/expenses.ts publishes them through a variable).
  "costing.expense_submitted": "expense claims; private",
  "costing.expense_withdrawn": "expense claims; private",
  "costing.expense_approved":
    "expense claims; private, recorded in the audit log",
  "costing.expense_rejected":
    "expense claims; private, recorded in the audit log",
  "costing.expense_voided":
    "expense claims; private, recorded in the audit log",
  "project.held": "project hold; not public yet, recorded in the audit log",
  "project.resumed": "project hold; not public yet, recorded in the audit log",
  // A module's sample data (module-help/): admin setup, audited.
  "module.sample_data_loaded": "module sample data; recorded in the audit log",
  "module.sample_data_removed": "module sample data; recorded in the audit log",
  "supplier.imported": "suppliers; not public yet, recorded in the audit log",
  "purchasing.settings_changed":
    "purchasing settings; recorded in the audit log",
  // Supplier portal accounts: sign-in security for outsiders, not records.
  "supplier_portal.invited":
    "supplier portal access; private, recorded in the audit log",
  "supplier_portal.activated":
    "supplier portal access; private, recorded in the audit log",
  "supplier_portal.disabled":
    "supplier portal access; private, recorded in the audit log",
  "supplier_portal.enabled":
    "supplier portal access; private, recorded in the audit log",
  "supplier_portal.signed_out":
    "supplier portal access; private, recorded in the audit log",
  "supplier_portal.signed_in": "a sign-in by an outsider; private",
  "supplier_portal.settings_changed":
    "supplier portal switch; recorded in the audit log",
  "workspace.company_profile_changed":
    "company profile; recorded in the audit log",
  "purchasing.changed": "realtime hint; ids only",
  "lots.changed": "realtime hint; ids only",
  "lot.settings_changed": "Lots app configuration; recorded in the audit log",
  "attendance.exported": "a CSV download; recorded in the audit log",
  "person.imported": "a CSV import; recorded in the audit log",
  "department.changed": "People app configuration; recorded in the audit log",
  "shift.changed": "People app configuration; recorded in the audit log",
  "people.settings_changed":
    "People app configuration; recorded in the audit log",
  "skill.changed": "People app configuration; recorded in the audit log",
  "skill_pass.granted":
    "a supervisor's decision on one operation; recorded in the audit log",
  // The crib's own records; changes are in the audit log and
  // hand-outs in each tool's history.
  "tool.created": "tool crib record; recorded in the audit log",
  "tool.updated": "tool crib record; recorded in the audit log",
  "tool.status_changed": "tool crib record; recorded in the audit log",
  "tool.deleted": "tool crib record; recorded in the audit log",
  "tool.checked_out": "daily crib work; kept in the tool's history",
  "tool.checked_in": "daily crib work; kept in the tool's history",
  "tool.life_counted": "daily crib work; kept in the tool's life log",
  "tool.life_reset": "tool life; recorded in the audit log",
  "tool.life_overridden": "tool life; recorded in the audit log",
  "contractor.created": "People records; recorded in the audit log",
  "contractor.updated": "People records; recorded in the audit log",
  "contractor.deleted": "People records; recorded in the audit log",
  "contractor.skill_changed": "People records; recorded in the audit log",
  "contractor.task_linked": "who works on an order; shown on the order",
  "contractor.task_unlinked": "who works on an order; shown on the order",
  "suggestion.created": "suggestion box; private, ideas may be anonymous",
  "suggestion.answered": "suggestion box; private, ideas may be anonymous",
  "suggestion.closed": "suggestion box; private, ideas may be anonymous",
  "suggestion.reopened": "suggestion box; private, ideas may be anonymous",
  "suggestion.converted": "suggestion box; private, ideas may be anonymous",
  "suggestion.withdrawn": "suggestion box; private, ideas may be anonymous",
  "training.changed": "realtime hint; ids only",
  "training_course.created": "Training app content; recorded in the audit log",
  "training_course.updated": "Training app content; recorded in the audit log",
  "training_course.status_changed":
    "Training app content; recorded in the audit log",
  "training_course.deleted": "Training app content; recorded in the audit log",
  "training.assigned": "people's training records; recorded in the audit log",
  "training.unassigned": "people's training records; recorded in the audit log",
  "training.completed":
    "people's training records; private, results stay in the app",
  "training.completion_removed":
    "people's training records; recorded in the audit log",
  "operation_batch.created":
    "floor grouping; each order's own operation events carry the work",
  "operation_batch.started":
    "floor grouping; each order's own operation events carry the work",
  "operation_batch.finished":
    "floor grouping; each order's own operation events carry the work",
  "operation_batch.cancelled":
    "floor grouping; each order's own operation events carry the work",
  "material_request.created":
    "floor-to-warehouse queue; the delivery is inventory.document_posted",
  "material_request.delivered":
    "floor-to-warehouse queue; the delivery is inventory.document_posted",
  "material_request.cancelled":
    "floor-to-warehouse queue; the delivery is inventory.document_posted",
  "production.changed": "realtime hint; ids only",
  "sales.changed": "realtime hint; ids only",
  "customer.changed": "realtime hint; ids only",
  "customer.imported": "one import; recorded in the audit log",
  "price_list.changed": "price lists; private, recorded in the audit log",
  "sales.settings_changed":
    "Sales app configuration; recorded in the audit log",
  "sales_order.deleted":
    "a deleted draft; not public, recorded in the audit log",
  "service.changed": "realtime hint; ids only",
  "service_job.deleted": "a job nothing happened on; recorded in the audit log",
  // The job a plan makes sends service_job.created itself.
  "service_plan.job_created":
    "a plan made a job; the job's own service_job.created carries it",
  "service.settings_updated":
    "Service app configuration; recorded in the audit log",
  "people.changed": "realtime hint; ids only",
  "schedule.changed": "realtime hint; ids only",
  "schedule.calendar_changed":
    "workspace configuration; recorded in the audit log",
  "schedule.settings_updated":
    "Scheduling app configuration; recorded in the audit log",
  "schedule.published":
    "the sequence of the floor's queues; recorded in the audit log",
  "planning.changed": "realtime hint; ids only",
  "planning.settings_updated":
    "Planning app configuration; recorded in the audit log",
  "planning.run_completed":
    "suggestions only; the orders people make from them send their own events",
  "planning.actions_decided":
    "decisions on suggestions; the orders made send their own events, recorded in the audit log",
  "production.settings_updated":
    "Production app configuration; recorded in the audit log",
  "work_order.deleted": "drafts only; recorded in the audit log",
};

function familyOf(name: string): WebhookFamily {
  const family = name.slice(0, name.indexOf("."));
  if (!(WEBHOOK_FAMILIES as readonly string[]).includes(family)) {
    throw new Error(`Webhook event ${name} has no known family`);
  }
  return family as WebhookFamily;
}

/** Every public event, in catalog order. */
export const WEBHOOK_EVENTS: readonly CatalogEvent[] = Object.entries(
  ENTRIES,
).map(([name, entry]) => ({
  name,
  family: familyOf(name),
  entity: entry.entity,
}));

export const WEBHOOK_EVENT_NAMES: ReadonlySet<string> = new Set(
  WEBHOOK_EVENTS.map((event) => event.name),
);

export type MappedSource = SourceSpec & {
  internal: string;
  event: string;
  entity: WebhookEntityType;
};

const SOURCES = new Map<string, MappedSource>();
for (const [event, entry] of Object.entries(ENTRIES)) {
  for (const [internal, spec] of Object.entries(entry.sources)) {
    if (SOURCES.has(internal)) {
      throw new Error(`Internal event ${internal} is mapped twice`);
    }
    SOURCES.set(internal, { ...spec, internal, event, entity: entry.entity });
  }
}

/** The internal events webhooks listen to. */
export const WEBHOOK_SOURCE_EVENTS: readonly string[] = [...SOURCES.keys()];

/** The public mapping of one internal event, or null when unmapped. */
export function webhookSourceFor(internalEvent: string): MappedSource | null {
  return SOURCES.get(internalEvent) ?? null;
}

/**
 * Every internal event name published in Margaya today. Kept in sync when a
 * slice adds an event: the completeness test fails when a name here is
 * neither mapped nor excluded, or when the code publishes a name that is
 * missing here.
 */
export const INTEGRATED_INTERNAL_EVENTS: readonly string[] = [
  ...WEBHOOK_SOURCE_EVENTS,
  ...Object.keys(WEBHOOK_EXCLUDED_EVENTS),
].sort();

// --- patterns ---------------------------------------------------------------

export class UnknownWebhookEventError extends Error {
  constructor(readonly pattern: string) {
    super(`Unknown event: ${pattern}`);
    this.name = "UnknownWebhookEventError";
  }
}

function isKnownPattern(pattern: string): boolean {
  if (pattern === "*") return true;
  if (pattern.endsWith(".*")) {
    return (WEBHOOK_FAMILIES as readonly string[]).includes(
      pattern.slice(0, -2),
    );
  }
  return WEBHOOK_EVENT_NAMES.has(pattern);
}

/**
 * Trimmed, deduplicated and sorted patterns. Throws
 * `UnknownWebhookEventError` for an unknown family or name, including
 * webhook.ping, which nobody subscribes to.
 */
export function validatePatterns(patterns: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of patterns) {
    const pattern = raw.trim();
    if (!isKnownPattern(pattern)) throw new UnknownWebhookEventError(raw);
    unique.add(pattern);
  }
  return [...unique].sort();
}

/** Whether any pattern selects the public event (`*` never selects pings). */
export function matchesPatterns(
  patterns: readonly string[],
  event: string,
): boolean {
  if (!WEBHOOK_EVENT_NAMES.has(event)) return false;
  const family = `${event.slice(0, event.indexOf("."))}.*`;
  return patterns.some(
    (pattern) => pattern === "*" || pattern === family || pattern === event,
  );
}

/** The catalog as the events route returns it. */
export function webhookEventCatalog() {
  return {
    families: WEBHOOK_FAMILIES.map((family) => ({
      key: family,
      events: WEBHOOK_EVENTS.filter((event) => event.family === family).map(
        (event) => ({ name: event.name, entity: event.entity }),
      ),
    })),
  };
}
