import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryDocumentLineLotTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  inventoryReasonTable,
  lotTable,
  registerItemTable,
  siteTable,
} from "../database/schema";
import { reversedIds } from "../inventory/ledger";
import { isInventoryAppOn } from "../inventory/platform";
import { correctLine } from "../inventory-document/post";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import {
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requireLotsApp } from "./platform";
import { LOT_NOT_FOUND } from "./queries";
import { lotParam } from "./schema";

// Undoing a lot's scrap in one step: the adjustment line that scrapped it
// is corrected so this lot's part counts as zero, which books the pieces
// back where they were scrapped. Only posted adjustments, never a line
// corrected already. Needs stock:adjust like any correction.

type Variables = BaseVariables & { workspaceId: string };

const MAX_SCRAPS = 20;

async function assertLot(workspaceId: string, lotId: string) {
  const [lot] = await db
    .select({ id: lotTable.id })
    .from(lotTable)
    .where(and(eq(lotTable.id, lotId), eq(lotTable.workspaceId, workspaceId)))
    .limit(1);
  if (!lot) throw new HTTPException(404, { message: LOT_NOT_FOUND });
}

/** The lot's scraps that still count, newest first. */
export async function lotScraps(
  workspaceId: string,
  lotId: string,
  mayAdjust: boolean,
) {
  await assertLot(workspaceId, lotId);
  const rows = await db
    .select({
      ledgerId: inventoryLedgerTable.id,
      quantity: inventoryLedgerTable.quantity,
      postingDate: inventoryLedgerTable.postingDate,
      documentId: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      kind: inventoryDocumentTable.kind,
      status: inventoryDocumentTable.status,
      linked: inventoryDocumentTable.linkedDocumentId,
      lineId: inventoryLedgerTable.documentLineId,
      siteId: siteTable.id,
      siteName: siteTable.name,
      binId: inventoryLedgerTable.binId,
      binCode: registerItemTable.code,
    })
    .from(inventoryLedgerTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .innerJoin(siteTable, eq(siteTable.id, inventoryLedgerTable.siteId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLedgerTable.binId),
    )
    .where(
      and(
        eq(inventoryLedgerTable.workspaceId, workspaceId),
        eq(inventoryLedgerTable.lotId, lotId),
        eq(inventoryLedgerTable.entryType, "scrap"),
        isNull(inventoryLedgerTable.reversesId),
      ),
    )
    .orderBy(desc(inventoryLedgerTable.createdAt))
    .limit(MAX_SCRAPS * 2);
  const reversed = await reversedIds(
    db,
    rows.map((row) => row.ledgerId),
  );
  const live = rows.filter((row) => !reversed.has(row.ledgerId));
  const lineIds = [...new Set(live.flatMap((row) => row.lineId ?? []))];
  const lines = lineIds.length
    ? await db
        .select({
          id: inventoryDocumentLineTable.id,
          corrected: inventoryDocumentLineTable.correctedQuantity,
          reason: inventoryReasonTable.name,
        })
        .from(inventoryDocumentLineTable)
        .leftJoin(
          inventoryReasonTable,
          eq(inventoryReasonTable.id, inventoryDocumentLineTable.reasonId),
        )
        .where(inArray(inventoryDocumentLineTable.id, lineIds))
    : [];
  const lineOf = new Map(lines.map((line) => [line.id, line]));
  const seen = new Set<string>();
  const scraps = [];
  for (const row of live) {
    const key = row.lineId ?? row.ledgerId;
    if (seen.has(key)) continue;
    seen.add(key);
    const line = row.lineId ? lineOf.get(row.lineId) : undefined;
    const quantity = live
      .filter((other) => (other.lineId ?? other.ledgerId) === key)
      .reduce((sum, other) => addDecimal(sum, other.quantity), "0");
    scraps.push({
      documentId: row.documentId,
      number: row.number,
      lineId: row.lineId,
      quantity: addDecimal(
        "0",
        quantity.startsWith("-") ? quantity.slice(1) : quantity,
      ),
      postingDate: row.postingDate,
      site: { id: row.siteId, name: row.siteName },
      bin:
        row.binId && row.binCode ? { id: row.binId, code: row.binCode } : null,
      reason: line?.reason ?? null,
      canUndo:
        mayAdjust &&
        row.kind === "adjustment" &&
        row.status === "posted" &&
        !row.linked &&
        Boolean(line) &&
        line?.corrected === null,
    });
    if (scraps.length === MAX_SCRAPS) break;
  }
  return { scraps };
}

/** Takes one scrap of the lot back. */
export async function undoLotScrap(call: {
  workspaceId: string;
  userId: string;
  lotId: string;
  lineId: string;
  note: string;
  idempotencyKey?: string;
}) {
  await assertLot(call.workspaceId, call.lotId);
  const [line] = await db
    .select({
      id: inventoryDocumentLineTable.id,
      documentId: inventoryDocumentLineTable.documentId,
      quantity: inventoryDocumentLineTable.quantity,
      corrected: inventoryDocumentLineTable.correctedQuantity,
      kind: inventoryDocumentTable.kind,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentLineTable.id, call.lineId),
        eq(inventoryDocumentLineTable.workspaceId, call.workspaceId),
      ),
    )
    .limit(1);
  if (!line || line.kind !== "adjustment") {
    throw new HTTPException(404, { message: "Scrap not found" });
  }
  if (line.corrected !== null) {
    throw new HTTPException(409, {
      message: "This scrap was corrected already. Change it on its document.",
    });
  }
  const lots = await db
    .select({
      id: inventoryDocumentLineLotTable.id,
      lotId: inventoryDocumentLineLotTable.lotId,
      quantity: inventoryDocumentLineLotTable.quantity,
    })
    .from(inventoryDocumentLineLotTable)
    .where(eq(inventoryDocumentLineLotTable.lineId, line.id));
  const mine = lots.find((lot) => lot.lotId === call.lotId);
  if (!mine) throw new HTTPException(404, { message: "Scrap not found" });
  const others = lots.length > 1;
  const rest = addDecimal(line.quantity, `-${mine.quantity}`);
  await correctLine({
    workspaceId: call.workspaceId,
    userId: call.userId,
    documentId: line.documentId,
    lineId: line.id,
    quantity: others && compareDecimal(rest, "0") > 0 ? rest : "0",
    ...(others ? { lots: [{ id: mine.id, quantity: "0" }] } : {}),
    note: call.note,
    idempotencyKey: call.idempotencyKey,
  });
}

// --- Routes -----------------------------------------------------------------

const scrapSchema = z
  .object({
    scraps: z.array(
      z
        .object({
          documentId: z.string(),
          number: z.string(),
          lineId: z.string().nullable(),
          quantity: z.string().openapi({
            description: "Scrapped, in the item's own unit, above zero.",
          }),
          postingDate: z.string(),
          site: z.object({ id: z.string(), name: z.string() }),
          bin: z.object({ id: z.string(), code: z.string() }).nullable(),
          reason: z.string().nullable(),
          canUndo: z.boolean().openapi({
            description:
              "A posted adjustment line never corrected, and you may adjust stock.",
          }),
        })
        .openapi("LotScrap"),
    ),
  })
  .openapi("LotScrapList");

const undoBody = z
  .object({
    note: z.string().trim().min(1).max(2_000).openapi({
      description: "Why: kept on the adjustment's history.",
    }),
    idempotencyKey: z.string().min(8).max(200).optional(),
  })
  .openapi("UndoLotScrapRequest");

const guard = (permission: Record<string, string[]>) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(permission),
    requireLotsApp(),
  ] as const;

const listRoute = createRoute({
  method: "get",
  operationId: "listLotScraps",
  path: "/{workspaceId}/lots/{lotId}/scraps",
  tags: ["Lots"],
  summary: "List a lot's scraps",
  description:
    "The scrap movements of the lot that still count, newest first (at most 20), and whether each can be undone in one step. Needs lot:read and stock:read.",
  middleware: [...guard({ lot: ["read"], stock: ["read"] })] as const,
  request: { params: lotParam },
  responses: {
    200: jsonResponse("The lot's scraps", scrapSchema),
    403: errorResponse("Missing permission, or the Lots app is off"),
    404: errorResponse(LOT_NOT_FOUND),
  },
});

const undoRoute = createRoute({
  method: "post",
  operationId: "undoLotScrap",
  path: "/{workspaceId}/lots/{lotId}/scraps/{lineId}/undo",
  tags: ["Lots"],
  summary: "Undo a lot's scrap",
  description:
    "Corrects the adjustment line that scrapped the lot so the lot's part counts as zero: the pieces are back where they were scrapped. Needs lot:read, stock:read and stock:adjust, and the Inventory app on.",
  middleware: [...guard({ lot: ["read"], stock: ["read", "adjust"] })] as const,
  request: {
    params: lotParam.extend({ lineId: z.string() }),
    body: {
      required: true,
      content: { "application/json": { schema: undoBody } },
    },
  },
  responses: {
    200: jsonResponse("The lot's scraps after the undo", scrapSchema),
    403: errorResponse(
      "Missing permission, or the Lots or Inventory app is off",
    ),
    404: errorResponse("Lot or scrap not found"),
    409: errorResponse("Corrected already, or not possible now"),
  },
});

const mayAdjust = async (c: Context) =>
  (await workspacePermissionChecker(c))({ stock: ["adjust"] });

const lotScrapRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { workspaceId, lotId } = c.req.valid("param");
    return c.json(await lotScraps(workspaceId, lotId, await mayAdjust(c)), 200);
  })
  .openapi(undoRoute, async (c) => {
    const { workspaceId, lotId, lineId } = c.req.valid("param");
    if (!(await isInventoryAppOn(workspaceId))) {
      throw new HTTPException(403, {
        message: "The Inventory app is off (code APP_DISABLED)",
      });
    }
    const body = c.req.valid("json");
    await undoLotScrap({
      workspaceId,
      userId: c.get("userId") as string,
      lotId,
      lineId,
      note: body.note,
      idempotencyKey: body.idempotencyKey,
    });
    return c.json(await lotScraps(workspaceId, lotId, true), 200);
  });

export default lotScrapRoutes;
