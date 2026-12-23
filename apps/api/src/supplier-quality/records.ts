import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type AppRecordSummary,
  type RecordViewer,
  registerAppRecordType,
  registerRecordPdfDocument,
} from "../app-record/registry";
import db from "../database";
import {
  customerTable,
  inspectionLotTable,
  inventoryDocumentLineLotTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  itemTable,
  lotTable,
  qualityIssueTable,
  type ScarSection,
  salesOrderTable,
  supplierCarTable,
  supplierTable,
  taskTable,
  userTable,
  workOrderTable,
} from "../database/schema";
import { STOCK_DOCUMENT_RECORD_TYPE } from "../inventory/types";
import type { PdfBlock, PdfLabel, PdfSpec } from "../pdf/spec";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { escapeLikePattern } from "../search/like-pattern";
import { listSignatures } from "../signature/service";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { SCAR_NOT_FOUND, scarDetail } from "./scars";
import { SCAR_RECORD_TYPE } from "./types";

// The SCAR as an app record (history, search, task links, files) with its
// PDF, and the certificate of conformance on work orders and shipments.

const SEARCH_MAX = 50;

function selectScars(where: SQL | undefined) {
  return db
    .select({
      id: supplierCarTable.id,
      number: supplierCarTable.number,
      status: supplierCarTable.status,
      supplierName: supplierTable.name,
      projectId: taskTable.projectId,
      createdAt: supplierCarTable.createdAt,
    })
    .from(supplierCarTable)
    .innerJoin(supplierTable, eq(supplierTable.id, supplierCarTable.supplierId))
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, supplierCarTable.issueId),
    )
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .where(where);
}

type Row = Awaited<ReturnType<typeof selectScars>>[number];

function summary(row: Row): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.supplierName,
    status: row.status,
    path: `quality/scars/${row.id}`,
    archived: row.status === "closed",
    createdAt: row.createdAt,
    projectId: row.projectId,
  };
}

const SECTION_LABEL: Record<ScarSection, PdfLabel> = {
  containment: { t: "quality:scar.sections.containment" },
  root_cause: { t: "quality:scar.sections.root_cause" },
  corrective_action: { t: "quality:scar.sections.corrective_action" },
  preventive_action: { t: "quality:scar.sections.preventive_action" },
  verification: { t: "quality:scar.sections.verification" },
};

const STATUS_LABEL: Record<string, PdfLabel> = {
  draft: { t: "quality:scar.status.draft" },
  sent: { t: "quality:scar.status.sent" },
  responded: { t: "quality:scar.status.responded" },
  accepted: { t: "quality:scar.status.accepted" },
  rejected: { t: "quality:scar.status.rejected" },
  closed: { t: "quality:scar.status.closed" },
};

export async function buildScarReport(
  viewer: RecordViewer,
  scarId: string,
): Promise<PdfSpec> {
  const scar = await scarDetail(scarId, [...viewer.hiddenProjectIds]);
  const [own] = await db
    .select({ workspaceId: supplierCarTable.workspaceId })
    .from(supplierCarTable)
    .where(eq(supplierCarTable.id, scarId))
    .limit(1);
  if (own?.workspaceId !== viewer.workspaceId) {
    throw new HTTPException(404, { message: SCAR_NOT_FOUND });
  }
  const blocks: PdfBlock[] = [
    {
      type: "keyValue",
      columns: 2,
      rows: [
        {
          label: { t: "quality:scar.fields.supplier" },
          value: `${scar.supplier.number} ${scar.supplier.name}`,
        },
        { label: { t: "quality:scar.fields.ncr" }, value: scar.issue.number },
        {
          label: { t: "quality:scar.fields.dueDate" },
          value: scar.dueDate ?? "",
        },
        {
          label: { t: "quality:scar.fields.sent" },
          value: scar.sentAt ? { date: scar.sentAt } : "",
        },
        {
          label: { t: "quality:scar.fields.answeredBy" },
          value: scar.responderName ?? "",
        },
        {
          label: { t: "quality:scar.fields.answered" },
          value: scar.respondedAt ? { date: scar.respondedAt } : "",
        },
      ],
    },
  ];
  if (scar.request) {
    blocks.push(
      { type: "heading", text: { t: "quality:scar.fields.request" } },
      { type: "text", text: scar.request },
    );
  }
  for (const section of scar.sections) {
    blocks.push(
      { type: "heading", text: SECTION_LABEL[section] },
      {
        type: "text",
        text: scar.responses[section] ?? { t: "quality:scar.pdf.noAnswer" },
        tone: scar.responses[section] ? "normal" : "muted",
      },
    );
  }
  if (scar.decidedAt) {
    blocks.push({
      type: "keyValue",
      rows: [
        {
          label: { t: "quality:scar.fields.decidedBy" },
          value: scar.decidedBy?.name ?? "",
        },
        {
          label: { t: "quality:scar.fields.decided" },
          value: { date: scar.decidedAt },
        },
      ],
    });
  }
  return {
    title: { t: "quality:scar.pdf.title" },
    subtitle: `${scar.number} · ${scar.supplier.name}`,
    meta: [
      {
        label: { t: "quality:scar.fields.status" },
        value: STATUS_LABEL[scar.status] ?? scar.status,
      },
    ],
    headerQr: scar.number,
    blocks,
    fileName: `scar-${scar.number}`,
  };
}

registerAppRecordType({
  type: SCAR_RECORD_TYPE,
  appKey: "quality",
  permissions: {
    // A SCAR names a supplier, so it needs supplier:read as its routes do.
    read: { quality_issue: ["read"], supplier: ["read"] },
    update: { quality_issue: ["update"], supplier: ["read"] },
  },
  icon: "truck",
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectScars(
      and(
        eq(supplierCarTable.workspaceId, workspaceId),
        inArray(supplierCarTable.id, [...ids]),
      ),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectScars(
      and(
        eq(supplierCarTable.workspaceId, workspaceId),
        sql`lower(${supplierCarTable.number}) = lower(${code})`,
      ),
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectScars(
      and(
        eq(supplierCarTable.workspaceId, workspaceId),
        or(
          ilike(supplierCarTable.number, pattern),
          ilike(supplierTable.name, pattern),
        ),
      ),
    )
      .orderBy(desc(supplierCarTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
  pdfDocuments: [{ key: "report", build: buildScarReport }],
});

// --- Certificate of conformance -------------------------------------------

type Attester = { label: PdfLabel; name: string; at: Date };

/**
 * Who stands behind the certificate: the record's last electronic signature,
 * else whoever issues it now. Downloading it is not signing it, so the two
 * read differently.
 */
async function attesterOf(
  viewer: RecordViewer,
  recordType: string,
  recordId: string,
): Promise<Attester> {
  const signature = (
    await listSignatures(viewer.workspaceId, recordType, recordId)
  ).at(-1);
  if (signature) {
    return {
      label: { t: "quality:coc.signedBy" },
      name: signature.signerName,
      at: signature.signedAt,
    };
  }
  const [user] = await db
    .select({ name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, viewer.userId))
    .limit(1);
  return {
    label: { t: "quality:coc.issuedBy" },
    name: user?.name ?? "",
    at: new Date(),
  };
}

/** Accepted inspection lots of a work order or a receipt line set. */
async function acceptedLots(
  workspaceId: string,
  where: { workOrderId?: string },
) {
  if (!where.workOrderId) return [];
  if (!(await isWorkspaceAppEnabled(workspaceId, "quality"))) return [];
  return db
    .select({
      number: inspectionLotTable.number,
      decidedAt: inspectionLotTable.decidedAt,
    })
    .from(inspectionLotTable)
    .where(
      and(
        eq(inspectionLotTable.workspaceId, workspaceId),
        eq(inspectionLotTable.workOrderId, where.workOrderId),
        eq(inspectionLotTable.status, "accepted"),
      ),
    )
    .orderBy(inspectionLotTable.createdAt)
    .limit(100);
}

function certificateSpec(input: {
  subtitle: string;
  fileName: string;
  facts: { label: PdfLabel; value: string }[];
  lines: { item: string; quantity: string; lots: string }[];
  inspections: { number: string; decidedAt: Date | null }[];
  attester: Attester;
}): PdfSpec {
  const blocks: PdfBlock[] = [
    { type: "keyValue", columns: 2, rows: input.facts },
    { type: "heading", text: { t: "quality:coc.goods" } },
    {
      type: "table",
      columns: [
        { header: { t: "quality:coc.item" }, width: 0.5 },
        { header: { t: "quality:coc.quantity" }, width: 0.15, align: "right" },
        { header: { t: "quality:coc.lots" } },
      ],
      rows: input.lines.map((line) => [
        line.item,
        { number: line.quantity },
        line.lots,
      ]),
      empty: { t: "quality:coc.noGoods" },
    },
  ];
  if (input.inspections.length > 0) {
    blocks.push(
      { type: "heading", text: { t: "quality:coc.inspections" } },
      {
        type: "table",
        columns: [
          { header: { t: "quality:coc.inspectionLot" }, width: 0.5 },
          { header: { t: "quality:coc.accepted" } },
        ],
        rows: input.inspections.map((lot) => [
          lot.number,
          lot.decidedAt ? { date: lot.decidedAt } : "",
        ]),
      },
    );
  }
  blocks.push(
    { type: "heading", text: { t: "quality:coc.statementTitle" } },
    { type: "text", text: { t: "quality:coc.statement" } },
    {
      type: "keyValue",
      columns: 2,
      rows: [
        { label: input.attester.label, value: input.attester.name },
        {
          label: { t: "quality:coc.date" },
          value: { date: input.attester.at },
        },
      ],
    },
  );
  return {
    title: { t: "quality:coc.title" },
    subtitle: input.subtitle,
    blocks,
    fileName: input.fileName,
  };
}

const itemLabel = (item: { number: string; name: string; revision: string }) =>
  `${item.number}${item.revision ? ` rev ${item.revision}` : ""} · ${item.name}`;

export async function buildWorkOrderCertificate(
  viewer: RecordViewer,
  orderId: string,
): Promise<PdfSpec> {
  const [order] = await db
    .select({
      number: workOrderTable.number,
      workspaceId: workOrderTable.workspaceId,
      status: workOrderTable.status,
      completed: workOrderTable.completedQuantity,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      itemRevision: itemTable.revision,
    })
    .from(workOrderTable)
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .where(eq(workOrderTable.id, orderId))
    .limit(1);
  if (!order || order.workspaceId !== viewer.workspaceId) {
    throw new HTTPException(404, { message: "Work order not found" });
  }
  if (Number(order.completed) <= 0) {
    throw new HTTPException(422, {
      message: "Nothing of this order is finished yet",
    });
  }
  const lots = await db
    .select({ number: lotTable.number })
    .from(lotTable)
    .where(
      and(
        eq(lotTable.workspaceId, viewer.workspaceId),
        eq(lotTable.workOrderId, orderId),
      ),
    )
    .orderBy(lotTable.number)
    .limit(200);
  return certificateSpec({
    subtitle: order.number,
    fileName: `coc-${order.number}`,
    facts: [{ label: { t: "quality:coc.workOrder" }, value: order.number }],
    lines: [
      {
        item: itemLabel({
          number: order.itemNumber,
          name: order.itemName,
          revision: order.itemRevision,
        }),
        quantity: String(order.completed),
        lots: lots.map((lot) => lot.number).join(", "),
      },
    ],
    inspections: await acceptedLots(viewer.workspaceId, {
      workOrderId: orderId,
    }),
    attester: await attesterOf(viewer, WORK_ORDER_RECORD_TYPE, orderId),
  });
}

export async function buildShipmentCertificate(
  viewer: RecordViewer,
  documentId: string,
): Promise<PdfSpec> {
  const [document] = await db
    .select({
      number: inventoryDocumentTable.number,
      workspaceId: inventoryDocumentTable.workspaceId,
      kind: inventoryDocumentTable.kind,
      status: inventoryDocumentTable.status,
      sourceType: inventoryDocumentTable.sourceType,
      sourceId: inventoryDocumentTable.sourceId,
    })
    .from(inventoryDocumentTable)
    .where(eq(inventoryDocumentTable.id, documentId))
    .limit(1);
  if (!document || document.workspaceId !== viewer.workspaceId) {
    throw new HTTPException(404, { message: "Stock document not found" });
  }
  if (document.kind !== "shipment" || document.status !== "posted") {
    throw new HTTPException(422, {
      message: "Only a posted shipment has a certificate of conformance",
    });
  }
  const lines = await db
    .select({
      id: inventoryDocumentLineTable.id,
      quantity: sql<string>`coalesce(${inventoryDocumentLineTable.correctedQuantity}, ${inventoryDocumentLineTable.quantity})`,
      description: inventoryDocumentLineTable.description,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      itemRevision: itemTable.revision,
    })
    .from(inventoryDocumentLineTable)
    .leftJoin(itemTable, eq(itemTable.id, inventoryDocumentLineTable.itemId))
    .where(eq(inventoryDocumentLineTable.documentId, documentId))
    .orderBy(inventoryDocumentLineTable.position);
  const lineLots = lines.length
    ? await db
        .select({
          lineId: inventoryDocumentLineLotTable.lineId,
          number: inventoryDocumentLineLotTable.lotNumber,
        })
        .from(inventoryDocumentLineLotTable)
        .where(
          inArray(
            inventoryDocumentLineLotTable.lineId,
            lines.map((line) => line.id),
          ),
        )
    : [];
  const facts: { label: PdfLabel; value: string }[] = [
    { label: { t: "quality:coc.shipment" }, value: document.number },
  ];
  if (document.sourceType === "sales_order" && document.sourceId) {
    const [order] = await db
      .select({ number: salesOrderTable.number, customer: customerTable.name })
      .from(salesOrderTable)
      .innerJoin(
        customerTable,
        eq(customerTable.id, salesOrderTable.customerId),
      )
      .where(
        and(
          eq(salesOrderTable.id, document.sourceId),
          eq(salesOrderTable.workspaceId, viewer.workspaceId),
        ),
      )
      .limit(1);
    if (order) {
      facts.push(
        { label: { t: "quality:coc.salesOrder" }, value: order.number },
        { label: { t: "quality:coc.customer" }, value: order.customer },
      );
    }
  }
  return certificateSpec({
    subtitle: document.number,
    fileName: `coc-${document.number}`,
    facts,
    lines: lines
      .filter((line) => Number(line.quantity) !== 0)
      .map((line) => ({
        item: line.itemNumber
          ? itemLabel({
              number: line.itemNumber,
              name: line.itemName ?? "",
              revision: line.itemRevision ?? "",
            })
          : (line.description ?? ""),
        quantity: String(line.quantity),
        lots: lineLots
          .filter((lot) => lot.lineId === line.id)
          .map((lot) => lot.number)
          .join(", "),
      })),
    inspections: [],
    attester: await attesterOf(viewer, STOCK_DOCUMENT_RECORD_TYPE, documentId),
  });
}

registerRecordPdfDocument(WORK_ORDER_RECORD_TYPE, {
  key: "certificate",
  build: buildWorkOrderCertificate,
});
registerRecordPdfDocument(STOCK_DOCUMENT_RECORD_TYPE, {
  key: "certificate",
  build: buildShipmentCertificate,
});
