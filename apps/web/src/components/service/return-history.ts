import { useTranslation } from "react-i18next";
import type {
  Disposition,
  GoodsTo,
  ReturnStatus,
} from "@/fetchers/service/returns";
import {
  useDispositionLabels,
  useGoodsLabels,
  useReturnStatusLabels,
} from "./return-ui";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** How the shared history tells a return's steps. */
export function useReturnHistory() {
  const { t } = useTranslation();
  const dispositions = useDispositionLabels();
  const goods = useGoodsLabels();
  const statuses = useReturnStatusLabels();
  const why = (said: string, reason: string) =>
    reason ? t("service:history.why", { said, reason }) : said;

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const line = text(changes.line);
    const decision =
      dispositions[text(changes.disposition) as Disposition] ?? "";
    const documents = text(changes.documents);
    switch (action) {
      case "goods_received":
        return t("service:returns.history.received", {
          receipt: text(changes.receipt),
        });
      case "receipt_taken_back":
        return t("service:returns.history.receiptTakenBack");
      case "goods_on_hold_again":
        return t("service:returns.history.onHoldAgain");
      case "line_decided":
        return why(
          t("service:returns.history.decided", { line, decision }),
          [
            goods[text(changes.goods) as GoodsTo],
            text(changes.note),
            text(changes.job),
            documents,
          ]
            .filter(Boolean)
            .join(", "),
        );
      case "sent_back":
        return why(
          t("service:returns.history.sentBack", { line }),
          [text(changes.carrier), documents].filter(Boolean).join(", "),
        );
      case "decision_taken_back":
        return t("service:returns.history.decisionTakenBack", {
          line,
          decision,
        });
      case "credit_note_made":
        return changes.restockFeePercent
          ? t("service:returns.history.creditNoteMadeWithFee", {
              invoice: text(changes.invoice),
              percent: text(changes.restockFeePercent),
            })
          : t("service:returns.history.creditNoteMade", {
              invoice: text(changes.invoice),
            });
      case "replacement_order_made":
        return t("service:returns.history.replacementOrderMade", {
          order: text(changes.order),
        });
      default:
        return null;
    }
  };
  const fields: Record<string, string> = {
    reference: t("service:returns.fields.reference"),
    customerNotes: t("service:returns.fields.customerNotes"),
    internalNotes: t("service:returns.fields.internalNotes"),
    restockFeePercent: t("service:returns.fields.restockFee"),
    contact: t("service:returns.fields.contact"),
    site: t("service:returns.fields.site"),
    order: t("service:returns.fields.order"),
    lines: t("service:returns.form.lines"),
    reason: t("service:returns.page.cancelReason"),
  };
  const describeField = (field: string) => fields[field] ?? null;
  // The shared history tells a status change; only the words are ours.
  const describeValue = (field: string, value: string) =>
    field === "status" ? (statuses[value as ReturnStatus] ?? null) : null;
  return { describeAction, describeField, describeValue };
}
