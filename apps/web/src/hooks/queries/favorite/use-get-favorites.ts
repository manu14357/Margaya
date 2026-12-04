import { useQuery } from "@tanstack/react-query";
import getFavorites from "@/fetchers/favorite/get-favorites";
import { isSharedDeviceMode } from "@/lib/shared-device";

export type Favorite = Awaited<ReturnType<typeof getFavorites>>[number];

export function favoritesQueryKey(workspaceId: string) {
  return ["favorites", workspaceId] as const;
}

function useGetFavorites({ workspaceId }: { workspaceId: string }) {
  return useQuery({
    queryKey: favoritesQueryKey(workspaceId),
    queryFn: () => getFavorites(workspaceId),
    // Personal lists: a shared device keeps none, and the API refuses them.
    enabled: Boolean(workspaceId) && !isSharedDeviceMode(),
    staleTime: 60_000,
  });
}

export default useGetFavorites;
