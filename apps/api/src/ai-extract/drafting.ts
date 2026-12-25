import { compareDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { type InternalResult, internalApi } from "../ai-build/dispatch";
import db from "../database";
import {
  type DocumentReadingKind,
  inventoryDocumentTable,
  itemTable,
  salesOrderTable,
  salesQuoteTable,
  supplierBillTable,
  supplierQuoteTable,
  unitTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { LOT_RECORD_TYPE } from "../lot/types";
import { assertRecordWriteAccess } from "../record-file/access";
import {
  deleteRecordFile,
  storeRecordFile,
  updateRecordFileMeta,
} from "../record-file/service";
import {
  type Draft,
  type DraftLookups,
  draftRequest,
  requestAnswers,
  supplierQuoteHeader,
} from "./drafts";
import { fieldOf, KINDS } from "./kinds";
import { loadOrder, matchCaller, type OrderMatch, seesPrices } from "./match";
import {
  claimForDraft,
  loadReading,
  purchaseTaxRates,
  type Reading,
  type StoredFile,
  type StoredReading,
  saveReading,
  sourceOf,
  type UndoState,
} from "./service";
import { codeKey } from "./similar";
import { isValueOf } from "./values";

// Making the draft a person checked, and taking it back. Every record is
// made, changed and removed through the API's own routes with the person's
// credentials; the reading only remembers what to undo.

/** The answer to a request as it was, to put back. */
export type RequestSnapshot = {
  header: Record<string, unknown>;
  lines: { id: string; body: Record<string, unknown> }[];
};

export type DraftInput = Draft & {
  lotIds: string[];
  acknowledgedWarnings?: string[];
};

const CERTIFICATE_ROLE = "certificate" as const;

const invalid = (message: string): never => {
  throw new HTTPException(422, { message });
};

/** The refusal of the record's own route, as it answered. */
function refused(
  result: Extract<InternalResult<unknown>, { ok: false }>,
): never {
  const status = result.status as ContentfulStatusCode;
  throw new HTTPException(status, {
    message: result.message,
    ...(result.body
      ? {
          res: new Response(JSON.stringify(result.body), {
            status,
            headers: { "content-type": "application/json" },
          }),
        }
      : {}),
  });
}

/** Only this kind's fields, each of its type, without hidden prices. */
export function cleanValues(
  kind: DocumentReadingKind,
  part: "fields" | "lines",
  values: Record<string, string | null>,
  prices: boolean,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [key, raw] of Object.entries(values)) {
    const field = fieldOf(KINDS[kind][part], key);
    if (!field) invalid(`${key}: not a field of this document`);
    else if (!field.price || prices) {
      const value = raw?.trim() || null;
      if (value && !isValueOf(field.type, value)) {
        invalid(`${key}: not a valid ${field.type}`);
      }
      out[key] = value;
    }
  }
  return out;
}

async function lookupsFor(
  workspaceId: string,
  draft: Draft,
): Promise<DraftLookups> {
  const itemIds = draft.lines.flatMap((line) => line.itemId ?? []);
  const [units, rates, items] = await Promise.all([
    db
      .select({
        id: unitTable.id,
        code: unitTable.code,
        name: unitTable.name,
        standardCode: unitTable.standardCode,
      })
      .from(unitTable)
      .where(
        and(eq(unitTable.workspaceId, workspaceId), eq(unitTable.active, true)),
      ),
    purchaseTaxRates({ workspaceId }),
    itemIds.length > 0
      ? db
          .select({ id: itemTable.id, tracking: itemTable.tracking })
          .from(itemTable)
          .where(
            and(
              eq(itemTable.workspaceId, workspaceId),
              inArray(itemTable.id, [...new Set(itemIds)]),
            ),
          )
      : [],
  ]);
  const tracking = new Map(items.map((item) => [item.id, item.tracking]));
  return {
    unitId: (printed) => {
      const key = codeKey(printed);
      if (!key) return null;
      return (
        units.find((unit) =>
          [unit.code, unit.name, unit.standardCode].some(
            (name) => codeKey(name) === key,
          ),
        )?.id ?? null
      );
    },
    taxCodeId: (percent) =>
      percent
        ? (rates.find((rate) => compareDecimal(rate.percent, percent) === 0)
            ?.id ?? null)
        : null,
    inLots: (itemId, quantity) =>
      tracking.get(itemId) === "batch" ||
      (tracking.get(itemId) === "serial" &&
        compareDecimal(quantity, "1") === 0),
  };
}

const STAMPED = {
  supplier_bill: supplierBillTable,
  supplier_quote: supplierQuoteTable,
  sales_quote: salesQuoteTable,
  sales_order: salesOrderTable,
  inventory_document: inventoryDocumentTable,
} as const;

/** When the record last changed, to notice later work on it. */
async function stampOf(type: string, id: string): Promise<string | null> {
  const table = STAMPED[type as keyof typeof STAMPED];
  if (!table) return null;
  const [row] = await db
    .select({ updatedAt: table.updatedAt })
    .from(table)
    .where(eq(table.id, id))
    .limit(1);
  return row?.updatedAt.toISOString() ?? null;
}

type Made = {
  record: { type: string; id: string };
  files: StoredFile[];
  request: RequestSnapshot | null;
  /** False: the draft is there, its document could not be added to it. */
  fileKept: boolean;
};

async function attach(
  c: Context,
  reading: Reading,
  target: { recordType: string; recordId: string },
  options: { certificate?: boolean } = {},
): Promise<StoredFile | null> {
  const source = await sourceOf(c, reading);
  if (
    source.record?.recordType === target.recordType &&
    source.record.recordId === target.recordId
  ) {
    return null;
  }
  const actorId = c.get("userId") as string;
  const { fileId } = await storeRecordFile({
    workspaceId: reading.workspaceId,
    ...target,
    fileName: reading.fileName,
    mimeType: reading.contentType,
    bytes: await source.bytes(),
    actorId,
  });
  if (options.certificate) {
    await updateRecordFileMeta(
      { workspaceId: reading.workspaceId, ...target },
      fileId,
      { role: CERTIFICATE_ROLE },
      actorId,
    );
  }
  await publishEvent("record.file_added", {
    workspaceId: reading.workspaceId,
    ...target,
    fileId,
    kind: "file",
    userId: actorId,
  });
  return { ...target, fileId };
}

/** The document on a record that is there already; its loss is no failure. */
async function attachIfAble(
  c: Context,
  reading: Reading,
  target: { recordType: string; recordId: string },
): Promise<Pick<Made, "files" | "fileKept">> {
  try {
    const file = await attach(c, reading, target);
    return { files: file ? [file] : [], fileKept: true };
  } catch (error) {
    console.error("A document could not be added to its draft", error);
    return { files: [], fileKept: false };
  }
}

async function addCertificate(
  c: Context,
  reading: Reading,
  lotIds: readonly string[],
): Promise<Made> {
  const ids = [...new Set(lotIds)];
  if (ids.length === 0) invalid("Choose at least one lot");
  const targets = ids.map((recordId) => ({
    recordType: LOT_RECORD_TYPE,
    recordId,
  }));
  for (const target of targets) {
    await assertRecordWriteAccess(c, {
      workspaceId: reading.workspaceId,
      ...target,
      need: "update",
    });
  }
  const files: StoredFile[] = [];
  try {
    for (const target of targets) {
      const file = await attach(c, reading, target, { certificate: true });
      if (file) files.push(file);
    }
  } catch (error) {
    await removeFiles(c, reading.workspaceId, files);
    throw error;
  }
  return {
    record: { type: LOT_RECORD_TYPE, id: ids[0] as string },
    files,
    request: null,
    fileKept: true,
  };
}

async function removeFiles(
  c: Context,
  workspaceId: string,
  files: readonly StoredFile[],
) {
  const userId = c.get("userId") as string;
  for (const { fileId, ...target } of files) {
    const { deleted } = await deleteRecordFile(
      { workspaceId, ...target },
      fileId,
      userId,
    );
    // Not deleted: someone removed it already.
    if (deleted) {
      await publishEvent("record.file_removed", {
        workspaceId,
        ...target,
        fileId,
        userId,
      });
    }
  }
}

type QuoteNow = {
  supplierReference: string | null;
  validUntil: string | null;
  currency: string;
  shippingCost: string | null;
  internalNotes: string | null;
  pricesHidden: boolean;
  lines: {
    id: string;
    supplierPartNumber: string | null;
    supplierNote: string | null;
    noBid: boolean;
    prices: {
      quantity: string;
      unitPrice: string | null;
      setupPrice: string | null;
      leadTimeDays: number | null;
    }[];
  }[];
};

const lineBodyOf = (line: QuoteNow["lines"][number]) => ({
  supplierPartNumber: line.supplierPartNumber,
  supplierNote: line.supplierNote,
  noBid: line.noBid,
  prices: line.prices.map(
    ({ quantity, unitPrice, setupPrice, leadTimeDays }) => ({
      quantity,
      unitPrice,
      ...(unitPrice === null ? {} : { setupPrice, leadTimeDays }),
    }),
  ),
});

/** Fills in the quote a request is waiting for. */
async function answerRequest(
  c: Context,
  reading: Reading,
  draft: Draft,
  order: OrderMatch,
): Promise<Made> {
  const api = internalApi(c);
  const path = `/purchasing/${reading.workspaceId}/quotes/${encodeURIComponent(order.id)}`;
  const now = await api<QuoteNow>("GET", path);
  if (!now.ok) refused(now);
  const before = now.data;
  const answers = requestAnswers(draft).map(({ lineId, body }) => {
    const line = before.lines.find((entry) => entry.id === lineId);
    if (!line) return invalid("A line is not part of the request");
    const given = body.prices as QuoteNow["lines"][number]["prices"];
    const asked = line.prices.map((price) => price.quantity);
    for (const price of given) {
      if (
        !asked.some(
          (quantity) => compareDecimal(quantity, price.quantity) === 0,
        )
      ) {
        invalid(
          `The request asks for ${asked.join(", ")}, not for ${price.quantity}`,
        );
      }
    }
    const current = lineBodyOf(line);
    return {
      lineId,
      body: {
        ...current,
        ...body,
        noBid: false,
        // Quantities the document says nothing about keep their answer.
        prices: current.prices.map(
          (price) =>
            given.find(
              (entry) => compareDecimal(entry.quantity, price.quantity) === 0,
            ) ?? price,
        ),
      },
    };
  });
  if (answers.length === 0) invalid("Match at least one row to the request");
  const snapshot: RequestSnapshot = {
    header: {
      supplierReference: before.supplierReference,
      validUntil: before.validUntil,
      currency: before.currency,
      shippingCost: before.shippingCost ?? "0",
      internalNotes: before.internalNotes,
    },
    lines: answers.flatMap(({ lineId }) => {
      const line = before.lines.find((entry) => entry.id === lineId);
      return line ? [{ id: lineId, body: lineBodyOf(line) }] : [];
    }),
  };
  const steps = [
    () => api("PATCH", path, supplierQuoteHeader(draft)),
    ...answers.map(
      ({ lineId, body }) =>
        () =>
          api("PUT", `${path}/lines/${encodeURIComponent(lineId)}`, body),
    ),
  ];
  for (const [index, step] of steps.entries()) {
    const done = await step();
    if (!done.ok) {
      // All of the answer or none of it.
      if (index > 0) await putBack(api, path, snapshot);
      refused(done);
    }
  }
  return {
    record: { type: "supplier_quote", id: order.id },
    request: snapshot,
    ...(await attachIfAble(c, reading, {
      recordType: "supplier_quote",
      recordId: order.id,
    })),
  };
}

async function putBack(
  api: ReturnType<typeof internalApi>,
  path: string,
  snapshot: RequestSnapshot,
): Promise<Extract<InternalResult<unknown>, { ok: false }> | null> {
  const header = await api("PATCH", path, snapshot.header);
  if (!header.ok) return header;
  for (const { id, body } of snapshot.lines) {
    const line = await api(
      "PUT",
      `${path}/lines/${encodeURIComponent(id)}`,
      body,
    );
    if (!line.ok) return line;
  }
  return null;
}

async function make(
  c: Context,
  reading: Reading,
  input: DraftInput,
): Promise<Made> {
  const { kind, workspaceId } = reading;
  if (kind === "certificate") return addCertificate(c, reading, input.lotIds);
  const spec = KINDS[kind];
  const prices = await seesPrices(c, kind);
  const draft: Draft = {
    ...input,
    values: cleanValues(kind, "fields", input.values, prices),
    lines: input.lines.map((line) => ({
      ...line,
      values: cleanValues(kind, "lines", line.values, prices),
    })),
  };
  let order: OrderMatch | null = null;
  if (draft.orderId) {
    order = await loadOrder(await matchCaller(c), kind, draft.orderId);
    if (!order) throw new HTTPException(404, { message: "Order not found" });
  }
  if (kind === "packing_slip" && order) {
    // The goods are received on the order, by a person: this only files the
    // slip there.
    return {
      record: { type: "purchase_order", id: order.id },
      request: null,
      ...(await fileOnOrder(c, reading, order.id)),
    };
  }
  if (kind === "supplier_quote" && order) {
    return answerRequest(c, reading, draft, order);
  }
  if (kind !== "packing_slip" && !draft.partyId) {
    invalid(`Choose the ${spec.party}`);
  }
  if (kind === "packing_slip") {
    if (!draft.siteId) invalid("Choose the site");
    if (!draft.lines.some((line) => line.itemId)) {
      invalid("Match at least one row to an item");
    }
  }
  const request = draftRequest(
    kind,
    workspaceId,
    draft,
    await lookupsFor(workspaceId, draft),
  );
  if (!request || !spec.makes) return invalid("Nothing to make");
  const created = await internalApi(c)<{ id: string }>("POST", request.path, {
    ...request.body,
    ...(kind === "customer_request" && input.acknowledgedWarnings
      ? { acknowledgedWarnings: input.acknowledgedWarnings }
      : {}),
  });
  if (!created.ok) return refused(created);
  const record = { type: spec.makes, id: created.data.id };
  return {
    record,
    request: null,
    ...(await attachIfAble(c, reading, {
      recordType: record.type,
      recordId: record.id,
    })),
  };
}

/** Someone may receive an order without the right to change it. */
async function fileOnOrder(c: Context, reading: Reading, orderId: string) {
  const target = { recordType: "purchase_order", recordId: orderId };
  try {
    await assertRecordWriteAccess(c, {
      workspaceId: reading.workspaceId,
      ...target,
      need: "update",
    });
  } catch (error) {
    if (error instanceof HTTPException) return { files: [], fileKept: false };
    throw error;
  }
  return attachIfAble(c, reading, target);
}

export async function draftFromReading(
  c: Context,
  id: string,
  input: DraftInput,
): Promise<{ reading: Reading; fileKept: boolean }> {
  const reading = await loadReading(c, id);
  await claimForDraft(reading);
  let made: Made;
  try {
    made = await make(c, reading, input);
  } catch (error) {
    await saveReading(id, { status: "read" });
    throw error;
  }
  const undo: UndoState = {
    stamp: await stampOf(made.record.type, made.record.id),
    files: made.files,
    request: made.request,
  };
  return {
    reading: await saveReading(id, {
      status: "done",
      result: made.record,
      stored: { ...(reading.stored as StoredReading), undo },
    }),
    fileKept: made.fileKept,
  };
}

const CHANGED =
  "It was changed since the draft was made, so it is not taken back. Change or delete it yourself.";

export async function undoDraft(
  c: Context,
  id: string,
  reason: string | null,
): Promise<Reading> {
  const reading = await loadReading(c, id);
  const undo = reading.stored?.undo;
  const { resultRecordType: type, resultRecordId: recordId } = reading;
  if (reading.status !== "done" || !undo || !type || !recordId) {
    throw new HTTPException(409, { message: "There is nothing to undo" });
  }
  const stamp = undo.stamp && (await stampOf(type, recordId));
  if (undo.stamp && stamp && undo.stamp !== stamp) {
    throw new HTTPException(409, { message: CHANGED });
  }
  const { workspaceId, kind } = reading;
  const api = internalApi(c);
  const key = encodeURIComponent(recordId);
  if (undo.stamp && !stamp) {
    // Someone deleted the draft already: only the document is left to free.
  } else if (undo.request) {
    const failed = await putBack(
      api,
      `/purchasing/${workspaceId}/quotes/${key}`,
      undo.request,
    );
    if (failed) refused(failed);
    await removeFiles(c, workspaceId, undo.files);
  } else if (type === LOT_RECORD_TYPE || type === "purchase_order") {
    for (const { recordType, recordId: target } of undo.files) {
      await assertRecordWriteAccess(c, {
        workspaceId,
        recordType,
        recordId: target,
        need: "update",
      });
    }
    await removeFiles(c, workspaceId, undo.files);
  } else {
    const removal = {
      // A bill's number is never given twice: taking one back voids it.
      supplier_bill: () =>
        api("POST", `/finance/workspace/${workspaceId}/bills/${key}/void`, {
          reason: reason?.trim() || "Taken back",
        }),
      supplier_quote: () =>
        api("DELETE", `/purchasing/${workspaceId}/quotes/${key}`),
      customer_request: () =>
        api("DELETE", `/sales/${workspaceId}/quotes/${key}`),
      customer_order: () =>
        api("DELETE", `/sales/${workspaceId}/orders/${key}`),
      packing_slip: () =>
        api("DELETE", `/inventory/${workspaceId}/documents/${key}`),
      certificate: null,
    }[kind];
    const removed = await removal?.();
    if (removed && !removed.ok) refused(removed);
  }
  const { answer, picks } = reading.stored as StoredReading;
  return saveReading(id, {
    status: "read",
    result: null,
    stored: { answer, picks },
  });
}
