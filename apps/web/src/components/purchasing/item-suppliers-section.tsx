import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { PurchaseItem } from "./purchase-item-picker";
import { ItemSuppliersList } from "./supplier-items-section";

/**
 * "Suppliers" on the item page: who sells the item and at what price. It
 * shows nothing while Purchasing is off or without supplier:read.
 */
export function ItemSuppliersSection({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: PurchaseItem;
}) {
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadSuppliers, canUpdateSuppliers } = useWorkspacePermission();
  if (!isEnabled("purchasing") || !canReadSuppliers()) return null;
  return (
    <ItemSuppliersList
      workspaceId={workspaceId}
      item={item}
      canEdit={canUpdateSuppliers()}
    />
  );
}
