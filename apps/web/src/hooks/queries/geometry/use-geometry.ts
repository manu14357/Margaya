import { useMutation, useQuery } from "@tanstack/react-query";
import {
  type BomLevels,
  checkInterference,
  getGeometryModel,
  type InterferenceInput,
  listModelDimensions,
  proposeModelBom,
} from "@/fetchers/geometry/geometry";

// `version` is the address of the web model, which changes when the file is
// read again: what was read of one version never changes, so it stays fresh.

export type ModelRef = { id: string; version: string | null };

export const geometryKeys = {
  model: (ref: ModelRef) => ["geometry", ref.id, ref.version] as const,
  dimensions: (ref: ModelRef) =>
    ["geometry", ref.id, ref.version, "dimensions"] as const,
  proposal: (ref: ModelRef, levels: BomLevels, itemId: string) =>
    ["geometry", ref.id, ref.version, "bom", levels, itemId] as const,
};

const NONE: ModelRef = { id: "", version: null };

export function useGeometryModel(ref: ModelRef | null) {
  return useQuery({
    queryKey: geometryKeys.model(ref ?? NONE),
    queryFn: () => getGeometryModel((ref ?? NONE).id),
    enabled: ref !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useModelDimensions(ref: ModelRef | null) {
  return useQuery({
    queryKey: geometryKeys.dimensions(ref ?? NONE),
    queryFn: () => listModelDimensions((ref ?? NONE).id),
    enabled: ref !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** The items it finds may change any time, so it is asked again each time. */
export function useModelBomProposal(
  ref: ModelRef,
  levels: BomLevels,
  itemId: string,
) {
  return useQuery({
    queryKey: geometryKeys.proposal(ref, levels, itemId),
    queryFn: () => proposeModelBom(ref.id, { levels, itemId }),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** Asked on demand; what it answers is used once, so nothing is kept. */
export function useInterferenceCheck(modelId: string | null) {
  return useMutation({
    mutationFn: (body: InterferenceInput) =>
      checkInterference(modelId ?? "", body),
  });
}
