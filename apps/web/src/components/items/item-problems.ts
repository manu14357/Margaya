import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { HttpError } from "@/lib/http-error";
import type { PostingProblem } from "@/lib/posting/preflight";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/**
 * The app's own sentence for a warn-and-acknowledge problem the Items API
 * answers with; null leaves the API's text (problems of other apps, such as
 * a locked task).
 */
export function useDescribeItemProblem() {
  const { t } = useTranslation();
  return (problem: PostingProblem): string | null => {
    const values = problem.values ?? {};
    const number = text(values.number);
    const revision = text(values.revision);
    const name = revision
      ? t("items:problems.numberRevision", { number, revision })
      : number;
    // How many BOM lines, and items whose BOM they are in.
    const uses = {
      lines: text(values.lines) || "0",
      parents: text(values.parents) || "0",
    };
    switch (problem.code) {
      case "item_released":
        return t("items:problems.itemReleased", { name });
      case "no_active_method":
        return t("items:problems.noActiveMethod", { name });
      case "item_unreleased_new":
        return t("items:problems.unreleasedNew", { name });
      case "item_inactive":
        return t("items:problems.inactive", { name });
      case "item_obsolete":
        return t("items:problems.obsolete", { name });
      case "item_draft_revision":
        return t("items:problems.draftRevision", { name });
      case "item_superseded":
        return values.successor
          ? t("items:problems.supersededBy", {
              name: number,
              successor: text(values.successor),
            })
          : t("items:problems.discontinued", { name: number });
      case "item_unit_in_boms":
        return Number(values.more) > 0
          ? t("items:problems.unitInBomsMore", {
              name,
              boms: text(values.boms),
              count: Number(values.more),
            })
          : t("items:problems.unitInBoms", { name, boms: text(values.boms) });
      case "item_still_used":
        return t("items:problems.stillUsed", { name, ...uses });
      case "item_has_movements":
        return t("items:problems.hasMovements", { name });
      case "item_in_open_stock_work":
        return t("items:problems.inOpenStockWork", { name });
      case "item_on_open_orders":
        return t("items:problems.onOpenOrders", { name });
      case "item_planned_in_unit":
        return t("items:problems.plannedInUnit", { name });
      case "item_boms_will_change":
        return t("items:problems.bomsWillChange", {
          name,
          ...uses,
          skipped: text(values.skipped) || "0",
        });
      default:
        return null;
    }
  };
}

/** The sentence for a refused item write that is not a preflight answer. */
export function useItemErrorText() {
  const { t } = useTranslation();
  return (error: unknown) => {
    if (error instanceof HttpError) {
      try {
        const body = JSON.parse(error.message) as Record<string, unknown>;
        if (body?.code === "CHANGE_FROZEN") {
          return t("items:problems.changeFrozen");
        }
        return typeof body?.message === "string" && error.status < 500
          ? body.message
          : t("items:toast.saveError");
      } catch {
        // Plain text, below.
      }
    }
    return errorText(error, t("items:toast.saveError"));
  };
}
