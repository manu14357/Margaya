import { Link } from "@tanstack/react-router";
import { CalendarClock } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCustomerProblem } from "@/components/customers/customer-ui";
import { errorText } from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import type {
  Quote,
  QuoteLine,
  QuoteStatus,
  QuoteSummary,
} from "@/fetchers/sales/quotes";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";
import { useQuoteStatusLabels } from "./status";

// Shared by the quote screens: names, links, problems, errors and history.

export const QUOTE_RECORD = "sales_quote";
export const QUOTE_STATUSES: readonly QuoteStatus[] = [
  "draft",
  "sent",
  "accepted",
  "partly_accepted",
  "lost",
  "expired",
  "cancelled",
  "replaced",
];

export function can(quote: Pick<Quote, "allowedActions">, action: string) {
  return quote.allowedActions.includes(action);
}

/** "QT-00012" first, "QT-00012 R1" from its first revision on. */
export function useQuoteName() {
  const { t } = useTranslation();
  return ({ number, revision }: Pick<Quote, "number" | "revision">) =>
    revision === 0
      ? number
      : t("sales:quotes.numberRevision", { number, revision });
}

type LinkElement = ReactElement<{ className?: string; children?: ReactNode }>;

export const quoteLink = (
  workspaceId: string,
  quoteId: string,
  children?: ReactNode,
): LinkElement => (
  <Link
    to="/dashboard/workspace/$workspaceId/sales/quotes/$quoteId"
    params={{ workspaceId, quoteId }}
  >
    {children}
  </Link>
);

export const lineName = (line: Pick<QuoteLine, "description" | "item">) =>
  line.description || line.item?.name || "";

export const isWon = (status: QuoteStatus) =>
  status === "accepted" || status === "partly_accepted";

/** "Valid until Dec 20"; with an icon once that day has passed. */
export function ValidUntil({
  quote,
}: {
  quote: Pick<QuoteSummary, "status" | "expiresOn">;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!quote.expiresOn) return null;
  if (quote.status === "expired") {
    return (
      <span className="inline-flex items-center gap-1 text-destructive-foreground">
        <CalendarClock aria-hidden className="size-3.5" />
        {t("sales:quotes.ended", { date: day(quote.expiresOn) })}
      </span>
    );
  }
  if (quote.status !== "draft" && quote.status !== "sent") return null;
  return (
    <span>{t("sales:quotes.validUntil", { date: day(quote.expiresOn) })}</span>
  );
}

/** The app's sentence for a problem code; the API's text for the rest. */
export function useQuoteProblem() {
  const { t } = useTranslation();
  const ofCustomer = useCustomerProblem();
  return (problem: PostingProblem): string => {
    const line = String(problem.values?.line ?? "");
    switch (problem.code) {
      case "quote_no_lines":
        return t("sales:quotes.problems.noLines");
      case "quote_past_date":
        return t("sales:quotes.problems.pastDate");
      case "quote_item_inactive":
        return t("sales:quotes.problems.itemInactive", { line });
      case "quote_line_unpriced":
        return t("sales:quotes.problems.unpriced", { line });
      case "quote_line_free":
        return t("sales:quotes.problems.free", { line });
      case "email_off":
        return t("sales:quotes.problems.emailOff");
      default:
        return ofCustomer(problem) ?? problem.message;
    }
  };
}

/** A failed write in words; answers the API gives as JSON get our text. */
export function useQuoteError() {
  const { t } = useTranslation();
  const describe = useQuoteProblem();
  return (caught: unknown): string => {
    const preflight = readPreflight(caught);
    if (preflight) return preflight.problems.map(describe).join(" ");
    if (readStatusConflict(caught)) return t("sales:quotes.toast.movedOn");
    return errorText(caught, t("sales:quotes.toast.failed"));
  };
}

export function useQuoteFieldNames() {
  const { t } = useTranslation();
  const names: Record<string, string> = {
    customer: t("sales:quotes.fields.customer"),
    customerId: t("sales:quotes.fields.customer"),
    contact: t("sales:quotes.fields.contact"),
    contactId: t("sales:quotes.fields.contact"),
    shipTo: t("sales:quotes.fields.shipTo"),
    shipToId: t("sales:quotes.fields.shipTo"),
    billTo: t("sales:quotes.fields.billTo"),
    billToId: t("sales:quotes.fields.billTo"),
    reference: t("sales:quotes.fields.reference"),
    ownerId: t("sales:quotes.fields.owner"),
    currency: t("sales:quotes.fields.currency"),
    taxPercent: t("sales:quotes.fields.taxPercent"),
    expiresOn: t("sales:quotes.fields.expiresOn"),
    terms: t("sales:quotes.fields.terms"),
    customerNotes: t("sales:quotes.fields.customerNotes"),
    internalNotes: t("sales:quotes.fields.internalNotes"),
    description: t("sales:quotes.lineForm.description"),
    customerPartNumber: t("sales:quotes.lineForm.partNumber"),
    unitCode: t("sales:quotes.lineForm.unit"),
    noQuote: t("sales:quotes.lines.noQuote"),
    note: t("sales:quotes.lineForm.note"),
    fields: t("sales:quotes.history.changed"),
  };
  return (field: string): string | null => names[field] ?? null;
}

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** How the shared history tells a quote's own steps. */
export function useQuoteHistory() {
  const { t } = useTranslation();
  const statuses = useQuoteStatusLabels();
  const fieldName = useQuoteFieldNames();
  const describeProblem = useQuoteProblem();

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const by = text(changes.by);
    switch (action) {
      case "lines_added": {
        const lines = Array.isArray(changes.lines)
          ? changes.lines.filter((name) => typeof name === "string")
          : [];
        return lines.length === 1
          ? t("sales:quotes.history.lineAdded", { line: lines[0] })
          : t("sales:quotes.history.linesAdded", { count: lines.length });
      }
      case "line_updated":
        return t("sales:quotes.history.lineUpdated", {
          line: text(changes.line),
        });
      case "line_removed":
        return t("sales:quotes.history.lineRemoved", {
          line: text(changes.line),
        });
      case "repriced":
        return t("sales:quotes.history.repriced", {
          count: Number(changes.changed) || 0,
        });
      case "cost_rolled_up":
        return changes.markup === true
          ? t("sales:quotes.costRollup.historyPriced")
          : t("sales:quotes.costRollup.history");
      case "sent":
        return changes.to
          ? t("sales:quotes.history.sentTo", { to: text(changes.to) })
          : t("sales:quotes.history.sent");
      case "emailed":
        return t("sales:quotes.history.emailed", { to: text(changes.to) });
      case "send_failed":
        return t("sales:quotes.history.sendFailed");
      case "accepted":
        return by
          ? t("sales:quotes.history.acceptedBy", { name: by })
          : t("sales:quotes.history.accepted");
      case "partly_accepted":
        return by
          ? t("sales:quotes.history.partlyAcceptedBy", { name: by })
          : t("sales:quotes.history.partlyAccepted");
      case "lost":
        return by
          ? t("sales:quotes.history.declinedBy", { name: by })
          : t("sales:quotes.history.lost");
      case "expired":
        return t("sales:quotes.history.expired");
      case "cancelled":
        return t("sales:quotes.history.cancelled");
      case "replaced":
        return t("sales:quotes.history.replaced", { quote: by });
      case "revised":
        return t("sales:quotes.history.revised", {
          quote: text(changes.from),
        });
      case "restored":
        return t("sales:quotes.history.restored");
      case "converted":
        return t("sales:quotes.history.converted", {
          order: text(changes.order),
        });
      case "link_created":
        return t("sales:quotes.history.linkCreated");
      case "link_revoked":
        return t("sales:quotes.history.linkRevoked");
      default:
        return null;
    }
  };

  return {
    describeAction,
    describeWarning: (
      code: string,
      values: Record<string, unknown>,
    ): string | null => {
      const said = describeProblem({
        code,
        severity: "warn",
        message: "",
        values,
      } as PostingProblem);
      return said || null;
    },
    describeField: fieldName,
    describeValue: (field: string, value: string): string | null => {
      if (field === "status") return statuses[value as QuoteStatus] ?? null;
      // An edit keeps only which fields changed, never what they said.
      if (field === "fields") {
        return value
          .split(", ")
          .map((name) => fieldName(name) ?? name)
          .join(", ");
      }
      return null;
    },
  };
}
