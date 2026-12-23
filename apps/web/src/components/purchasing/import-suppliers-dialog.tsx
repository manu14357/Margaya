import { useTranslation } from "react-i18next";
import { useImportSuppliers } from "@/hooks/mutations/purchasing/use-supplier-mutations";
import { ImportCsvDialog, ReportList } from "./import-csv-dialog";
import { useSupplierFieldLabel } from "./supplier-labels";

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const SUPPLIER_CSV_HEADER =
  "number,name,email,phone,website,stage,currency,payment_terms,lead_time_days,contact_name,contact_email,city,country";

/** CSV import of suppliers; the check also names look-alikes. */
export function ImportSuppliersDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const run = useImportSuppliers(workspaceId);
  const fieldLabel = useSupplierFieldLabel();

  return (
    <ImportCsvDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:suppliers.import.title")}
      description={t("purchasing:suppliers.import.description")}
      columnsHint={t("purchasing:suppliers.import.columnsHint")}
      header={SUPPLIER_CSV_HEADER}
      importKind="suppliers"
      maxBytes={MAX_IMPORT_BYTES}
      tooLarge={t("purchasing:suppliers.import.tooLarge")}
      existingLabel={t("purchasing:suppliers.import.existing")}
      skipHint={t("purchasing:suppliers.import.skipHint")}
      updateHint={t("purchasing:suppliers.import.updateHint")}
      send={run.mutateAsync}
      pending={run.isPending}
      changes={({ create, update }) => ({
        count: create + update,
        run: t("purchasing:suppliers.import.run", { count: create + update }),
      })}
      summary={({ create, update, skip }) =>
        t("purchasing:suppliers.import.summary", { create, update, skip })
      }
    >
      {({ existing, differences, similar }) => (
        <>
          {differences.length > 0 && (
            <ReportList
              title={
                existing === "update"
                  ? t("purchasing:suppliers.import.willChange", {
                      count: differences.length,
                    })
                  : t("purchasing:suppliers.import.differs", {
                      count: differences.length,
                    })
              }
              rows={differences.map((row) => ({
                text: `${row.number} ${row.name}: ${row.fields.map(fieldLabel).join(", ")}`,
              }))}
            />
          )}
          {similar.length > 0 && (
            <ReportList
              title={t("purchasing:suppliers.import.similar", {
                count: similar.length,
              })}
              rows={similar.map((row) => ({
                text: t("purchasing:suppliers.import.similarRow", {
                  name: row.name,
                  number: row.number,
                  existing: row.existingName,
                }),
              }))}
            />
          )}
        </>
      )}
    </ImportCsvDialog>
  );
}
