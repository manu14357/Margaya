import { useMutation } from "@tanstack/react-query";
import getPageLinkPreview from "@/fetchers/page/get-page-link-preview";

/**
 * Reads a link card's preview through the API. A read, so it changes no
 * cached data; the card stores the result in the page document itself.
 */
export function usePageLinkPreview(pageId: string) {
  return useMutation({
    meta: { refreshTaskQueries: false },
    mutationFn: (url: string) => getPageLinkPreview(pageId, url),
  });
}
