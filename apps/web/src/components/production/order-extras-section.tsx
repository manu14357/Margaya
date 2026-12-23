import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { RecordSection } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type { WorkOrder } from "@/fetchers/production/work-orders";
import { useOrderExtras } from "@/hooks/queries/production/use-extras";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { PartScrapList } from "./operation-extras";

// Work out at suppliers and parts scrapped, on the order's page. Shows
// nothing until the order has some.

export function OrderOutsideSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: WorkOrder;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { canUpdateWorkOrders, canReadPurchaseOrders } =
    useWorkspacePermission();
  const extras = useOrderExtras(workspaceId, order.id);
  const outside = (extras.data?.outside ?? []).filter(
    (one) => one.status !== "cancelled",
  );
  const scraps = extras.data?.partScraps ?? [];
  if (outside.length === 0 && scraps.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {outside.length > 0 && (
        <RecordSection
          id="order-outside-heading"
          title={t("production:extras.outside.section")}
        >
          <ul className="divide-y rounded-lg border text-sm">
            {outside.map((one) => (
              <li
                key={one.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2"
              >
                <span className="min-w-0">
                  <span className="font-medium">{one.operationName}</span>
                  <span className="text-muted-foreground">
                    {" · "}
                    {one.supplierName}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground tabular-nums">
                    {t("production:extras.outside.back", {
                      received: format(one.receivedQuantity),
                      quantity: format(one.quantity, order.item.unit),
                    })}
                  </span>
                  <Badge
                    variant={one.status === "received" ? "success" : "info"}
                    size="sm"
                  >
                    {t(`production:extras.outside.status.${one.status}`)}
                  </Badge>
                  {one.purchaseOrderId &&
                  one.purchaseOrderNumber &&
                  canReadPurchaseOrders() ? (
                    <Link
                      className="underline-offset-2 hover:underline"
                      to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
                      params={{ workspaceId, orderId: one.purchaseOrderId }}
                    >
                      {one.purchaseOrderNumber}
                    </Link>
                  ) : (
                    one.purchaseOrderNumber
                  )}
                </span>
              </li>
            ))}
          </ul>
        </RecordSection>
      )}
      {scraps.length > 0 && (
        <PartScrapList
          workspaceId={workspaceId}
          orderId={order.id}
          scraps={scraps}
          mayReverse={canUpdateWorkOrders()}
        />
      )}
    </div>
  );
}
