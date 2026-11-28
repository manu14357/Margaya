import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// A page's canvas: its linked board and how the reader last viewed it.

async function ensureOk(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export type PageCanvasInfo = InferResponseType<
  (typeof client)["page-canvas"][":pageId"]["$get"],
  200
>;

export type PageViewMode = PageCanvasInfo["mode"];

export async function getPageCanvas(pageId: string) {
  const response = await client["page-canvas"][":pageId"].$get({
    param: { pageId },
  });
  await ensureOk(response);
  return response.json();
}

/** The page's canvas board, created on first use. */
export async function ensurePageCanvas(pageId: string) {
  const response = await client["page-canvas"][":pageId"].$post({
    param: { pageId },
  });
  await ensureOk(response);
  return response.json();
}

export async function setPageViewMode(pageId: string, mode: PageViewMode) {
  const response = await client["page-canvas"][":pageId"].mode.$put({
    param: { pageId },
    json: { mode },
  });
  await ensureOk(response);
  return response.json();
}
