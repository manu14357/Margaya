import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  inventoryErrorText,
  useSubmissionKey,
} from "@/components/inventory/count-errors";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import { useFormatQuantity } from "@/components/inventory/quantity";
import type { OrderMaterials } from "@/fetchers/production/materials";
import { type PostingProblem, readPreflight } from "@/lib/posting/preflight";

// What the material and finished goods screens of a work order share.

/** The parts of a work order these screens read. */
export type MaterialOrder = {
  id: string;
  number: string;
  status: string;
  item: { id: string; number: string; revision: string; name: string };
  site: { id: string; name: string } | null;
  operations: readonly { id: string; name: string }[];
};

const MOVABLE = ["released", "in_progress", "paused", "completed"];

/** Material can go in and out, and finished goods in. */
export const isMovable = (order: Pick<MaterialOrder, "status">) =>
  MOVABLE.includes(order.status);

/** What the order needs may still be changed. */
export const isEditable = (order: Pick<MaterialOrder, "status">) =>
  order.status === "draft" || isMovable(order);

/** The item is followed by batch or serial number, and stock is kept. */
export const byLot = (
  data: Pick<OrderMaterials, "inventory">,
  tracking: string,
) => data.inventory && (tracking === "batch" || tracking === "serial");

/** The app's sentence for a problem code; stock's own words for the rest. */
export function useDescribeMaterialProblem() {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const describeStock = useDescribeStockProblem();
  return useCallback(
    (problem: PostingProblem): string => {
      const values = problem.values ?? {};
      const text = (key: string) => String(values[key] ?? "");
      const quantity = (key: string) =>
        format(text(key) || "0", text("unit") || null);
      const item = text("item");
      switch (problem.code) {
        case "over_issue":
          return t("production:materials.problems.overIssue", {
            item,
            total: quantity("total"),
            required: quantity("required"),
          });
        case "return_above_issued":
          return t("production:materials.problems.returnAboveIssued", {
            item,
            issued: quantity("issued"),
          });
        case "lot_not_issued":
          return t("production:materials.problems.lotNotIssued", {
            item,
            issued: quantity("issued"),
          });
        case "scan_required":
          return t("production:materials.problems.scanRequired", { item });
        case "material_short":
          // Null for someone who may not see stock.
          if (values.free === null) {
            return t("production:materials.problems.shortHidden", {
              item,
              needed: quantity("needed"),
            });
          }
          return t("production:materials.problems.short", {
            item,
            needed: quantity("needed"),
            free: quantity("free"),
          });
        case "site_missing":
          return t("production:materials.problems.siteMissing");
        case "more_than_completed":
          return t("production:output.problems.moreThanCompleted", {
            waiting: quantity("waiting"),
          });
        case "tracked_material_missing":
          return t("production:output.problems.trackedMaterialMissing", {
            item,
            missing: quantity("missing"),
          });
        case "serial_whole_units":
          return t("production:output.problems.serialWholeUnits");
        case "too_many_serials":
          return t("production:output.problems.tooManySerials", {
            max: text("max"),
          });
        default:
          return describeStock(problem);
      }
    },
    [describeStock, format, t],
  );
}

/**
 * Sends something that moves stock. Problems and warnings open the dialog
 * (render `dialog` once), any other failure goes to `onError` in words.
 * Sending the same content again books nothing twice.
 */
export function useMaterialPosting() {
  const { t } = useTranslation();
  const describe = useDescribeMaterialProblem();
  const preflight = usePreflight<true>();
  const submission = useSubmissionKey();

  const run = async (
    content: unknown,
    send: (extra: {
      acknowledgedWarnings: string[];
      idempotencyKey: string;
    }) => Promise<unknown>,
    onError: (message: string) => void,
  ): Promise<void> => {
    const idempotencyKey = submission.keyFor(JSON.stringify(content));
    await preflight
      .run(async (acknowledgedWarnings) => {
        try {
          await send({ acknowledgedWarnings, idempotencyKey });
          submission.settle();
          return true;
        } catch (caught) {
          submission.settle(caught);
          if (!readPreflight(caught)) {
            onError(
              inventoryErrorText(caught, t("production:materials.failed")),
            );
          }
          throw caught;
        }
      })
      // Already shown, by the dialog or by onError.
      .catch(() => undefined);
  };

  return {
    run,
    pending: preflight.pending,
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}
