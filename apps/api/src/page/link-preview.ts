import { HTTPException } from "hono/http-exception";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import db from "../database";
import { createRoute, errorResponse, jsonResponse, z } from "../openapi";
import { PageTitleError } from "../utils/fetch-page-title";
import {
  fetchPageMetadata,
  PAGE_METADATA_LIMITS,
  type PageMetadata,
} from "../utils/page-metadata";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { loadVisiblePage } from "./controllers/shared";
import { assertCanEdit } from "./controllers/update-page";
import { pageRoute } from "./middleware";
import type { PageCaller } from "./rules";
import { pageParam } from "./schema";

// Link cards in a page (POST /api/page/{id}/link-preview): the server reads
// the linked page's head once, with the same public-destination checks,
// redirect, size and time limits as task link titles, and the editor stores
// the result in the card. MARGAYA_LINK_TITLE_FETCH=false turns it off.

export const linkPreviewBody = z.object({
  url: z
    .url({ protocol: /^https?$/, error: "Enter an http or https URL" })
    .max(PAGE_METADATA_LIMITS.url)
    .openapi({
      description:
        "The public http(s) page to read, at most 2,048 characters. Private, loopback and link-local destinations, non-standard ports and URLs with a login are refused.",
    }),
});

const nullableText = (description: string) =>
  z.string().nullable().openapi({ description });

export const linkPreviewSchema = z
  .object({
    url: z.string().openapi({ description: "The URL that was asked for." }),
    title: nullableText(
      "og:title, twitter:title or the <title>, at most 300 characters.",
    ),
    description: nullableText(
      "og:description or the description meta tag, at most 500 characters.",
    ),
    siteName: nullableText("og:site_name, at most 100 characters."),
    iconUrl: nullableText(
      "The page's icon link, else /favicon.ico of its origin. Absolute http(s).",
    ),
    imageUrl: nullableText(
      "og:image or twitter:image, absolute http(s), or null.",
    ),
  })
  .openapi("LinkPreview");

export const pageLinkPreviewRoute = createRoute({
  method: "post",
  operationId: "getPageLinkPreview",
  path: "/{id}/link-preview",
  tags: ["Pages"],
  summary: "Read a link preview",
  description:
    "Read the title, description, site name, icon and preview image of a public web page, for a link card in this page. Needs canEdit. The server follows at most 3 redirects, reads at most 256 KiB for at most 8 seconds, and checks every hop's resolved address. At most 30 previews a minute per user.",
  middleware: [...pageRoute("update"), requireEntitlement] as const,
  request: {
    params: pageParam,
    body: {
      required: true,
      content: { "application/json": { schema: linkPreviewBody } },
    },
  },
  responses: {
    200: jsonResponse("The page's preview metadata", linkPreviewSchema),
    400: errorResponse("Not an http(s) URL"),
    403: errorResponse(
      "Missing page:update, not editable by the caller, or the Pages feature is turned off for the page's project",
    ),
    404: errorResponse("Unknown page, or another user's private page"),
    409: errorResponse("The page is locked or archived"),
    422: errorResponse(
      "The link could not be read: a refused destination, an error, a timeout or not an HTML page",
    ),
    429: errorResponse("Too many previews; try again shortly"),
    503: errorResponse("Link previews are turned off on this instance"),
  },
});

const limiter = createRateLimiter({
  name: "page-link-preview",
  windowSeconds: 60,
  max: 30,
});

/**
 * On unless `MARGAYA_LINK_TITLE_FETCH` is false (the switch task link
 * titles use: one policy for outbound page reads). Tests swap `fetch`.
 */
export const linkPreviews = {
  enabled: !["false", "0", "off"].includes(
    (process.env.MARGAYA_LINK_TITLE_FETCH ?? "").toLowerCase(),
  ),
  fetch: fetchPageMetadata as (url: string) => Promise<PageMetadata>,
};

export async function getPageLinkPreview({
  pageId,
  url,
  caller,
}: {
  pageId: string;
  url: string;
  caller: PageCaller;
}): Promise<PageMetadata> {
  const target = await loadVisiblePage(db, pageId, caller);
  assertCanEdit(target, caller);
  if (!linkPreviews.enabled) {
    throw new HTTPException(503, { message: "Link previews are turned off" });
  }
  await enforceRateLimits([[limiter, caller.userId]]);
  try {
    const metadata = await linkPreviews.fetch(url);
    return { ...metadata, url };
  } catch (error) {
    if (error instanceof PageTitleError) {
      throw new HTTPException(422, { message: "The link could not be read" });
    }
    throw error;
  }
}
