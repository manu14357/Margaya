import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type CreateHandlingUnitInput,
  createHandlingUnit,
  deleteHandlingUnit,
  getHandlingUnit,
  getHandlingUnitSettings,
  type HandlingUnit,
  type HandlingUnitQuery,
  listHandlingUnits,
  listUnitsForShipment,
  type MoveHandlingUnitInput,
  moveHandlingUnit,
  nestHandlingUnit,
  type PackHandlingUnitInput,
  packHandlingUnit,
  setHandlingUnitShipment,
  setHandlingUnitStatus,
  unpackHandlingUnit,
  updateHandlingUnit,
  updateHandlingUnitSettings,
} from "@/fetchers/inventory/handling-units";

// Handling units. Keys start with ["inventory", workspaceId], so a stock
// hint refreshes them too; HANDLING_UNITS_CHANGED refreshes ["inventory",
// workspaceId, "units"]. Writes refresh the whole module: packing and moving
// change what the stock and document screens show.

const PAGE = 50;

export const unitsKey = (workspaceId: string) =>
  ["inventory", workspaceId, "units"] as const;

export function useHandlingUnits(
  workspaceId: string,
  filters: Omit<HandlingUnitQuery, "limit" | "offset">,
  options: { enabled?: boolean } = {},
) {
  const query = Object.fromEntries(
    Object.entries(filters).filter(([, value]) => Boolean(value)),
  ) as typeof filters;
  return useInfiniteQuery({
    queryKey: [...unitsKey(workspaceId), "list", query],
    queryFn: ({ pageParam }) =>
      listHandlingUnits(workspaceId, {
        ...query,
        limit: String(PAGE),
        offset: String(pageParam),
      }),
    initialPageParam: 0,
    getNextPageParam: (page, pages) =>
      page.hasMore ? pages.length * PAGE : undefined,
    placeholderData: keepPreviousData,
    enabled: options.enabled ?? true,
  });
}

export function useUnitsForShipment(
  workspaceId: string,
  siteId: string | null,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: [...unitsKey(workspaceId), "for-shipment", siteId],
    queryFn: ({ pageParam }) =>
      listUnitsForShipment(workspaceId, {
        siteId: siteId ?? "",
        limit: String(PAGE),
        offset: String(pageParam),
      }),
    initialPageParam: 0,
    getNextPageParam: (page, pages) =>
      page.hasMore ? pages.length * PAGE : undefined,
    enabled: enabled && Boolean(siteId),
  });
}

export function useHandlingUnit(workspaceId: string, unitId: string) {
  return useQuery({
    queryKey: [...unitsKey(workspaceId), "one", unitId],
    queryFn: () => getHandlingUnit(workspaceId, unitId),
    retry: false,
  });
}

export function useHandlingUnitSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: [...unitsKey(workspaceId), "settings"],
    queryFn: () => getHandlingUnitSettings(workspaceId),
    enabled,
  });
}

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    // Every unit's history: nesting and shipments write more than one.
    void queryClient.invalidateQueries({
      queryKey: ["app-record", "record", "handling_unit"],
    });
    return queryClient.invalidateQueries({
      queryKey: ["inventory", workspaceId],
    });
  };
}

/** Every write of one unit, behind one hook; errors stay with the caller. */
export function useHandlingUnitActions(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  const onSuccess = () => void refresh();
  return {
    create: useMutation({
      mutationFn: (input: CreateHandlingUnitInput) =>
        createHandlingUnit(workspaceId, input),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: (input: {
        unitId: string;
        kind?: HandlingUnit["kind"];
        note?: string | null;
      }) =>
        updateHandlingUnit(workspaceId, input.unitId, {
          kind: input.kind,
          note: input.note,
        }),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (unitId: string) => deleteHandlingUnit(workspaceId, unitId),
      onSuccess,
    }),
    pack: useMutation({
      mutationFn: (input: { unitId: string } & PackHandlingUnitInput) => {
        const { unitId, ...body } = input;
        return packHandlingUnit(workspaceId, unitId, body);
      },
      onSuccess,
    }),
    unpack: useMutation({
      mutationFn: (input: {
        unitId: string;
        contentId: string;
        quantity: string | null;
      }) =>
        unpackHandlingUnit(
          workspaceId,
          input.unitId,
          input.contentId,
          input.quantity,
        ),
      onSuccess,
    }),
    status: useMutation({
      mutationFn: (input: { unitId: string; status: "open" | "closed" }) =>
        setHandlingUnitStatus(workspaceId, input.unitId, input.status),
      onSuccess,
    }),
    nest: useMutation({
      mutationFn: (input: { unitId: string; parentId: string | null }) =>
        nestHandlingUnit(workspaceId, input.unitId, input.parentId),
      onSuccess,
    }),
    move: useMutation({
      mutationFn: (input: { unitId: string } & MoveHandlingUnitInput) => {
        const { unitId, ...body } = input;
        return moveHandlingUnit(workspaceId, unitId, body);
      },
      onSuccess,
    }),
    shipment: useMutation({
      mutationFn: (input: { unitId: string; documentId: string | null }) =>
        setHandlingUnitShipment(workspaceId, input.unitId, input.documentId),
      onSuccess,
    }),
  };
}

export function useUpdateHandlingUnitSettings(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (companyPrefix: string | null) =>
      updateHandlingUnitSettings(workspaceId, companyPrefix),
    onSuccess: () => void refresh(),
  });
}
