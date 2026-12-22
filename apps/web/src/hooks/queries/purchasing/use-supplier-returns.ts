import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type CreateSupplierReturnInput,
  cancelSupplierReturn,
  createSupplierReturn,
  getSupplierReturn,
  listReturnableLines,
  listSupplierReturns,
  orderSupplierReturnReplacement,
  reopenSupplierReturn,
  type SupplierReturnLineInput,
  type SupplierReturnQuery,
  setSupplierReturnLines,
  shipSupplierReturn,
  type UpdateSupplierReturnInput,
  updateSupplierReturn,
} from "@/fetchers/purchasing/returns";

// Keys start with ["purchasing", workspaceId], so PURCHASING_CHANGED
// refetches them. Shipping moves stock, so it refreshes Inventory too.

const PAGE = 50;

export const returnKeys = {
  all: (workspaceId: string) => ["purchasing", workspaceId, "returns"],
  one: (workspaceId: string, returnId: string) => [
    ...returnKeys.all(workspaceId),
    "one",
    returnId,
  ],
};

export function useSupplierReturns(
  workspaceId: string,
  filters: Omit<SupplierReturnQuery, "limit" | "offset">,
) {
  const query = Object.fromEntries(
    Object.entries(filters).filter(([, value]) => Boolean(value)),
  ) as typeof filters;
  return useInfiniteQuery({
    queryKey: [...returnKeys.all(workspaceId), "list", query],
    queryFn: ({ pageParam }) =>
      listSupplierReturns(workspaceId, {
        ...query,
        limit: String(PAGE),
        offset: String(pageParam),
      }),
    initialPageParam: 0,
    getNextPageParam: (page, pages) =>
      page.hasMore ? pages.length * PAGE : undefined,
    placeholderData: keepPreviousData,
  });
}

export function useSupplierReturn(workspaceId: string, returnId: string) {
  return useQuery({
    queryKey: returnKeys.one(workspaceId, returnId),
    queryFn: () => getSupplierReturn(workspaceId, returnId),
    retry: false,
  });
}

export function useReturnableLines(
  workspaceId: string,
  orderId: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...returnKeys.all(workspaceId), "returnable", orderId],
    queryFn: () => listReturnableLines(workspaceId, orderId ?? ""),
    enabled: enabled && Boolean(orderId),
    gcTime: 0,
  });
}

export function useSupplierReturnActions(workspaceId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () => {
    void queryClient.invalidateQueries({
      queryKey: ["purchasing", workspaceId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["app-record", "record", "supplier_return"],
    });
  };
  return {
    create: useMutation({
      mutationFn: (input: CreateSupplierReturnInput) =>
        createSupplierReturn(workspaceId, input),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: (input: { returnId: string } & UpdateSupplierReturnInput) => {
        const { returnId, ...patch } = input;
        return updateSupplierReturn(workspaceId, returnId, patch);
      },
      onSuccess,
    }),
    lines: useMutation({
      mutationFn: (input: {
        returnId: string;
        lines: SupplierReturnLineInput[];
      }) => setSupplierReturnLines(workspaceId, input.returnId, input.lines),
      onSuccess,
    }),
    ship: useMutation({
      mutationFn: (input: {
        returnId: string;
        acknowledgedWarnings: string[];
      }) =>
        shipSupplierReturn(
          workspaceId,
          input.returnId,
          input.acknowledgedWarnings,
        ),
      onSuccess: () => {
        onSuccess();
        void queryClient.invalidateQueries({
          queryKey: ["inventory", workspaceId],
        });
      },
    }),
    cancel: useMutation({
      mutationFn: (returnId: string) =>
        cancelSupplierReturn(workspaceId, returnId),
      onSuccess,
    }),
    reopen: useMutation({
      mutationFn: (returnId: string) =>
        reopenSupplierReturn(workspaceId, returnId),
      onSuccess,
    }),
    replacement: useMutation({
      mutationFn: (returnId: string) =>
        orderSupplierReturnReplacement(workspaceId, returnId),
      onSuccess,
    }),
  };
}
