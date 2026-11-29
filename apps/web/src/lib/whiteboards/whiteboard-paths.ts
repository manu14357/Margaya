import { PenTool } from "lucide-react";
import { getApiUrl } from "@/fetchers/get-api-url";
import type { EntityLink } from "@/lib/entity-links";

export function whiteboardsListPath(
  workspaceId: string,
  projectId: string,
): string {
  return `/dashboard/workspace/${workspaceId}/project/${projectId}/whiteboards`;
}

export function whiteboardPath(
  workspaceId: string,
  projectId: string,
  whiteboardId: string,
): string {
  return `${whiteboardsListPath(workspaceId, projectId)}/${whiteboardId}`;
}

/** How favorites and recents show and open a board. */
export const whiteboardEntityLink: EntityLink = {
  icon: () => PenTool,
  path: (entity, workspaceId) =>
    entity.projectId
      ? whiteboardPath(workspaceId, entity.projectId, entity.id)
      : null,
};

/** The read-only public link of a published board (a web route). */
export function publicWhiteboardPath(token: string): string {
  return `/public-whiteboard/${encodeURIComponent(token)}`;
}

/**
 * The board's preview image. The version busts the browser cache after each
 * save; the API caches it privately for a minute.
 */
export function whiteboardPreviewUrl(
  whiteboardId: string,
  contentVersion: number,
): string {
  return `${getApiUrl(`/whiteboard/${encodeURIComponent(whiteboardId)}/preview.svg`)}?v=${contentVersion}`;
}

/** The preview image of a saved version; versions never change. */
export function whiteboardVersionPreviewUrl(
  whiteboardId: string,
  versionId: string,
): string {
  return getApiUrl(
    `/whiteboard/${encodeURIComponent(whiteboardId)}/versions/${encodeURIComponent(versionId)}/preview.svg`,
  );
}

/** An image on a board, read with the viewer's session. */
export function whiteboardAssetUrl(
  whiteboardId: string,
  assetId: string,
): string {
  return getApiUrl(
    `/whiteboard/${encodeURIComponent(whiteboardId)}/assets/${encodeURIComponent(assetId)}`,
  );
}

/** An image on a published board, read without signing in. */
export function publicWhiteboardAssetUrl(
  token: string,
  assetId: string,
): string {
  return getApiUrl(
    `/public-whiteboard/${encodeURIComponent(token)}/assets/${encodeURIComponent(assetId)}`,
  );
}

/**
 * The preview a page shows for an embedded board, or for one frame of it
 * (only that frame and what it holds). Signed-in viewers only.
 */
export function whiteboardEmbedPreviewUrl(
  whiteboardId: string,
  contentVersion: number,
  frameId: string,
): string {
  const frame = frameId ? `&frame=${encodeURIComponent(frameId)}` : "";
  return `${whiteboardPreviewUrl(whiteboardId, contentVersion)}${frame}`;
}

/** The preview of a published board (or one frame) on a public page. */
export function publicWhiteboardPreviewUrl(
  token: string,
  frameId: string,
): string {
  const base = getApiUrl(
    `/public-whiteboard/${encodeURIComponent(token)}/preview.svg`,
  );
  return frameId ? `${base}?frame=${encodeURIComponent(frameId)}` : base;
}
