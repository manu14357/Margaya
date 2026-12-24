import { HTTPException } from "hono/http-exception";
import { normalizeGiteaBaseUrl } from "../plugins/gitea/config";
import { GiteaApiError } from "../plugins/gitea/utils/gitea-api";

const UNREACHABLE =
  "The Gitea server can't be reached. Check the address and that this server may connect to it.";

/**
 * What to answer when a call to the Gitea server someone typed in fails. The
 * cause is that address, its token or its server, never this one, so it is
 * not a 500 and says what to change.
 */
export function giteaRequestError(error: unknown): HTTPException {
  if (error instanceof HTTPException) return error;
  if (error instanceof GiteaApiError) {
    if (error.status === 401) {
      return new HTTPException(401, {
        message: "Invalid Gitea token or unauthorized.",
      });
    }
    if (error.status === 403 || error.status === 404) {
      return new HTTPException(error.status, { message: error.message });
    }
    return new HTTPException(400, { message: error.message });
  }
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: unknown };
  if (code === "ERR_INVALID_URL") {
    return new HTTPException(400, { message: "Enter a valid web address" });
  }
  // A network failure has a code (ENOTFOUND) or wraps one ("fetch failed");
  // a refused address is a plain error that already says why.
  if (code !== undefined || cause || !(error instanceof Error)) {
    return new HTTPException(400, { message: UNREACHABLE });
  }
  return new HTTPException(400, { message: error.message });
}

/** The address in its stored form, or a 400 saying what is wrong with it. */
export function giteaBaseUrl(url: string): string {
  try {
    return normalizeGiteaBaseUrl(url);
  } catch (error) {
    throw giteaRequestError(error);
  }
}
