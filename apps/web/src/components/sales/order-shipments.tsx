import { Link } from "@tanstack/react-router";
import { FileDown, Truck, Undo2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  MetaLine,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { ReasonDialog } from "@/components/purchasing/order-step-dialogs";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { SalesOrder } from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

/**
 * What left for the customer, newest first, with the paper for the box. A
 * mistake is taken back whole and shipped again.
 */
export function SalesOrderShipments({
  workspaceId,
  order,
  takeBack,
  onSlip,
  downloading,
  action,
}: {
  workspaceId: string;
  order: SalesOrder;
  takeBack: SalesOrderMutations["takeBack"];
  onSlip: (documentId: string) => void;
  downloading: boolean;
  /** "Ship", while something is still to leave. */
  action?: ReactNode;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const { canReadStock, canAdjustStock } = useWorkspacePermission();
  // A shipment is a stock document; its page needs the Inventory app.
  const opens = order.inventoryOn && canReadStock();
  const [asked, setAsked] = useState<{ id: string; number: string } | null>(
    null,
  );
  const [asking, setAsking] = useState(false);
  if (order.shipments.length === 0) {
    return (
      <EmptyState
        icon={<Truck aria-hidden />}
        title={t("sales:orders.shipments.emptyTitle")}
        description={t("sales:orders.shipments.emptyDescription")}
        action={action}
      />
    );
  }
  return (
    <>
      <SectionList>
        {order.shipments.map((shipment) => (
          <li
            key={shipment.id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5"
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              {opens ? (
                <Link
                  to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                  params={{ workspaceId, documentId: shipment.id }}
                  className={`font-medium font-mono text-sm ${TEXT_LINK}`}
                >
                  {shipment.number}
                </Link>
              ) : (
                <span className="font-medium font-mono text-sm">
                  {shipment.number}
                </span>
              )}
              {shipment.status === "voided" && (
                <Badge variant="secondary">
                  {t("sales:orders.shipments.voided")}
                </Badge>
              )}
            </span>
            <MetaLine
              parts={[
                shipment.postingDate ? day(shipment.postingDate) : null,
                shipment.siteName,
                shipment.shippingMethod,
                shipment.incoterm,
                shipment.carrier,
                shipment.trackingNumber,
                shipment.shippedBy,
              ]}
            />
            <span className="flex items-center gap-1 pointer-coarse:gap-2">
              <Button
                variant="ghost"
                size="sm"
                disabled={downloading}
                aria-label={t("sales:orders.shipments.slipOf", {
                  number: shipment.number,
                })}
                onClick={() => onSlip(shipment.id)}
              >
                <FileDown aria-hidden />
                {t("sales:orders.shipments.slip")}
              </Button>
              {canAdjustStock() && shipment.status === "posted" && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t("sales:orders.shipments.takeBackOne", {
                    number: shipment.number,
                  })}
                  onClick={() => {
                    setAsked({ id: shipment.id, number: shipment.number });
                    setAsking(true);
                  }}
                >
                  <Undo2 aria-hidden />
                  {t("sales:orders.shipments.takeBack")}
                </Button>
              )}
            </span>
          </li>
        ))}
      </SectionList>
      <ReasonDialog
        open={asking}
        onOpenChange={setAsking}
        title={t("sales:orders.shipments.takeBackTitle", {
          number: asked?.number ?? "",
        })}
        description={
          order.inventoryOn
            ? t("sales:orders.shipments.takeBackStock")
            : t("sales:orders.shipments.takeBackDescription")
        }
        submitLabel={t("sales:orders.shipments.takeBack")}
        required
        pending={takeBack.isPending}
        onSubmit={async (reason) => {
          if (!asked || !reason) return;
          await takeBack.mutateAsync({ id: asked.id, reason });
          toast.success(t("sales:orders.shipments.takenBack"));
        }}
      />
    </>
  );
}
