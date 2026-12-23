import { useTranslation } from "react-i18next";
import type {
  PlanningAction,
  PlanningReason,
} from "@/fetchers/planning/planning";
import { typedDecimal } from "@/lib/typed-decimal";

// The words of the Planning screens: kinds, sources and the reason line of a
// suggestion ("Short 40 in week 51: order SO-12"). Every key is written out,
// so the extractor finds it.

export type ActionKind = PlanningAction["kind"];

export const ACTION_KINDS: readonly ActionKind[] = [
  "order",
  "make",
  "expedite",
  "defer",
  "cancel",
];

const text = (value: string | number | null | undefined) =>
  value === null || value === undefined ? "" : String(value);

/**
 * A typed quantity as the API takes it ("2,5" gives "2.5"), or null when it
 * is not one. Blank is not one either.
 */
export function readQuantity(typed: string): string | null {
  const value = typedDecimal(typed);
  return /^\d{1,12}(\.\d{1,6})?$/.test(value) ? value : null;
}

/** Whether to say that what is typed is no quantity; "2," is on its way to one. */
export const isBadQuantity = (typed: string) =>
  typed !== "" && readQuantity(typed) === null && !/^\d{1,12}[.,]$/.test(typed);

/** A quantity without trailing zeros, in the reader's language. */
export function useQuantity() {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 6,
  });
  return (value: string | number | null | undefined) =>
    value === null || value === undefined || value === ""
      ? "—"
      : format.format(Number(value));
}

/** "Dec 18" style days, in the reader's language; dates are plain days. */
export function useDay() {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return (day: string | null | undefined) =>
    day ? format.format(new Date(`${day}T00:00:00Z`)) : "—";
}

export function usePlanningWords() {
  const { t } = useTranslation();
  const quantity = useQuantity();

  const kinds: Record<ActionKind, string> = {
    order: t("planning:kinds.order"),
    make: t("planning:kinds.make"),
    expedite: t("planning:kinds.expedite"),
    defer: t("planning:kinds.defer"),
    cancel: t("planning:kinds.cancel"),
  };

  /** What a need or receipt is, by the kind of record behind it. */
  const source = (type: string | number | null | undefined, label: string) => {
    if (type === "forecast") return t("planning:sources.forecast");
    if (type === "safety_stock") return t("planning:sources.safetyStock");
    if (type === "stock") return t("planning:sources.stock");
    // A name the reader may not see comes blank.
    if (!label) return t("planning:sources.hidden");
    switch (type) {
      case "sales_order":
        return t("planning:sources.salesOrder", { label });
      case "work_order":
        return t("planning:sources.workOrder", { label });
      case "planned_order":
        return t("planning:sources.plannedOrder", { label });
      case "purchase_order_line":
        return t("planning:sources.purchaseOrder", { label });
      default:
        return label;
    }
  };

  /** The reason line of a suggestion; `made` in the plant, not bought. */
  const reason = (value: PlanningReason | null | undefined, made = false) => {
    if (!value) return "";
    const p = value.params;
    const order = text(p.order) || t("planning:sources.hiddenOrder");
    switch (value.code) {
      case "short": {
        const base = t("planning:reasons.short", {
          quantity: quantity(p.quantity),
          week: text(p.week),
          source: source(p.sourceType, text(p.source)),
        });
        const more =
          Number(p.more) > 0
            ? t("planning:reasons.more", { count: Number(p.more) })
            : "";
        const late =
          Number(p.late) > 0
            ? made
              ? t("planning:reasons.lateStart", { count: Number(p.late) })
              : t("planning:reasons.late", { count: Number(p.late) })
            : "";
        const fence = Number(p.fence) > 0 ? t("planning:reasons.fence") : "";
        return [base, more, late, fence].filter(Boolean).join(" ");
      }
      case "not_needed":
        return t("planning:reasons.notNeeded", { order });
      case "needed_earlier":
        return t("planning:reasons.neededEarlier", {
          order,
          week: text(p.week),
          source: source(p.sourceType, text(p.source)),
        });
      case "needed_later":
        return t("planning:reasons.neededLater", { order, week: text(p.week) });
      case "firm":
        return t("planning:reasons.firm", { week: text(p.week) });
      case "fenced":
        return t("planning:reasons.fenced", { week: text(p.week) });
      default:
        return "";
    }
  };

  return { kinds, source, reason };
}
