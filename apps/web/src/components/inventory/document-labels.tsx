import {
  ArrowLeftRight,
  Factory,
  type LucideIcon,
  PackageMinus,
  PackagePlus,
  SlidersHorizontal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  StockDocument,
  StockDocumentKind,
  StockDocumentLine,
  StockDocumentStatus,
} from "@/fetchers/inventory/documents";
import { cn } from "@/lib/cn";
import { formatDay } from "@/lib/maintenance/datetime";
import type { PostingProblem } from "@/lib/posting/preflight";
import { useFormatQuantity } from "./quantity";

export const KIND_ICONS: Record<StockDocumentKind, LucideIcon> = {
  receipt: PackagePlus,
  shipment: PackageMinus,
  transfer: ArrowLeftRight,
  adjustment: SlidersHorizontal,
  issue: Factory,
};

/** The purposes a person picks, per kind; the app sets the others. */
export const PURPOSES = {
  receipt: ["supplier", "customer_return", "production", "other"],
  shipment: ["customer", "supplier_return", "sample", "other"],
  transfer: [],
  adjustment: [],
  issue: [],
} as const satisfies Record<StockDocumentKind, readonly string[]>;

/** Static labels for a document's enums. */
export function useDocumentLabels() {
  const { t } = useTranslation();
  const purpose: Record<string, string> = {
    supplier: t("inventory:documents.purpose.supplier"),
    customer: t("inventory:documents.purpose.customer"),
    customer_return: t("inventory:documents.purpose.customer_return"),
    supplier_return: t("inventory:documents.purpose.supplier_return"),
    production: t("inventory:documents.purpose.production"),
    sample: t("inventory:documents.purpose.sample"),
    opening_stock: t("inventory:documents.purpose.opening_stock"),
    kanban: t("inventory:documents.purpose.kanban"),
    put_away: t("inventory:documents.purpose.put_away"),
    picking: t("inventory:documents.purpose.picking"),
    other: t("inventory:documents.purpose.other"),
  };
  return {
    kind: {
      receipt: t("inventory:documents.kind.receipt"),
      shipment: t("inventory:documents.kind.shipment"),
      transfer: t("inventory:documents.kind.transfer"),
      adjustment: t("inventory:documents.kind.adjustment"),
      issue: t("inventory:documents.kind.issue"),
    } satisfies Record<StockDocumentKind, string>,
    status: {
      draft: t("inventory:documents.status.draft"),
      in_approval: t("inventory:documents.status.in_approval"),
      in_transit: t("inventory:documents.status.in_transit"),
      posted: t("inventory:documents.status.posted"),
      voided: t("inventory:documents.status.voided"),
    } satisfies Record<StockDocumentStatus, string>,
    purpose,
    entryType: {
      receipt: t("inventory:documents.entryType.receipt"),
      shipment: t("inventory:documents.entryType.shipment"),
      move_out: t("inventory:documents.entryType.move_out"),
      move_in: t("inventory:documents.entryType.move_in"),
      adjust_in: t("inventory:documents.entryType.adjust_in"),
      adjust_out: t("inventory:documents.entryType.adjust_out"),
      count_in: t("inventory:documents.entryType.count_in"),
      count_out: t("inventory:documents.entryType.count_out"),
      scrap: t("inventory:documents.entryType.scrap"),
      issue: t("inventory:documents.entryType.issue"),
      issue_return: t("inventory:documents.entryType.issue_return"),
      output: t("inventory:documents.entryType.output"),
      lot_out: t("inventory:documents.entryType.lot_out"),
      lot_in: t("inventory:documents.entryType.lot_in"),
    } as Record<string, string>,
  };
}

const STATUS_DOT: Record<StockDocumentStatus, string> = {
  draft: "bg-muted-foreground/50",
  in_approval: "bg-warning",
  in_transit: "bg-(--status-started)",
  posted: "bg-(--status-completed)",
  voided: "bg-(--status-cancelled)",
};

/** The status in words; a started move inside one site is "In progress". */
export function DocumentStatusBadge({
  document,
}: {
  document: Pick<StockDocument, "status" | "toSite">;
}) {
  const { t } = useTranslation();
  const labels = useDocumentLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATUS_DOT[document.status])}
      />
      {document.status === "in_transit" && !document.toSite
        ? t("inventory:documents.status.in_progress")
        : labels.status[document.status]}
    </Badge>
  );
}

/** Whether a received line passed its check; nothing for other lines. */
export function InspectionBadge({
  inspection,
}: {
  inspection: StockDocumentLine["inspection"];
}) {
  const { t } = useTranslation();
  if (!inspection) return null;
  if (inspection.state === "pending") {
    return (
      <Badge variant="warning">
        {t("inventory:documents.inspection.pending")}
      </Badge>
    );
  }
  return inspection.state === "passed" ? (
    <Badge variant="success">
      {t("inventory:documents.inspection.passed")}
    </Badge>
  ) : (
    <Badge variant="error">{t("inventory:documents.inspection.failed")}</Badge>
  );
}

/**
 * The sentence for what a stock posting answered with, in the reader's
 * language; the API's own text for a code this screen does not know.
 */
export function useDescribeStockProblem() {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  return (problem: PostingProblem): string => {
    const values = problem.values ?? {};
    const text = (key: string) => {
      const value = values[key];
      return value === null || value === undefined ? "" : String(value);
    };
    const quantity = (key: string) =>
      format(text(key) || "0", text("unit") || null);
    const lot = text("lot");
    const item = lot
      ? t("inventory:documents.problems.lotOf", { item: text("item"), lot })
      : text("item");
    const bin = text("bin");
    const expires = () =>
      values.expiresOn ? formatDay(text("expiresOn"), i18n.language) : "";
    switch (problem.code) {
      case "negative_stock":
        // Null while a blind count hides it from this person.
        if (values.onHand === null) {
          return t("inventory:documents.problems.negativeStockHidden", {
            item,
          });
        }
        return bin
          ? t("inventory:documents.problems.negativeStockIn", {
              item,
              bin,
              onHand: quantity("onHand"),
              needed: quantity("needed"),
            })
          : t("inventory:documents.problems.negativeStock", {
              item,
              onHand: quantity("onHand"),
              needed: quantity("needed"),
            });
      case "storage_rule":
        return bin
          ? t("inventory:documents.problems.storageRuleBin", {
              item,
              bin,
              types: text("storageTypes"),
              rule: text("rule"),
            })
          : t("inventory:documents.problems.storageRule", {
              item,
              types: text("storageTypes"),
              rule: text("rule"),
            });
      case "bin_inactive":
        return t("inventory:documents.problems.binInactive", { bin });
      case "item_not_stocked":
        return t("inventory:documents.problems.itemNotStocked", { item });
      case "item_needs_lots":
        return t("inventory:documents.problems.itemNeedsLots", { item });
      case "lot_missing":
        return values.tracking === "serial"
          ? t("inventory:documents.problems.serialMissing", { item })
          : t("inventory:documents.problems.batchMissing", { item });
      case "lots_do_not_add_up":
        return t("inventory:documents.problems.lotsDoNotAddUp", {
          item,
          total: quantity("total"),
          quantity: quantity("quantity"),
        });
      case "serial_not_one":
        return t("inventory:documents.problems.serialNotOne", { item });
      case "serial_in_stock":
        return t("inventory:documents.problems.serialInStock", { item });
      case "lot_on_hold":
        return t("inventory:documents.problems.lotOnHold", { item });
      case "lot_rejected":
        return t("inventory:documents.problems.lotRejected", { item });
      case "lot_expired":
        return t("inventory:documents.problems.lotExpired", {
          item,
          date: expires(),
        });
      case "lot_expired_needs_reason":
        return t("inventory:documents.problems.lotExpiredNeedsReason", {
          item,
          date: expires(),
        });
      case "lot_expiry_differs":
        return values.expiresOn
          ? t("inventory:documents.problems.lotExpiryDiffers", {
              item,
              date: expires(),
            })
          : t("inventory:documents.problems.lotExpiryNone", { item });
      case "lot_expiry_missing":
        return t("inventory:documents.problems.lotExpiryMissing", { item });
      case "lot_expires_before_made":
        return t("inventory:documents.problems.lotExpiresBeforeMade", { item });
      case "lot_property_missing":
        return t("inventory:documents.problems.lotPropertyMissing", {
          item,
          property: text("property"),
        });
      case "lot_property_invalid":
        return t("inventory:documents.problems.lotPropertyInvalid", {
          item,
          property: text("property"),
        });
      case "document_empty":
        return t("inventory:documents.problems.documentEmpty");
      case "posting_date_future":
        return t("inventory:documents.problems.postingDateFuture");
      case "posting_date_old":
        return t("inventory:documents.problems.postingDateOld");
      case "site_archived":
        return t("inventory:documents.problems.siteArchived", {
          site: text("site"),
        });
      case "same_bin":
        return t("inventory:documents.problems.sameBin", { item });
      case "reason_missing":
        return t("inventory:documents.problems.reasonMissing", { item });
      case "note_missing":
        return item
          ? t("inventory:documents.problems.noteMissing", { item })
          : t("inventory:documents.problems.noteMissingTransit");
      case "inspection_hold":
        if (values.held === null) {
          return t("inventory:documents.problems.inspectionHoldHidden", {
            item,
          });
        }
        return t("inventory:documents.problems.inspectionHold", {
          item,
          bin,
          held: quantity("held"),
        });
      case "leaves_hold":
        return t("inventory:documents.problems.leavesHold", { item, bin });
      case "inspection_bin_missing":
        return t("inventory:documents.problems.inspectionBinMissing");
      case "put_away_done":
        return t("inventory:documents.problems.putAwayDone", {
          documents: text("documents"),
        });
      case "no_change":
        return t("inventory:documents.problems.noChange");
      case "source_line_increase":
        return t("inventory:documents.problems.sourceLineIncrease");
      case "above_approved":
        return t("inventory:documents.problems.aboveApproved");
      case "over_shipment":
        return t("inventory:documents.problems.overShipment", {
          item,
          total: quantity("total"),
          ordered: quantity("ordered"),
        });
      case "over_arrival":
        return t("inventory:documents.problems.overArrival", {
          item,
          inTransit: quantity("inTransit"),
          quantity: quantity("quantity"),
        });
      case "arrival_before_shipping":
        return t("inventory:documents.problems.arrivalBeforeShipping");
      case "nothing_arrived":
        return t("inventory:documents.problems.nothingArrived");
      case "approval_required":
        return t("inventory:documents.problems.approvalRequired");
      case "approval_pending":
        return t("inventory:documents.problems.approvalPending");
      case "approval_project_missing":
        return t("inventory:documents.problems.approvalProjectMissing");
      default:
        return problem.message;
    }
  };
}

/** An acknowledged warning in the history, where only its code was kept. */
export function useDescribeWarning() {
  const { t } = useTranslation();
  return (code: string): string | null => {
    switch (code) {
      case "negative_stock":
        return t("inventory:documents.warnings.negativeStock");
      case "storage_rule":
        return t("inventory:documents.warnings.storageRule");
      case "leaves_hold":
        return t("inventory:documents.warnings.leavesHold");
      case "over_shipment":
        return t("inventory:documents.warnings.overShipment");
      case "lot_expired":
        return t("inventory:documents.warnings.lotExpired");
      case "lot_expiry_differs":
        return t("inventory:documents.warnings.lotExpiryDiffers");
      default:
        return null;
    }
  };
}
