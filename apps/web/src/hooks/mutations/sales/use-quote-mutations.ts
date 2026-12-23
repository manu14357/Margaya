import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AcceptInput,
  type AddLinesInput,
  acceptQuote,
  addQuoteLines,
  type CopyInput,
  type CreateQuoteInput,
  cancelQuote,
  convertQuote,
  copyQuote,
  createQuote,
  deleteQuote,
  type EmailInput,
  emailQuote,
  exportQuotes,
  type LoseInput,
  loseQuote,
  type Quote,
  removeQuoteLine,
  repriceQuote,
  reviseQuote,
  type SendInput,
  sendQuote,
  sortQuoteLines,
  type UpdateLineInput,
  type UpdateQuoteInput,
  updateQuote,
  updateQuoteLine,
} from "@/fetchers/sales/quotes";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { quoteKeys } from "@/hooks/queries/sales/use-quotes";
import { saveFile } from "@/lib/save-file";

/** The record type the shared history and files know quotes by. */
const QUOTE_RECORD = "sales_quote";

/** Lists, the pipeline and the customer's page all follow a quote. */
function useChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["sales", workspaceId] }),
      queryClient.invalidateQueries({ queryKey: ["customers", workspaceId] }),
    ]);
}

export function useCreateQuote(workspaceId: string) {
  const changed = useChanged(workspaceId);
  return useMutation({
    mutationFn: (input: CreateQuoteInput) => createQuote(workspaceId, input),
    onSuccess: () => void changed(),
  });
}

/** Every write of one quote. Most answer with the quote, shown right away. */
export function useQuoteMutations(workspaceId: string, quoteId: string) {
  const queryClient = useQueryClient();
  const changed = useChanged(workspaceId);
  const ref = { workspaceId, quoteId };

  const follow = () => {
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.history(QUOTE_RECORD, quoteId),
    });
    void changed();
  };
  const onQuote = (quote: Quote) => {
    queryClient.setQueryData(quoteKeys.one(workspaceId, quoteId), quote);
    follow();
  };
  // Somebody else, or the customer, may have moved it on: show where it is.
  const onError = () => void changed();
  const write = <Input>(mutationFn: (input: Input) => Promise<Quote>) => ({
    mutationFn,
    onSuccess: onQuote,
    onError,
  });
  const step = <Input, Output>(
    mutationFn: (input: Input) => Promise<Output>,
  ) => ({ mutationFn, onSettled: follow });

  return {
    update: useMutation(
      write((input: UpdateQuoteInput) => updateQuote(ref, input)),
    ),
    addLines: useMutation(
      write((input: AddLinesInput) => addQuoteLines(ref, input)),
    ),
    updateLine: useMutation(
      write(({ lineId, input }: { lineId: string; input: UpdateLineInput }) =>
        updateQuoteLine(ref, lineId, input),
      ),
    ),
    removeLine: useMutation(
      write((lineId: string) => removeQuoteLine(ref, lineId)),
    ),
    sortLines: useMutation(
      write((lineIds: string[]) => sortQuoteLines(ref, lineIds)),
    ),
    reprice: useMutation({
      mutationFn: () => repriceQuote(ref),
      onSuccess: ({ quote }) => onQuote(quote),
      onError,
    }),
    send: useMutation(step((input: SendInput) => sendQuote(ref, input))),
    email: useMutation(step((input: EmailInput) => emailQuote(ref, input))),
    accept: useMutation(write((input: AcceptInput) => acceptQuote(ref, input))),
    lose: useMutation(write((input: LoseInput) => loseQuote(ref, input))),
    cancel: useMutation(write(() => cancelQuote(ref))),
    revise: useMutation(step(() => reviseQuote(ref))),
    copy: useMutation(step((input: CopyInput) => copyQuote(ref, input))),
    convert: useMutation(
      step((idempotencyKey: string) => convertQuote(ref, idempotencyKey)),
    ),
    remove: useMutation({
      mutationFn: () => deleteQuote(ref),
      onSuccess: () => {
        queryClient.removeQueries({
          queryKey: quoteKeys.one(workspaceId, quoteId),
        });
        void queryClient.invalidateQueries({
          queryKey: [...quoteKeys.all(workspaceId), "list"],
        });
      },
      onError,
    }),
  };
}
export type QuoteMutations = ReturnType<typeof useQuoteMutations>;

export function useExportQuotes(workspaceId: string) {
  return useMutation({
    mutationFn: async (query: Record<string, string | undefined>) => {
      const file = await exportQuotes(workspaceId, query);
      saveFile(file.blob, file.fileName);
      return { truncated: file.truncated };
    },
  });
}
