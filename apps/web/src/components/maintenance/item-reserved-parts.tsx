import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import type { OrderStatus } from "@/fetchers/maintenance/maintenance";
import { useMaintenanceReserved } from "@/hooks/queries/maintenance/use-maintenance-parts";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDueDay } from "@/lib/maintenance/datetime";
import {
  ListRowLink,
  MetaLine,
  OrderStatusBadge,
  RecordSection,
  SectionList,
} from "./maintenance-common";

/**
 * "Reserved for maintenance" on an item's page: the spare parts open
 * maintenance orders still have to issue. Nothing while Maintenance is off,
 * without maintenance:read, or when nothing is reserved.
 */
export function ItemReservedPartsSection({
  workspaceId,
  itemId,
  unitCode,
}: {
  workspaceId: string;
  itemId: string;
  unitCode: string;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadMaintenance } = useWorkspacePermission();
  const on = isEnabled("maintenance") && canReadMaintenance();
  const { data } = useMaintenanceReserved(workspaceId, itemId, on);
  if (!on || !data || (data.orders.length === 0 && data.more === 0)) {
    return null;
  }
  return (
    <RecordSection
      id="item-maintenance-reserved"
      title={t("maintenance:spareParts.reservedTitle")}
      actions={
        <span className="text-muted-foreground text-sm tabular-nums">
          {format(data.total, unitCode)}
        </span>
      }
    >
      <SectionList>
        {data.orders.map((order) => (
          <li key={order.id}>
            <ListRowLink
              link={
                <Link
                  to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
                  params={{ workspaceId, orderId: order.id }}
                />
              }
              number={order.number}
              title={order.title}
              meta={
                <>
                  <OrderStatusBadge status={order.status as OrderStatus} />
                  <MetaLine
                    parts={[
                      order.plannedStart
                        ? formatDueDay(order.plannedStart, i18n.language)
                        : null,
                    ]}
                  />
                  <span className="font-medium text-[13px] tabular-nums sm:min-w-20 sm:text-right">
                    {format(order.quantity, unitCode)}
                  </span>
                </>
              }
            />
          </li>
        ))}
      </SectionList>
      {data.more > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("maintenance:spareParts.reservedMore", { count: data.more })}
        </p>
      )}
    </RecordSection>
  );
}
