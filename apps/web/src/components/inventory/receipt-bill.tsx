import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { BillCreateDialog } from "@/components/purchasing/bills/bill-create-dialog";
import { useOrder } from "@/hooks/queries/purchasing/use-orders";
import { toast } from "@/lib/toast";

/**
 * "Create bill" from a purchase order's receipt: the bill dialog with the
 * order's supplier and the order ticked. Rendered only while open.
 */
export function ReceiptBillDialog({
  workspaceId,
  orderId,
  onOpenChange,
}: {
  workspaceId: string;
  orderId: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const order = useOrder(workspaceId, orderId);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the failure only
  useEffect(() => {
    if (!order.isError) return;
    toast.error(t("inventory:documents.toast.failed"));
    onOpenChange(false);
  }, [order.isError]);
  if (!order.data) return null;
  return (
    <BillCreateDialog
      workspaceId={workspaceId}
      supplierId={order.data.supplier.id}
      orderIds={[orderId]}
      open
      onOpenChange={onOpenChange}
      onCreated={(bill) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/purchasing/bills/$billId",
          params: { workspaceId, billId: bill.id },
        })
      }
    />
  );
}
