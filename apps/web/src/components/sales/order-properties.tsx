import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CustomerLink } from "@/components/customers/customer-parts";
import {
  PropertyPanel,
  PropertyRow,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { shippingLine } from "@/components/purchasing/shipping-terms";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import type { SalesOrder } from "@/fetchers/sales/orders";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";

/** The order beside its lines. Empty fields stay out of the way. */
export function SalesOrderProperties({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: SalesOrder;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { canReadSalesQuotes } = useWorkspacePermission();
  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const address = (value: SalesOrder["shipTo"]) =>
    value &&
    value.lines.length > 0 && (
      <span className="min-w-0 whitespace-pre-line break-words">
        {value.lines.join("\n")}
      </span>
    );
  const { quote } = order;

  return (
    <PropertyPanel title={t("sales:orders.details")}>
      {row(
        t("sales:orders.fields.customer"),
        <CustomerLink
          app="sales"
          workspaceId={workspaceId}
          customerId={order.customer.id}
          name={order.customer.name}
          className="min-w-0 break-words"
        />,
      )}
      {row(
        t("sales:orders.fields.contact"),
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
                className={`block break-all text-muted-foreground text-xs ${TEXT_LINK}`}
              >
                {order.contact.phone}
              </a>
            )}
          </span>
        ),
      )}
      {row(t("sales:orders.fields.customerPo"), order.customerPo)}
      {row(
        t("sales:orders.fields.quote"),
        quote &&
          (canReadSalesQuotes() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/sales/quotes/$quoteId"
              params={{ workspaceId, quoteId: quote.id }}
              className={`font-mono ${TEXT_LINK}`}
            >
              {quote.number}
            </Link>
          ) : (
            <span className="font-mono">{quote.number}</span>
          )),
      )}
      {row(
        t("sales:orders.fields.orderDate"),
        order.orderDate && day(order.orderDate),
      )}
      {row(
        t("sales:orders.fields.promisedDate"),
        order.promisedDate && day(order.promisedDate),
      )}
      {row(t("sales:orders.fields.shipTo"), address(order.shipTo))}
      {row(t("sales:orders.fields.billTo"), address(order.billTo))}
      {row(t("sales:orders.fields.site"), order.site?.name)}
      {row(t("purchasing:shipping.title"), shippingLine(order))}
      {row(t("sales:orders.fields.owner"), order.owner?.name)}
      {row(
        t("sales:orders.fields.confirmed"),
        order.confirmedAt && (
          <span className="min-w-0">
            {formatDateMedium(order.confirmedAt, i18n.language)}
            {order.confirmedBy && (
              <span className="block break-words text-muted-foreground text-xs">
                {order.confirmedBy.name}
              </span>
            )}
          </span>
        ),
      )}
      {row(
        t("sales:orders.fields.emailed"),
        order.emailedAt && (
          <span className="min-w-0">
            {formatDateMedium(order.emailedAt, i18n.language)}
            <span className="block break-all text-muted-foreground text-xs">
              {order.emailedTo}
            </span>
          </span>
        ),
      )}
    </PropertyPanel>
  );
}
