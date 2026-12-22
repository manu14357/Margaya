import { useTranslation } from "react-i18next";
import { RecordImportDialog } from "@/components/record-import/record-import-dialog";
import { useImportUnits } from "@/hooks/mutations/service/use-unit-mutations";

// As the API spells them; an exported file has the same ones.
const COLUMNS =
  "serial_number, name, item, customer_number, customer, address, shipped_on, labour_warranty_ends, parts_warranty_ends, notes";

/** Adds units from a CSV file; one that is there already stays as it is. */
export function ImportUnitsDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const importUnits = useImportUnits(workspaceId);
  return (
    <RecordImportDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("service:units.import.title")}
      description={t("service:units.import.description")}
      columns={COLUMNS}
      importKind="service_units"
      send={(input) => importUnits.mutateAsync(input)}
      pending={importUnits.isPending}
    />
  );
}
