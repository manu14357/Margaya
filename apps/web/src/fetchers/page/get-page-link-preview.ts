import { client } from "@margaya/libs";
import type { InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

export type PageLinkPreview = InferResponseType<
  (typeof client)["page"][":id"]["link-preview"]["$post"],
  200
>;

/** A web page's title, description, icon and image, for a link card. */
async function getPageLinkPreview(pageId: string, url: string) {
  const response = await client.page[":id"]["link-preview"].$post({
    param: { id: pageId },
    json: { url },
  });

  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }

  return response.json();
}

export default getPageLinkPreview;
