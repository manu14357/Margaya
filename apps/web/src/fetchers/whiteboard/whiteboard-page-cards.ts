import { client } from "@margaya/libs";
import { responseError } from "./response-error";

/**
 * Title, emoji and the start of the text of pages linked by page cards on
 * the board; pages the viewer can't open are left out. Pages in `noteIds`
 * (shown as page notes) also come with their content.
 */
export async function getWhiteboardPageCards(
  whiteboardId: string,
  pageIds: readonly string[],
  signal?: AbortSignal,
  noteIds: readonly string[] = [],
) {
  const response = await client.whiteboard[":id"]["page-cards"].$get(
    {
      param: { id: whiteboardId },
      query: {
        ids: pageIds.join(","),
        ...(noteIds.length > 0 ? { notes: noteIds.join(",") } : {}),
      },
    },
    { init: { signal } },
  );
  if (!response.ok) throw await responseError(response);
  return response.json();
}
