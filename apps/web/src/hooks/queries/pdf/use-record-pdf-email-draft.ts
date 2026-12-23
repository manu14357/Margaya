import { useQuery } from "@tanstack/react-query";
import {
  getRecordPdfEmailDraft,
  type RecordPdfRef,
} from "@/fetchers/pdf/record-pdf";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";

/** A fresh draft each time the dialog opens, in the language picked there. */
export function useRecordPdfEmailDraft(
  ref: RecordPdfRef,
  locale: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [
      ...appRecordKeys.record(ref.recordType, ref.recordId),
      "pdf-email",
      ref.document,
      locale,
    ],
    queryFn: () => getRecordPdfEmailDraft(ref, locale),
    enabled,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
}
