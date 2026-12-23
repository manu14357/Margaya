import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import { pickListFilters } from "../app-record/export-filters";
import {
  type AppRecordSummary,
  type RecordViewer,
  registerAppRecordType,
  registerRecordPdfDocument,
} from "../app-record/registry";
import db from "../database";
import {
  changeRequestCategoryTable,
  changeRequestTable,
  projectTable,
  taskApprovalApproverTable,
  taskTable,
  userTable,
} from "../database/schema";
import type { PdfBlock, PdfLabel, PdfSpec, PdfValue } from "../pdf/spec";
import { memberRole } from "../record-file/service";
import { escapeLikePattern } from "../search/like-pattern";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { changeRequestDiff } from "./diff";
import { affectedItemsOf, listConditions } from "./queries";
import { listChangeRequestsQuery } from "./schema";
import {
  CHANGE_REQUEST_APP_KEY,
  CHANGE_REQUEST_RECORD_TYPE,
  MAX_HISTORY_EXPORT_ROWS,
} from "./types";

// Change requests for the shared services: task links, history, search,
// scan lookup by number, the list's CSV export (also the change history of
// one item, with the itemId filter) and the release summary PDF. A change
// request's title is its task's title, and it carries its task's project,
// so anyone who can't see that project never sees it.

const SEARCH_MAX = 50;

type Row = {
  id: string;
  number: string;
  title: string;
  stage: string;
  taskId: string;
  projectId: string;
  createdAt: Date;
};

function summary(row: Row): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.stage,
    path: `project/${row.projectId}/task/${row.taskId}`,
    archived: row.stage === "released" || row.stage === "cancelled",
    createdAt: row.createdAt,
    projectId: row.projectId,
  };
}

function select(where: SQL | undefined) {
  return db
    .select({
      id: changeRequestTable.id,
      number: changeRequestTable.number,
      title: taskTable.title,
      stage: changeRequestTable.stage,
      taskId: changeRequestTable.taskId,
      projectId: taskTable.projectId,
      createdAt: changeRequestTable.createdAt,
    })
    .from(changeRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .where(and(where, sql`${taskTable.deletedAt} is null`));
}

const {
  limit: _limit,
  offset: _offset,
  ...filterShape
} = listChangeRequestsQuery.shape;

registerAppRecordType({
  type: CHANGE_REQUEST_RECORD_TYPE,
  appKey: CHANGE_REQUEST_APP_KEY,
  icon: "git-pull-request-arrow",
  permissions: {
    read: { change_request: ["read"] },
    update: { change_request: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await select(
      and(
        eq(changeRequestTable.workspaceId, workspaceId),
        inArray(changeRequestTable.id, [...ids]),
      ),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await select(
      and(
        eq(changeRequestTable.workspaceId, workspaceId),
        sql`lower(${changeRequestTable.number}) = lower(${code})`,
      ),
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await select(
      and(
        eq(changeRequestTable.workspaceId, workspaceId),
        or(
          ilike(changeRequestTable.number, pattern),
          ilike(taskTable.title, pattern),
        ),
      ),
    )
      .orderBy(
        desc(sql`lower(${changeRequestTable.number}) = lower(${text})`),
        desc(changeRequestTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
  exportList: {
    fileName: "change-requests",
    columns: [
      "number",
      "title",
      "task",
      "stage",
      "category",
      "items",
      "created_at",
      "stage_changed_at",
      "released_at",
    ],
    rows: async (workspaceId, query, limit, viewer) => {
      const filter = pickListFilters(filterShape, query);
      const rows = await db
        .select({
          id: changeRequestTable.id,
          number: changeRequestTable.number,
          title: taskTable.title,
          taskNumber: taskTable.number,
          slug: projectTable.slug,
          stage: changeRequestTable.stage,
          category: changeRequestCategoryTable.name,
          createdAt: changeRequestTable.createdAt,
          stageChangedAt: changeRequestTable.stageChangedAt,
          releasedAt: changeRequestTable.releasedAt,
        })
        .from(changeRequestTable)
        .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .leftJoin(
          changeRequestCategoryTable,
          eq(changeRequestCategoryTable.id, changeRequestTable.categoryId),
        )
        .where(
          listConditions(
            workspaceId,
            { stage: filter.stage ?? "all", ...filter },
            [...viewer.hiddenProjectIds],
          ),
        )
        .orderBy(
          desc(changeRequestTable.createdAt),
          desc(changeRequestTable.id),
        )
        .limit(Math.min(limit, MAX_HISTORY_EXPORT_ROWS));
      const items = await affectedItemsOf(rows.map((row) => row.id));
      const itemsOf = new Map<string, string[]>();
      for (const item of items) {
        const ref = item.newItem ?? item.item;
        if (!ref) continue;
        const list = itemsOf.get(item.changeRequestId) ?? [];
        list.push(`${ref.number}${ref.revision ? ` ${ref.revision}` : ""}`);
        itemsOf.set(item.changeRequestId, list);
      }
      return rows.map((row) => [
        row.number,
        row.title,
        row.taskNumber ? formatTaskKey(row.slug, row.taskNumber) : null,
        row.stage,
        row.category ?? null,
        (itemsOf.get(row.id) ?? []).join("; "),
        row.createdAt,
        row.stageChangedAt,
        row.releasedAt,
      ]);
    },
  },
});

// --- Release summary PDF ----------------------------------------------------

const P = "changeRequests:pdf";
const createdByUser = alias(userTable, "cr_pdf_created_by");
const releasedByUser = alias(userTable, "cr_pdf_released_by");
const STAGE: Record<string, PdfLabel> = {
  draft: { t: "changeRequests:stages.draft" },
  in_review: { t: "changeRequests:stages.in_review" },
  approved: { t: "changeRequests:stages.approved" },
  released: { t: "changeRequests:stages.released" },
  cancelled: { t: "changeRequests:stages.cancelled" },
};
const CHANGE_TYPE: Record<string, PdfLabel> = {
  version: { t: "changeRequests:changeTypes.version" },
  revision: { t: "changeRequests:changeTypes.revision" },
  new_part: { t: "changeRequests:changeTypes.new_part" },
};
const ROW_KIND: Record<string, PdfLabel> = {
  added: { t: "changeRequests:diff.added" },
  removed: { t: "changeRequests:diff.removed" },
  changed: { t: "changeRequests:diff.changed" },
};

const D = "changeRequests:diff.fields";
const FIELD = Object.fromEntries(
  [
    "quantity",
    "unit",
    "conversionFactor",
    "scrapPercent",
    "lineType",
    "operation",
    "note",
    "type",
    "position",
    "process",
    "workCenter",
    "setupMinutes",
    "runMinutes",
    "parallel",
    "instruction",
    "checklist",
    "steps",
    "stepTypes",
    "stepHelp",
    "tools",
    "parameters",
    "name",
    "description",
    "kind",
    "supply",
    "tracking",
    "size",
    "revisionLabel",
  ].map((field) => [field, { t: `${D}.${field}` } as PdfLabel]),
);
// The fields that hold a fixed word: where its translations live.
const FIELD_WORDS: Record<string, { prefix: PdfLabel["t"]; words: string[] }> =
  {
    kind: {
      prefix: "pdf:item.kinds",
      words: ["part", "material", "tool", "consumable", "service"],
    },
    supply: { prefix: "pdf:item.supplies", words: ["make", "buy", "stock"] },
    tracking: {
      prefix: "pdf:item.trackings",
      words: ["none", "quantity", "batch", "serial"],
    },
    lineType: {
      prefix: "pdf:bom.lineTypes",
      words: ["sub_assembly", "kit", "bought", "stock"],
    },
    type: {
      prefix: "pdf:bom.operationTypes",
      words: ["process", "assembly", "inspection"],
    },
  };

/** A changed field's name; an item's own property keeps the name it has. */
function fieldLabel(field: string): PdfValue {
  return field.startsWith("property:")
    ? field.slice("property:".length)
    : (FIELD[field] ?? field);
}

function fieldValue(field: string, value: string | null): PdfValue {
  if (value === null) return "";
  if (field === "parallel") {
    return { t: value === "true" ? "pdf:common.yes" : "pdf:common.no" };
  }
  const known = FIELD_WORDS[field];
  return known?.words.includes(value)
    ? { t: `${known.prefix}.${value}` }
    : value;
}

type FieldChange = { field: string; from: string | null; to: string | null };
type PrintedRow = { kind: string; fields: readonly FieldChange[] };

const ZERO_BY_DEFAULT = ["scrapPercent", "setupMinutes", "runMinutes"];

/**
 * The fields one side of a row prints: both sides of a changed row, and only
 * what was really set on an added or removed one.
 */
export function printedFields(
  row: PrintedRow,
  side: "from" | "to",
): readonly FieldChange[] {
  if (row.kind === "changed") return row.fields;
  return row.fields.filter((field) => {
    const value = field[side];
    if (value === null || value === "") return false;
    return !(
      (ZERO_BY_DEFAULT.includes(field.field) && Number(value) === 0) ||
      (field.field === "parallel" && value === "false")
    );
  });
}

function cell(row: PrintedRow, side: "from" | "to"): PdfValue {
  return {
    pairs: printedFields(row, side).flatMap((field) => {
      const label = fieldLabel(field.field);
      const value = field[side];
      // One answer type per step; each is a word of its own to translate.
      return field.field === "stepTypes" && value
        ? value.split("; ").map((kind) => ({
            label,
            value: { t: `itemMethods:stepKind.${kind}` } as PdfLabel,
          }))
        : [{ label, value: fieldValue(field.field, value) }];
    }),
  };
}

const FILE_ROLES = ["drawing", "model", "spec", "certificate", "other"];

function fileCell(row: PrintedRow, side: "from" | "to"): PdfValue {
  return {
    pairs: printedFields(row, side).map((field) => {
      const value = field[side];
      const text: PdfValue =
        value === null
          ? ""
          : field.field === "kind" && FILE_ROLES.includes(value)
            ? { t: `recordFiles:roles.${value}` }
            : field.field === "size"
              ? `${(Number(value) / 1024).toFixed(1)} KB`
              : value;
      return { label: fieldLabel(field.field), value: text };
    }),
  };
}

const DECISION: Record<string, PdfLabel> = {
  approved: { t: "approvals:decision.approved" },
  rejected: { t: "approvals:decision.rejected" },
  changes_requested: { t: "approvals:decision.changes_requested" },
};

/** Who decided the approval round the change request stands on. */
async function approvalDecisions(requestId: string | null) {
  if (!requestId) return [];
  return db
    .select({
      name: taskApprovalApproverTable.userName,
      decision: taskApprovalApproverTable.decision,
      comment: taskApprovalApproverTable.comment,
      decidedAt: taskApprovalApproverTable.decidedAt,
    })
    .from(taskApprovalApproverTable)
    .where(eq(taskApprovalApproverTable.requestId, requestId))
    .orderBy(asc(taskApprovalApproverTable.position));
}

const CUTOVER: Record<string, PdfLabel> = Object.fromEntries(
  ["consume_first", "prefer_new", "stock_only", "no_stock"].map((mode) => [
    mode,
    { t: `changeRequests:cutover.modes.${mode}` } as PdfLabel,
  ]),
);

function ref(item: { number: string; revision: string; name: string } | null) {
  if (!item) return "";
  return `${item.number}${item.revision ? ` (${item.revision})` : ""} ${item.name}`;
}

async function buildSummary(
  viewer: RecordViewer,
  changeRequestId: string,
): Promise<PdfSpec> {
  const [row] = await db
    .select({
      cr: changeRequestTable,
      title: taskTable.title,
      projectId: taskTable.projectId,
      category: changeRequestCategoryTable.name,
      createdByName: createdByUser.name,
      releasedByName: releasedByUser.name,
    })
    .from(changeRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
    .leftJoin(
      changeRequestCategoryTable,
      eq(changeRequestCategoryTable.id, changeRequestTable.categoryId),
    )
    .leftJoin(createdByUser, eq(createdByUser.id, changeRequestTable.createdBy))
    .leftJoin(
      releasedByUser,
      eq(releasedByUser.id, changeRequestTable.releasedBy),
    )
    .where(eq(changeRequestTable.id, changeRequestId))
    .limit(1);
  if (
    !row ||
    row.cr.workspaceId !== viewer.workspaceId ||
    viewer.hiddenProjectIds.has(row.projectId)
  ) {
    throw new HTTPException(404, { message: "Change request not found" });
  }
  const diff = await changeRequestDiff(changeRequestId, {
    role: await memberRole(viewer.userId, viewer.workspaceId),
    hiddenProjectIds: viewer.hiddenProjectIds,
  });
  const [decisions, affected] = await Promise.all([
    approvalDecisions(row.cr.approvalRequestId),
    affectedItemsOf([changeRequestId]),
  ]);
  const blocks: PdfBlock[] = [
    {
      type: "keyValue",
      columns: 2,
      rows: [
        {
          label: { t: `${P}.stage` },
          value: STAGE[row.cr.stage] ?? row.cr.stage,
        },
        { label: { t: `${P}.category` }, value: row.category ?? "" },
        { label: { t: `${P}.created` }, value: { date: row.cr.createdAt } },
        {
          label: { t: `${P}.raisedBy` },
          value: row.createdByName ?? "",
        },
        ...(row.cr.releasedAt
          ? [
              {
                label: { t: `${P}.released` } as PdfLabel,
                value: { date: row.cr.releasedAt, time: true },
              },
              {
                label: { t: "pdf:item.releasedBy" } as PdfLabel,
                value: row.releasedByName ?? "",
              },
            ]
          : []),
      ],
    },
  ];
  if (row.cr.reason) {
    blocks.push({ type: "heading", text: { t: `${P}.reason` } });
    blocks.push({ type: "text", text: row.cr.reason });
  }
  if (decisions.length > 0) {
    blocks.push({ type: "heading", text: { t: `${P}.approval` } });
    blocks.push({
      type: "table",
      columns: [
        { header: { t: `${P}.approver` }, width: 0.25 },
        { header: { t: `${P}.decision` }, width: 0.2 },
        { header: { t: `${P}.decidedAt` }, width: 0.25 },
        { header: { t: `${P}.comment` }, width: 0.3 },
      ],
      rows: decisions.map((entry) => [
        entry.name,
        entry.decision
          ? (DECISION[entry.decision] ?? entry.decision)
          : { t: "approvals:record.noDecision" },
        entry.decidedAt ? { date: entry.decidedAt, time: true } : "",
        entry.comment ?? "",
      ]),
    });
  }
  blocks.push({ type: "heading", text: { t: `${P}.items` } });
  blocks.push({
    type: "table",
    columns: [
      { header: { t: `${P}.changeType` }, width: 0.2 },
      { header: { t: `${P}.item` }, width: 0.4 },
      { header: { t: `${P}.result` }, width: 0.4 },
    ],
    rows: diff.items.map((item) => [
      CHANGE_TYPE[item.changeType] ?? item.changeType,
      ref(item.item),
      item.newItem
        ? ref(item.newItem)
        : item.draftVersion !== null
          ? `v${item.draftVersion}`
          : "",
    ]),
    empty: { t: `${P}.noItems` },
  });
  for (const item of diff.items) {
    const changes: PdfValue[][] = [
      ...item.properties.map((change) => [
        { t: `${P}.property` } as PdfLabel,
        fieldLabel(change.field),
        fieldValue(change.field, change.from),
        fieldValue(change.field, change.to),
      ]),
      ...item.bomLines.map((change) => [
        ROW_KIND[change.kind] ?? change.kind,
        change.label,
        cell(change, "from"),
        cell(change, "to"),
      ]),
      ...item.operations.map((change) => [
        ROW_KIND[change.kind] ?? change.kind,
        change.label,
        cell(change, "from"),
        cell(change, "to"),
      ]),
      ...item.files.map((change) => [
        ROW_KIND[change.kind] ?? change.kind,
        change.label,
        fileCell(change, "from"),
        fileCell(change, "to"),
      ]),
    ];
    blocks.push({ type: "text", text: ref(item.newItem ?? item.item) });
    const planned = affected.find((entry) => entry.id === item.changeItemId);
    if (planned?.supersessionMode) {
      blocks.push({
        type: "keyValue",
        rows: [
          {
            label: { t: "changeRequests:cutover.title" },
            value:
              CUTOVER[planned.supersessionMode] ?? planned.supersessionMode,
          },
          ...(planned.discontinuedOn
            ? [
                {
                  label: {
                    t: "changeRequests:cutover.discontinuedOn",
                  } as PdfLabel,
                  value: planned.discontinuedOn,
                },
              ]
            : []),
          ...(planned.effectiveFrom
            ? [
                {
                  label: {
                    t: "changeRequests:cutover.effectiveFrom",
                  } as PdfLabel,
                  value: planned.effectiveFrom,
                },
              ]
            : []),
        ],
      });
    }
    blocks.push({
      type: "table",
      columns: [
        { header: { t: `${P}.change` }, width: 0.15 },
        { header: { t: `${P}.what` }, width: 0.25 },
        { header: { t: `${P}.before` }, width: 0.3 },
        { header: { t: `${P}.after` }, width: 0.3 },
      ],
      rows: changes,
      empty: { t: `${P}.noChanges` },
    });
  }
  return {
    title: { t: `${P}.title` },
    subtitle: `${row.cr.number} · ${row.title}`,
    headerQr: row.cr.number,
    blocks,
    fileName: `change-request-${row.cr.number}`,
  };
}

registerRecordPdfDocument(CHANGE_REQUEST_RECORD_TYPE, {
  key: "summary",
  permission: { item_method: ["read"] },
  build: buildSummary,
});
