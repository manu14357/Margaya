/**
 * Where this website is published. Margaya has no domain of its own, so the
 * default is the project's GitHub Pages address. Set MARGAYA_SITE_URL when
 * building to publish it anywhere else; the deploy workflow passes the
 * address GitHub Pages reports, so adding a custom domain there is enough.
 *
 * The URL's path becomes Next's basePath: on GitHub Pages without a domain
 * the site lives under /Margaya, and every link and asset must carry it.
 *
 * Keep DEFAULT_SITE_URL in step with the app's DEFAULT_PUBLIC_SITE_URL
 * (apps/web/src/lib/public-site-url.ts); a test checks they match.
 */
export const DEFAULT_SITE_URL = "https://manu14357.github.io/Margaya";

/** The site's own address while `next dev` serves it. */
export const DEV_SITE_URL = "http://localhost:3001";

/**
 * An absolute http(s) URL without its query, fragment or trailing slash, or
 * the default when the value is empty or not a usable URL.
 */
export function resolveSiteUrl(
  value: string | undefined,
  fallback = DEFAULT_SITE_URL,
): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return fallback;
  try {
    const url = new URL(trimmed);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      url.username ||
      url.password
    ) {
      return fallback;
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return fallback;
  }
}

/** The path part of a site URL, as Next's basePath: "" or "/Margaya". */
export function basePathOf(siteUrl: string): string {
  return new URL(siteUrl).pathname.replace(/\/+$/, "");
}

// next.config passes the resolved value into every bundle, so the server
// render and the browser agree.
export const SITE_URL = resolveSiteUrl(process.env.MARGAYA_SITE_URL);
export const BASE_PATH = basePathOf(SITE_URL);

/** The address without the scheme, for text: "manu14357.github.io/Margaya". */
export const SITE_HOST = `${new URL(SITE_URL).host}${BASE_PATH}`;

/** An absolute URL for a site path ("/docs/core"), for sitemaps and metadata. */
export function siteUrl(path = "/"): string {
  return path === "/" ? SITE_URL : `${SITE_URL}${path}`;
}

/**
 * A site path ("/download", "/docs/core#intro") as an href or src on this
 * site, with the base path in front. Absolute URLs, protocol-relative URLs
 * and fragments are returned as they are.
 */
export function sitePath(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  return `${BASE_PATH}${path}`;
}
