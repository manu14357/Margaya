import type { RecordPdfDocument, RecordViewer } from "../app-record/registry";
import db from "../database";
import type { PdfBlock, PdfLabel, PdfSpec, PdfValue } from "../pdf/spec";
import { orderMaterials } from "../work-order-material/queries";
import { orderDetail } from "./queries";
import { loadWorkOrder } from "./service";

// The paper that travels with the parts: what to make, every operation with
// a code the floor page opens, and what goes in. No costs: it lies on a
// bench. Scanning a code only opens the operation; nothing is written.

type Order = Awaited<ReturnType<typeof orderDetail>>;
type Operation = Order["operations"][number];

const PRIORITY: Record<Order["priority"], PdfLabel> = {
  low: { t: "production:orders.priority.low" },
  normal: { t: "production:orders.priority.normal" },
  high: { t: "production:orders.priority.high" },
  urgent: { t: "production:orders.priority.urgent" },
};

const day = (value: string | null): PdfValue =>
  value ? { date: new Date(`${value}T12:00:00Z`) } : "";
const amount = (value: string): PdfValue => ({ number: value });
const isZero = (value: string) => Number(value) === 0;

function floorUrl(workspaceId: string, operationId: string): string {
  const origin = (
    process.env.MARGAYA_CLIENT_URL || "http://localhost:5173"
  ).replace(/\/+$/, "");
  return `${origin}/dashboard/workspace/${workspaceId}/production/floor/operations/${operationId}`;
}

function limits(step: Operation["steps"][number]): string {
  if (step.min === null && step.max === null) return step.unit ?? "";
  const range = [step.min ?? "", step.max ?? ""].join(" - ");
  return step.unit ? `${range} ${step.unit}` : range;
}

function operationBlocks(
  workspaceId: string,
  operation: Operation,
  index: number,
): PdfBlock[] {
  const blocks: PdfBlock[] = [
    {
      type: "heading",
      text: {
        t: "production:orders.traveler.operation",
        values: { number: index + 1, name: operation.name },
      },
    },
    {
      type: "keyValue",
      columns: 2,
      rows: [
        {
          label: { t: "production:orders.fields.workCenter" },
          value: operation.workCenter?.name ?? operation.workCenterText ?? "",
        },
        {
          label: { t: "production:orders.fields.quantity" },
          value: amount(operation.targetQuantity),
        },
        {
          label: { t: "production:orders.operation.setupMinutes" },
          value: amount(operation.setupMinutes),
        },
        {
          label: { t: "production:orders.operation.runMinutes" },
          value: amount(operation.runMinutes),
        },
        ...(operation.workInstruction
          ? [
              {
                label: { t: "production:orders.operation.workInstruction" },
                value: `${operation.workInstruction.number} ${operation.workInstruction.name} (${operation.workInstruction.version})`,
              } as const,
            ]
          : []),
        ...(operation.checklist
          ? [
              {
                label: { t: "production:orders.operation.checklist" },
                value: operation.checklist.name,
              } as const,
            ]
          : []),
      ],
    },
  ];
  if (operation.instruction) {
    blocks.push({ type: "text", text: operation.instruction });
  }
  if (operation.tools.length > 0 || operation.parameters.length > 0) {
    blocks.push({
      type: "table",
      columns: [
        { header: { t: "production:orders.traveler.setting" }, width: 0.6 },
        { header: { t: "production:orders.traveler.value" } },
      ],
      rows: [
        ...operation.tools.map((tool) => [
          `${tool.number} ${tool.name}`,
          amount(tool.quantity),
        ]),
        ...operation.parameters.map((parameter) => [
          parameter.key,
          [parameter.value, parameter.unit].filter(Boolean).join(" "),
        ]),
      ],
    });
  }
  if (operation.steps.length > 0) {
    blocks.push({
      type: "table",
      columns: [
        { header: { t: "production:orders.traveler.step" }, width: 0.5 },
        { header: { t: "production:orders.traveler.limits" }, width: 0.25 },
        { header: { t: "production:orders.traveler.result" } },
      ],
      rows: operation.steps.map((step) => [
        step.help ? `${step.label}\n${step.help}` : step.label,
        limits(step),
        "",
      ]),
    });
  }
  blocks.push({
    type: "qr",
    value: floorUrl(workspaceId, operation.id),
    size: 76,
    // Named again: the code may stand alone on the next page.
    caption: {
      t: "production:orders.traveler.scan",
      values: { number: index + 1, name: operation.name },
    },
  });
  return blocks;
}

export async function buildTraveler(
  viewer: RecordViewer,
  orderId: string,
): Promise<PdfSpec> {
  const { workspaceId } = viewer;
  const [order, row] = await Promise.all([
    orderDetail(
      {
        workspaceId,
        hiddenProjectIds: [...viewer.hiddenProjectIds],
        can: () => false,
      },
      orderId,
    ),
    loadWorkOrder(db, workspaceId, orderId),
  ]);
  const { materials } = await orderMaterials(db, row, false);
  const operations = order.operations.filter(
    (operation) => operation.status !== "cancelled",
  );

  return {
    title: { t: "production:orders.traveler.title" },
    subtitle: `${order.number} · ${order.item.number} ${order.item.name}`,
    meta: [
      {
        label: { t: "production:orders.fields.quantity" },
        value: `${order.plannedQuantity} ${order.item.unit}`,
      },
      {
        label: { t: "production:orders.fields.dueDate" },
        value: day(order.dueDate),
      },
    ],
    headerQr: order.number,
    blocks: [
      {
        type: "keyValue",
        columns: 2,
        rows: [
          {
            label: { t: "production:orders.fields.revision" },
            value: order.item.revision,
          },
          {
            label: { t: "production:orders.fields.priority" },
            value: PRIORITY[order.priority],
          },
          {
            label: { t: "production:orders.fields.startDate" },
            value: day(order.startDate),
          },
          {
            label: { t: "production:orders.fields.site" },
            value: order.site?.name ?? "",
          },
          {
            label: { t: "production:orders.fields.customer" },
            value: order.customerName ?? "",
          },
          {
            label: { t: "production:orders.fields.reference" },
            value: order.reference ?? "",
          },
          {
            label: { t: "production:orders.fields.project" },
            value: order.project.name,
          },
          {
            label: { t: "production:orders.fields.task" },
            value: order.task.key,
          },
        ],
      },
      ...(order.notes ? [{ type: "text", text: order.notes } as const] : []),
      { type: "heading", text: { t: "production:materials.title" } },
      {
        type: "table",
        columns: [
          { header: { t: "production:orders.fields.item" }, width: 0.44 },
          {
            header: { t: "production:orders.fields.quantity" },
            width: 0.16,
            align: "right",
          },
          { header: { t: "production:orders.traveler.unit" }, width: 0.1 },
          { header: { t: "production:orders.traveler.usedAt" } },
        ],
        rows: materials
          .filter((material) => !isZero(material.required))
          .map((material) => [
            `${material.item.number} ${material.item.name}`,
            amount(material.required),
            material.item.unit,
            material.operation?.name ?? "",
          ]),
        empty: { t: "production:materials.empty" },
      },
      ...operations.flatMap((operation, index) =>
        operationBlocks(workspaceId, operation, index),
      ),
    ],
    fileName: `traveler-${order.number}`,
  };
}

export const travelerDocument: RecordPdfDocument = {
  key: "traveler",
  build: buildTraveler,
};
