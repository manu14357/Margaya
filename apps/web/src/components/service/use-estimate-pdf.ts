import { useState } from "react";
import { useTranslation } from "react-i18next";
import { downloadEstimatePdf, type ServiceJob } from "@/fetchers/service/jobs";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

/** Saves the job's estimate as a PDF; it holds prices, so it needs them. */
export function useEstimatePdf(workspaceId: string, job: ServiceJob) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    if (busy) return;
    setBusy(true);
    const pending = toast.loading(t("pdf:ui.preparing"));
    try {
      const file = await downloadEstimatePdf(
        { workspaceId, jobId: job.id },
        i18n.language,
      );
      saveFile(file.blob, file.fileName);
    } catch (error) {
      toast.error(
        error instanceof HttpError &&
          (error.status === 403 || error.status === 404)
          ? t("pdf:ui.forbidden")
          : t("pdf:ui.error"),
      );
    } finally {
      toast.dismiss(pending);
      setBusy(false);
    }
  };
  return { busy, download };
}
