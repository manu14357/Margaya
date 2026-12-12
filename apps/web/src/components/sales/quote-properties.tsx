import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CustomerLink } from "@/components/customers/customer-parts";
import {
  PropertyPanel,
  PropertyRow,
} from "@/components/maintenance/maintenance-common";
import { trimZeros, useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import type { Quote } from "@/fetchers/sales/quotes";
import { formatDateMedium } from "@/lib/format";

/** The quote beside its lines. Empty fields stay out of the way. */
export function QuoteProperties({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: Quote;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const row = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const task = (value: Quote["requestTask"]) =>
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
  const address = (value: Quote["shipTo"]) =>
    value && (
      <span className="min-w-0">
        <span className="block break-words">{value.name}</span>
        {value.address.length > 0 && (
          <span className="block break-words text-muted-foreground text-xs">
            {value.address.join(", ")}
          </span>
        )}
      </span>
    );
  const sameAddress = quote.billTo?.id === quote.shipTo?.id;

  return (
    <PropertyPanel title={t("sales:quotes.details")}>
      {row(
        t("sales:quotes.fields.customer"),
        <CustomerLink
          workspaceId={workspaceId}
          customerId={quote.customer.id}
          name={quote.customer.name}
          app="sales"
          className="min-w-0 break-words"
        />,
      )}
      {row(
        t("sales:quotes.fields.contact"),
        quote.contact && (
          <span className="min-w-0">
            <span className="block break-words">{quote.contact.name}</span>
            {quote.contact.email && (
              <a
                href={`mailto:${quote.contact.email}`}
                className={`block break-all text-muted-foreground text-xs ${TEXT_LINK}`}
              >
                {quote.contact.email}
              </a>
            )}
            {quote.contact.phone && (
              <a
                href={`tel:${quote.contact.phone}`}
                className={`block text-muted-foreground text-xs ${TEXT_LINK}`}
              >
                {quote.contact.phone}
              </a>
            )}
          </span>
        ),
      )}
      {row(
        t("sales:quotes.fields.reference"),
        quote.reference && (
          <span className="min-w-0 break-words">{quote.reference}</span>
        ),
      )}
      {row(
        t("sales:quotes.fields.expiresOn"),
        quote.expiresOn
          ? day(quote.expiresOn)
          : t("sales:quotes.validDays", { count: quote.validDays }),
      )}
      {row(t("sales:quotes.fields.owner"), quote.owner?.name)}
      {row(t("sales:quotes.fields.shipTo"), address(quote.shipTo))}
      {!sameAddress &&
        row(t("sales:quotes.fields.billTo"), address(quote.billTo))}
      {row(t("sales:quotes.fields.currency"), quote.currency)}
      {Number(quote.taxPercent) !== 0 &&
        row(
          t("sales:quotes.fields.taxPercent"),
          t("sales:quotes.percent", { percent: trimZeros(quote.taxPercent) }),
        )}
      {row(
        t("sales:quotes.fields.sent"),
        quote.sentAt && (
          <span className="min-w-0">
            {formatDateMedium(quote.sentAt, i18n.language)}
            {quote.sentBy && (
              <span className="block break-words text-muted-foreground text-xs">
                {quote.sentBy.name}
              </span>
            )}
          </span>
        ),
      )}
      {row(t("sales:quotes.fields.opportunity"), task(quote.opportunityTask))}
      {row(t("sales:quotes.fields.request"), task(quote.requestTask))}
      {row(
        t("sales:quotes.fields.order"),
        quote.order && (
          <Link
            to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
            params={{ workspaceId, orderId: quote.order.id }}
            className={TEXT_LINK}
          >
            {quote.order.number}
          </Link>
        ),
      )}
    </PropertyPanel>
  );
}
