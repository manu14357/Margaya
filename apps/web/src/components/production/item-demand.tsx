import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { stockItemCode } from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ListRowLink,
  MetaLine,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { useItemDemand } from "@/hooks/queries/production/use-materials";
import { WorkOrderStatusBadge } from "./status";

/**
 * "Needed by work orders" on an item's page: what released orders still have
 * to take of it. Nothing while Production is off or nothing is needed.
 */
export function ItemDemandSection({
  workspaceId,
  itemId,
  unitCode,
}: {
  workspaceId: string;
  itemId: string;
  unitCode: string;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const day = useDay();
  const { data } = useItemDemand(workspaceId, itemId);
  if (!data || (data.orders.length === 0 && data.more === 0)) return null;
  return (
    <RecordSection
      id="item-demand"
      title={t("production:materials.demand.title")}
      actions={
        <span className="text-muted-foreground text-sm tabular-nums">
          {format(data.total, unitCode)}
        </span>
      }
    >
      {data.orders.length > 0 && (
        <SectionList>
          {data.orders.map((order) => (
            <li key={order.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                    params={{ workspaceId, orderId: order.id }}
                  />
                }
                number={order.number}
                title={order.makes.name}
                meta={
                  <>
                    <WorkOrderStatusBadge status={order.status} />
                    <MetaLine
                      parts={[
                        stockItemCode(order.makes),
                        order.dueDate &&
                          t("production:materials.demand.due", {
                            date: day(order.dueDate),
                          }),
                      ]}
                    />
                    <span className="font-medium text-[13px] tabular-nums sm:min-w-20 sm:text-right">
                      {format(order.needed, unitCode)}
                    </span>
                  </>
                }
              />
            </li>
          ))}
        </SectionList>
      )}
      {data.more > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("production:materials.demand.more", { count: data.more })}
        </p>
      )}
    </RecordSection>
  );
}
