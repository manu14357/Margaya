import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreatePriceListInput,
  createPriceList,
  deletePriceList,
  importPrices,
  type PriceBreak,
  type SetSalePriceInput,
  setPrices,
  setSalePrice,
  type UpdatePriceListInput,
  updatePriceList,
} from "@/fetchers/customers/price-lists";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { customerKeys } from "@/hooks/queries/customers/use-customers";
import { priceKeys } from "@/hooks/queries/customers/use-price-lists";

/** Price lists and the prices in them. */
export function usePriceListMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const after = (priceListId?: string) => {
    if (priceListId) {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record("price_list", priceListId),
      });
    }
    return queryClient.invalidateQueries({
      queryKey: customerKeys.all(workspaceId),
    });
  };
  return {
    create: useMutation({
      mutationFn: (input: CreatePriceListInput) =>
        createPriceList(workspaceId, input),
      onSuccess: () => after(),
    }),
    update: useMutation({
      mutationFn: ({
        priceListId,
        input,
      }: {
        priceListId: string;
        input: UpdatePriceListInput;
      }) => updatePriceList({ workspaceId, priceListId }, input),
      onSuccess: (_, { priceListId }) => after(priceListId),
    }),
    remove: useMutation({
      mutationFn: (priceListId: string) =>
        deletePriceList({ workspaceId, priceListId }),
      onSuccess: (_, priceListId) => {
        queryClient.removeQueries({
          queryKey: priceKeys.one(workspaceId, priceListId),
        });
        return after();
      },
    }),
    setPrices: useMutation({
      mutationFn: ({
        priceListId,
        itemId,
        breaks,
      }: {
        priceListId: string;
        itemId: string;
        breaks: PriceBreak[];
      }) => setPrices({ workspaceId, priceListId, itemId }, breaks),
      onSuccess: (_, { priceListId }) => after(priceListId),
    }),
    importPrices: useMutation({
      mutationFn: ({
        priceListId,
        ...input
      }: {
        priceListId: string;
        csv: string;
        dryRun: boolean;
      }) => importPrices({ workspaceId, priceListId }, input),
      onSuccess: (report, { priceListId }) =>
        report.committed ? after(priceListId) : undefined,
    }),
    setSalePrice: useMutation({
      mutationFn: ({
        itemId,
        input,
      }: {
        itemId: string;
        input: SetSalePriceInput;
      }) => setSalePrice(workspaceId, itemId, input),
      onSuccess: () => after(),
    }),
  };
}
