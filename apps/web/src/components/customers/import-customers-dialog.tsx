import { useTranslation } from "react-i18next";
import {
  ImportCsvDialog,
  ReportList,
} from "@/components/purchasing/import-csv-dialog";
import { useImportCustomers } from "@/hooks/mutations/customers/use-customer-mutations";
import { useCustomerFieldName } from "./customer-labels";

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const CSV_HEADER =
  "number,name,status,type,currency,email,phone,website,payment_terms,contact_name,contact_email,address_line1,city,postal_code,country";

/** CSV import of customers; the check also names look-alikes. */
export function ImportCustomersDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const run = useImportCustomers(workspaceId);
  const fieldName = useCustomerFieldName();

  return (
    <ImportCsvDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("customers:import.title")}
      description={t("customers:import.description")}
      columnsHint={t("customers:import.columnsHint")}
      header={CSV_HEADER}
      importKind="customers"
      maxBytes={MAX_IMPORT_BYTES}
      tooLarge={t("customers:import.tooLarge")}
      existingLabel={t("customers:import.existing")}
      skipHint={t("customers:import.skipHint")}
      updateHint={t("customers:import.updateHint")}
      send={run.mutateAsync}
      pending={run.isPending}
      changes={({ create, update }) => ({
        count: create + update,
        run: t("customers:import.run", { count: create + update }),
      })}
      summary={({ create, update, skip }) =>
        t("customers:import.summary", { create, update, skip })
      }
    >
      {({ existing, differences, similar }) => (
        <>
          {differences.length > 0 && (
            <ReportList
              title={
                existing === "update"
                  ? t("customers:import.willChange", {
                      count: differences.length,
                    })
                  : t("customers:import.differs", {
                      count: differences.length,
                    })
              }
              rows={differences.map((row) => ({
                text: `${row.number} ${row.name}: ${row.fields
                  .map((field) => fieldName(field) ?? field)
                  .join(", ")}`,
              }))}
            />
          )}
          {similar.length > 0 && (
            <ReportList
              title={t("customers:import.similar", { count: similar.length })}
              rows={similar.map((row) => ({
                text: t("customers:import.similarRow", {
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
