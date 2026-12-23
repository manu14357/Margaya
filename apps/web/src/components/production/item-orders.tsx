import { Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ListRowLink,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import type { ItemDetail } from "@/fetchers/item/item";
import {
  useSeesWorkOrders,
  useWorkOrderOptions,
} from "@/hooks/queries/production/use-work-orders";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { OrderCreateDialog, type OrderStart } from "./order-create-dialog";
import { OrderMeta, orderLink } from "./order-ui";

const SHOWN = 5;

/**
 * "Work orders" on an item's page: the last ones that make it, and a button
 * for the next. Nothing while Production is off; an item that is bought and
 * was never made here shows nothing either.
 */
export function ItemOrdersSection({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: Pick<
    ItemDetail,
    "id" | "number" | "revision" | "name" | "unit" | "supply"
  >;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const enabled = useSeesWorkOrders(workspaceId);
  const { canCreateWorkOrders } = useWorkspacePermission();
  const { data } = useWorkOrderOptions(
    workspaceId,
    { itemId: item.id },
    { limit: SHOWN, enabled },
  );
  const [creating, setCreating] = useState(false);
  if (!enabled || !data) return null;
  const mayCreate = canCreateWorkOrders() && item.supply !== "buy";
  if (data.orders.length === 0 && !mayCreate) return null;

  return (
    <RecordSection
      id={`item-orders-${item.id}`}
      title={t("production:orders.itemSection.title")}
      actions={
        mayCreate && (
          <Button size="xs" variant="outline" onClick={() => setCreating(true)}>
            <Plus aria-hidden className="size-3" />
            {t("production:orders.new")}
          </Button>
        )
      }
    >
      {data.orders.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("production:orders.itemSection.empty")}
        </p>
      ) : (
        <SectionList>
          {data.orders.map((order) => (
            <li key={order.id}>
              <ListRowLink
                link={orderLink(workspaceId, order.id)}
                number={order.number}
                title={order.reference ?? order.customerName ?? order.item.name}
                meta={<OrderMeta order={order} wide={false} />}
              />
            </li>
          ))}
        </SectionList>
      )}
      {data.total > data.orders.length && (
        <Link
          to="/dashboard/workspace/$workspaceId/production"
          params={{ workspaceId }}
          search={{ tab: "orders", q: item.number }}
          className={`${TEXT_LINK} self-start text-xs`}
        >
          {t("production:orders.itemSection.all", { count: data.total })}
        </Link>
      )}
      <OrderCreateDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        start={{ item: item as unknown as OrderStart["item"] }}
        onCreated={([first]) => {
          if (!first) return;
          void navigate({
            to: "/dashboard/workspace/$workspaceId/production/orders/$orderId",
            params: { workspaceId, orderId: first.id },
          });
        }}
      />
    </RecordSection>
  );
}
