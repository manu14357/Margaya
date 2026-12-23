import { Upload } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RecordImportDialog } from "@/components/record-import/record-import-dialog";
import { Button } from "@/components/ui/button";
import { useImportItemMethodRows } from "@/hooks/mutations/item-method/use-item-method-mutations";

export type MethodImportKind = "lines" | "operations";

const COLUMNS: Record<MethodImportKind, string> = {
  lines:
    "component, revision, quantity, unit, conversion_factor, scrap_percent, operation, note",
  operations:
    "name, type, work_center, setup_minutes, run_minutes, instruction",
};

// Column names stay English: they are the file's header row.
const TEMPLATES: Record<MethodImportKind, string> = {
  lines: [
    COLUMNS.lines.replaceAll(" ", ""),
    "PART-100,,2,,,0,,",
    "MAT-200,,0.5,kg,1,2.5,,",
  ].join("\n"),
  operations: [
    COLUMNS.operations.replaceAll(" ", ""),
    "Cut,process,,10,1.5,",
    "Assemble,assembly,,5,4,",
    "Final check,inspection,,0,0.5,",
  ].join("\n"),
};

/** A template the import accepts, for tests and the download link. */
export function methodImportTemplate(kind: MethodImportKind) {
  return {
    fileName: kind === "lines" ? "bom-lines.csv" : "routing-operations.csv",
    csv: `${TEMPLATES[kind]}\n`,
  };
}

/** "Import CSV" beside a draft method section's add button. */
export function MethodImportButton({
  workspaceId,
  methodId,
  kind,
}: {
  workspaceId: string;
  methodId: string;
  kind: MethodImportKind;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const importRows = useImportItemMethodRows(workspaceId, methodId, kind);
  return (
    <>
      <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
        <Upload aria-hidden className="size-3" />
        {t("itemMethods:import.action")}
      </Button>
      <RecordImportDialog
        open={open}
        onOpenChange={setOpen}
        title={
          kind === "lines"
            ? t("itemMethods:import.linesTitle")
            : t("itemMethods:import.operationsTitle")
        }
        description={
          kind === "lines"
            ? t("itemMethods:import.linesDescription")
            : t("itemMethods:import.operationsDescription")
        }
        columns={COLUMNS[kind]}
        template={methodImportTemplate(kind)}
        send={(input) => importRows.mutateAsync(input)}
        pending={importRows.isPending}
      />
    </>
  );
}
