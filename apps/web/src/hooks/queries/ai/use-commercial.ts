import { useMutation, useQuery } from "@tanstack/react-query";
import {
  type AiHelpLocale,
  checkQuoteRequest,
  getForecastSuggestion,
  getQuoteChecklist,
  getSimilarQuotes,
} from "@/fetchers/ai/commercial";

/** A suggested demand; asked again each time, since orders keep coming. */
export function useForecastSuggestion(
  workspaceId: string,
  input: { itemId: string; siteId: string; from?: string; weeks: number },
) {
  return useQuery({
    queryKey: ["mrp", workspaceId, "forecast-suggestion", input],
    queryFn: () => getForecastSuggestion(workspaceId, input),
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useSimilarQuotes(
  workspaceId: string,
  quoteId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["sales-quote-help", workspaceId, quoteId, "similar"],
    queryFn: () => getSimilarQuotes(workspaceId, quoteId),
    enabled,
  });
}

/** `version` changes with the quote, so a saved field is checked at once. */
export function useQuoteChecklist(
  workspaceId: string,
  quoteId: string,
  version: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["sales-quote-help", workspaceId, quoteId, "checklist", version],
    queryFn: () => getQuoteChecklist(workspaceId, quoteId),
    enabled,
  });
}

export function useRequestCheck(workspaceId: string, quoteId: string) {
  return useMutation({
    mutationFn: (input: { text?: string; locale: AiHelpLocale }) =>
      checkQuoteRequest(workspaceId, quoteId, input),
  });
}
