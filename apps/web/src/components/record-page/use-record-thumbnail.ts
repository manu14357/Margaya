import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import type {
  RecordFile,
  RecordFileRef,
} from "@/fetchers/record-file/record-files";
import { recordKeys } from "@/hooks/queries/record-file/record-keys";
import { setRecordThumbnail } from "@/lib/record-files/thumbnail";
import { toast } from "@/lib/toast";

/**
 * Stores a picture as the record's thumbnail file and hands the file to the
 * page, which keeps its id on the record.
 */
export function useSaveRecordThumbnail(
  ref: RecordFileRef,
  onThumbnailSet?: (file: RecordFile) => void | Promise<void>,
) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return async (image: Blob) => {
    if (!onThumbnailSet) return;
    try {
      const stored = await setRecordThumbnail(ref, image);
      await onThumbnailSet(stored);
      await queryClient.invalidateQueries({
        queryKey: recordKeys.files(ref.recordType, ref.recordId),
      });
      toast.success(t("recordFiles:toast.thumbnailSet"));
    } catch (caught) {
      toast.error(errorText(caught, t("recordFiles:toast.thumbnailFailed")));
    }
  };
}
