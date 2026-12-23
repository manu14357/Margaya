import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type Answers,
  getComplianceReport,
  getEbom,
  getEngineeringSettings,
  getFamily,
  getFormula,
  getItemMaterial,
  getOrderConfiguration,
  getQuoteConfigurations,
  getSalesOrderConfigurations,
  listEbomReviews,
  listFamilies,
  listItemDeclarations,
  listMaterialProperties,
  listOrderOutputs,
  listSubstances,
  previewConfiguration,
} from "@/fetchers/configurator/configurator";

// Item-side keys sit under ["items", workspaceId, "engineering"]: the Items
// hint and the ENGINEERING_CHANGED hint both refresh them
// (lib/workspace-realtime.ts). A quote's configurations sit under the Sales
// root and an order's under the Production root, so those modules' hints
// refresh them with the record.
export const engineeringKeys = {
  all: (workspaceId: string) => ["items", workspaceId, "engineering"] as const,
  families: (workspaceId: string) =>
    ["items", workspaceId, "engineering", "families"] as const,
  family: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "engineering", "family", itemId] as const,
  properties: (workspaceId: string) =>
    ["items", workspaceId, "engineering", "properties"] as const,
  settings: (workspaceId: string) =>
    ["items", workspaceId, "engineering", "settings"] as const,
  material: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "engineering", "material", itemId] as const,
  ebom: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "engineering", "ebom", itemId] as const,
  reviews: (workspaceId: string) =>
    ["items", workspaceId, "engineering", "reviews"] as const,
  substances: (workspaceId: string) =>
    ["items", workspaceId, "engineering", "substances"] as const,
  declarations: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "engineering", "declarations", itemId] as const,
  compliance: (workspaceId: string, itemId: string) =>
    ["items", workspaceId, "engineering", "compliance", itemId] as const,
  formula: (workspaceId: string, itemId: string, quantity?: string) =>
    [
      "items",
      workspaceId,
      "engineering",
      "formula",
      itemId,
      quantity ?? "",
    ] as const,
  preview: (workspaceId: string, itemId: string, answers: Answers) =>
    ["items", workspaceId, "engineering", "preview", itemId, answers] as const,
  /** The lines of a quote or a sales order. */
  salesLines: (workspaceId: string, recordId: string) =>
    ["sales", workspaceId, "configurator", recordId] as const,
  order: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "configurator", orderId] as const,
  orderOutputs: (workspaceId: string, orderId: string) =>
    ["production", workspaceId, "configurator", orderId, "outputs"] as const,
};

const on = (...values: (string | null | undefined)[]) => values.every(Boolean);

export function useConfiguratorFamilies(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: engineeringKeys.families(workspaceId),
    queryFn: () => listFamilies(workspaceId),
    enabled: enabled && on(workspaceId),
  });
}

export function useConfiguratorFamily(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.family(workspaceId, itemId),
    queryFn: () => getFamily(itemId),
    enabled: enabled && on(workspaceId, itemId),
  });
}

export function useMaterialProperties(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: engineeringKeys.properties(workspaceId),
    queryFn: () => listMaterialProperties(workspaceId),
    enabled: enabled && on(workspaceId),
  });
}

export function useEngineeringSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: engineeringKeys.settings(workspaceId),
    queryFn: () => getEngineeringSettings(workspaceId),
    enabled: enabled && on(workspaceId),
  });
}

export function useItemMaterial(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.material(workspaceId, itemId),
    queryFn: () => getItemMaterial(itemId),
    enabled: enabled && on(workspaceId, itemId),
  });
}

export function useEbom(workspaceId: string, itemId: string, enabled = true) {
  return useQuery({
    queryKey: engineeringKeys.ebom(workspaceId, itemId),
    queryFn: () => getEbom(itemId),
    enabled: enabled && on(workspaceId, itemId),
  });
}

export function useEbomReviews(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: engineeringKeys.reviews(workspaceId),
    queryFn: () => listEbomReviews(workspaceId),
    enabled: enabled && on(workspaceId),
  });
}

export function useSubstances(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: engineeringKeys.substances(workspaceId),
    queryFn: () => listSubstances(workspaceId),
    enabled: enabled && on(workspaceId),
  });
}

export function useItemDeclarations(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.declarations(workspaceId, itemId),
    queryFn: () => listItemDeclarations(itemId),
    enabled: enabled && on(workspaceId, itemId),
  });
}

export function useComplianceReport(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.compliance(workspaceId, itemId),
    queryFn: () => getComplianceReport(itemId),
    enabled: enabled && on(workspaceId, itemId),
  });
}

export function useItemFormula(
  workspaceId: string,
  itemId: string,
  quantity?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.formula(workspaceId, itemId, quantity),
    queryFn: () => getFormula(itemId, quantity),
    enabled: enabled && on(workspaceId, itemId),
    placeholderData: keepPreviousData,
  });
}

export function useQuoteConfigurations(
  workspaceId: string,
  quoteId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.salesLines(workspaceId, quoteId),
    queryFn: () => getQuoteConfigurations(workspaceId, quoteId),
    enabled: enabled && on(workspaceId, quoteId),
  });
}

export function useSalesOrderConfigurations(
  workspaceId: string,
  orderId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.salesLines(workspaceId, orderId),
    queryFn: () => getSalesOrderConfigurations(workspaceId, orderId),
    enabled: enabled && on(workspaceId, orderId),
  });
}

export function useOrderConfiguration(
  workspaceId: string,
  orderId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.order(workspaceId, orderId),
    queryFn: () => getOrderConfiguration(workspaceId, orderId),
    enabled: enabled && on(workspaceId, orderId),
  });
}

export function useOrderOutputs(
  workspaceId: string,
  orderId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.orderOutputs(workspaceId, orderId),
    queryFn: () => listOrderOutputs(workspaceId, orderId),
    enabled: enabled && on(workspaceId, orderId),
  });
}

/** The engine's answer for these answers; nothing is saved. */
export function useConfigurationPreview(
  workspaceId: string,
  itemId: string,
  answers: Answers,
  enabled = true,
) {
  return useQuery({
    queryKey: engineeringKeys.preview(workspaceId, itemId, answers),
    queryFn: () => previewConfiguration(itemId, answers),
    enabled: enabled && on(workspaceId, itemId),
    placeholderData: keepPreviousData,
    retry: false,
  });
}
