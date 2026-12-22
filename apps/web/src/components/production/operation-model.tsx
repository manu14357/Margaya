import "@margaya/file-preview/styles.css";
import "@/components/file-preview/file-preview.css";
import { ModelViewer } from "@margaya/file-preview";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePreviewLabels } from "@/components/file-preview/use-file-preview-labels";
import { useResolvedTheme } from "@/components/file-preview/use-resolved-theme";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { RecordFile } from "@/fetchers/record-file/record-files";
import { resolveFileUrl } from "@/lib/file-preview";
import {
  modelViewerSource,
  recordPreviewFile,
} from "@/lib/record-files/preview";

// The part the operation makes, in 3D, read only. The files come from the
// operation (production-floor/models.ts), so a shared device, which reads no
// items, sees the model too.

export function OperationModel({ files }: { files: readonly RecordFile[] }) {
  const { t } = useTranslation();
  const labels = useFilePreviewLabels(t("common:filePreview.openInNewTab"));
  const theme = useResolvedTheme();
  const [shownId, setShownId] = useState<string | null>(null);
  const file = files.find(({ id }) => id === shownId) ?? files[0];
  const preview = file ? recordPreviewFile(file) : null;
  if (!file || !preview) return null;
  const model = file.model;
  const preparing = model?.status === "queued" || model?.status === "running";
  const [x = 0, y = 0, z = 0] = model?.size ?? [];
  return (
    <section
      aria-label={t("production:floor.model.title")}
      className="min-w-0 rounded-md border border-border bg-card"
    >
      <div className="flex min-h-12 min-w-0 items-center px-3 py-1">
        {files.length > 1 ? (
          <Select
            value={file.id}
            onValueChange={(value) => value && setShownId(String(value))}
          >
            <SelectTrigger
              className="h-11 w-auto min-w-0 max-w-full"
              aria-label={t("production:floor.model.pick")}
            >
              <SelectValue>{file.fileName}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {files.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>
                  {entry.fileName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="min-w-0 truncate text-sm" title={file.fileName}>
            {file.fileName}
          </span>
        )}
      </div>
      <div className="h-[min(36rem,70svh)] border-border border-t">
        <ModelViewer
          key={file.id}
          className="margaya-file-preview"
          source={modelViewerSource(preview)}
          poster={model?.posterUrl ? resolveFileUrl(model.posterUrl) : null}
          preparing={preparing}
          measures={
            model?.size
              ? {
                  size: [x, y, z],
                  area: model.area,
                  volume: model.volume,
                }
              : null
          }
          labels={labels}
          theme={theme}
        />
      </div>
    </section>
  );
}
