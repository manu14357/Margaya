import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  listSuggestions,
  type SuggestionQuery,
} from "@/fetchers/people/suggestions";

export const suggestionKeys = {
  all: (workspaceId: string) => ["people", workspaceId, "suggestions"] as const,
};

export function useSuggestions(
  workspaceId: string,
  query: SuggestionQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: [...suggestionKeys.all(workspaceId), "list", query],
    queryFn: () => listSuggestions(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}
