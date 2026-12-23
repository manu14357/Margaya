import { eq, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  type InventoryDocumentKind,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
} from "../database/schema";
import { type Executor, loadStockSites } from "../inventory/catalog";
import { removeRecordData } from "../inventory/platform";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import { loadWorkspaceTask, TASK_NOT_FOUND } from "../record-link/service";
import {
  assertTransition,
  type PostingContext,
  withSafePosting,
} from "../utils/posting";
import { replaceLineLots } from "./line-lots";
import {
  type DocumentRow,
  type LineInput,
  type LineRow,
  prepareLines,
  usualBins,
} from "./lines";
import { type DocumentRef, lineOf, onDocument, refOf } from "./post";
import { documentMachine } from "./status";
import {
  changedAfterCommit,
  insertDocument,
  insertLines,
  type NewDocument,
  setDocument,
  writeHistory,
} from "./store";
import { CHOOSABLE_PURPOSES, type DocumentPurpose } from "./types";

// Drafts: everything about a document may change until it posts, and a
// draft may be deleted. Each write holds the document's lock, so an edit
// never slips in beside a posting.

export type DocumentFields = Pick<
  NewDocument,
  | "purpose"
  | "reference"
  | "partnerName"
  | "shippingMethod"
  | "incoterm"
  | "carrier"
  | "trackingNumber"
  | "notes"
>;

export type CreateDraftInput = DocumentFields & {
  workspaceId: string;
  userId: string | null;
  kind: InventoryDocumentKind;
  siteId: string;
  toSiteId?: string | null;
  taskId?: string | null;
  /** Taken from the sequence already, by a caller that holds stock locks. */
  number?: string;
  lines: readonly LineInput[];
};

const bad = (message: string) => new HTTPException(400, { message });

async function assertSites(
  executor: Executor,
  workspaceId: string,
  siteIds: readonly (string | null | undefined)[],
) {
  const ids = siteIds.filter((id): id is string => Boolean(id));
  const sites = await loadStockSites(executor, workspaceId, ids);
  for (const id of ids) {
    const site = sites.get(id);
    if (!site) throw bad("Site not found");
    if (site.archived) throw bad(`${site.name} is archived`);
  }
}

function assertPurpose(
  kind: InventoryDocumentKind,
  purpose: DocumentPurpose | null | undefined,
) {
  if (purpose && !CHOOSABLE_PURPOSES[kind].includes(purpose)) {
    throw bad(`purpose: not one a ${kind} can have`);
  }
}

/**
 * A draft in the caller's transaction, with its lines checked. Kanban cards
 * and other code of the app use this; `createDraft` is the route's.
 */
export async function createDraftIn(
  context: PostingContext,
  input: CreateDraftInput,
): Promise<{ document: DocumentRow; lines: LineRow[] }> {
  const { tx } = context;
  const { workspaceId, kind, siteId } = input;
  const toSiteId =
    kind === "transfer" && input.toSiteId !== siteId
      ? (input.toSiteId ?? null)
      : null;
  await assertSites(tx, workspaceId, [siteId, toSiteId]);
  const rows = await prepareLines(
    tx,
    { workspaceId, kind, siteId, toSiteId },
    input.lines,
  );
  const created = await insertDocument(tx, { ...input, toSiteId }, rows);
  changedAfterCommit(context, workspaceId);
  return created;
}

export async function createDraft(
  input: CreateDraftInput & {
    userId: string;
    idempotencyKey?: string | null;
    hiddenProjectIds: readonly string[];
  },
): Promise<DocumentRef> {
  if (input.kind === "issue") {
    throw bad("kind: a work order issues its own material");
  }
  assertPurpose(input.kind, input.purpose);
  if (input.taskId) {
    const task = await loadWorkspaceTask(db, input.workspaceId, input.taskId);
    if (!task || input.hiddenProjectIds.includes(task.projectId)) {
      throw new HTTPException(404, { message: TASK_NOT_FOUND });
    }
  }
  const { result } = await withSafePosting(
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      scope: "inventory.document_create",
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: "new",
      idempotencyKey: input.idempotencyKey,
      lock: async () => ({}),
    },
    async (_row, context) =>
      refOf((await createDraftIn(context, input)).document),
  );
  return result;
}

const HEADER_FIELDS = [
  "purpose",
  "reference",
  "partnerName",
  "shippingMethod",
  "carrier",
  "trackingNumber",
  "notes",
] as const;

export function updateDraft(input: {
  workspaceId: string;
  userId: string;
  documentId: string;
  fields: Partial<DocumentFields> & {
    siteId?: string;
    toSiteId?: string | null;
  };
}): Promise<DocumentRef> {
  return onDocument(
    input,
    "inventory.document_edit",
    async (document, lines, context) => {
      const { tx } = context;
      const { workspaceId, fields, userId } = input;
      assertTransition(documentMachine, document.status, "edit");
      assertPurpose(document.kind, fields.purpose);
      const values: Partial<typeof inventoryDocumentTable.$inferInsert> = {};
      const changes: Record<string, unknown> = {};
      for (const key of HEADER_FIELDS) {
        const value = fields[key];
        if (value === undefined) continue;
        const next = value?.trim() || null;
        if (next === document[key]) continue;
        values[key] = next;
        changes[key] = { from: document[key], to: next };
      }
      if (
        fields.incoterm !== undefined &&
        fields.incoterm !== document.incoterm
      ) {
        values.incoterm = fields.incoterm;
        changes.incoterm = { from: document.incoterm, to: fields.incoterm };
      }
      const siteId = fields.siteId ?? document.siteId ?? "";
      const asked =
        fields.toSiteId === undefined ? document.toSiteId : fields.toSiteId;
      const toSiteId =
        document.kind === "transfer" && asked !== siteId ? asked : null;
      const moved =
        siteId !== document.siteId || toSiteId !== document.toSiteId;
      if (moved) {
        await assertSites(tx, workspaceId, [siteId, toSiteId]);
        values.siteId = siteId;
        values.toSiteId = toSiteId;
        const sites = await loadStockSites(
          tx,
          workspaceId,
          [document.siteId, document.toSiteId, siteId, toSiteId].flatMap(
            (id) => id ?? [],
          ),
        );
        const name = (id: string | null) =>
          id ? (sites.get(id)?.name ?? null) : null;
        if (siteId !== document.siteId) {
          changes.site = { from: name(document.siteId), to: name(siteId) };
        }
        if (toSiteId !== document.toSiteId) {
          changes.toSite = {
            from: name(document.toSiteId),
            to: name(toSiteId),
          };
        }
        await moveLines(tx, document, lines, siteId, toSiteId);
      }
      if (Object.keys(values).length === 0) return refOf(document);
      await setDocument(tx, document, values);
      await writeHistory(tx, document, userId, "updated", changes);
      changedAfterCommit(context, workspaceId);
      return refOf(document);
    },
  );
}

/** A document that changed site takes the usual bins of the new one. */
async function moveLines(
  tx: PostingContext["tx"],
  document: DocumentRow,
  lines: readonly LineRow[],
  siteId: string,
  toSiteId: string | null,
) {
  const arrivesAt = toSiteId ?? siteId;
  const inSite = document.kind === "transfer" && !toSiteId;
  const usual = await usualBins(
    tx,
    document.workspaceId,
    lines.flatMap((line) =>
      line.itemId
        ? [
            { itemId: line.itemId, siteId, use: "out" as const },
            { itemId: line.itemId, siteId: arrivesAt, use: "in" as const },
          ]
        : [],
    ),
  );
  const { kind } = document;
  for (const line of lines) {
    if (!line.itemId) continue;
    const from =
      kind === "shipment" ||
      kind === "transfer" ||
      (kind === "adjustment" && line.direction === "out");
    const to =
      kind === "receipt" ||
      (kind === "transfer" && !inSite) ||
      (kind === "adjustment" && line.direction === "in");
    await tx
      .update(inventoryDocumentLineTable)
      .set({
        fromBinId: from ? usual.outgoing(line.itemId, siteId) : null,
        toBinId: to ? usual.incoming(line.itemId, arrivesAt) : null,
        updatedAt: new Date(),
      })
      .where(eq(inventoryDocumentLineTable.id, line.id));
  }
}

const placeOf = (document: DocumentRow) => ({
  workspaceId: document.workspaceId,
  kind: document.kind,
  siteId: document.siteId ?? "",
  toSiteId: document.toSiteId,
});

export function addLines(input: {
  workspaceId: string;
  userId: string;
  documentId: string;
  lines: readonly LineInput[];
}): Promise<DocumentRef> {
  return onDocument(
    input,
    "inventory.lines_add",
    async (document, lines, context) => {
      const { tx } = context;
      assertTransition(documentMachine, document.status, "edit");
      const [last] = await tx
        .select({ position: max(inventoryDocumentLineTable.position) })
        .from(inventoryDocumentLineTable)
        .where(eq(inventoryDocumentLineTable.documentId, document.id));
      const rows = await prepareLines(
        tx,
        placeOf(document),
        input.lines,
        Math.max(lines.length, (last?.position ?? -1) + 1),
      );
      await insertLines(tx, document, rows);
      await touch(context, document, input.userId, "lines_added", rows.length);
      return refOf(document);
    },
  );
}

export function updateLine(input: {
  workspaceId: string;
  userId: string;
  documentId: string;
  lineId: string;
  patch: Partial<LineInput>;
}): Promise<DocumentRef> {
  return onDocument(
    input,
    "inventory.line_edit",
    async (document, lines, context) => {
      const { tx } = context;
      const { patch } = input;
      assertTransition(documentMachine, document.status, "edit");
      const line = lineOf(lines, input.lineId);
      const itemId = patch.itemId ?? line.itemId;
      if (!itemId) throw bad("itemId: choose an item");
      const otherItem = itemId !== line.itemId;
      const direction = patch.direction ?? line.direction;
      // Another item, or the other way round: its usual bin, unless given.
      const fresh = otherItem || direction !== line.direction;
      const unitId =
        patch.unitId !== undefined
          ? patch.unitId
          : otherItem
            ? null
            : line.enteredUnitId;
      const [row] = await prepareLines(
        tx,
        placeOf(document),
        [
          {
            itemId,
            quantity:
              patch.quantity ??
              (unitId && line.enteredQuantity
                ? line.enteredQuantity
                : line.quantity),
            unitId,
            direction,
            fromBinId:
              patch.fromBinId !== undefined
                ? patch.fromBinId
                : fresh
                  ? undefined
                  : line.fromBinId,
            toBinId:
              patch.toBinId !== undefined
                ? patch.toBinId
                : fresh
                  ? undefined
                  : line.toBinId,
            reasonId:
              patch.reasonId !== undefined ? patch.reasonId : line.reasonId,
            note: patch.note !== undefined ? patch.note : line.note,
            sourceLineId: line.sourceLineId,
            lots: patch.lots,
          },
        ],
        0,
      );
      if (!row) throw new Error("prepareLines returned nothing");
      const { lots = [], ...values } = row;
      await tx
        .update(inventoryDocumentLineTable)
        .set({ ...values, position: line.position, updatedAt: new Date() })
        .where(eq(inventoryDocumentLineTable.id, line.id));
      // Lots belong to the item and the way it goes.
      if (patch.lots || fresh) {
        await replaceLineLots(tx, document.workspaceId, line.id, lots);
      }
      await touch(context, document, input.userId, "line_changed", 1);
      return refOf(document);
    },
  );
}

export function deleteLine(input: {
  workspaceId: string;
  userId: string;
  documentId: string;
  lineId: string;
}): Promise<DocumentRef> {
  return onDocument(
    input,
    "inventory.line_delete",
    async (document, lines, context) => {
      assertTransition(documentMachine, document.status, "edit");
      const line = lineOf(lines, input.lineId);
      await context.tx
        .delete(inventoryDocumentLineTable)
        .where(eq(inventoryDocumentLineTable.id, line.id));
      await touch(context, document, input.userId, "line_removed", 1);
      return refOf(document);
    },
  );
}

async function touch(
  context: PostingContext,
  document: DocumentRow,
  userId: string,
  action: string,
  lines: number,
) {
  await setDocument(context.tx, document, {});
  await writeHistory(context.tx, document, userId, action, { lines });
  changedAfterCommit(context, document.workspaceId);
}

export function deleteDraft(input: {
  workspaceId: string;
  userId: string;
  documentId: string;
}): Promise<DocumentRef> {
  return onDocument(
    input,
    "inventory.document_delete",
    async (document, _lines, context) => {
      const { tx } = context;
      assertTransition(documentMachine, document.status, "delete");
      await tx
        .delete(inventoryDocumentTable)
        .where(eq(inventoryDocumentTable.id, document.id));
      await removeRecordData(tx, {
        workspaceId: document.workspaceId,
        recordType: STOCK_DOCUMENT_RECORD_TYPE,
        recordId: document.id,
      });
      await writeHistory(tx, document, input.userId, "deleted", {
        number: document.number,
      });
      changedAfterCommit(context, document.workspaceId);
      return refOf(document);
    },
  );
}
