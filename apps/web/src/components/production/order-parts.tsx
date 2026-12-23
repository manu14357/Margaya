import { compareDecimal } from "@margaya/apps";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ListRowLink,
  MetaLine,
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type {
  MadePart,
  RelatedOrder,
  WorkOrder,
} from "@/fetchers/production/work-orders";
import { useMadeParts } from "@/hooks/queries/production/use-work-orders";
import { OrderCreateDialog, type OrderStart } from "./order-create-dialog";
import { can, itemLabel, orderLink, plain, useDay } from "./order-ui";
import { WorkOrderStatusBadge } from "./status";

/**
 * "Parts made here": the materials of this order that are made in the
 * workspace, with a button that starts an order for what is missing, and the
 * orders made for this one. Nothing shows when an order needs none.
 */
export function OrderPartsSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: WorkOrder;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const mayCreate = can(order, "create_child");
  const parts = useMadeParts(workspaceId, order.id, mayCreate);
  const [start, setStart] = useState<OrderStart | null>(null);
  const missing = (mayCreate ? (parts.data ?? []) : []).filter(
    (part) => compareDecimal(part.missing, "0") > 0,
  );
  if (missing.length === 0 && order.children.length === 0) return null;

  const begin = (part: MadePart) =>
    setStart({
      item: {
        id: part.item.id,
        number: part.item.number,
        revision: part.item.revision,
        name: part.item.name,
        unit: { code: part.item.unit },
      } as OrderStart["item"],
      quantity: plain(part.missing),
      // Its parts are needed when this order starts.
      dueDate: order.startDate ?? order.dueDate,
      parent: {
        id: order.id,
        number: order.number,
        projectId: order.project.id,
      },
    });

  return (
    <RecordSection
      id="order-parts-heading"
      title={t("production:orders.parts.title")}
    >
      <SectionList>
        {order.children.map((child) => (
          <li key={child.id}>
            <RelatedRow workspaceId={workspaceId} order={child} />
          </li>
        ))}
        {missing.map((part) => (
          <li
            key={part.item.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2"
          >
            <span className="min-w-0 flex-1 text-[13px]">
              <span className="font-medium">{part.item.name}</span>
              <span className="block text-muted-foreground text-xs">
                {itemLabel(part.item)} ·{" "}
                {t("production:orders.parts.missing", {
                  missing: format(part.missing, part.item.unit),
                  required: format(part.required),
                })}
              </span>
            </span>
            <Button variant="outline" size="sm" onClick={() => begin(part)}>
              <Plus aria-hidden />
              {t("production:orders.parts.make")}
            </Button>
          </li>
        ))}
      </SectionList>
      <OrderCreateDialog
        workspaceId={workspaceId}
        start={start ?? undefined}
        open={start !== null}
        onOpenChange={(open) => !open && setStart(null)}
        // The new order appears in the list above; people go on from here.
        onCreated={() => {}}
      />
    </RecordSection>
  );
}

function RelatedRow({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: RelatedOrder;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const format = useFormatQuantity();
  return (
    <ListRowLink
      link={orderLink(workspaceId, order.id)}
      number={order.number}
      title={`${itemLabel(order.item)} ${order.item.name}`}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              t("production:status.progress", {
                good: format(order.completedQuantity),
                target: format(order.quantity),
                unit: order.item.unit,
              }),
              order.dueDate &&
                t("production:orders.due", { date: day(order.dueDate) }),
            ]}
          />
          <WorkOrderStatusBadge status={order.status} />
        </>
      }
    />
  );
}
