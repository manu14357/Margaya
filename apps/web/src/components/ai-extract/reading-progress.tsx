import { useTranslation } from "react-i18next";
import { Spinner } from "@/components/ui/spinner";
import { useReadingProgress } from "@/hooks/queries/ai-extract/use-readings";

/** "Reading the document…", with the part it is at when it has several. */
export function ReadingProgress({
  workspaceId,
  readingId,
}: {
  workspaceId: string;
  /** Null while the file is still on its way to the server. */
  readingId: string | null;
}) {
  const { t } = useTranslation();
  const progress = useReadingProgress(workspaceId, readingId);
  const parts =
    progress && progress.total > 1 && progress.done < progress.total
      ? { part: progress.done + 1, total: progress.total }
      : null;
  return (
    <span role="status" className="flex items-center gap-2 text-sm">
      <Spinner className="size-4" />
      {parts
        ? t("ai:extract.entry.readingPart", parts)
        : t("ai:extract.entry.reading")}
    </span>
  );
}
