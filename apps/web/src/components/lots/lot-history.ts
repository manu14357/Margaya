import { useTranslation } from "react-i18next";
import type { LotHold } from "@/fetchers/lots/lots";
import type { RecallStatus } from "@/fetchers/lots/recalls";
import { useHoldSourceLabels, useRecallStatusLabels } from "./lot-ui";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** How the shared history tells a lot's own steps. */
export function useLotHistory() {
  const { t } = useTranslation();
  const sources = useHoldSourceLabels();
  const why = (said: string, reason: string) =>
    reason ? t("lots:page.history.why", { said, reason }) : said;

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const source = sources[text(changes.source) as LotHold["source"]] ?? "";
    const byHand = changes.source === "manual" || !source;
    const lot = text(changes.lot);
    const quantity = text(changes.quantity);
    switch (action) {
      case "expiry_changed":
        return why(t("lots:page.history.expiryChanged"), text(changes.reason));
      // Worked out when the order took the lot in.
      case "expiry_calculated":
        return changes.fromComponents
          ? t("lots:page.history.expiryFromComponents")
          : t("lots:page.history.expiryCalculated");
      case "held":
        return why(
          byHand
            ? t("lots:page.history.held")
            : t("lots:page.history.heldBy", { source }),
          text(changes.reason),
        );
      case "hold_released":
        return why(
          byHand
            ? t("lots:page.history.released")
            : t("lots:page.history.releasedBy", { source }),
          text(changes.note),
        );
      case "rejected":
        // An NCR gives no reason here: not everyone may read it.
        return why(
          t("lots:page.history.rejected"),
          text(changes.reason) || source,
        );
      case "accepted":
        return why(t("lots:page.history.accepted"), text(changes.reason));
      case "split":
        return quantity
          ? t("lots:page.history.split", { lot, quantity })
          : t("lots:page.history.splitNoQuantity", { lot });
      case "split_from":
        return quantity
          ? t("lots:page.history.splitFrom", { lot, quantity })
          : t("lots:page.history.splitFromNoQuantity", { lot });
      case "merged":
        return t("lots:page.history.merged", { lots: text(changes.lots) });
      case "merged_into":
        return quantity
          ? t("lots:page.history.mergedInto", { lot, quantity })
          : t("lots:page.history.mergedIntoNoQuantity", { lot });
      default:
        return null;
    }
  };
  const fields: Record<string, string> = {
    number: t("lots:page.fields.number"),
    expiresOn: t("lots:page.fields.expiresOn"),
    manufacturedOn: t("lots:page.fields.manufacturedOn"),
    supplierLot: t("lots:page.fields.supplierLot"),
    supplierName: t("lots:page.fields.supplierName"),
    notes: t("lots:page.fields.notes"),
  };
  // Anything else is one of the item's own properties, saved by its label.
  const describeField = (field: string) =>
    Object.hasOwn(fields, field) ? fields[field] : field;
  return { describeAction, describeField };
}

/** How the shared history tells a recall's steps. */
export function useRecallHistory() {
  const { t } = useTranslation();
  const statuses = useRecallStatusLabels();
  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const count = Number(changes.lots) || 0;
    switch (action) {
      case "lots_added":
        return t("lots:recalls.history.lotsAdded", { count });
      case "lots_held":
        return t("lots:recalls.history.lotsHeld", { count });
      case "closed": {
        const said = changes.released
          ? t("lots:recalls.history.closedReleased")
          : t("lots:recalls.history.closed");
        const note = text(changes.note);
        return note ? t("lots:page.history.why", { said, reason: note }) : said;
      }
      case "reopened":
        return t("lots:recalls.history.reopened");
      default:
        return null;
    }
  };
  const describeField = (field: string) =>
    field === "title"
      ? t("lots:recalls.fields.title")
      : field === "reason"
        ? t("lots:recalls.fields.reason")
        : null;
  const describeValue = (field: string, value: string) =>
    field === "status" ? (statuses[value as RecallStatus] ?? null) : null;
  return { describeAction, describeField, describeValue };
}
