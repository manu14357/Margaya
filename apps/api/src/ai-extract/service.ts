import { createHash } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { and, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertAiEnabled } from "../ai/access";
import {
  type AiScope,
  assertProjectInScope,
  projectDataTier,
  resolveAiScope,
} from "../ai/context";
import { isAiError } from "../ai/errors";
import { assertRecordAccess } from "../app-record/access";
import db from "../database";
import {
  type DocumentReadingKind,
  type DocumentReadingStatus,
  documentReadingTable,
  inventoryDocumentTable,
  salesOrderTable,
  salesQuoteTable,
  supplierBillTable,
  supplierQuoteTable,
  taxCodeTable,
} from "../database/schema";
import { openableFile } from "../record-file/open-file";
import { deleteS3Keys } from "../storage/cleanup-assets";
import {
  buildPrivateObjectKey,
  getPrivateObject,
  putPrivateObject,
} from "../storage/s3";
import { sanitizeAttachmentFilename } from "../task-attachment/filename";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { assertWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  documentKindOf,
  MAX_DOCUMENT_BYTES,
  readDocumentText,
} from "./document-text";
import type { RequestSnapshot } from "./drafting";
import { KINDS } from "./kinds";
import {
  type DocumentMatch,
  lineText,
  type MatchCaller,
  matchCaller,
  matchDocument,
  NO_PICKS,
  type Picks,
  seesPrices,
} from "./match";
import {
  type AiCaller,
  type DocumentAnswer,
  MAX_READ_PAGES,
  MAX_READ_PICTURES,
  pickRecords,
  type ReadProgress,
  readFields,
} from "./reading";
import { impliedTaxRate } from "./tax";

// One reading from upload to result: the file is kept private, read on
// request, matched to records with the caller's own rights, and handed to
// drafting.ts once a person has checked it. Only the person who gave the
// document sees its reading, and only while they may still make its draft.

export const READING_NOT_FOUND = "This document is not here any more";
const FILE_GONE = "The document's file is gone. Upload it again.";
/** Unfinished documents one person can keep in a workspace. */
const MAX_UNFINISHED = 50;
const LIST_LIMIT = 20;
const MAX_LINES_TO_PICK = 40;
/** A draft that takes longer than this was cut off; it may be tried again. */
export const DRAFTING_STALE_MS = 2 * 60 * 1000;

export type StoredFile = {
  recordType: string;
  recordId: string;
  fileId: string;
};
export type UndoState = {
  /** The record as it was left; a later change is someone's work. */
  stamp: string | null;
  files: StoredFile[];
  /** What the request's quote held before. */
  request: RequestSnapshot | null;
};
export type StoredReading = {
  answer: DocumentAnswer;
  picks: Picks;
  undo?: UndoState;
};
export type StoredPage = { page: number; width: number; height: number };
type Row = typeof documentReadingTable.$inferSelect;
export type Reading = Omit<Row, "answer" | "pages"> & {
  stored: StoredReading | null;
  pages: StoredPage[];
};

const shape = ({ answer, pages, ...row }: Row): Reading => ({
  ...row,
  stored: (answer as StoredReading | null) ?? null,
  pages: (pages as StoredPage[] | null) ?? [],
});

export type RecordLink = {
  type: string;
  id: string;
  number: string | null;
  title: string;
  path: string;
};

/** The app is on, AI is on for it, and the caller may make its drafts. */
export async function assertKindAllowed(c: Context, kind: DocumentReadingKind) {
  const { app, permission } = KINDS[kind];
  const workspaceId = c.get("workspaceId") as string;
  await assertWorkspaceAppEnabled(workspaceId, app);
  await assertAiEnabled(workspaceId, app);
  if (!(await hasWorkspacePermission(c, permission))) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  // A quote without its prices says nothing.
  if (kind === "supplier_quote" && !(await seesPrices(c, kind))) {
    throw new HTTPException(403, {
      message: "You can't see purchase prices, so you can't add quotes",
    });
  }
}

const mine = (c: Context) =>
  and(
    eq(documentReadingTable.workspaceId, c.get("workspaceId") as string),
    eq(documentReadingTable.createdBy, c.get("userId") as string),
  );

export async function loadReading(c: Context, id: string): Promise<Reading> {
  const [row] = await db
    .select()
    .from(documentReadingTable)
    .where(and(eq(documentReadingTable.id, id), mine(c)))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: READING_NOT_FOUND });
  await assertKindAllowed(c, row.kind);
  return shape(row);
}

/** A record as a link, or null when the caller may not open it. */
export async function recordLink(
  c: Context,
  recordType: string | null,
  recordId: string | null,
): Promise<RecordLink | null> {
  if (!recordType || !recordId) return null;
  try {
    const { summary } = await assertRecordAccess(c, {
      workspaceId: c.get("workspaceId") as string,
      recordType,
      recordId,
      need: "read",
    });
    const { id, number, title, path } = summary;
    return { type: recordType, id, number, title, path };
  } catch (error) {
    if (error instanceof HTTPException) return null;
    throw error;
  }
}

type Source = {
  bytes: () => Promise<Uint8Array>;
  /** The record the file hangs on, when it wasn't uploaded for this. */
  record: { recordType: string; recordId: string } | null;
};

const gone = () => new HTTPException(410, { message: FILE_GONE });

async function objectBytes(key: string): Promise<Uint8Array> {
  try {
    const { body } = await getPrivateObject(key);
    return new Uint8Array(
      await new Response(body as ReadableStream).arrayBuffer(),
    );
  } catch (error) {
    console.error("A document's file could not be read", error);
    throw gone();
  }
}

/** Where the bytes are; a record's file is checked again on every use. */
export async function sourceOf(c: Context, reading: Reading): Promise<Source> {
  if (reading.objectKey) {
    const key = reading.objectKey;
    return { bytes: () => objectBytes(key), record: null };
  }
  if (!reading.sourceFileId) throw gone();
  const file = await openableFile(c, reading.workspaceId, reading.sourceFileId);
  return {
    bytes: () => objectBytes(file.objectKey),
    record: { recordType: file.recordType, recordId: file.recordId },
  };
}

async function assertRoom(c: Context) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(documentReadingTable)
    .where(and(mine(c), ne(documentReadingTable.status, "done")));
  if ((row?.count ?? 0) >= MAX_UNFINISHED) {
    throw new HTTPException(409, {
      message: `You have ${MAX_UNFINISHED} unfinished documents here. Finish or remove some first.`,
    });
  }
}

export async function startReading(
  c: Context,
  input: { kind: DocumentReadingKind } & (
    | { fileName: string; bytes: Uint8Array }
    | { sourceFileId: string }
  ),
): Promise<Reading> {
  const workspaceId = c.get("workspaceId") as string;
  const id = createId();
  await assertRoom(c);
  let bytes: Uint8Array;
  let fileName: string;
  if ("bytes" in input) {
    bytes = input.bytes;
    fileName = sanitizeAttachmentFilename(input.fileName);
  } else {
    const file = await openableFile(c, workspaceId, input.sourceFileId);
    if (file.size > MAX_DOCUMENT_BYTES) {
      throw new HTTPException(413, {
        message: "The file is too large to read",
      });
    }
    bytes = await objectBytes(file.objectKey);
    fileName = file.fileName;
  }
  const type = documentKindOf(bytes);
  if (!type) {
    throw new HTTPException(415, {
      message: "Only PDF files and JPEG or PNG pictures can be read",
    });
  }
  const contentType = type === "pdf" ? "application/pdf" : `image/${type}`;
  let objectKey: string | null = null;
  if ("bytes" in input) {
    objectKey = buildPrivateObjectKey(`document-readings/${workspaceId}/${id}`);
    await putPrivateObject(objectKey, bytes, contentType);
  }
  try {
    const [row] = await db
      .insert(documentReadingTable)
      .values({
        id,
        workspaceId,
        kind: input.kind,
        fileName,
        contentType,
        size: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        objectKey,
        sourceFileId: "sourceFileId" in input ? input.sourceFileId : null,
        createdBy: c.get("userId") as string,
      })
      .returning();
    if (!row) throw new Error("The reading was not saved");
    return shape(row);
  } catch (error) {
    if (objectKey) await deleteS3Keys([objectKey]).catch(() => undefined);
    throw error;
  }
}

export async function listUnfinished(c: Context): Promise<Reading[]> {
  const rows = await db
    .select()
    .from(documentReadingTable)
    .where(and(mine(c), ne(documentReadingTable.status, "done")))
    .orderBy(desc(documentReadingTable.updatedAt))
    .limit(LIST_LIMIT);
  const allowed = new Map<DocumentReadingKind, boolean>();
  for (const { kind } of rows) {
    if (allowed.has(kind)) continue;
    allowed.set(
      kind,
      await assertKindAllowed(c, kind).then(
        () => true,
        (error) => {
          if (error instanceof HTTPException) return false;
          throw error;
        },
      ),
    );
  }
  return rows.filter(({ kind }) => allowed.get(kind)).map(shape);
}

export async function removeReading(c: Context, id: string) {
  const reading = await loadReading(c, id);
  const [row] = await db
    .delete(documentReadingTable)
    .where(
      and(
        eq(documentReadingTable.id, reading.id),
        inArray(documentReadingTable.status, ["uploaded", "read"]),
      ),
    )
    .returning({ objectKey: documentReadingTable.objectKey });
  if (!row) {
    throw new HTTPException(409, {
      message: "A draft was made from this document already",
    });
  }
  if (row.objectKey) await deleteS3Keys([row.objectKey]);
}

/** Records other readings of the same file led to, that the caller can open. */
export async function earlierResults(
  c: Context,
  reading: Pick<Reading, "id" | "sha256" | "workspaceId">,
): Promise<(RecordLink & { at: Date })[]> {
  const rows = await db
    .select({
      type: documentReadingTable.resultRecordType,
      recordId: documentReadingTable.resultRecordId,
      at: documentReadingTable.updatedAt,
    })
    .from(documentReadingTable)
    .where(
      and(
        eq(documentReadingTable.workspaceId, reading.workspaceId),
        eq(documentReadingTable.sha256, reading.sha256),
        eq(documentReadingTable.status, "done"),
        ne(documentReadingTable.id, reading.id),
      ),
    )
    .orderBy(desc(documentReadingTable.updatedAt))
    .limit(5);
  const links = await Promise.all(
    rows.map(async ({ type, recordId, at }) => {
      const link = await recordLink(c, type, recordId);
      return link ? { ...link, at } : null;
    }),
  );
  return links.filter((link) => link !== null);
}

/** Readings this server works on now, so a double click pays once. */
const inWork = new Map<string, ReadProgress>();

/** How far a reading is; null when this server is not working on it. */
export const readingProgress = (id: string): ReadProgress | null =>
  inWork.get(id) ?? null;

/** The projects and tier of what goes to the model, or a refusal. */
async function aiCallerFor(
  c: Context,
  kind: DocumentReadingKind,
  scope: AiScope,
  projectId: string | null | undefined,
): Promise<AiCaller> {
  if (projectId) assertProjectInScope(scope, projectId);
  return {
    scope,
    app: KINDS[kind].app,
    projectIds: projectId ? [projectId] : [],
    dataTier: projectId ? projectDataTier(scope, projectId) : "private",
    signal: c.req.raw.signal,
  };
}

/** What the file's record says about the document, before anyone looks. */
async function hintsOf(c: Context, reading: Reading, source: Source) {
  const { record } = source;
  if (!record) return {};
  const { recordType, recordId } = record;
  const party = KINDS[reading.kind].party;
  if (recordType === party) return { partyId: recordId };
  if (recordType === "purchase_order" && reading.kind !== "supplier_quote") {
    return { orderId: recordId };
  }
  if (recordType === "supplier_quote" && reading.kind === "supplier_quote") {
    const caller = await matchCaller(c);
    const quote = await caller.api<{ rfq: unknown; supplier: { id: string } }>(
      "GET",
      `/purchasing/${reading.workspaceId}/quotes/${recordId}`,
    );
    if (!quote.ok) return {};
    return quote.data.rfq
      ? { orderId: recordId }
      : { partyId: quote.data.supplier.id };
  }
  return {};
}

export async function readReading(c: Context, id: string): Promise<Reading> {
  const reading = await loadReading(c, id);
  if (reading.status !== "uploaded" && reading.status !== "read") {
    throw new HTTPException(409, {
      message: "A draft was made from this document already",
    });
  }
  if (inWork.has(id)) {
    throw new HTTPException(409, { message: "This document is being read" });
  }
  inWork.set(id, { done: 0, total: 1 });
  try {
    const source = await sourceOf(c, reading);
    const scope = await resolveAiScope(c);
    const projectId = source.record
      ? (
          await assertRecordAccess(c, {
            workspaceId: reading.workspaceId,
            ...source.record,
            need: "read",
          })
        ).summary.projectId
      : null;
    const ai = await aiCallerFor(c, reading.kind, scope, projectId);
    const content = await readDocumentText(await source.bytes(), {
      maxPages: MAX_READ_PAGES,
      maxImages: MAX_READ_PICTURES,
    });
    const answer = await readFields(ai, reading.kind, content, (now) =>
      inWork.set(id, now),
    );
    const picks = await suggestRecords(
      c,
      ai,
      reading.kind,
      answer,
      await hintsOf(c, reading, source),
    );
    const [row] = await db
      .update(documentReadingTable)
      .set({
        status: "read",
        pageCount: content.pageCount,
        pages: content.pages.map(({ page, width, height }) => ({
          page,
          width,
          height,
        })) satisfies StoredPage[],
        answer: { answer, picks } satisfies StoredReading,
      })
      .where(
        and(
          eq(documentReadingTable.id, id),
          inArray(documentReadingTable.status, ["uploaded", "read"]),
        ),
      )
      .returning();
    if (!row) throw new HTTPException(404, { message: READING_NOT_FOUND });
    return shape(row);
  } finally {
    inWork.delete(id);
  }
}

/** Asks the model which candidate is meant where code found no match. */
async function suggestRecords(
  c: Context,
  ai: AiCaller,
  kind: DocumentReadingKind,
  answer: DocumentAnswer,
  hints: { partyId?: string; orderId?: string },
): Promise<Picks> {
  const caller = await matchCaller(c);
  const match = await matchDocument(caller, kind, answer, hints);
  const order = match.order.details;
  // An order's lines go to the model only when AI may read its project.
  const projectId = order?.projectId ?? null;
  const mayReadOrder = !projectId || ai.scope.projectIds.has(projectId);
  const name = answer.fields.find(({ key }) => key === "party_name")?.text;
  const questions: {
    row: number | null;
    about: string;
    candidates: { id: string; label: string }[];
  }[] = [];
  if (!match.party.id && match.party.candidates.length > 0 && name) {
    questions.push({
      row: null,
      about: `the company "${name.slice(0, 200)}"`,
      candidates: match.party.candidates.map((party) => ({
        id: party.id,
        label: party.name,
      })),
    });
  }
  for (const [row, line] of match.lines.entries()) {
    const read = answer.lines[row];
    if (line.source || !read || questions.length > MAX_LINES_TO_PICK) continue;
    const candidates = order
      ? mayReadOrder
        ? line.orderLineIds.flatMap((id) => {
            const own = order.lines.find((entry) => entry.id === id);
            return own
              ? [
                  {
                    id,
                    label: [own.itemNumber, own.partNumber, own.description]
                      .filter(Boolean)
                      .join(" · ")
                      .slice(0, 300),
                  },
                ]
              : [];
          })
        : []
      : line.items.map((item) => ({
          id: item.id,
          label: `${item.number} · ${item.name}`.slice(0, 300),
        }));
    if (candidates.length > 0) {
      questions.push({ row, about: lineText(read).slice(0, 400), candidates });
    }
  }
  if (questions.length === 0) return NO_PICKS;
  const orderTier =
    projectId && mayReadOrder ? projectDataTier(ai.scope, projectId) : null;
  try {
    const picked = await pickRecords(
      projectId && mayReadOrder
        ? {
            ...ai,
            projectIds: [...new Set([...ai.projectIds, projectId])],
            dataTier: orderTier === "restricted" ? "restricted" : ai.dataTier,
          }
        : ai,
      questions,
    );
    const picks: Picks = { party: null, lines: {} };
    for (const [index, id] of picked) {
      const row = questions[index]?.row;
      if (row === null) picks.party = id;
      else if (row !== undefined) picks.lines[String(row)] = id;
    }
    return picks;
  } catch (error) {
    // The document is read; without suggestions a person picks from the list.
    if (isAiError(error)) return NO_PICKS;
    throw error;
  }
}

const sameText = (column: Parameters<typeof eq>[0], value: string) =>
  sql`lower(${column}) = ${value.trim().toLowerCase()}`;

/** Records of the same party that already carry this document's number. */
async function sameReference(
  c: Context,
  kind: DocumentReadingKind,
  party: { id: string; name: string } | null,
  reference: string | null,
): Promise<RecordLink[]> {
  const makes = KINDS[kind].makes;
  if (!party || !reference?.trim() || !makes) return [];
  const workspaceId = c.get("workspaceId") as string;
  const query = {
    supplier_bill: () =>
      db
        .select({ id: supplierBillTable.id })
        .from(supplierBillTable)
        .where(
          and(
            eq(supplierBillTable.workspaceId, workspaceId),
            eq(supplierBillTable.supplierId, party.id),
            eq(supplierBillTable.kind, "bill"),
            ne(supplierBillTable.status, "void"),
            sameText(supplierBillTable.supplierReference, reference),
          ),
        )
        .limit(3),
    supplier_quote: () =>
      db
        .select({ id: supplierQuoteTable.id })
        .from(supplierQuoteTable)
        .where(
          and(
            eq(supplierQuoteTable.workspaceId, workspaceId),
            eq(supplierQuoteTable.supplierId, party.id),
            ne(supplierQuoteTable.status, "cancelled"),
            sameText(supplierQuoteTable.supplierReference, reference),
          ),
        )
        .limit(3),
    customer_request: () =>
      db
        .select({ id: salesQuoteTable.id })
        .from(salesQuoteTable)
        .where(
          and(
            eq(salesQuoteTable.workspaceId, workspaceId),
            eq(salesQuoteTable.customerId, party.id),
            sameText(salesQuoteTable.reference, reference),
          ),
        )
        .limit(3),
    customer_order: () =>
      db
        .select({ id: salesOrderTable.id })
        .from(salesOrderTable)
        .where(
          and(
            eq(salesOrderTable.workspaceId, workspaceId),
            eq(salesOrderTable.customerId, party.id),
            ne(salesOrderTable.status, "cancelled"),
            sameText(salesOrderTable.customerPo, reference),
          ),
        )
        .limit(3),
    packing_slip: () =>
      db
        .select({ id: inventoryDocumentTable.id })
        .from(inventoryDocumentTable)
        .where(
          and(
            eq(inventoryDocumentTable.workspaceId, workspaceId),
            eq(inventoryDocumentTable.kind, "receipt"),
            isNull(inventoryDocumentTable.voidedAt),
            sameText(inventoryDocumentTable.partnerName, party.name),
            sameText(inventoryDocumentTable.reference, reference),
          ),
        )
        .limit(3),
    certificate: async () => [],
  }[kind];
  const rows = await query();
  const links = await Promise.all(
    rows.map(({ id }) => recordLink(c, makes, id)),
  );
  return links.filter((link) => link !== null);
}

export type ReadingMatch = DocumentMatch & {
  /** Records that already carry this document's number. */
  existing: RecordLink[];
  /** Rates a purchase tax code exists for, on bills. */
  taxRates: string[];
  /** The one rate the document's totals say, when its rows name none. */
  taxRate: string | null;
};

export async function matchReading(
  c: Context,
  id: string,
  chosen: { partyId?: string; orderId?: string; reference?: string },
): Promise<ReadingMatch> {
  const reading = await loadReading(c, id);
  if (!reading.stored) {
    throw new HTTPException(409, { message: "This document is not read yet" });
  }
  const { answer, picks } = reading.stored;
  // Without a choice, the record the file hangs on says whose it is.
  const hints =
    chosen.partyId === undefined && chosen.orderId === undefined
      ? await hintsOf(c, reading, await sourceOf(c, reading))
      : {};
  const caller = await matchCaller(c);
  const match = await matchDocument(
    caller,
    reading.kind,
    answer,
    { ...hints, ...chosen },
    picks,
  );
  const party =
    match.party.candidates.find((entry) => entry.id === match.party.id) ?? null;
  const reference =
    chosen.reference ??
    answer.fields.find((field) => field.key === "reference")?.value ??
    null;
  const [existing, rates] = await Promise.all([
    sameReference(c, reading.kind, party, reference),
    reading.kind === "supplier_bill" ? purchaseTaxRates(caller) : [],
  ]);
  return {
    ...match,
    existing,
    taxRates: rates.map((rate) => rate.percent),
    taxRate: impliedTaxRate(
      answer,
      rates.map((rate) => rate.percent),
    ),
  };
}

/** The purchase tax codes in use; two with one rate leave the choice open. */
export async function purchaseTaxRates(
  caller: Pick<MatchCaller, "workspaceId">,
): Promise<{ id: string; percent: string }[]> {
  const rows = await db
    .select({
      id: taxCodeTable.id,
      percent: sql<string>`trim_scale(${taxCodeTable.ratePercent})::text`,
    })
    .from(taxCodeTable)
    .where(
      and(
        eq(taxCodeTable.workspaceId, caller.workspaceId),
        eq(taxCodeTable.active, true),
        inArray(taxCodeTable.appliesTo, ["purchase", "both"]),
      ),
    );
  return rows.filter(
    (row) => rows.filter((other) => other.percent === row.percent).length === 1,
  );
}

/** Takes a read document for its draft, once; 409 for a second click. */
export async function claimForDraft(reading: Reading) {
  const stale = new Date(Date.now() - DRAFTING_STALE_MS);
  const [row] = await db
    .update(documentReadingTable)
    .set({ status: "drafting" })
    .where(
      and(
        eq(documentReadingTable.id, reading.id),
        or(
          eq(documentReadingTable.status, "read"),
          and(
            eq(documentReadingTable.status, "drafting"),
            lt(documentReadingTable.updatedAt, stale),
          ),
        ),
      ),
    )
    .returning({ id: documentReadingTable.id });
  if (!row) {
    throw new HTTPException(409, {
      message:
        reading.status === "uploaded"
          ? "This document is not read yet"
          : "A draft was made from this document already",
    });
  }
}

export async function saveReading(
  id: string,
  set: {
    status: DocumentReadingStatus;
    stored?: StoredReading;
    result?: { type: string; id: string } | null;
  },
): Promise<Reading> {
  const [row] = await db
    .update(documentReadingTable)
    .set({
      status: set.status,
      ...(set.stored ? { answer: set.stored } : {}),
      ...(set.result !== undefined
        ? {
            resultRecordType: set.result?.type ?? null,
            resultRecordId: set.result?.id ?? null,
          }
        : {}),
    })
    .where(eq(documentReadingTable.id, id))
    .returning();
  if (!row) throw new HTTPException(404, { message: READING_NOT_FOUND });
  return shape(row);
}
