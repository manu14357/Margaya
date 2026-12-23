import { listWhereUsed } from "../item-method/where-used";
import { type OpenWorkReach, openWorkFor } from "./open-work";
import { affectedItemsOf } from "./queries";

// Where each affected item is used now, so reviewers see what the change
// touches: parent bills of materials, operations that use it as a tool,
// linked tasks, inspection checklists and other open change requests, plus
// the open work orders, purchase and sales order lines and stock on hand
// (`open`, each part only for those who may read it). Hidden projects stay
// hidden (the where-used lookup drops them).

export type Usage = {
  type: "bom" | "tool" | "task" | "inspection" | "change_request";
  id: string;
  label: string;
  detail: string | null;
  projectId: string | null;
  taskId: string | null;
  method: {
    version: number;
    status: string;
    quantity: string | null;
    changeNumber: string | null;
  } | null;
};

const label = (item: { number: string; revision: string; name: string }) =>
  `${item.number}${item.revision ? ` ${item.revision}` : ""} ${item.name}`;

const NOTHING_OPEN = {
  workOrders: null,
  purchaseLines: null,
  salesLines: null,
  stock: null,
};

export async function changeRequestImpact(
  changeRequestId: string,
  workspaceId: string,
  hiddenProjectIds: readonly string[],
  reach: OpenWorkReach = {
    workOrders: false,
    purchases: false,
    sales: false,
    stock: false,
  },
) {
  const items = await affectedItemsOf([changeRequestId]);
  const open = await openWorkFor(
    workspaceId,
    items.flatMap((entry) => {
      const subject = entry.item ?? entry.newItem;
      return subject ? [subject.id] : [];
    }),
    reach,
    hiddenProjectIds,
  );
  const out = [];
  for (const entry of items) {
    // The item in use today: the one changed, or the one a new part replaces.
    const subject = entry.item ?? entry.newItem;
    if (!subject) continue;
    const used = await listWhereUsed(workspaceId, subject.id, {
      hiddenProjectIds,
    });
    const usages: Usage[] = [
      ...used.parents.map((row) => ({
        type: "bom" as const,
        id: row.item.id,
        label: label(row.item),
        detail: null,
        projectId: null,
        taskId: null,
        method: {
          version: row.method.version,
          status: row.method.status,
          quantity: row.quantity,
          changeNumber: row.changeRequest?.number ?? null,
        },
      })),
      ...used.tools.map((row) => ({
        type: "tool" as const,
        id: row.item.id,
        label: label(row.item),
        detail: row.operationName,
        projectId: null,
        taskId: null,
        method: {
          version: row.method.version,
          status: row.method.status,
          quantity: null,
          changeNumber: null,
        },
      })),
      ...used.tasks.map((row) => ({
        type: "task" as const,
        id: row.taskId,
        label: `${row.key} ${row.title}`,
        detail: row.statusName,
        projectId: row.projectId,
        taskId: row.taskId,
        method: null,
      })),
      ...used.inspectionChecklists.map((row) => ({
        type: "inspection" as const,
        id: row.id,
        label: row.name,
        detail: null,
        projectId: row.projectId,
        taskId: null,
        method: null,
      })),
      ...used.changeRequests
        .filter((row) => row.id !== changeRequestId)
        .map((row) => ({
          type: "change_request" as const,
          id: row.id,
          label: row.number,
          detail: row.stage,
          projectId: row.projectId,
          taskId: row.taskId,
          method: null,
        })),
    ];
    out.push({
      changeItemId: entry.id,
      item: subject,
      usages,
      truncated: used.truncated,
      open: open.get(subject.id) ?? NOTHING_OPEN,
    });
  }
  return { changeRequestId, items: out };
}
