import { useQuery } from "@tanstack/react-query";
import {
  getLabelTemplate,
  getPrintingSettings,
  getPrintOptions,
  type LabelKind,
  listItemGtins,
  listLabelTemplates,
  listPdfTemplates,
  listPrinters,
  listPrintJobs,
} from "@/fetchers/printing/printing";

// Everything under ["printing", workspaceId] refetches on the PRINTING_CHANGED
// hint (lib/workspace-realtime.ts).
export const printingKeys = {
  all: (workspaceId: string) => ["printing", workspaceId] as const,
  settings: (workspaceId: string) =>
    ["printing", workspaceId, "settings"] as const,
  printers: (workspaceId: string) =>
    ["printing", workspaceId, "printers"] as const,
  templates: (workspaceId: string) =>
    ["printing", workspaceId, "label-templates"] as const,
  template: (workspaceId: string, templateId: string) =>
    ["printing", workspaceId, "label-templates", templateId] as const,
  options: (
    workspaceId: string,
    kind: LabelKind,
    siteId?: string,
    workCenterId?: string,
  ) =>
    [
      "printing",
      workspaceId,
      "options",
      kind,
      siteId ?? null,
      workCenterId ?? null,
    ] as const,
  jobs: (workspaceId: string) => ["printing", workspaceId, "jobs"] as const,
  pdfTemplates: (workspaceId: string) =>
    ["printing", workspaceId, "pdf-templates"] as const,
  logo: (workspaceId: string, slot: "logo" | "watermark" = "logo") =>
    ["printing", workspaceId, "pdf-templates", slot] as const,
  gtins: (workspaceId: string, itemId: string) =>
    ["printing", workspaceId, "gtins", itemId] as const,
};

export function useItemGtins(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: printingKeys.gtins(workspaceId, itemId),
    queryFn: () => listItemGtins(workspaceId, itemId),
    enabled: Boolean(workspaceId && itemId) && enabled,
  });
}

export function usePrintingSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: printingKeys.settings(workspaceId),
    queryFn: () => getPrintingSettings(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function usePrinters(workspaceId: string) {
  return useQuery({
    queryKey: printingKeys.printers(workspaceId),
    queryFn: () => listPrinters(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function useLabelTemplates(workspaceId: string) {
  return useQuery({
    queryKey: printingKeys.templates(workspaceId),
    queryFn: () => listLabelTemplates(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function useLabelTemplate(
  workspaceId: string,
  templateId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: printingKeys.template(workspaceId, templateId),
    queryFn: () => getLabelTemplate(workspaceId, templateId),
    enabled: Boolean(workspaceId && templateId) && enabled,
  });
}

export function usePrintOptions(
  workspaceId: string,
  kind: LabelKind,
  place: { siteId?: string; workCenterId?: string },
  enabled: boolean,
) {
  return useQuery({
    queryKey: printingKeys.options(
      workspaceId,
      kind,
      place.siteId,
      place.workCenterId,
    ),
    queryFn: () => getPrintOptions(workspaceId, { kind, ...place }),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function usePrintJobs(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: printingKeys.jobs(workspaceId),
    queryFn: () => listPrintJobs(workspaceId),
    enabled: Boolean(workspaceId) && enabled,
  });
}

export function usePdfTemplates(workspaceId: string) {
  return useQuery({
    queryKey: printingKeys.pdfTemplates(workspaceId),
    queryFn: () => listPdfTemplates(workspaceId),
    enabled: Boolean(workspaceId),
  });
}
