import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context, Next } from "hono";
import { secretBoxKey } from "./secret-box";

// Optional separate address for files a browser shows by itself (PDFs,
// images, audio, video and text opened in a tab or a frame), so an uploaded
// file never runs as part of the app's origin. Off unless
// MARGAYA_DOWNLOAD_URL is set to an address that reaches this API.
//
// GET /api/asset/{id} still checks access with the caller's session or key.
// A request that would show the file as a page is then redirected to a
// short-lived signed link on the download address, which serves that one
// file and needs no cookie. Reads by the web app (fetch, <img>, <video>)
// stay where they are: they never run the file as a page.
//
// On the download address the API answers nothing but those signed links,
// and a signed link opened anywhere else only downloads, so it can't be
// used to show a file on the app's origin.

/** Whole seconds a signed link is valid for at least (at most twice). */
export const SIGNED_LINK_SECONDS = 300;

const SIGNED_PATH = /^\/api\/asset\/[^/]+\/inline$/;

// Destinations that read or play a file without making it a page. A
// missing Sec-Fetch-Dest (old browsers, scripts) counts as a page.
const SUBRESOURCE_DESTINATIONS = new Set([
  "empty",
  "image",
  "audio",
  "video",
  "track",
]);

type DownloadEnv = Partial<
  Record<
    | "MARGAYA_DOWNLOAD_URL"
    | "MARGAYA_API_URL"
    | "MARGAYA_CLIENT_URL"
    | "COOKIE_DOMAIN",
    string
  >
>;

const warned = new Set<string>();

function warnOnce(message: string) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
}

function hostOf(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    return new URL(raw.trim()).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The configured download origin, or null when it is unset or unusable (it
 * is then off, and files are served from the API's own address as before).
 */
export function downloadOrigin(env: DownloadEnv = process.env): URL | null {
  const raw = env.MARGAYA_DOWNLOAD_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    warnOnce(
      "[download] MARGAYA_DOWNLOAD_URL is not a URL; files are served from the API's own address.",
    );
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    warnOnce(
      "[download] MARGAYA_DOWNLOAD_URL must start with https:// or http://; files are served from the API's own address.",
    );
    return null;
  }
  const host = url.host.toLowerCase();
  const appHosts = [
    hostOf(env.MARGAYA_API_URL),
    hostOf(env.MARGAYA_CLIENT_URL) ?? "localhost:5173",
  ];
  if (appHosts.includes(host)) {
    warnOnce(
      "[download] MARGAYA_DOWNLOAD_URL must be a different host from MARGAYA_API_URL and MARGAYA_CLIENT_URL; files are served from the API's own address.",
    );
    return null;
  }
  // A parent-domain session cookie would reach the download address too.
  const cookieDomain = env.COOKIE_DOMAIN?.trim()
    .toLowerCase()
    .replace(/^\./, "");
  const hostname = url.hostname.toLowerCase();
  if (
    cookieDomain &&
    (hostname === cookieDomain || hostname.endsWith(`.${cookieDomain}`))
  ) {
    warnOnce(
      "[download] MARGAYA_DOWNLOAD_URL is inside COOKIE_DOMAIN, so session cookies would reach it; files are served from the API's own address. Use a host outside COOKIE_DOMAIN.",
    );
    return null;
  }
  return new URL(url.origin);
}

/** Whether the request arrived at the download origin (by its Host). */
export function isDownloadHostRequest(c: Context, origin: URL): boolean {
  return new URL(c.req.url).host.toLowerCase() === origin.host.toLowerCase();
}

/** Whether a response for this Sec-Fetch-Dest would show the file as a page. */
export function showsAsPage(secFetchDest: string | undefined): boolean {
  return !SUBRESOURCE_DESTINATIONS.has(
    secFetchDest?.trim().toLowerCase() ?? "",
  );
}

function sign(assetId: string, expires: number): string {
  return createHmac("sha256", secretBoxKey("asset-download-link"))
    .update(`${assetId}\u0000${expires}`)
    .digest("base64url");
}

/**
 * A signed link to one file on the download origin. Expiry is rounded up to
 * the next window, so a file opened twice in a few minutes gets the same
 * link (and the browser's cached copy).
 */
export function signedAssetUrl(
  origin: URL,
  assetId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const expires =
    (Math.floor(nowSeconds / SIGNED_LINK_SECONDS) + 2) * SIGNED_LINK_SECONDS;
  const url = new URL(
    `/api/asset/${encodeURIComponent(assetId)}/inline`,
    origin,
  );
  url.searchParams.set("expires", String(expires));
  url.searchParams.set("signature", sign(assetId, expires));
  return url.toString();
}

export function verifyAssetSignature(
  assetId: string,
  expires: string | undefined,
  signature: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!expires || !signature || !/^\d{1,12}$/.test(expires)) return false;
  const expiresAt = Number(expires);
  if (expiresAt < nowSeconds) return false;
  const expected = Buffer.from(sign(assetId, expiresAt));
  const received = Buffer.from(signature);
  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}

/** Closes a storage stream that won't be sent. */
export function releaseObjectBody(body: unknown) {
  const stream = body as {
    cancel?: () => Promise<void>;
    destroy?: () => void;
  } | null;
  if (typeof stream?.cancel === "function") {
    void stream.cancel().catch(() => {});
  } else if (typeof stream?.destroy === "function") {
    stream.destroy();
  }
}

/**
 * On the download origin, only signed file links (and the health checks)
 * are answered: it never serves the API or a session.
 */
export function downloadHostGuard() {
  return async (c: Context, next: Next) => {
    const origin = downloadOrigin();
    if (!origin || !isDownloadHostRequest(c, origin)) return next();
    const path = c.req.path;
    if (
      (c.req.method === "GET" || c.req.method === "HEAD") &&
      (SIGNED_PATH.test(path) ||
        path === "/api/health" ||
        path === "/api/health/ready")
    ) {
      return next();
    }
    return c.text("Not Found", 404);
  };
}
