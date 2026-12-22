import { useTranslation } from "react-i18next";
import type { ImportSupplierItemsReport } from "@/fetchers/purchasing/suppliers";
import { useImportSupplierItems } from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { ImportCsvDialog, ReportList } from "./import-csv-dialog";
import { formatAmount } from "./price";

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const SUPPLIER_ITEMS_CSV_HEADER =
  "item_number,item_revision,supplier_part_number,purchase_unit,units_per_purchase_unit,from_quantity,unit_price,currency,valid_from";

function useSupplierItemFieldLabel() {
  const { t } = useTranslation();
  return (field: string): string => {
    switch (field) {
      case "supplierPartNumber":
        return t("purchasing:suppliers.items.partNumber");
      case "purchaseUnitId":
        return t("purchasing:suppliers.items.purchaseUnit");
      case "conversionFactor":
        return t("purchasing:suppliers.items.import.unitSize");
      case "minOrderQuantity":
        return t("purchasing:suppliers.items.minimum");
      case "orderMultiple":
        return t("purchasing:suppliers.items.multiple");
      case "leadTimeDays":
        return t("purchasing:suppliers.fields.leadTimeDays");
      case "preferred":
        return t("purchasing:suppliers.items.preferred");
      case "active":
        return t("purchasing:suppliers.items.stillSold");
      default:
        return field;
    }
  };
}

/**
 * CSV import of one supplier's items and price breaks, in the columns of the
 * export on the same page. For people who may change suppliers and see
 * prices. A report says how many prices differ, never which amounts.
 */
export function ImportSupplierItemsDialog({
  workspaceId,
  supplier,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  supplier: { id: string; name: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const run = useImportSupplierItems(workspaceId, supplier.id);
  const fieldLabel = useSupplierItemFieldLabel();
  const differenceText = (
    row: ImportSupplierItemsReport["differences"][number],
  ) =>
    `${[row.number, row.revision, row.name].filter(Boolean).join(" ")}: ${[
      ...row.fields
        .filter((field) => !(row.leadTime && field === "leadTimeDays"))
        .map(fieldLabel),
      row.leadTime &&
        t("purchasing:priceUpdates.leadTime", {
          from: row.leadTime.from ?? t("purchasing:priceUpdates.unset"),
          to: row.leadTime.to ?? t("purchasing:priceUpdates.unset"),
        }),
      ...row.priceChanges.map((change) =>
        t("purchasing:priceUpdates.priceChange", {
          quantity: change.minQuantity,
          from:
            change.from === null
              ? t("purchasing:priceUpdates.newBreak")
              : formatAmount(change.from, change.currency, i18n.language, 6),
          to: formatAmount(change.to, change.currency, i18n.language, 6),
        }),
      ),
      row.newPrices + row.changedPrices > row.priceChanges.length &&
        row.newPrices > 0 &&
        t("purchasing:suppliers.items.import.newPrices", {
          count: row.newPrices,
        }),
      row.newPrices + row.changedPrices > row.priceChanges.length &&
        row.changedPrices > 0 &&
        t("purchasing:suppliers.items.import.changedPrices", {
          count: row.changedPrices,
        }),
    ]
      .filter(Boolean)
      .join(", ")}`;

  return (
    <ImportCsvDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:suppliers.items.import.title")}
      description={t("purchasing:suppliers.items.import.description", {
        supplier: supplier.name,
      })}
      columnsHint={t("purchasing:suppliers.items.import.columnsHint")}
      header={SUPPLIER_ITEMS_CSV_HEADER}
      importKind="supplier_items"
      maxBytes={MAX_IMPORT_BYTES}
      tooLarge={t("purchasing:suppliers.items.import.tooLarge")}
      existingLabel={t("purchasing:suppliers.items.import.existing")}
      skipHint={t("purchasing:suppliers.items.import.skipHint")}
      updateHint={t("purchasing:suppliers.items.import.updateHint")}
      send={run.mutateAsync}
      pending={run.isPending}
      changes={({ items }) => ({
        count: items.create + items.update,
        run: t("purchasing:suppliers.items.import.run", {
          count: items.create + items.update,
        }),
      })}
      summary={({ items }) =>
        t("purchasing:suppliers.items.import.summary", { ...items })
      }
    >
      {({ existing, differences, keptPrices }) => (
        <>
          {differences.length > 0 && (
            <ReportList
              title={
                existing === "update"
                  ? t("purchasing:suppliers.items.import.willChange", {
                      count: differences.length,
                    })
                  : t("purchasing:suppliers.items.import.differs", {
                      count: differences.length,
                    })
              }
              rows={differences.map((row) => ({ text: differenceText(row) }))}
            />
          )}
          {existing === "update" && keptPrices > 0 && (
            <p className="text-muted-foreground text-xs">
              {t("purchasing:suppliers.items.import.keptPrices", {
                count: keptPrices,
              })}
            </p>
          )}
        </>
      )}
    </ImportCsvDialog>
  );
}
