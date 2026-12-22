import { hashKey, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateLabelTemplateInput,
  createLabelTemplate,
  createPrinter,
  deleteLabelTemplate,
  deletePdfLogo,
  deletePrinter,
  type PdfLogoSlot,
  type PdfTemplateSettings,
  type PrinterInput,
  type PrintInput,
  type PrintManyInput,
  printLabel,
  printLabels,
  resetPdfTemplate,
  retryPrintJob,
  saveItemGtins,
  savePdfTemplate,
  savePrintingSettings,
  testPrinter,
  type UpdateLabelTemplateInput,
  updateLabelTemplate,
  updatePrinter,
  uploadPdfLogo,
} from "@/fetchers/printing/printing";
import { printingKeys } from "@/hooks/queries/printing/use-printing";

function useInvalidate(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: printingKeys.all(workspaceId) });
}

export function useSavePrintingSettings(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (allowedHosts: string[]) =>
      savePrintingSettings(workspaceId, allowedHosts),
    onSuccess: invalidate,
  });
}

export function useSavePrinter(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: { printerId: string | null; json: PrinterInput }) =>
      input.printerId
        ? updatePrinter(workspaceId, input.printerId, input.json)
        : createPrinter(workspaceId, input.json),
    onSuccess: invalidate,
  });
}

export function useDeletePrinter(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (printerId: string) => deletePrinter(workspaceId, printerId),
    onSuccess: invalidate,
  });
}

export function useTestPrinter(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (printerId: string) => testPrinter(workspaceId, printerId),
    onSettled: invalidate,
  });
}

export function useCreateLabelTemplate(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: CreateLabelTemplateInput) =>
      createLabelTemplate(workspaceId, input),
    onSuccess: invalidate,
  });
}

export function useUpdateLabelTemplate(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: {
      templateId: string;
      json: UpdateLabelTemplateInput;
    }) => updateLabelTemplate(workspaceId, input.templateId, input.json),
    onSuccess: invalidate,
  });
}

export function useDeleteLabelTemplate(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (templateId: string) =>
      deleteLabelTemplate(workspaceId, templateId),
    onSuccess: (_data, templateId) => {
      // The designer that deleted it is still open until it navigates away:
      // asking for the design again would only answer 404.
      const gone = hashKey(printingKeys.template(workspaceId, templateId));
      return queryClient.invalidateQueries({
        queryKey: printingKeys.all(workspaceId),
        predicate: (query) => query.queryHash !== gone,
      });
    },
  });
}

export function usePrintLabel(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: PrintInput) => printLabel(workspaceId, input),
    // A failed send is listed too, for a retry.
    onSettled: invalidate,
  });
}

export function usePrintLabels(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: PrintManyInput) => printLabels(workspaceId, input),
    onSettled: invalidate,
  });
}

export function useRetryPrintJob(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (jobId: string) => retryPrintJob(workspaceId, jobId),
    onSettled: invalidate,
  });
}

export function useSavePdfTemplate(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: { document: string; settings: PdfTemplateSettings }) =>
      savePdfTemplate(workspaceId, input.document, input.settings),
    onSuccess: invalidate,
  });
}

export function useResetPdfTemplate(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (document: string) => resetPdfTemplate(workspaceId, document),
    onSuccess: invalidate,
  });
}

export function useUploadPdfLogo(
  workspaceId: string,
  slot: PdfLogoSlot = "logo",
) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: {
      contentType: "image/png" | "image/jpeg";
      data: string;
    }) => uploadPdfLogo(workspaceId, input, slot),
    onSuccess: invalidate,
  });
}

export function useDeletePdfLogo(
  workspaceId: string,
  slot: PdfLogoSlot = "logo",
) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: () => deletePdfLogo(workspaceId, slot),
    onSuccess: invalidate,
  });
}

export function useSaveItemGtins(workspaceId: string, itemId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (gtins: string[]) => saveItemGtins(workspaceId, itemId, gtins),
    onSuccess: (saved) => {
      queryClient.setQueryData(printingKeys.gtins(workspaceId, itemId), saved);
    },
  });
}
