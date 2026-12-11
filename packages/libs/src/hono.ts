/// <reference types="vite/types/importMeta.d.ts" />

import type { AppType } from "@margaya/api";
import { hc } from "hono/client";
import { resolveApiBaseUrl } from "./api-url";

const apiUrl = resolveApiBaseUrl(import.meta.env.VITE_API_URL);

// Generate once per tab load
export const windowId = Math.random().toString(36).substring(2, 11);

// Named so declaration output can refer to it: the inferred client type has
// outgrown what the compiler will write out in full (TS7056).
export type ApiClient = ReturnType<typeof hc<AppType>>;

export const client: ApiClient = hc<AppType>(apiUrl, {
  fetch: (input: RequestInfo | URL, init?: RequestInit) => {
    // A form upload (FormData) needs the browser's multipart Content-Type,
    // boundary included; forcing JSON would leave the server an empty form.
    // A file sent as the raw body (Blob) keeps its own type the same way.
    const isForm =
      (typeof FormData !== "undefined" && init?.body instanceof FormData) ||
      (typeof Blob !== "undefined" && init?.body instanceof Blob);
    // The client hands over a Headers object, which spreads to nothing, so it
    // is copied as one: per-request headers (Idempotency-Key) must arrive.
    const headers = new Headers(init?.headers);
    if (!isForm) headers.set("Content-Type", "application/json");
    headers.set("X-Margaya-Window-Id", windowId);
    return fetch(input, {
      ...init,
      headers,
      credentials: "include",
    }).catch((error) => {
      if (error instanceof TypeError && error.message.includes("fetch")) {
        throw new Error(
          `Failed to connect to API server at ${apiUrl}. This might be due to CORS configuration issues or the server not running. Please check your environment variables and server status.`,
        );
      }
      throw error;
    });
  },
});
