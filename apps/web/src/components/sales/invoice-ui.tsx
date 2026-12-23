import { Link } from "@tanstack/react-router";
import { CalendarClock } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCustomerProblem } from "@/components/customers/customer-ui";
import { formatQuantity } from "@/components/inventory/quantity";
import { errorText } from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import type {
  Invoice,
  InvoiceLine,
  InvoiceStatus,
} from "@/fetchers/sales/invoices";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";
import { useInvoiceStatusLabels } from "./status";

// Shared by the invoice screens: links, due days, problems and errors.

export const INVOICE_RECORD = "sales_invoice";
export const INVOICE_STATUSES: readonly InvoiceStatus[] = [
  "draft",
  "sent",
  "paid",
  "voided",
];

/** The module an invoice is shown in: Service has them while Sales is off. */
export type InvoiceApp = "sales" | "service";

export function useInvoiceApp(workspaceId: string): InvoiceApp {
  const apps = useWorkspaceApps(workspaceId);
  return apps.isEnabled("service") && !apps.isEnabled("sales")
    ? "service"
    : "sales";
}

type LinkElement = ReactElement<{ className?: string; children?: ReactNode }>;

export function invoiceLink(
  app: InvoiceApp,
  workspaceId: string,
  invoiceId: string,
  children?: ReactNode,
): LinkElement {
  return (
    <Link
      to={
        app === "sales"
          ? "/dashboard/workspace/$workspaceId/sales/invoices/$invoiceId"
          : "/dashboard/workspace/$workspaceId/service/invoices/$invoiceId"
      }
      params={{ workspaceId, invoiceId }}
    >
      {children}
    </Link>
  );
}

/** An invoice's number, linked for people who may open it. */
export function InvoiceLink({
  workspaceId,
  invoiceId,
  number,
  className,
}: {
  workspaceId: string;
  invoiceId: string;
  number: string;
  className?: string;
}) {
  const app = useInvoiceApp(workspaceId);
  const { canReadSalesInvoices } = useWorkspacePermission();
  return (
    <span
      className={cn(
        "[&_a]:rounded-sm [&_a]:underline-offset-4 [&_a]:focus-visible:outline-none [&_a]:focus-visible:ring-2 [&_a]:focus-visible:ring-ring hover:[&_a]:underline",
        className,
      )}
    >
      {canReadSalesInvoices()
        ? invoiceLink(app, workspaceId, invoiceId, number)
        : number}
    </span>
  );
}

/** "Due Dec 20", red with an icon once it is overdue; "Paid Dec 12". */
export function InvoiceDay({
  invoice,
}: {
  invoice: Pick<Invoice, "kind" | "status" | "overdue" | "dueDate" | "paidOn">;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (invoice.status === "voided") return null;
  if (invoice.status === "paid") {
    return invoice.paidOn ? (
      <span>{t("sales:invoices.paidOn", { date: day(invoice.paidOn) })}</span>
    ) : null;
  }
  // A credit note gives money back: nobody owes it by a day.
  if (invoice.kind === "credit_note") return null;
  if (!invoice.overdue) {
    return (
      <span>{t("sales:invoices.due", { date: day(invoice.dueDate) })}</span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-destructive-foreground">
      <CalendarClock aria-hidden className="size-3.5" />
      {t("sales:invoices.overdue", { date: day(invoice.dueDate) })}
    </span>
  );
}

export function can(invoice: Pick<Invoice, "allowedActions">, action: string) {
  return invoice.allowedActions.includes(action);
}

export function lineName(line: Pick<InvoiceLine, "item" | "description">) {
  return line.description || line.item?.name || "";
}

/** The app's sentence for a problem code; the API's text for the rest. */
export function useInvoiceProblem() {
  const { t, i18n } = useTranslation();
  const ofCustomer = useCustomerProblem();
  return (problem: PostingProblem): string => {
    const value = (key: string) => String(problem.values?.[key] ?? "");
    const quantity = (key: string) =>
      formatQuantity(value(key), i18n.language, value("unit") || null);
    switch (problem.code) {
      case "invoice_empty":
        return t("sales:invoices.problems.empty");
      case "invoice_zero":
        return t("sales:invoices.problems.zero");
      case "nothing_to_invoice":
        return t("sales:invoices.problems.nothingLeft");
      case "order_needs_approval":
        return t("sales:invoices.problems.needsApproval");
      case "recently_sent":
        return t("sales:invoices.problems.recentlySent", { to: value("to") });
      case "email_off":
        return t("sales:invoices.problems.emailOff");
      case "over_invoice":
        return t("sales:invoices.problems.tooMuch", {
          line: value("item"),
          total: quantity("total"),
          ordered: quantity("ordered"),
        });
      default:
        return ofCustomer(problem) ?? problem.message;
    }
  };
}

/** A failed write in words; answers the API gives as JSON get our text. */
export function useInvoiceError() {
  const { t } = useTranslation();
  const describe = useInvoiceProblem();
  return (caught: unknown): string => {
    const preflight = readPreflight(caught);
    if (preflight) return preflight.problems.map(describe).join(" ");
    if (readStatusConflict(caught)) return t("sales:invoices.toast.movedOn");
    return errorText(caught, t("sales:invoices.toast.failed"));
  };
}

/** How the shared history tells an invoice's own steps. */
export function useInvoiceHistory() {
  const { t } = useTranslation();
  const day = useDay();
  const statuses = useInvoiceStatusLabels();
  const names: Record<string, string> = {
    contactId: t("sales:invoices.fields.contact"),
    billToId: t("sales:invoices.fields.billTo"),
    customerPo: t("sales:invoices.fields.customerPo"),
    currency: t("sales:invoices.fields.currency"),
    taxPercent: t("sales:invoices.fields.taxPercent"),
    invoiceDate: t("sales:invoices.fields.invoiceDate"),
    dueDate: t("sales:invoices.fields.dueDate"),
    terms: t("sales:invoices.fields.terms"),
    customerNotes: t("sales:invoices.fields.customerNotes"),
    paidOn: t("sales:invoices.fields.paid"),
    fields: t("sales:invoices.history.changed"),
    line: t("sales:invoices.history.line"),
    lineAdded: t("sales:invoices.history.lineAdded"),
    lineRemoved: t("sales:invoices.history.lineRemoved"),
    reason: t("sales:invoices.history.reason"),
    itemId: t("sales:invoices.lines.item"),
    description: t("sales:invoices.lines.description"),
    customerPartNumber: t("sales:invoices.lines.customerPart"),
    unitId: t("sales:invoices.lines.unit"),
    quantity: t("sales:invoices.lines.quantity"),
    unitPrice: t("sales:invoices.lines.unitPrice"),
    discountPercent: t("sales:invoices.lines.discount"),
  };
  const field = (name: string) => names[name] ?? null;
  return {
    describeAction: (action: string, changes: Record<string, unknown>) => {
      switch (action) {
        case "sent":
          return t("sales:invoices.history.emailed", {
            to: String(changes.to ?? ""),
          });
        case "send_failed":
          return t("sales:invoices.history.emailFailed");
        default:
          return null;
      }
    },
    describeWarning: (code: string): string | null =>
      code === "over_invoice"
        ? t("sales:invoices.warnings.tooMuch")
        : code === "invoice_zero"
          ? t("sales:invoices.problems.zero")
          : code === "recently_sent"
            ? t("sales:invoices.warnings.again")
            : null,
    describeField: field,
    describeValue: (name: string, value: string): string | null => {
      if (name === "status") return statuses[value as InvoiceStatus] ?? null;
      if (name === "paidOn") return day(value);
      if (name === "fields") {
        return value
          .split(", ")
          .map((entry) => field(entry) ?? entry)
          .join(", ");
      }
      return null;
    },
  };
}
