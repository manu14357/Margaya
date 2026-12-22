import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type AddToPlanInput,
  type AiArea,
  addDrawingToPlan,
  type Balloon,
  type CreateBalloonInput,
  type CreateDrawingInput,
  createBalloon,
  createDrawing,
  type DecideInput,
  type Drawing,
  type DrawingListQuery,
  decideBalloons,
  deleteDrawing,
  getDrawing,
  getDrawingCallouts,
  listDrawings,
  mergeBalloons,
  readDrawing,
  readDrawingWithAi,
  removeBalloons,
  renumberBalloons,
  reviseDrawing,
  setDrawingFile,
  type UpdateBalloonInput,
  type UpdateDrawingInput,
  undoAddDrawingToPlan,
  updateBalloon,
  updateDrawing,
} from "@/fetchers/quality/drawing";
import { uploadRecordFile } from "@/fetchers/record-file/record-files";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { recordKeys } from "@/hooks/queries/record-file/record-keys";
import { qualityKeys } from "./use-quality";

// Drawings live under ["quality", workspaceId, ...] like every Quality query,
// so the QUALITY_CHANGED hint refreshes them. The callouts of a file's text
// never change, so they stay outside of that.
export const drawingKeys = {
  list: (workspaceId: string, query: DrawingListQuery) =>
    ["quality", workspaceId, "drawings", query] as const,
  one: (workspaceId: string, drawingId: string) =>
    ["quality", workspaceId, "drawing", drawingId] as const,
  callouts: (drawing: Drawing) =>
    [
      "drawing-callouts",
      drawing.id,
      drawing.file?.id ?? null,
      drawing.unit,
      drawing.toleranceClass,
    ] as const,
  planPreview: (drawing: Drawing, target: unknown) =>
    [
      "quality",
      "drawing-plan-preview",
      drawing.id,
      drawing.updatedAt,
      target,
    ] as const,
};

export function useDrawings(
  workspaceId: string,
  query: DrawingListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: drawingKeys.list(workspaceId, query),
    queryFn: () => listDrawings(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useDrawing(workspaceId: string, drawingId: string | null) {
  return useQuery({
    queryKey: drawingKeys.one(workspaceId, drawingId ?? ""),
    queryFn: () => getDrawing(drawingId ?? ""),
    enabled: Boolean(workspaceId && drawingId),
  });
}

/** The callouts in the file's own text, to place balloons on. */
export function useDrawingCallouts(drawing: Drawing, enabled: boolean) {
  return useQuery({
    queryKey: drawingKeys.callouts(drawing),
    queryFn: () => getDrawingCallouts(drawing.id),
    enabled: enabled && Boolean(drawing.file) && drawing.file?.kind !== "model",
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
}

export function usePlanPreview(
  drawing: Drawing,
  target: Omit<AddToPlanInput, "dryRun"> | null,
) {
  return useQuery({
    queryKey: drawingKeys.planPreview(drawing, target),
    queryFn: () => addDrawingToPlan(drawing.id, { ...target, dryRun: true }),
    enabled: target !== null,
    retry: false,
  });
}

function useDrawingCache(workspaceId: string) {
  const queryClient = useQueryClient();
  /** After a write: its fresh detail, the lists and its history. */
  const saved = (drawing: Drawing) => {
    queryClient.setQueryData(drawingKeys.one(workspaceId, drawing.id), drawing);
    void queryClient.invalidateQueries({
      queryKey: appRecordKeys.record("drawing", drawing.id),
    });
    void queryClient.invalidateQueries({
      queryKey: ["quality", workspaceId, "drawings"],
    });
  };
  const patch = (drawingId: string, change: (row: Drawing) => Drawing) =>
    queryClient.setQueryData<Drawing>(
      drawingKeys.one(workspaceId, drawingId),
      (current) => current && change(current),
    );
  return { queryClient, saved, patch };
}

/** Uploads a file to a drawing and shows it as its sheet. */
async function addFile(workspaceId: string, drawing: Drawing, file: File) {
  const saved = await uploadRecordFile(
    { workspaceId, recordType: "drawing", recordId: drawing.id },
    file,
  );
  return setDrawingFile(drawing.id, saved.id);
}

export function useCreateDrawing(workspaceId: string) {
  const { saved } = useDrawingCache(workspaceId);
  return useMutation({
    mutationFn: async ({
      file,
      ...body
    }: CreateDrawingInput & { file?: File | null }) => {
      const drawing = await createDrawing(workspaceId, body);
      if (!file) return drawing;
      try {
        return await addFile(workspaceId, drawing, file);
      } catch (error) {
        // A file that can't be read leaves no empty drawing behind.
        await deleteDrawing(drawing.id).catch(() => undefined);
        throw error;
      }
    },
    onSuccess: saved,
  });
}

export function useReviseDrawing(workspaceId: string, drawingId: string) {
  const { queryClient, saved } = useDrawingCache(workspaceId);
  return useMutation({
    mutationFn: async (input: { file: File; revisionLabel: string | null }) => {
      const drawing = await reviseDrawing(drawingId, {
        revisionLabel: input.revisionLabel,
      });
      try {
        return await addFile(workspaceId, drawing, input.file);
      } catch (error) {
        await deleteDrawing(drawing.id).catch(() => undefined);
        throw error;
      }
    },
    onSuccess: saved,
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: drawingKeys.one(workspaceId, drawingId),
      }),
  });
}

/** Adds the first file to a drawing that has none. */
export function useSetDrawingFile(workspaceId: string, drawing: Drawing) {
  const { queryClient, saved } = useDrawingCache(workspaceId);
  return useMutation({
    mutationFn: (file: File) => addFile(workspaceId, drawing, file),
    onSuccess: (next) => {
      saved(next);
      return queryClient.invalidateQueries({
        queryKey: recordKeys.files("drawing", drawing.id),
      });
    },
  });
}

export function useUpdateDrawing(workspaceId: string, drawingId: string) {
  const { saved } = useDrawingCache(workspaceId);
  return useMutation({
    mutationFn: (body: UpdateDrawingInput) => updateDrawing(drawingId, body),
    onSuccess: saved,
  });
}

export function useDeleteDrawing(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (drawingId: string) => deleteDrawing(drawingId),
    onSuccess: (_result, drawingId) => {
      queryClient.removeQueries({
        queryKey: drawingKeys.one(workspaceId, drawingId),
      });
      return queryClient.invalidateQueries({
        queryKey: qualityKeys.all(workspaceId),
      });
    },
  });
}

export function useReadDrawing(workspaceId: string, drawingId: string) {
  const { saved } = useDrawingCache(workspaceId);
  return useMutation({
    /** Without `ai` the file's own text is read. */
    mutationFn: (ai: { page: number; area?: AiArea } | null) =>
      ai ? readDrawingWithAi(drawingId, ai) : readDrawing(drawingId),
    onSuccess: (result) => saved(result.drawing),
  });
}

export function useAddBalloon(workspaceId: string, drawingId: string) {
  const { patch } = useDrawingCache(workspaceId);
  return useMutation({
    mutationFn: (body: CreateBalloonInput) => createBalloon(drawingId, body),
    onSuccess: (balloon) =>
      patch(drawingId, (row) => ({
        ...row,
        balloons: [
          ...row.balloons.filter((other) => other.id !== balloon.id),
          balloon,
        ],
      })),
  });
}

/** Moving and editing show at once and go back when the save fails. */
export function useUpdateBalloon(workspaceId: string, drawingId: string) {
  const { queryClient, patch } = useDrawingCache(workspaceId);
  return useMutation({
    mutationFn: (input: { id: string; body: UpdateBalloonInput }) =>
      updateBalloon(drawingId, input.id, input.body),
    onMutate: ({ id, body }) =>
      patch(drawingId, (row) => ({
        ...row,
        balloons: row.balloons.map((balloon) =>
          balloon.id === id
            ? ({ ...balloon, ...body } as Balloon)
            : // The holder of a number swaps with it.
              body.number !== undefined && balloon.number === body.number
              ? {
                  ...balloon,
                  number:
                    row.balloons.find((other) => other.id === id)?.number ??
                    balloon.number,
                }
              : balloon,
        ),
      })),
    onSuccess: (saved) =>
      patch(drawingId, (row) => ({
        ...row,
        balloons: row.balloons.map((balloon) =>
          balloon.id === saved.id ? saved : balloon,
        ),
      })),
    onError: () =>
      queryClient.invalidateQueries({
        queryKey: drawingKeys.one(workspaceId, drawingId),
      }),
  });
}

/** The writes that answer with the whole drawing. */
export function useBalloonActions(workspaceId: string, drawingId: string) {
  const { queryClient, saved } = useDrawingCache(workspaceId);
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: drawingKeys.one(workspaceId, drawingId),
    });
  return {
    decide: useMutation({
      mutationFn: (body: DecideInput) => decideBalloons(drawingId, body),
      onSuccess: saved,
      onError: refresh,
    }),
    remove: useMutation({
      mutationFn: (ids: string[]) => removeBalloons(drawingId, ids),
      onSuccess: saved,
      onError: refresh,
    }),
    merge: useMutation({
      mutationFn: (body: { targetId: string; otherIds: string[] }) =>
        mergeBalloons(drawingId, body),
      onSuccess: saved,
      onError: refresh,
    }),
    renumber: useMutation({
      mutationFn: () => renumberBalloons(drawingId),
      onSuccess: saved,
      onError: refresh,
    }),
  };
}

export function useAddDrawingToPlan(workspaceId: string, drawingId: string) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) });
  return {
    add: useMutation({
      mutationFn: (target: Omit<AddToPlanInput, "dryRun">) =>
        addDrawingToPlan(drawingId, { ...target, dryRun: false }),
      onSuccess: refresh,
    }),
    undo: useMutation({
      mutationFn: (token: string) => undoAddDrawingToPlan(drawingId, token),
      onSettled: refresh,
    }),
  };
}
