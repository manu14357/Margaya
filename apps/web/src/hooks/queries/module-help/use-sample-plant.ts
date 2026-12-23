import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  getSamplePlant,
  loadSamplePlant,
  removeSamplePlant,
} from "@/fetchers/module-help/sample-plant";
import { moduleSetupKeys } from "./use-module-setup";

export const samplePlantKey = (workspaceId: string) =>
  ["sample-plant", workspaceId] as const;

// The sample plant spans every plant app, so their lists, the checklists
// and the projects all refresh after a load or a removal.
const PLANT_PREFIXES = [
  "items",
  "inventory",
  "production",
  "purchasing",
  "sales",
  "service",
  "customers",
  "maintenance",
  "scheduling",
  "sites",
  "home",
] as const;

function refreshPlant(queryClient: QueryClient, workspaceId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: samplePlantKey(workspaceId) }),
    queryClient.invalidateQueries({
      queryKey: moduleSetupKeys.all(workspaceId),
    }),
    queryClient.invalidateQueries({ queryKey: ["projects", workspaceId] }),
    ...PLANT_PREFIXES.map((prefix) =>
      queryClient.invalidateQueries({ queryKey: [prefix] }),
    ),
  ]);
}

/** Whether the sample plant is loaded (admins only; others get 403). */
export function useSamplePlant(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: samplePlantKey(workspaceId),
    queryFn: () => getSamplePlant(workspaceId),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 60 * 1000,
    retry: false,
  });
}

export function useLoadSamplePlant(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (locale?: string) => loadSamplePlant(workspaceId, locale),
    onSuccess: (state) => {
      queryClient.setQueryData(samplePlantKey(workspaceId), state);
    },
    // A failure part way may still have made records.
    onSettled: () => refreshPlant(queryClient, workspaceId),
  });
}

export function useRemoveSamplePlant(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => removeSamplePlant(workspaceId),
    onSuccess: (result) => {
      queryClient.setQueryData(samplePlantKey(workspaceId), result.state);
    },
    onSettled: () => refreshPlant(queryClient, workspaceId),
  });
}
