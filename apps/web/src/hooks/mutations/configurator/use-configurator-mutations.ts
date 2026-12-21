import { useMutation, useQueryClient } from "@tanstack/react-query";

// Writes of the configurator and engineering screens. Each runs one fetcher
// call; on success the screens of its module refetch:
//   items: every Items screen (a built manufacturing BOM is a new method,
//          an import adds items);
//   production: the work order screens (configured steps and materials,
//          received co-products);
//   sales: the quote screens (a configured line's price).
// The API's ENGINEERING_CHANGED hint does the same for other tabs.

export type EngineeringScope = "items" | "production" | "sales";

export function useEngineeringWrite(
  workspaceId: string,
  scopes: readonly EngineeringScope[] = ["items"],
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (send: () => Promise<unknown>) => send(),
    onSuccess: () => {
      for (const scope of scopes) {
        void queryClient.invalidateQueries({ queryKey: [scope, workspaceId] });
      }
    },
  });
}
