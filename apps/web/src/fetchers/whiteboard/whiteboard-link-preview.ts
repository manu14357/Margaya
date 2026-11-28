import { client } from "@margaya/libs";
import { responseError } from "./response-error";

/** The title and description of a public web page, for a link card. */
export async function getWhiteboardLinkPreview(
  whiteboardId: string,
  url: string,
) {
  const response = await client.whiteboard[":id"]["link-preview"].$post({
    param: { id: whiteboardId },
    json: { url },
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}
