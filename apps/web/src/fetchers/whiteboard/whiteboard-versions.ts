import { client } from "@margaya/libs";
import { responseError } from "./response-error";

// A board's version history (/api/whiteboard/{id}/versions).

const versions = () => client.whiteboard[":id"].versions;

/** Saved versions, newest first, without their content. */
export async function listWhiteboardVersions(whiteboardId: string) {
  const response = await versions().$get({
    param: { id: whiteboardId },
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

/** Saves the board as it is now, optionally named. */
export async function saveWhiteboardVersion(
  whiteboardId: string,
  name: string | null,
) {
  const response = await versions().$post({
    param: { id: whiteboardId },
    json: { name },
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

/** Makes the board show a version again, for everyone on it. */
export async function restoreWhiteboardVersion(
  whiteboardId: string,
  versionId: string,
) {
  const response = await versions()[":versionId"].restore.$post({
    param: { id: whiteboardId, versionId },
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

/** Deletes a manual version. */
export async function deleteWhiteboardVersion(
  whiteboardId: string,
  versionId: string,
) {
  const response = await versions()[":versionId"].$delete({
    param: { id: whiteboardId, versionId },
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}
