import { useTranslation } from "react-i18next";
import { useDay } from "@/components/purchasing/quote-ui";
import { useBillingLabels } from "./contract-ui";

type Change = { from?: unknown; to?: unknown };

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";
const change = (value: unknown): Change =>
  typeof value === "object" && value !== null ? (value as Change) : {};

/** How the shared history tells what happened to a contract. */
export function useContractHistory() {
  const { t } = useTranslation();
  const day = useDay();
  const billing = useBillingLabels();

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    switch (action) {
      case "renewed": {
        const ends = text(change(changes.endsOn).to);
        return t("service:contracts.history.renewed", {
          date: ends ? day(ends) : "",
        });
      }
      case "cancelled":
        return text(changes.reason)
          ? t("service:history.why", {
              said: t("service:contracts.history.cancelled"),
              reason: text(changes.reason),
            })
          : t("service:contracts.history.cancelled");
      case "restarted":
        return t("service:contracts.history.restarted");
      case "fee_invoiced":
        return t("service:contracts.history.feeInvoiced", {
          invoice: text(changes.invoice),
          from: text(changes.from) ? day(text(changes.from)) : "",
          to: text(changes.to) ? day(text(changes.to)) : "",
        });
      default:
        return null;
    }
  };

  const fields: Record<string, string> = {
    name: t("service:contracts.fields.name"),
    startsOn: t("service:contracts.fields.startsOn"),
    endsOn: t("service:contracts.fields.endsOn"),
    responseHours: t("service:contracts.fields.responseHours"),
    includedVisits: t("service:contracts.fields.includedVisits"),
    includedHours: t("service:contracts.fields.includedHours"),
    billing: t("service:contracts.fields.billing"),
    contractRate: t("service:contracts.fields.contractRate"),
    renewalNoticeDays: t("service:contracts.fields.renewalNoticeDays"),
    notes: t("service:contracts.fields.notes"),
    project: t("service:contracts.fields.project"),
    rate: t("service:contracts.fields.contractRate"),
    fee: t("service:contracts.fee.amount"),
    covers: t("service:contracts.page.covers"),
    number: t("service:jobs.fields.number"),
    customer: t("service:contracts.fields.customer"),
  };
  const describeField = (field: string): string | null => fields[field] ?? null;

  // Long texts, links and the rate: the history says only that they changed.
  const describeValue = (field: string, value: string): string | null =>
    field === "billing"
      ? (billing[value as keyof typeof billing] ?? null)
      : value === "changed"
        ? t("service:jobs.history.pricesChanged")
        : null;

  return { describeAction, describeField, describeValue };
}
