import { Upload } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RecordImportDialog } from "@/components/record-import/record-import-dialog";
import { Button } from "@/components/ui/button";
import {
  type ModuleImportKind,
  useModuleImport,
} from "@/hooks/mutations/module-help/use-module-import";

const COLUMNS: Record<ModuleImportKind, string> = {
  gauges: "code, role, calibration_interval_days, owner",
  failureModes: "name, type, active",
};

/** The toolbar button that opens a module CSV import. */
export function ImportCsvButton({
  workspaceId,
  kind,
}: {
  workspaceId: string;
  kind: ModuleImportKind;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const label = t("setupChecklist:import.button");
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
        title={label}
        onClick={() => setOpen(true)}
      >
        <Upload aria-hidden />
        <span className="max-sm:sr-only">{label}</span>
      </Button>
      <CsvImportDialog
        workspaceId={workspaceId}
        kind={kind}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

/** The gauge or failure mode import, in the shared dialog. */
function CsvImportDialog({
  workspaceId,
  kind,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  kind: ModuleImportKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const run = useModuleImport(workspaceId, kind);
  return (
    <RecordImportDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        kind === "gauges"
          ? t("setupChecklist:import.gauges.title")
          : t("setupChecklist:import.failureModes.title")
      }
      description={
        kind === "gauges"
          ? t("setupChecklist:import.gauges.description")
          : t("setupChecklist:import.failureModes.description")
      }
      columns={COLUMNS[kind]}
      importKind={kind === "gauges" ? "gauges" : "failure_modes"}
      send={run.mutateAsync}
      pending={run.isPending}
    />
  );
}
