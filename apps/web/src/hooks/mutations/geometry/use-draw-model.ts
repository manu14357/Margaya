import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateDrawingInput,
  createDrawing,
  deleteDrawing,
  readDrawing,
} from "@/fetchers/quality/drawing";
import { qualityKeys } from "@/hooks/queries/quality/use-quality";

/**
 * A drawing of a 3D model, with the sizes stored in it waiting as balloons
 * for somebody to check.
 */
export function useDrawModel(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateDrawingInput) => {
      const drawing = await createDrawing(workspaceId, input);
      try {
        return (await readDrawing(drawing.id)).drawing;
      } catch (error) {
        // One without its sizes would only be in the way.
        await deleteDrawing(drawing.id).catch(() => undefined);
        throw error;
      }
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}
