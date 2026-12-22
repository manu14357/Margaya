import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type EmailRecordPdfInput,
  emailRecordPdf,
  type RecordPdfRef,
} from "@/fetchers/pdf/record-pdf";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";

/** Emails a customer document; the record's history then names who got it. */
export function useEmailRecordPdf(ref: RecordPdfRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: EmailRecordPdfInput) => emailRecordPdf(ref, input),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: appRecordKeys.history(ref.recordType, ref.recordId),
      }),
  });
}
