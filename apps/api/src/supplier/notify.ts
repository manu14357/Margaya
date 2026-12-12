import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";
import type { SupplierRow } from "./lookup";

// P3-3: without an approval policy for suppliers nobody is asked on a task,
// so a supplier sent for approval would wait unseen. Everyone who may
// approve suppliers gets an inbox notice instead; never the sender.

export const SUPPLIER_APPROVAL_TYPE = "supplier_approval_requested";

export async function notifySupplierApprovers(
  supplier: Pick<SupplierRow, "id" | "workspaceId" | "number" | "name">,
  actorId: string,
) {
  const approvers = await memberIdsWith(supplier.workspaceId, {
    supplier: ["read", "approve"],
  });
  for (const userId of approvers) {
    if (userId === actorId) continue;
    await notifySystem({
      userId,
      type: SUPPLIER_APPROVAL_TYPE,
      // English fallbacks for email and digests; the web renders the type.
      title: `Approve supplier ${supplier.number} ${supplier.name}`,
      content: "A supplier was sent for approval. Approve or reject it.",
      eventData: {
        workspaceId: supplier.workspaceId,
        supplierId: supplier.id,
        supplierNumber: supplier.number,
        supplierName: supplier.name,
      },
      resourceId: supplier.workspaceId,
      resourceType: "workspace",
      actorId,
    });
  }
}
