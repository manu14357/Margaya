import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { invoiceLink, useInvoiceApp } from "@/components/sales/invoice-ui";
import { OpportunityOutcomeBadge } from "@/components/sales/pipeline-ui";
import {
  InvoiceStatusBadge,
  QuoteStatusBadge,
  type SalesInvoiceStatus,
  type SalesOrderStatus,
  SalesOrderStatusBadge,
  type SalesQuoteStatus,
} from "@/components/sales/status";
import { ReturnStatusBadge, returnLink } from "@/components/service/return-ui";
import { ServiceJobStatusBadge } from "@/components/service/status";
import {
  jobLink,
  UnitStatusBadge,
  unitLink,
} from "@/components/service/unit-ui";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  CustomerDocumentGroup,
  CustomerDocumentKind,
} from "@/fetchers/customers/customers";
import type { OpportunityOutcome } from "@/fetchers/sales/pipeline";
import { useCustomerDocuments } from "@/hooks/queries/customers/use-customers";
import { formatDateMedium } from "@/lib/format";

type Entry = CustomerDocumentGroup["entries"][number];

/** TEXT_LINK for a link made elsewhere, put on what is around it. */
const LINK_INSIDE =
  "[&_a]:rounded-sm [&_a]:underline-offset-4 [&_a]:focus-visible:outline-none [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-ring hover:[&_a]:underline";

/** Shown per kind; the rest is a filter away in its own list. */
const PER_KIND = 10;

/**
 * Everything that names the customer, one short list per kind. Only kinds
 * this person may read come back, so an empty page means nothing is there.
 */
export function CustomerDocuments({
  workspaceId,
  customerId,
}: {
  workspaceId: string;
  customerId: string;
}) {
  const { t } = useTranslation();
  const documents = useCustomerDocuments(workspaceId, customerId);
  if (documents.isPending) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={t("customers:documents.loading")}
        className="space-y-2"
      >
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (documents.isError) {
    return <LoadError onRetry={() => void documents.refetch()} />;
  }
  const groups = documents.data.groups.filter((group) => group.total > 0);
  if (groups.length === 0) {
    return <SectionEmpty>{t("customers:documents.empty")}</SectionEmpty>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {groups.map((group) => (
        <Group
          key={group.kind}
          workspaceId={workspaceId}
          customerId={customerId}
          group={group}
        />
      ))}
    </div>
  );
}

function Group({
  workspaceId,
  customerId,
  group,
}: {
  workspaceId: string;
  customerId: string;
  group: CustomerDocumentGroup;
}) {
  const { t } = useTranslation();
  const titles: Record<CustomerDocumentKind, string> = {
    sales_opportunity: t("customers:documents.opportunities"),
    sales_quote: t("sales:tabs.quotes"),
    sales_order: t("sales:tabs.orders"),
    sales_invoice: t("sales:tabs.invoices"),
    service_job: t("service:tabs.jobs"),
    service_unit: t("service:tabs.units"),
    service_return: t("service:tabs.returns"),
  };
  const all = useListLink(workspaceId, customerId)(group.kind);
  return (
    <RecordSection
      id={`customer-${group.kind}`}
      title={
        <span className="inline-flex items-center gap-2">
          {titles[group.kind]}
          <span className="font-normal text-muted-foreground tabular-nums">
            {group.total}
          </span>
        </span>
      }
      actions={
        group.total > PER_KIND && (
          <span className={`text-muted-foreground text-xs ${LINK_INSIDE}`}>
            {all}
          </span>
        )
      }
    >
      <SectionList>
        {group.entries.slice(0, PER_KIND).map((entry) => (
          <li
            key={entry.id}
            className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
          >
            <span className="min-w-0 flex-1 basis-48 break-words">
              <EntryLink
                workspaceId={workspaceId}
                kind={group.kind}
                entry={entry}
              />
            </span>
            <time
              dateTime={entry.date}
              className="text-muted-foreground text-xs"
            >
              {formatDateMedium(entry.date)}
            </time>
            <EntryStatus kind={group.kind} status={entry.status} />
          </li>
        ))}
      </SectionList>
    </RecordSection>
  );
}

/** The kind's own list, kept to this customer. */
function useListLink(workspaceId: string, customerId: string) {
  const { t } = useTranslation();
  const invoiceApp = useInvoiceApp(workspaceId);
  return (kind: CustomerDocumentKind) => {
    const tabs: Record<CustomerDocumentKind, ["sales" | "service", string]> = {
      sales_opportunity: ["sales", "pipeline"],
      sales_quote: ["sales", "quotes"],
      sales_order: ["sales", "orders"],
      sales_invoice: [invoiceApp, "invoices"],
      service_job: ["service", "jobs"],
      service_unit: ["service", "units"],
      service_return: ["service", "returns"],
    };
    const [app, tab] = tabs[kind];
    return (
      <Link
        to={
          app === "sales"
            ? "/dashboard/workspace/$workspaceId/sales"
            : "/dashboard/workspace/$workspaceId/service"
        }
        params={{ workspaceId }}
        search={{ tab, customerId } as never}
      >
        {t("customers:documents.all")}
      </Link>
    );
  };
}

function EntryLink({
  workspaceId,
  kind,
  entry,
}: {
  workspaceId: string;
  kind: CustomerDocumentKind;
  entry: Entry;
}) {
  const invoiceApp = useInvoiceApp(workspaceId);
  const label: ReactNode = (
    <>
      {entry.number && (
        <span className="font-medium tabular-nums">{entry.number}</span>
      )}
      {entry.number && entry.title ? " " : null}
      {entry.title}
    </>
  );
  const link = ((): ReactElement | null => {
    switch (kind) {
      case "sales_opportunity":
        return entry.projectId ? (
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
            params={{
              workspaceId,
              projectId: entry.projectId,
              taskId: entry.id,
            }}
          >
            {label}
          </Link>
        ) : null;
      case "sales_quote":
        return (
          <Link
            to="/dashboard/workspace/$workspaceId/sales/quotes/$quoteId"
            params={{ workspaceId, quoteId: entry.id }}
          >
            {label}
          </Link>
        );
      case "sales_order":
        return (
          <Link
            to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
            params={{ workspaceId, orderId: entry.id }}
          >
            {label}
          </Link>
        );
      case "sales_invoice":
        return invoiceLink(invoiceApp, workspaceId, entry.id, label);
      case "service_job":
        return jobLink(workspaceId, entry.id, label);
      case "service_unit":
        return unitLink(workspaceId, entry.id, label);
      case "service_return":
        return returnLink(workspaceId, entry.id, label);
    }
  })();
  return <span className={LINK_INSIDE}>{link ?? label}</span>;
}

function EntryStatus({
  kind,
  status,
}: {
  kind: CustomerDocumentKind;
  status: string;
}) {
  switch (kind) {
    case "sales_opportunity":
      return <OpportunityOutcomeBadge outcome={status as OpportunityOutcome} />;
    case "sales_quote":
      return <QuoteStatusBadge status={status as SalesQuoteStatus} />;
    case "sales_order":
      return <SalesOrderStatusBadge status={status as SalesOrderStatus} />;
    case "sales_invoice":
      return <InvoiceStatusBadge status={status as SalesInvoiceStatus} />;
    case "service_job":
      return <ServiceJobStatusBadge status={status as never} />;
    case "service_unit":
      return <UnitStatusBadge status={status as never} />;
    case "service_return":
      return <ReturnStatusBadge status={status as never} />;
  }
}
