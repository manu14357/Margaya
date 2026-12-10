import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { RecordViewer } from "../../app-record/registry";
import db from "../../database";
import {
  itemMethodOperationTable,
  workCenterTable,
} from "../../database/schema";
import { itemDetail, loadItem } from "../../item/items";
import { itemPictures } from "../../item/pictures";
import { explodeBom } from "../../item-method/explode";
import { memberRole } from "../../record-file/service";
import type {
  PdfBlock,
  PdfKeyValue,
  PdfLabel,
  PdfSpec,
  PdfValue,
} from "../spec";
import { loadRecordImage } from "./images";

// The Items app's PDFs: the item sheet and the bill of materials report.
// Both print what the item page shows to anyone with item:read (the BOM
// report also needs item_method:read). Never costs: the cost roll-up stays
// on screen for cost:read holders.

/** Lines a BOM report prints at most; it says when there were more. */
export const BOM_REPORT_MAX_NODES = 2000;

const KIND: Record<string, PdfLabel> = {
  part: { t: "pdf:item.kinds.part" },
  material: { t: "pdf:item.kinds.material" },
  tool: { t: "pdf:item.kinds.tool" },
  consumable: { t: "pdf:item.kinds.consumable" },
  service: { t: "pdf:item.kinds.service" },
};
const SUPPLY: Record<string, PdfLabel> = {
  make: { t: "pdf:item.supplies.make" },
  buy: { t: "pdf:item.supplies.buy" },
  stock: { t: "pdf:item.supplies.stock" },
};
const TRACKING: Record<string, PdfLabel> = {
  none: { t: "pdf:item.trackings.none" },
  quantity: { t: "pdf:item.trackings.quantity" },
  batch: { t: "pdf:item.trackings.batch" },
  serial: { t: "pdf:item.trackings.serial" },
};
const REVISION_STATUS: Record<string, PdfLabel> = {
  draft: { t: "pdf:item.revisionStatuses.draft" },
  released: { t: "pdf:item.revisionStatuses.released" },
  obsolete: { t: "pdf:item.revisionStatuses.obsolete" },
};
const METHOD_STATUS: Record<string, PdfLabel> = {
  draft: { t: "pdf:bom.methodStatuses.draft" },
  active: { t: "pdf:bom.methodStatuses.active" },
  archived: { t: "pdf:bom.methodStatuses.archived" },
};
const LINE_TYPE: Record<string, PdfLabel> = {
  sub_assembly: { t: "pdf:bom.lineTypes.sub_assembly" },
  kit: { t: "pdf:bom.lineTypes.kit" },
  bought: { t: "pdf:bom.lineTypes.bought" },
  stock: { t: "pdf:bom.lineTypes.stock" },
};
const OPERATION_TYPE: Record<string, PdfLabel> = {
  process: { t: "pdf:bom.operationTypes.process" },
  assembly: { t: "pdf:bom.operationTypes.assembly" },
  inspection: { t: "pdf:bom.operationTypes.inspection" },
};

const YES: PdfLabel = { t: "pdf:common.yes" };
const NO: PdfLabel = { t: "pdf:common.no" };

/** An enum value's label, or the raw value when it is new to this build. */
function labelOf(map: Record<string, PdfLabel>, value: string): PdfValue {
  return map[value] ?? value;
}

/** The revision as printed: "—" for the initial (blank) revision. */
function revisionText(revision: string): string {
  return revision || "—";
}

async function loadVisibleItem(viewer: RecordViewer, itemId: string) {
  const item = await loadItem(itemId);
  // The route checked the record; this keeps a direct caller in bounds too.
  if (!item || item.workspaceId !== viewer.workspaceId) {
    throw new HTTPException(404, { message: "Item not found" });
  }
  return item;
}

function subtitleOf(item: { number: string; revision: string; name: string }) {
  return [item.number + (item.revision ? ` (${item.revision})` : ""), item.name]
    .filter(Boolean)
    .join(" · ");
}

function stem(prefix: string, item: { number: string; revision: string }) {
  return [prefix, item.number, item.revision].filter(Boolean).join("-");
}

export async function buildItemSheet(
  viewer: RecordViewer,
  itemId: string,
): Promise<PdfSpec> {
  const item = await loadVisibleItem(viewer, itemId);
  const detail = await itemDetail(item, [...viewer.hiddenProjectIds]);
  // Only a picture the person printing may open.
  const picture = (
    await itemPictures(
      viewer.workspaceId,
      [detail],
      await memberRole(viewer.userId, viewer.workspaceId),
    )
  ).get(detail.id);
  const thumbnail = picture
    ? await loadRecordImage(viewer.workspaceId, picture.fileId, picture.source)
    : null;

  const details: PdfKeyValue[] = [
    { label: { t: "pdf:item.number" }, value: detail.number },
    {
      label: { t: "pdf:item.revision" },
      value: revisionText(detail.revision),
    },
    { label: { t: "pdf:item.name" }, value: detail.name },
    { label: { t: "pdf:item.kind" }, value: labelOf(KIND, detail.kind) },
    { label: { t: "pdf:item.supply" }, value: labelOf(SUPPLY, detail.supply) },
    {
      label: { t: "pdf:item.tracking" },
      value: labelOf(TRACKING, detail.tracking),
    },
    {
      label: { t: "pdf:item.unit" },
      value: `${detail.unit.name} (${detail.unit.code})`,
    },
    { label: { t: "pdf:item.category" }, value: detail.category?.name ?? "" },
    { label: { t: "pdf:item.active" }, value: detail.active ? YES : NO },
  ];
  if (detail.externalRef) {
    details.push({
      label: { t: "pdf:item.externalRef" },
      value: detail.externalRef,
    });
  }
  if (detail.releasedAt) {
    details.push({
      label: { t: "pdf:item.releasedAt" },
      value: { date: detail.releasedAt },
    });
    if (detail.releasedBy) {
      details.push({
        label: { t: "pdf:item.releasedBy" },
        value: detail.releasedBy.name,
      });
    }
  }

  const blocks: PdfBlock[] = [
    { type: "heading", text: { t: "pdf:itemSheet.details" } },
    { type: "keyValue", rows: details, columns: 2 },
  ];
  if (detail.description?.trim()) {
    blocks.push(
      { type: "heading", text: { t: "pdf:itemSheet.description" } },
      { type: "text", text: detail.description.trim() },
    );
  }
  const properties = Object.entries(detail.properties ?? {});
  if (properties.length > 0) {
    blocks.push(
      { type: "heading", text: { t: "pdf:itemSheet.properties" } },
      {
        type: "table",
        columns: [
          { header: { t: "pdf:itemSheet.property" }, width: 0.35 },
          { header: { t: "pdf:itemSheet.value" } },
        ],
        rows: properties.map(([key, value]) => [key, value]),
      },
    );
  }
  blocks.push(
    { type: "heading", text: { t: "pdf:itemSheet.revisions" } },
    {
      type: "table",
      columns: [
        { header: { t: "pdf:item.revision" }, width: 0.2 },
        { header: { t: "pdf:item.status" }, width: 0.25 },
        { header: { t: "pdf:itemSheet.created" }, width: 0.275 },
        { header: { t: "pdf:item.releasedAt" } },
      ],
      rows: detail.revisions.map((revision) => [
        revisionText(revision.revision),
        labelOf(REVISION_STATUS, revision.revisionStatus),
        { date: revision.createdAt },
        revision.releasedAt ? { date: revision.releasedAt } : "",
      ]),
    },
  );

  return {
    title: { t: "pdf:itemSheet.title" },
    subtitle: subtitleOf(detail),
    meta: [
      {
        label: { t: "pdf:item.status" },
        value: labelOf(REVISION_STATUS, detail.revisionStatus),
      },
      { label: { t: "pdf:item.kind" }, value: labelOf(KIND, detail.kind) },
      {
        label: { t: "pdf:item.supply" },
        value: labelOf(SUPPLY, detail.supply),
      },
    ],
    headerQr: detail.number,
    ...(thumbnail ? { headerImage: thumbnail } : {}),
    blocks,
    fileName: stem("item", detail),
  };
}

export async function buildBomReport(
  viewer: RecordViewer,
  itemId: string,
): Promise<PdfSpec> {
  const item = await loadVisibleItem(viewer, itemId);
  const explosion = await explodeBom(viewer.workspaceId, item.id, {
    maxNodes: BOM_REPORT_MAX_NODES,
  });
  const method = explosion.method;
  const operations = method
    ? await db
        .select({
          position: itemMethodOperationTable.position,
          name: itemMethodOperationTable.name,
          type: itemMethodOperationTable.type,
          workCenterName: workCenterTable.name,
          workCenterText: itemMethodOperationTable.workCenterText,
          setupMinutes: itemMethodOperationTable.setupMinutes,
          runMinutes: itemMethodOperationTable.runMinutes,
        })
        .from(itemMethodOperationTable)
        .leftJoin(
          workCenterTable,
          eq(workCenterTable.id, itemMethodOperationTable.workCenterId),
        )
        .where(
          and(
            eq(itemMethodOperationTable.methodId, method.id),
            eq(itemMethodOperationTable.workspaceId, viewer.workspaceId),
          ),
        )
        .orderBy(
          asc(itemMethodOperationTable.position),
          asc(itemMethodOperationTable.id),
        )
    : [];

  const blocks: PdfBlock[] = [];
  if (!method) {
    blocks.push({
      type: "text",
      text: { t: "pdf:bom.noMethod" },
      tone: "muted",
    });
  } else {
    blocks.push(
      { type: "heading", text: { t: "pdf:bom.materials" } },
      {
        type: "table",
        columns: [
          { header: { t: "pdf:bom.level" }, width: 0.08, align: "right" },
          { header: { t: "pdf:item.number" }, width: 0.2 },
          { header: { t: "pdf:item.name" } },
          { header: { t: "pdf:bom.lineType" }, width: 0.14 },
          { header: { t: "pdf:bom.quantityPer" }, width: 0.12, align: "right" },
          { header: { t: "pdf:bom.extended" }, width: 0.12, align: "right" },
          { header: { t: "pdf:item.unit" }, width: 0.08 },
        ],
        rows: explosion.nodes.map((node) => [
          String(node.level),
          node.number + (node.revision ? ` (${node.revision})` : ""),
          node.name,
          labelOf(LINE_TYPE, node.lineType),
          { number: node.quantityPer },
          { number: node.extendedWithScrap },
          node.unitCode ?? "",
        ]),
        indent: explosion.nodes.map((node) => Math.max(0, node.level - 1)),
        empty: { t: "pdf:bom.noLines" },
      },
    );
    if (explosion.truncated) {
      blocks.push({
        type: "text",
        text: {
          t: "pdf:bom.truncated",
          values: { count: explosion.nodes.length },
        },
        tone: "muted",
      });
    }
    blocks.push(
      { type: "heading", text: { t: "pdf:bom.operations" } },
      {
        type: "table",
        columns: [
          { header: { t: "pdf:bom.position" }, width: 0.07, align: "right" },
          { header: { t: "pdf:bom.operation" } },
          { header: { t: "pdf:bom.workCenter" }, width: 0.22 },
          { header: { t: "pdf:bom.operationType" }, width: 0.14 },
          {
            header: { t: "pdf:bom.setupMinutes" },
            width: 0.12,
            align: "right",
          },
          { header: { t: "pdf:bom.runMinutes" }, width: 0.12, align: "right" },
        ],
        rows: operations.map((operation, index) => [
          String(index + 1),
          operation.name,
          operation.workCenterName ?? operation.workCenterText ?? "",
          labelOf(OPERATION_TYPE, operation.type),
          { number: String(operation.setupMinutes ?? "0") },
          { number: String(operation.runMinutes ?? "0") },
        ]),
        empty: { t: "pdf:bom.noOperations" },
      },
    );
  }

  return {
    title: { t: "pdf:bom.title" },
    subtitle: subtitleOf(item),
    meta: [
      {
        label: { t: "pdf:item.status" },
        value: labelOf(REVISION_STATUS, item.revisionStatus),
      },
      {
        label: { t: "pdf:bom.method" },
        value: method
          ? { t: "pdf:bom.methodVersion", values: { version: method.version } }
          : "",
      },
      {
        label: { t: "pdf:bom.methodStatus" },
        value: method ? labelOf(METHOD_STATUS, method.status) : "",
      },
    ],
    headerQr: item.number,
    blocks,
    fileName: stem("bom", item),
  };
}
