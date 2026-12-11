import { useTranslation } from "react-i18next";

/**
 * What the order's history says about its costs and its production record,
 * or null for the actions of other parts. Amounts are never in the history.
 */
export function useCostHistory() {
  const { t } = useTranslation();
  return (
    action: string,
    changes: Record<string, unknown> | null | undefined,
  ): string | null => {
    const version = String(changes?.version ?? "");
    switch (action) {
      case "cost_added":
        return t("production:costs.history.added");
      case "cost_removed":
        return t("production:costs.history.removed");
      case "record_saved":
        return t("production:records.history.saved", { version });
      case "record_reviewed":
        return t("production:records.history.reviewed", { version });
      case "record_confirmed":
        return t("production:records.history.confirmed", { version });
      default:
        return null;
    }
  };
}
