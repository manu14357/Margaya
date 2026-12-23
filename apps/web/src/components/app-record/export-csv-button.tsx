import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useExportRecordList } from "@/hooks/mutations/app-record/use-app-record-mutations";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";

type ExportCsvButtonProps = {
  workspaceId: string;
  recordType: string;
  /**
   * The list's own filters, so the file matches the screen. Strings and
   * numbers are sent; empty values, paging cursors and anything else are not.
   */
  query?: Record<string, unknown>;
  className?: string;
};

/** The filters a list export can take, as query strings. */
export function exportQuery(
  query: Record<string, unknown> | undefined,
): Record<string, string> | undefined {
  if (!query) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (key === "cursor" || key === "limit") continue;
    if (typeof value === "string" && value !== "") out[key] = value;
    else if (typeof value === "number") out[key] = String(value);
  }
  return out;
}

/**
 * Downloads an app list as CSV (what the caller may read, up to 10,000 rows).
 * Sized for the module list toolbars; on phones only the icon shows, and the
 * label stays as the accessible name.
 */
export default function ExportCsvButton({
  workspaceId,
  recordType,
  query,
  className,
}: ExportCsvButtonProps) {
  const { t } = useTranslation();
  const exportList = useExportRecordList();
  const label = t("records:export.button");

  return (
    <Button
      variant="outline"
      size="sm"
      className={cn("h-7.5 text-xs sm:h-7.5 sm:text-xs", className)}
      title={label}
      loading={exportList.isPending}
      onClick={() =>
        exportList.mutate(
          { workspaceId, recordType, query: exportQuery(query) },
          {
            onSuccess: ({ truncated }) => {
              if (truncated) toast.warning(t("records:export.truncated"));
            },
            onError: () => toast.error(t("records:export.error")),
          },
        )
      }
    >
      <Download aria-hidden />
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );
}
