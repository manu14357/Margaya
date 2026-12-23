import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ListRowLink,
  MetaLine,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useSalesItemDemand } from "@/hooks/queries/sales/use-sales-orders";
import { PromisedDay, salesOrderLink } from "./order-ui";
import { SalesOrderStatusBadge } from "./status";

/**
 * "Promised to customers" on an item's page: what open sales orders still
 * have to ship of it. Nothing while Sales is off or nothing is owed.
 */
export function SalesDemandSection({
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
  const { data } = useSalesItemDemand(workspaceId, itemId);
  if (!data || (data.orders.length === 0 && data.more === 0)) return null;
  return (
    <RecordSection
      id="item-sales-demand"
      title={t("sales:orders.demand.title")}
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
              link={salesOrderLink(workspaceId, order.id)}
              number={order.number}
              title={order.customerName}
              meta={
                <>
                  <SalesOrderStatusBadge status={order.status} />
                  <MetaLine
                    parts={[
                      order.dueDate && (
                        <PromisedDay
                          key="due"
                          date={order.dueDate}
                          late={order.late}
                        />
                      ),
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
          {t("sales:orders.demand.more", { count: data.more })}
        </p>
      )}
    </RecordSection>
  );
}
