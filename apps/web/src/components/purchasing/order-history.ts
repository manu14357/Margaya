import { useTranslation } from "react-i18next";
import type { OrderStatus } from "@/fetchers/purchasing/orders";
import {
  useOrderFieldNames,
  useOrderStatusLabels,
  useOrderWarning,
} from "./order-ui";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** How the shared history tells an order's own steps. */
export function useOrderHistory() {
  const { t } = useTranslation();
  const statuses = useOrderStatusLabels();
  const fieldName = useOrderFieldNames();
  const describeWarning = useOrderWarning();

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const reason = text(changes.reason);
    const line = text(changes.line);
    const withReason = (said: string) =>
      reason ? t("purchasing:orders.history.why", { said, reason }) : said;
    switch (action) {
      case "lines_added": {
        const lines = Array.isArray(changes.lines)
          ? changes.lines.filter((name) => typeof name === "string")
          : [];
        return lines.length === 1
          ? t("purchasing:orders.history.lineAdded", { line: lines[0] })
          : t("purchasing:orders.history.linesAdded", { count: lines.length });
      }
      case "line_updated":
        return t("purchasing:orders.history.lineUpdated", { line });
      case "line_removed":
        return t("purchasing:orders.history.lineRemoved", { line });
      case "released":
        return withReason(
          changes.approved
            ? t("purchasing:orders.history.releasedApproved", {
                revision: text(changes.revision),
              })
            : t("purchasing:orders.history.released", {
                revision: text(changes.revision),
              }),
        );
      case "approval_requested":
        return t("purchasing:orders.history.approvalRequested", {
          policy: text(changes.policy),
        });
      case "approval_not_asked":
        return t("purchasing:orders.history.approvalNotAsked");
      case "approval_withdrawn":
        return t("purchasing:orders.history.approvalWithdrawn");
      case "approval_rejected":
        return t("purchasing:orders.history.approvalRejected");
      case "approval_changes_requested":
        return t("purchasing:orders.history.approvalChanges");
      case "approval_cancelled":
      case "approval_lost":
        return t("purchasing:orders.history.approvalEnded");
      case "release_stopped":
        return t("purchasing:orders.history.releaseStopped");
      case "change_started":
        return withReason(t("purchasing:orders.history.changeStarted"));
      case "change_dropped":
        return t("purchasing:orders.history.changeDropped");
      case "closed":
        return withReason(t("purchasing:orders.history.closed"));
      case "cancelled":
        return withReason(t("purchasing:orders.history.cancelled"));
      case "reopened":
        return t("purchasing:orders.history.reopened");
      case "quote_unlinked": {
        const quote = text(changes.quote);
        const order = text(changes.order);
        if (!quote) return t("purchasing:orders.history.quoteGone");
        return order
          ? t("purchasing:orders.history.quoteOrderedElsewhere", {
              quote,
              order,
            })
          : t("purchasing:orders.history.quoteChanged", { quote });
      }
      case "line_closed_short":
        return withReason(t("purchasing:orders.history.lineClosed", { line }));
      case "line_opened":
        return t("purchasing:orders.history.lineOpened", { line });
      case "received":
        return t("purchasing:orders.history.received", {
          receipt: text(changes.receipt),
        });
      case "receipt_taken_back":
        return t("purchasing:orders.history.takenBack", {
          count: Number(changes.lines) || 0,
        });
      case "sent":
        return t("purchasing:orders.history.sent", {
          to: text(changes.to),
          revision: text(changes.revision),
        });
      case "send_failed":
        return t("purchasing:orders.history.sendFailed");
      case "confirmed":
        return t("purchasing:orders.history.confirmed", {
          name: text(changes.by),
        });
      case "prices_saved":
        return t("purchasing:orders.history.pricesSaved", {
          count: Number(changes.lines) || 0,
        });
      case "link_created":
        return t("purchasing:orders.history.linkCreated");
      case "link_revoked":
        return t("purchasing:orders.history.linkRevoked");
      default:
        return null;
    }
  };

  const describeValue = (field: string, value: string): string | null => {
    if (field === "status") return statuses[value as OrderStatus] ?? null;
    // An edit keeps only which fields changed, never an amount.
    if (field === "fields") {
      return value
        .split(", ")
        .map((name) => fieldName(name) ?? name)
        .join(", ");
    }
    return null;
  };

  return {
    describeAction,
    describeWarning,
    describeField: fieldName,
    describeValue,
  };
}
