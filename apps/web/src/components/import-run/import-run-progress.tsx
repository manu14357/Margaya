import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Progress } from "@/components/ui/progress";
import type { ImportRun } from "@/fetchers/import-run/import-run";

/** A running import: what it is doing and how far it is. */
export function ImportRunProgress({
  run,
  label,
}: {
  run: ImportRun | undefined;
  label: string;
}) {
  const { t } = useTranslation();
  const total = run?.total ?? null;
  const done = Math.min(run?.done ?? 0, total ?? 0);

  return (
    <div className="space-y-3" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-muted-foreground text-sm">
        <Loader2 className="size-4 shrink-0 animate-spin" />
        {label}
      </p>
      <Progress
        aria-label={label}
        value={total ? Math.round((done / total) * 100) : null}
      />
      {total ? (
        <p className="text-muted-foreground text-xs tabular-nums">
          {t("settings:tasksImportExport.runs.progress", { done, total })}
        </p>
      ) : null}
    </div>
  );
}

export default ImportRunProgress;
