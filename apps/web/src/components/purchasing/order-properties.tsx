import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  PropertyPanel,
  PropertyRow,
} from "@/components/maintenance/maintenance-common";
import type { Order } from "@/fetchers/purchasing/orders";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { useDay } from "./quote-ui";
import { shippingLine } from "./shipping-terms";
import { supplierLink, TEXT_LINK } from "./supplier-ui";

type TaskRef = NonNullable<Order["requestTask"]>;

/** The order beside its lines. Empty fields stay out of the way. */
export function OrderProperties({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: Order;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { canReadSuppliers } = useWorkspacePermission();
  const moment = (value: string) => formatDateMedium(value, i18n.language);

  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const task = (value: TaskRef | null) =>
    value && (
      <Link
        to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
        params={{ workspaceId, projectId: value.projectId, taskId: value.id }}
        title={value.title}
        className={TEXT_LINK}
      >
        {value.key}
      </Link>
    );
  const address = order.shipToText ?? order.shipToSite?.name ?? null;

  return (
    <PropertyPanel title={t("purchasing:orders.details")}>
      {row(
        t("purchasing:orders.fields.supplier"),
        <span className="min-w-0 break-words [&_a]:underline-offset-4 hover:[&_a]:underline">
          {canReadSuppliers()
            ? supplierLink(workspaceId, order.supplier.id, order.supplier.name)
            : order.supplier.name}
        </span>,
      )}
      {row(
        t("purchasing:orders.fields.contact"),
        order.contact && (
          <span className="min-w-0">
            <span className="block break-words">{order.contact.name}</span>
            {order.contact.email && (
              <a
                href={`mailto:${order.contact.email}`}
                className={`block break-all text-muted-foreground text-xs ${TEXT_LINK}`}
              >
                {order.contact.email}
              </a>
            )}
            {order.contact.phone && (
              <a
                href={`tel:${order.contact.phone}`}
                className={`block text-muted-foreground text-xs ${TEXT_LINK}`}
              >
                {order.contact.phone}
              </a>
            )}
          </span>
        ),
      )}
      {row(
        t("purchasing:orders.fields.orderDate"),
        order.orderDate && day(order.orderDate),
      )}
      {row(
        t("purchasing:orders.fields.requiredDate"),
        order.requiredDate && day(order.requiredDate),
      )}
      {row(
        t("purchasing:orders.fields.promisedDate"),
        order.promisedDate && day(order.promisedDate),
      )}
      {row(
        t("purchasing:orders.fields.supplierReference"),
        order.supplierReference,
      )}
      {row(
        t("purchasing:orders.fields.shipTo"),
        address && <span className="whitespace-pre-line">{address}</span>,
      )}
      {row(t("purchasing:orders.fields.paymentTerms"), order.paymentTerms)}
      {row(t("purchasing:shipping.title"), shippingLine(order))}
      {row(t("purchasing:orders.fields.project"), order.project?.name)}
      {row(t("purchasing:orders.fields.buyer"), order.buyer?.name)}
      {row(
        t("purchasing:orders.fields.sent"),
        order.sentAt && (
          <span className="min-w-0">
            {moment(order.sentAt)}
            {order.sentTo && (
              <span className="block break-all text-muted-foreground text-xs">
                {order.sentTo}
              </span>
            )}
          </span>
        ),
      )}
      {row(
        t("purchasing:orders.fields.confirmed"),
        order.acknowledgedAt && (
          <span className="min-w-0">
            {moment(order.acknowledgedAt)}
            {order.acknowledgedBy && (
              <span className="block break-words text-muted-foreground text-xs">
                {order.acknowledgedBy}
              </span>
            )}
          </span>
        ),
      )}
      {row(t("purchasing:orders.fields.request"), task(order.requestTask))}
      {row(t("purchasing:orders.fields.approval"), task(order.approvalTask))}
      {row(
        t("purchasing:orders.fields.quote"),
        order.supplierQuote && (
          <Link
            to="/dashboard/workspace/$workspaceId/purchasing/quotes/$quoteId"
            params={{ workspaceId, quoteId: order.supplierQuote.id }}
            className={TEXT_LINK}
          >
            {order.supplierQuote.number}
          </Link>
        ),
      )}
    </PropertyPanel>
  );
}
