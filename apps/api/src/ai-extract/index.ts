import { readFile } from "node:fs/promises";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { DocumentReadingKind } from "../database/schema";
import { receiveUpload } from "../import-run/upload";
import { apiRouter, type BaseVariables } from "../openapi";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { MAX_DOCUMENT_BYTES, renderDocumentPage } from "./document-text";
import { draftFromReading, undoDraft } from "./drafting";
import { fieldOf, KINDS } from "./kinds";
import { seesPrices } from "./match";
import {
  deleteRoute,
  draftRoute,
  fromFileRoute,
  getRoute,
  listRoute,
  matchRoute,
  pageRoute,
  readRoute,
  undoRoute,
  uploadRoute,
} from "./routes";
import {
  assertKindAllowed,
  earlierResults,
  listUnfinished,
  loadReading,
  matchReading,
  READING_NOT_FOUND,
  type Reading,
  readingProgress,
  readReading,
  recordLink,
  removeReading,
  sourceOf,
  startReading,
} from "./service";

// Reading documents into drafts: bills, quotes, orders, certificates and
// packing slips. What each route does is in service.ts and drafting.ts.

/** What taking a draft back needs; undo is only offered with it. */
const UNDO_NEEDS: Record<DocumentReadingKind, Record<string, string[]>> = {
  supplier_bill: { supplier_bill: ["void"] },
  supplier_quote: { rfq: ["delete"] },
  customer_request: { sales_quote: ["delete"] },
  customer_order: { sales_order: ["delete"] },
  certificate: { lot: ["update"] },
  packing_slip: { stock: ["move"] },
};

async function mayUndo(c: Context, reading: Reading) {
  const undo = reading.stored?.undo;
  if (reading.status !== "done" || !undo) return false;
  if (undo.request) return hasWorkspacePermission(c, { rfq: ["update"] });
  if (reading.resultRecordType === "purchase_order") {
    return hasWorkspacePermission(c, { purchase_order: ["update"] });
  }
  return hasWorkspacePermission(c, UNDO_NEEDS[reading.kind]);
}

async function toReading(c: Context, reading: Reading) {
  const [prices, earlier, result, canUndo] = await Promise.all([
    seesPrices(c, reading.kind),
    earlierResults(c, reading),
    recordLink(c, reading.resultRecordType, reading.resultRecordId),
    mayUndo(c, reading),
  ]);
  const spec = KINDS[reading.kind];
  const answer = reading.stored?.answer;
  const shown = (part: "fields" | "lines", key: string) =>
    prices || !fieldOf(spec[part], key)?.price;
  return {
    id: reading.id,
    kind: reading.kind,
    status: reading.status,
    fileName: reading.fileName,
    contentType: reading.contentType,
    size: reading.size,
    pageCount: reading.pageCount,
    pages: reading.pages,
    looksLike: answer?.looksLike ?? null,
    truncated: answer?.truncated ?? false,
    fields: (answer?.fields ?? []).filter(({ key }) => shown("fields", key)),
    lines: (answer?.lines ?? []).map(({ place, cells }) => ({
      place,
      cells: cells.filter(({ key }) => shown("lines", key)),
    })),
    earlier,
    result,
    canUndo,
    progress: readingProgress(reading.id),
    createdAt: reading.createdAt,
    updatedAt: reading.updatedAt,
  };
}

const aiExtract = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(uploadRoute, async (c) => {
    const { kind, fileName } = c.req.valid("query");
    await assertKindAllowed(c, kind);
    const upload = await receiveUpload(c, MAX_DOCUMENT_BYTES);
    try {
      const reading = await startReading(c, {
        kind,
        fileName,
        bytes: await readFile(upload.path),
      });
      return c.json(await toReading(c, reading), 201);
    } finally {
      await upload.dispose();
    }
  })
  .openapi(fromFileRoute, async (c) => {
    const { kind, fileId } = c.req.valid("json");
    await assertKindAllowed(c, kind);
    const reading = await startReading(c, { kind, sourceFileId: fileId });
    return c.json(await toReading(c, reading), 201);
  })
  .openapi(listRoute, async (c) => {
    const readings = await listUnfinished(c);
    return c.json(
      {
        readings: readings.map(({ id, kind, status, fileName, updatedAt }) => ({
          id,
          kind,
          status,
          fileName,
          updatedAt,
        })),
      },
      200,
    );
  })
  .openapi(getRoute, async (c) =>
    c.json(
      await toReading(c, await loadReading(c, c.req.valid("param").readingId)),
      200,
    ),
  )
  .openapi(readRoute, async (c) =>
    c.json(
      await toReading(c, await readReading(c, c.req.valid("param").readingId)),
      200,
    ),
  )
  .openapi(pageRoute, async (c) => {
    const { readingId, page } = c.req.valid("param");
    const reading = await loadReading(c, readingId);
    const source = await sourceOf(c, reading);
    const tag = `"${reading.sha256.slice(0, 32)}-${page}"`;
    const headers = {
      // Private: a shared cache must not keep someone's document.
      "cache-control": "private, max-age=3600",
      etag: tag,
      "x-content-type-options": "nosniff",
    };
    if (c.req.header("if-none-match") === tag) {
      return c.body(null, 304, headers) as never;
    }
    const picture = await renderDocumentPage(await source.bytes(), page);
    if (!picture) throw new HTTPException(404, { message: READING_NOT_FOUND });
    return c.body(new Uint8Array(picture.bytes), 200, {
      ...headers,
      "content-type": "image/png",
    });
  })
  .openapi(matchRoute, async (c) =>
    c.json(
      await matchReading(
        c,
        c.req.valid("param").readingId,
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(draftRoute, async (c) => {
    const { reading, fileKept } = await draftFromReading(
      c,
      c.req.valid("param").readingId,
      c.req.valid("json"),
    );
    return c.json({ reading: await toReading(c, reading), fileKept }, 200);
  })
  .openapi(undoRoute, async (c) => {
    const reading = await undoDraft(
      c,
      c.req.valid("param").readingId,
      c.req.valid("json").reason,
    );
    return c.json(await toReading(c, reading), 200);
  })
  .openapi(deleteRoute, async (c) => {
    await removeReading(c, c.req.valid("param").readingId);
    return c.body(null, 204);
  });

export default aiExtract;
