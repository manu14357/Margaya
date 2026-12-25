import { addDecimal, compareDecimal } from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import { requiredApprovalsFor } from "../approval-policy/service";
import { auditContext } from "../audit-log/context";
import db from "../database";
import {
  type InventoryDocumentKind,
  type InventoryDocumentStatus,
  type InventorySourceType,
  inspectionRunTable,
  inventoryBalanceTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  inventoryReasonTable,
  itemTable,
  lotTable,
  projectTable,
  qualityIssueTable,
  registerItemTable,
  siteTable,
  taskApprovalRequestTable,
  taskTable,
  unitTable,
  userTable,
} from "../database/schema";
import { ADJUSTMENT_APPROVAL_TYPE } from "../inventory/types";
import {
  PICKING_PURPOSE,
  pickingFacts,
  pickState,
} from "../inventory-picking/service";
import { loadLots } from "../lot/service";
import {
  requestHiddenProjectIds,
  withUnreadTasks,
} from "../project/visibility";
import { isQualityAppOn } from "../quality/platform";
import { escapeLikePattern } from "../search/like-pattern";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import {
  checklistOf,
  leftToPutAway,
  lotsToPutAway,
  putAwayLots,
  putAwayQuantities,
} from "./inspection";
import {
  type DocumentRow,
  isSiteTransfer,
  type LineRow,
  loadLines,
} from "./lines";
import { documentSource } from "./sources";
import { type DocumentRights, documentActions } from "./status";
import { liveRows } from "./store";
import {
  arrivedByLine,
  closedShort,
  inTransitLines,
  lotsInTransit,
} from "./transfer";
import { DOCUMENT_NOT_FOUND } from "./types";

// Reading stock documents: the list, and one document with everything its
// page shows. Tasks, inspections and NCRs of projects the caller can't see
// are left out or say only that they exist.

const fromSite = alias(siteTable, "document_site");
const toSite = alias(siteTable, "document_to_site");
const creator = alias(userTable, "document_creator");
const shipper = alias(userTable, "document_shipper");
const poster = alias(userTable, "document_poster");
const voider = alias(userTable, "document_voider");

const plain = (value: string) => addDecimal(value, "0");

export type ListDocumentsInput = {
  q?: string;
  kind?: InventoryDocumentKind;
  status?: "open" | InventoryDocumentStatus;
  siteId?: string;
  itemId?: string;
  sourceType?: InventorySourceType;
  sourceId?: string;
  /** Receipts with a line waiting for an inspection result. */
  waiting?: "inspection";
  from?: string;
  to?: string;
  cursor?: string;
  limit: number;
};

function decodeCursor(raw: string): [string, string] {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    );
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      typeof value[1] === "string" &&
      /^\d{4}-\d\d-\d\d[ T][\d:.+-]+$/.test(value[0])
    ) {
      return [value[0], value[1]];
    }
  } catch {
    // fall through
  }
  throw new HTTPException(400, { message: "cursor: invalid" });
}

const withLine = (where: SQL) =>
  sql`exists (select 1 from ${inventoryDocumentLineTable} where ${inventoryDocumentLineTable.documentId} = ${inventoryDocumentTable.id} and ${where})`;

function documentFilters(workspaceId: string, input: ListDocumentsInput) {
  const table = inventoryDocumentTable;
  const text = input.q?.trim();
  const pattern = text ? `%${escapeLikePattern(text)}%` : "";
  // The day it counts for; a draft has none yet and goes by its creation.
  const day = sql`coalesce(${table.postingDate}, ${table.createdAt}::date)`;
  return and(
    eq(table.workspaceId, workspaceId),
    input.kind ? eq(table.kind, input.kind) : undefined,
    input.status === "open"
      ? inArray(table.status, ["draft", "in_approval", "in_transit"])
      : input.status
        ? eq(table.status, input.status)
        : undefined,
    input.siteId
      ? or(eq(table.siteId, input.siteId), eq(table.toSiteId, input.siteId))
      : undefined,
    input.itemId
      ? withLine(eq(inventoryDocumentLineTable.itemId, input.itemId))
      : undefined,
    input.sourceType ? eq(table.sourceType, input.sourceType) : undefined,
    input.sourceId ? eq(table.sourceId, input.sourceId) : undefined,
    input.waiting === "inspection"
      ? and(
          eq(table.status, "posted"),
          withLine(eq(inventoryDocumentLineTable.inspection, "pending")),
        )
      : undefined,
    input.from ? gte(day, sql`${input.from}::date`) : undefined,
    input.to ? lt(day, sql`${input.to}::date + 1`) : undefined,
    text
      ? or(
          ilike(table.number, pattern),
          ilike(table.reference, pattern),
          ilike(table.partnerName, pattern),
          ilike(table.trackingNumber, pattern),
        )
      : undefined,
  );
}

type LineSummary = { lines: number; waiting: number; firstItem: string | null };

async function lineSummaries(
  documentIds: readonly string[],
): Promise<Map<string, LineSummary>> {
  if (documentIds.length === 0) return new Map();
  const line = inventoryDocumentLineTable;
  const rows = await db
    .select({
      documentId: line.documentId,
      lines: sql<number>`count(*)::int`,
      waiting: sql<number>`(count(*) filter (where ${line.inspection} = 'pending'))::int`,
      firstItem: sql<
        string | null
      >`(array_agg(coalesce(nullif(concat_ws(' ', ${itemTable.number}, nullif(${itemTable.revision}, ''), ${itemTable.name}), ''), ${line.description}) order by ${line.position}, ${line.id}))[1]`,
    })
    .from(line)
    .leftJoin(itemTable, eq(itemTable.id, line.itemId))
    .where(inArray(line.documentId, [...documentIds]))
    .groupBy(line.documentId);
  return new Map(rows.map(({ documentId, ...row }) => [documentId, row]));
}

/**
 * The source of each document, for the person whose request is in flight; null
 * when they may not read it, and outside a request.
 */
async function sourceLabels(
  workspaceId: string,
  documents: readonly Pick<DocumentRow, "sourceType" | "sourceId">[],
) {
  const byType = new Map<InventorySourceType, Set<string>>();
  for (const { sourceType, sourceId } of documents) {
    if (!sourceType || !sourceId) continue;
    const ids = byType.get(sourceType) ?? new Set<string>();
    byType.set(sourceType, ids.add(sourceId));
  }
  const labels = new Map<string, string>();
  const c = auditContext.getStore()?.c;
  for (const [type, ids] of byType) {
    const source = documentSource(type);
    if (!c || !source || !(await hasWorkspacePermission(c, source.read))) {
      continue;
    }
    const hidden = await requestHiddenProjectIds(c);
    for (const [id, { number, projectId }] of await source.label(workspaceId, [
      ...ids,
    ])) {
      if (projectId && hidden.includes(projectId)) continue;
      labels.set(`${type}|${id}`, number);
    }
  }
  return ({
    sourceType: type,
    sourceId: id,
  }: Pick<DocumentRow, "sourceType" | "sourceId">) => {
    const number = labels.get(`${type}|${id}`);
    return type && id && number !== undefined ? { type, id, number } : null;
  };
}

const selectHeads = (where: SQL | undefined) =>
  db
    .select({
      row: inventoryDocumentTable,
      // Full precision: a Date would drop microseconds and skip rows.
      at: sql<string>`${inventoryDocumentTable.createdAt}::text`,
      site: { id: fromSite.id, code: fromSite.code, name: fromSite.name },
      toSite: { id: toSite.id, code: toSite.code, name: toSite.name },
      createdBy: { id: creator.id, name: creator.name },
      shippedBy: { id: shipper.id, name: shipper.name },
      postedBy: { id: poster.id, name: poster.name },
      voidedBy: { id: voider.id, name: voider.name },
    })
    .from(inventoryDocumentTable)
    .leftJoin(fromSite, eq(fromSite.id, inventoryDocumentTable.siteId))
    .leftJoin(toSite, eq(toSite.id, inventoryDocumentTable.toSiteId))
    .leftJoin(creator, eq(creator.id, inventoryDocumentTable.createdBy))
    .leftJoin(shipper, eq(shipper.id, inventoryDocumentTable.shippedBy))
    .leftJoin(poster, eq(poster.id, inventoryDocumentTable.postedBy))
    .leftJoin(voider, eq(voider.id, inventoryDocumentTable.voidedBy))
    .where(where)
    .$dynamic();

type Head = Awaited<ReturnType<typeof selectHeads>>[number];
type Source = {
  type: InventorySourceType;
  id: string;
  number: string | null;
} | null;

const headView = ({ row, ...head }: Head, source: Source) => ({
  id: row.id,
  number: row.number,
  kind: row.kind,
  status: row.status,
  site: head.site,
  toSite: head.toSite,
  purpose: row.purpose,
  partnerName: row.partnerName,
  reference: row.reference,
  source,
  postingDate: row.postingDate,
  createdAt: row.createdAt,
  createdBy: head.createdBy,
});

export async function listDocuments(
  workspaceId: string,
  input: ListDocumentsInput,
) {
  const where = [documentFilters(workspaceId, input)];
  if (input.cursor) {
    const [at, id] = decodeCursor(input.cursor);
    where.push(
      sql`(${inventoryDocumentTable.createdAt}, ${inventoryDocumentTable.id}) < (${at}::timestamptz, ${id})`,
    );
  }
  const rows = await selectHeads(and(...where))
    .orderBy(
      desc(inventoryDocumentTable.createdAt),
      desc(inventoryDocumentTable.id),
    )
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const [lines, sourceOf] = await Promise.all([
    lineSummaries(page.map(({ row }) => row.id)),
    sourceLabels(
      workspaceId,
      page.map(({ row }) => row),
    ),
  ]);
  const last = page.at(-1);
  return {
    documents: page.map((head) => ({
      ...headView(head, sourceOf(head.row)),
      ...(lines.get(head.row.id) ?? { lines: 0, waiting: 0, firstItem: null }),
    })),
    nextCursor:
      rows.length > input.limit && last
        ? Buffer.from(JSON.stringify([last.at, last.row.id])).toString(
            "base64url",
          )
        : null,
  };
}

type Hidden = readonly string[];

/** A task the page links to: null in the trash or in a hidden project. */
async function taskRef(taskId: string | null, hidden: Hidden) {
  if (!taskId) return null;
  const [task] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      number: taskTable.number,
      title: taskTable.title,
      slug: projectTable.slug,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(eq(taskTable.id, taskId), isNull(taskTable.deletedAt)))
    .limit(1);
  if (!task) return null;
  if ((await withUnreadTasks(hidden)).includes(task.projectId)) return null;
  return {
    id: task.id,
    projectId: task.projectId,
    key: formatTaskKey(task.slug, task.number),
    title: task.title,
  };
}

async function approvalView(document: DocumentRow, hidden: Hidden) {
  if (!document.approvalRequestId) return null;
  const [request] = await db
    .select({
      status: taskApprovalRequestTable.status,
      taskId: taskApprovalRequestTable.taskId,
    })
    .from(taskApprovalRequestTable)
    .where(eq(taskApprovalRequestTable.id, document.approvalRequestId))
    .limit(1);
  if (!request) return null;
  return {
    status: request.status,
    task: await taskRef(request.taskId, hidden),
  };
}

const fromBin = alias(registerItemTable, "line_from_bin");
const toBin = alias(registerItemTable, "line_to_bin");
const enteredUnit = alias(unitTable, "line_entered_unit");
const runTask = alias(taskTable, "line_run_task");
const issueTask = alias(taskTable, "line_issue_task");

/** What the place each line leaves holds now: `item|bin`, and with the lot. */
async function onHandAtSource(document: DocumentRow, lines: LineRow[]) {
  const itemIds = [...new Set(lines.flatMap((line) => line.itemId ?? []))];
  const held = new Map<string, string>();
  if (itemIds.length === 0 || !document.siteId) return held;
  const balance = inventoryBalanceTable;
  const rows = await db
    .select({
      itemId: balance.itemId,
      binKey: balance.binKey,
      lotKey: balance.lotKey,
      onHand: balance.onHand,
    })
    .from(balance)
    .where(
      and(
        eq(balance.siteId, document.siteId),
        inArray(balance.itemId, itemIds),
        inArray(balance.binKey, [
          ...new Set(lines.map((line) => line.fromBinId ?? "")),
        ]),
      ),
    );
  for (const row of rows) {
    const place = `${row.itemId}|${row.binKey}`;
    held.set(place, addDecimal(held.get(place) ?? "0", row.onHand));
    if (row.lotKey) held.set(`${place}|${row.lotKey}`, plain(row.onHand));
  }
  return held;
}

async function lineDetails(documentId: string) {
  const line = inventoryDocumentLineTable;
  const rows = await db
    .select({
      id: line.id,
      item: {
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        tracking: itemTable.tracking,
        unitId: itemTable.unitId,
      },
      unit: { code: unitTable.code, decimals: unitTable.decimals },
      enteredUnit: { id: enteredUnit.id, code: enteredUnit.code },
      fromBin: { id: fromBin.id, code: fromBin.code, name: fromBin.name },
      toBin: { id: toBin.id, code: toBin.code, name: toBin.name },
      reason: {
        id: inventoryReasonTable.id,
        name: inventoryReasonTable.name,
        kind: inventoryReasonTable.kind,
      },
      run: {
        id: inspectionRunTable.id,
        status: inspectionRunTable.status,
        outcome: inspectionRunTable.outcome,
        taskId: inspectionRunTable.taskId,
      },
      runProjectId: runTask.projectId,
      issue: { id: qualityIssueTable.id, number: qualityIssueTable.number },
      issueProjectId: issueTask.projectId,
    })
    .from(line)
    .leftJoin(itemTable, eq(itemTable.id, line.itemId))
    .leftJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .leftJoin(enteredUnit, eq(enteredUnit.id, line.enteredUnitId))
    .leftJoin(fromBin, eq(fromBin.id, line.fromBinId))
    .leftJoin(toBin, eq(toBin.id, line.toBinId))
    .leftJoin(inventoryReasonTable, eq(inventoryReasonTable.id, line.reasonId))
    .leftJoin(
      inspectionRunTable,
      eq(inspectionRunTable.id, line.inspectionRunId),
    )
    .leftJoin(runTask, eq(runTask.id, inspectionRunTable.taskId))
    .leftJoin(qualityIssueTable, eq(qualityIssueTable.id, line.qualityIssueId))
    .leftJoin(issueTask, eq(issueTask.id, qualityIssueTable.taskId))
    .where(eq(line.documentId, documentId));
  return new Map(rows.map((row) => [row.id, row]));
}

const MAX_MOVEMENTS = 200;

/** The ledger rows of a document, oldest first. */
async function movementsOf(documentId: string) {
  const ledger = inventoryLedgerTable;
  const rows = await db
    .select({
      id: ledger.id,
      postingDate: ledger.postingDate,
      createdAt: ledger.createdAt,
      entryType: ledger.entryType,
      quantity: ledger.quantity,
      reversal: sql<boolean>`${ledger.reversesId} is not null`,
      comment: ledger.comment,
      item: {
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
      },
      unit: unitTable.code,
      site: { id: fromSite.id, code: fromSite.code, name: fromSite.name },
      bin: { id: fromBin.id, code: fromBin.code, name: fromBin.name },
      lot: { id: lotTable.id, number: lotTable.number },
      createdBy: { id: creator.id, name: creator.name },
    })
    .from(ledger)
    .innerJoin(itemTable, eq(itemTable.id, ledger.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(fromSite, eq(fromSite.id, ledger.siteId))
    .leftJoin(fromBin, eq(fromBin.id, ledger.binId))
    .leftJoin(lotTable, eq(lotTable.id, ledger.lotId))
    .leftJoin(creator, eq(creator.id, ledger.createdBy))
    .where(eq(ledger.documentId, documentId))
    // A restored workspace numbers its entries again, in no order.
    .orderBy(asc(ledger.createdAt), asc(ledger.entryNumber))
    .limit(MAX_MOVEMENTS + 1);
  return {
    movements: rows
      .slice(0, MAX_MOVEMENTS)
      .map((row) => ({ ...row, quantity: plain(row.quantity) })),
    moreMovements: rows.length > MAX_MOVEMENTS,
  };
}

/** Whether a policy covers stock adjustments in this workspace. */
export async function adjustmentsNeedApproval(workspaceId: string) {
  return Boolean(
    await requiredApprovalsFor(db, {
      workspaceId,
      recordType: ADJUSTMENT_APPROVAL_TYPE,
    }),
  );
}

/** A drop shipment's other half: booked, and voided, together with it. */
async function linkedDocumentRef(workspaceId: string, id: string | null) {
  if (!id) return null;
  const [row] = await db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      kind: inventoryDocumentTable.kind,
    })
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.id, id),
        eq(inventoryDocumentTable.workspaceId, workspaceId),
      ),
    );
  return row ?? null;
}

export async function getDocument(
  workspaceId: string,
  documentId: string,
  viewer: { rights: DocumentRights; hiddenProjectIds: Hidden },
) {
  const [head] = await selectHeads(
    and(
      eq(inventoryDocumentTable.id, documentId),
      eq(inventoryDocumentTable.workspaceId, workspaceId),
    ),
  ).limit(1);
  if (!head) throw new HTTPException(404, { message: DOCUMENT_NOT_FOUND });
  const document = head.row;
  const hidden = viewer.hiddenProjectIds;
  const lines = await loadLines(db, documentId);
  const inspected = lines.filter((line) => line.inspection);
  const [
    details,
    onHand,
    lots,
    live,
    putAway,
    awayLots,
    checklists,
    qualityOn,
    sourceOf,
    approval,
    task,
    ledger,
    needsApproval,
  ] = await Promise.all([
    lineDetails(documentId),
    onHandAtSource(document, lines),
    loadLots(
      db,
      workspaceId,
      lines.flatMap((line) => line.lots.flatMap((lot) => lot.lotId ?? [])),
    ),
    liveRows(db, documentId),
    putAwayQuantities(
      db,
      workspaceId,
      inspected.map((line) => line.id),
    ),
    putAwayLots(
      db,
      workspaceId,
      inspected.map((line) => line.id),
    ),
    checklistOf(
      db,
      document,
      inspected.flatMap((line) => line.itemId ?? []),
    ),
    isQualityAppOn(workspaceId),
    sourceLabels(workspaceId, [document]),
    approvalView(document, hidden),
    taskRef(document.taskId, hidden),
    movementsOf(documentId),
    document.kind === "adjustment"
      ? adjustmentsNeedApproval(workspaceId)
      : false,
  ]);
  const between = isSiteTransfer(document);
  const arrived = arrivedByLine(document, live);
  const onTheWay = new Map(
    between && document.status === "in_transit"
      ? inTransitLines(lines, arrived).map(({ line, rest }) => [line.id, rest])
      : [],
  );
  // What was written off on the way was booked in and out again; nobody
  // received it.
  const writtenOff = new Map<string, string>();
  for (const row of live) {
    if (!between || row.entryType !== "scrap") continue;
    const line = row.documentLineId ?? "";
    writtenOff.set(line, addDecimal(writtenOff.get(line) ?? "0", row.quantity));
  }
  const movedIds = new Set(live.map((row) => row.documentLineId));
  const isPicking = document.purpose === PICKING_PURPOSE;
  const picking = isPicking
    ? await pickingFacts(document, lines, movedIds as Set<string>, hidden)
    : null;
  // Between sites a line counts as moved once some of it arrived.
  const isMoved = (lineId: string) =>
    between ? arrived.has(lineId) : movedIds.has(lineId);
  const moved = lines.filter((line) => isMoved(line.id)).length;
  const wholeOnly =
    document.purpose === "put_away" ||
    document.sourceType !== null ||
    closedShort(document, live);
  const allowedActions = documentActions(
    {
      kind: document.kind,
      status: document.status,
      siteTransfer: between,
      lineCount: lines.length,
      needsApproval,
      approval:
        approval === null
          ? null
          : approval.status === "approved" || approval.status === "pending"
            ? approval.status
            : "other",
      openLines: lines.length - moved,
      movedLines: moved,
      wholeOnly,
      canPutAway: lines.some(
        (line) => compareDecimal(leftToPutAway(line, putAway), "0") > 0,
      ),
    },
    viewer.rights,
  );
  return {
    ...headView(head, sourceOf(document)),
    shippingMethod: document.shippingMethod,
    incoterm: document.incoterm,
    carrier: document.carrier,
    trackingNumber: document.trackingNumber,
    notes: document.notes,
    stockPosted: document.stockPosted,
    shippedAt: document.shippedAt,
    shippedBy: head.shippedBy,
    postedAt: document.postedAt,
    postedBy: head.postedBy,
    voidedAt: document.voidedAt,
    voidedBy: head.voidedBy,
    voidReason: document.voidReason,
    linkedDocument: await linkedDocumentRef(
      workspaceId,
      document.linkedDocumentId,
    ),
    task,
    needsApproval,
    approval,
    qualityOn,
    picking,
    lines: lines.map((line) => {
      const detail = details.get(line.id);
      const { item, unit, run, issue } = detail ?? {};
      const runSeen =
        detail?.runProjectId && !hidden.includes(detail.runProjectId);
      const issueSeen =
        detail?.issueProjectId && !hidden.includes(detail.issueProjectId);
      const place = `${line.itemId}|${line.fromBinId ?? ""}`;
      const onWay = onTheWay.has(line.id)
        ? new Map(
            lotsInTransit(document, line, live).map((lot) => [
              lot.lotId,
              lot.quantity,
            ]),
          )
        : null;
      const toPutAway =
        line.inspection === "passed"
          ? new Map(
              lotsToPutAway(line, awayLots).map((lot) => [
                lot.lotId,
                lot.quantity,
              ]),
            )
          : null;
      return {
        id: line.id,
        item:
          item && unit
            ? { ...item, unit: unit.code, decimals: unit.decimals }
            : null,
        description: line.description,
        quantity: plain(line.quantity),
        correctedQuantity:
          line.correctedQuantity === null
            ? null
            : plain(line.correctedQuantity),
        entered:
          line.enteredQuantity !== null && detail?.enteredUnit
            ? {
                quantity: plain(line.enteredQuantity),
                unitId: detail.enteredUnit.id,
                unit: detail.enteredUnit.code,
              }
            : null,
        direction: line.direction,
        fromBin: detail?.fromBin ?? null,
        toBin: detail?.toBin ?? null,
        onHand: line.itemId ? (onHand.get(place) ?? "0") : null,
        reason: detail?.reason ?? null,
        note: line.note,
        moved: movedIds.has(line.id),
        pickState: isPicking ? pickState(line, movedIds as Set<string>) : null,
        arrived: between
          ? addDecimal(
              arrived.get(line.id) ?? "0",
              writtenOff.get(line.id) ?? "0",
            )
          : null,
        inTransit: onTheWay.get(line.id) ?? null,
        lots: line.lots.map((row) => {
          const lotId = row.lotId ?? "";
          const lot = lots.get(lotId);
          return {
            id: row.id,
            lot: lot
              ? {
                  id: lot.id,
                  number: lot.number,
                  status: lot.status,
                  expiresOn: lot.expiresOn,
                }
              : null,
            number: lot?.number ?? row.lotNumber,
            quantity: plain(row.quantity),
            correctedQuantity:
              row.correctedQuantity === null
                ? null
                : plain(row.correctedQuantity),
            onHand: onHand.get(`${place}|${lotId}`) ?? "0",
            inTransit: onWay ? (onWay.get(lotId) ?? "0") : null,
            leftToPutAway: toPutAway ? (toPutAway.get(lotId) ?? "0") : null,
            expiresOn: row.expiresOn,
            manufacturedOn: row.manufacturedOn,
            supplierLot: row.supplierLot,
            properties: row.properties,
            overrideReason: row.overrideReason,
          };
        }),
        canUndo:
          allowedActions.includes("undo_line") &&
          isMoved(line.id) &&
          !wholeOnly,
        inspection: line.inspection
          ? {
              state: line.inspection,
              needsChecklist:
                qualityOn && checklists.has(line.itemId ?? "") && !run,
              putAway: putAway.get(line.id) ?? "0",
              leftToPutAway: leftToPutAway(line, putAway),
              run: run
                ? {
                    id: runSeen ? run.id : null,
                    status: run.status,
                    outcome: run.outcome,
                    taskId: runSeen ? run.taskId : null,
                    projectId: runSeen ? (detail?.runProjectId ?? null) : null,
                  }
                : null,
              issue: issue
                ? {
                    id: issueSeen ? issue.id : null,
                    number: issueSeen ? issue.number : null,
                  }
                : null,
            }
          : null,
      };
    }),
    ...ledger,
    allowedActions,
  };
}
