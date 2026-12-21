import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "@/fetchers/purchasing/rfqs";

// Every key starts with ["purchasing", workspaceId], which a live change of
// any purchasing record reads again.
const rfqKey = (workspaceId: string, rfqId: string) =>
  ["purchasing", workspaceId, "rfq", rfqId] as const;
const compareKey = (workspaceId: string, rfqId: string) =>
  ["purchasing", workspaceId, "rfq", rfqId, "compare"] as const;
const quoteKey = (workspaceId: string, quoteId: string) =>
  ["purchasing", workspaceId, "quote", quoteId] as const;

export function useRfqs(
  workspaceId: string,
  query: api.RfqListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: ["purchasing", workspaceId, "rfqs", query],
    queryFn: () => api.listRfqs(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useQuotePriceChanges(
  workspaceId: string,
  quoteId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...quoteKey(workspaceId, quoteId), "price-changes"],
    queryFn: () => api.previewQuotePrices(workspaceId, quoteId),
    enabled,
    gcTime: 0,
  });
}

export function useRfq(workspaceId: string, rfqId: string) {
  return useQuery({
    queryKey: rfqKey(workspaceId, rfqId),
    queryFn: () => api.getRfq(workspaceId, rfqId),
  });
}

export function useRfqComparison(
  workspaceId: string,
  rfqId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: compareKey(workspaceId, rfqId),
    queryFn: () => api.compareRfq(workspaceId, rfqId),
    enabled,
  });
}

export function useSupplierQuotes(
  workspaceId: string,
  query: api.QuoteListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: ["purchasing", workspaceId, "quotes", query],
    queryFn: () => api.listQuotes(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useSupplierQuote(workspaceId: string, quoteId: string) {
  return useQuery({
    queryKey: quoteKey(workspaceId, quoteId),
    queryFn: () => api.getQuote(workspaceId, quoteId),
  });
}

function useInvalidate(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: ["purchasing", workspaceId] });
}

/** A write whose answer is the request: shown at once, the rest refetched. */
function useRfqWrite<Input>(
  workspaceId: string,
  rfqId: string,
  write: (input: Input) => Promise<api.Rfq>,
) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: write,
    onSuccess: (rfq) =>
      queryClient.setQueryData(rfqKey(workspaceId, rfqId), rfq),
    onSettled: () => void invalidate(),
  });
}

function useQuoteWrite<Input>(
  workspaceId: string,
  quoteId: string,
  write: (input: Input) => Promise<api.Quote>,
) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: write,
    onSuccess: (quote) =>
      queryClient.setQueryData(quoteKey(workspaceId, quoteId), quote),
    onSettled: () => void invalidate(),
  });
}

export function useCreateRfq(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: api.CreateRfqInput) =>
      api.createRfq(workspaceId, input),
    onSuccess: () => void invalidate(),
  });
}

export function useRfqMutations(workspaceId: string, rfqId: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate(workspaceId);
  const w = workspaceId;
  return {
    update: useRfqWrite(w, rfqId, (input: api.UpdateRfqInput) =>
      api.updateRfq(w, rfqId, input),
    ),
    saveLine: useRfqWrite(
      w,
      rfqId,
      ({ lineId, line }: { lineId: string | null; line: api.RfqLineInput }) =>
        lineId
          ? api.updateRfqLine(w, rfqId, lineId, line)
          : api.addRfqLine(w, rfqId, line),
    ),
    deleteLine: useRfqWrite(w, rfqId, (lineId: string) =>
      api.deleteRfqLine(w, rfqId, lineId),
    ),
    addSupplier: useRfqWrite(w, rfqId, (supplierId: string) =>
      api.addRfqSupplier(w, rfqId, supplierId),
    ),
    removeSupplier: useRfqWrite(w, rfqId, (supplierId: string) =>
      api.removeRfqSupplier(w, rfqId, supplierId),
    ),
    action: useRfqWrite(w, rfqId, (action: api.RfqAction) =>
      api.changeRfqStatus(w, rfqId, action),
    ),
    send: useMutation({
      mutationFn: (email: boolean) => api.sendRfq(w, rfqId, email),
      onSettled: () => void invalidate(),
    }),
    duplicate: useMutation({
      mutationFn: () => api.duplicateRfq(w, rfqId),
      onSuccess: () => void invalidate(),
    }),
    remove: useMutation({
      mutationFn: () => api.deleteRfq(w, rfqId),
      onSuccess: () => {
        queryClient.removeQueries({ queryKey: rfqKey(w, rfqId) });
        void invalidate();
      },
    }),
    choose: useMutation({
      mutationFn: (picks: api.WinnerPick[]) =>
        api.chooseWinners(w, rfqId, picks),
      onSuccess: (comparison) =>
        queryClient.setQueryData(compareKey(w, rfqId), comparison),
      onError: () => void invalidate(),
    }),
    order: useMutation({
      mutationFn: (input: api.OrderInput) => api.orderRfq(w, rfqId, input),
      onSettled: () => void invalidate(),
    }),
  };
}
export type RfqMutations = ReturnType<typeof useRfqMutations>;

export function useCreateQuote(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: api.CreateQuoteInput) =>
      api.createQuote(workspaceId, input),
    onSuccess: () => void invalidate(),
  });
}

export function useSendQuote(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: ({ quoteId, email }: { quoteId: string; email: boolean }) =>
      api.sendQuote(workspaceId, quoteId, email),
    onSettled: () => void invalidate(),
  });
}

/** The comparison rate, typed beside the quote it belongs to. */
export function useSetExchangeRate(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: { quoteId: string; exchangeRate: string }) =>
      api.updateQuote(workspaceId, input.quoteId, {
        exchangeRate: input.exchangeRate,
      }),
    onSettled: () => void invalidate(),
  });
}

export function useQuoteMutations(workspaceId: string, quoteId: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate(workspaceId);
  const w = workspaceId;
  return {
    update: useQuoteWrite(w, quoteId, (input: api.UpdateQuoteInput) =>
      api.updateQuote(w, quoteId, input),
    ),
    saveLine: useQuoteWrite(
      w,
      quoteId,
      ({
        lineId,
        line,
      }: {
        lineId: string | null;
        line: api.QuoteLineInput;
      }) =>
        lineId
          ? api.updateQuoteLine(w, quoteId, lineId, line)
          : api.addQuoteLine(w, quoteId, line),
    ),
    deleteLine: useQuoteWrite(w, quoteId, (lineId: string) =>
      api.deleteQuoteLine(w, quoteId, lineId),
    ),
    action: useQuoteWrite(w, quoteId, (input: api.QuoteActionInput) =>
      api.changeQuoteStatus(w, quoteId, input),
    ),
    remove: useMutation({
      mutationFn: () => api.deleteQuote(w, quoteId),
      onSuccess: () => {
        queryClient.removeQueries({ queryKey: quoteKey(w, quoteId) });
        void invalidate();
      },
    }),
    order: useMutation({
      mutationFn: (input: api.OrderQuoteInput) =>
        api.orderQuote(w, quoteId, input),
      onSettled: () => void invalidate(),
    }),
    savePrices: useMutation({
      mutationFn: () => api.saveQuotePrices(w, quoteId),
      onSettled: () => void invalidate(),
    }),
  };
}
