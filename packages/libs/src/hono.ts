/// <reference types="vite/types/importMeta.d.ts" />

import type {
  OperationsAppType,
  PlatformAppType,
  SupplyAppType,
  TaskAppType,
  WorkspaceAppType,
} from "@margaya/api";
import { hc } from "hono/client";
import { resolveApiBaseUrl } from "./api-url";

const apiUrl = resolveApiBaseUrl(import.meta.env.VITE_API_URL);

// Generate once per tab load
export const windowId = Math.random().toString(36).substring(2, 11);

// Built in pieces and joined: a client type over every route passes the
// compiler's instantiation limit (TS2589). Named so declaration output can
// refer to it, as the full type is more than the compiler will write out
// (TS7056). The pieces are listed at the bottom of apps/api/src/index.ts.
export type TaskClient = ReturnType<typeof hc<TaskAppType>>;
export type WorkspaceClient = ReturnType<typeof hc<WorkspaceAppType>>;
export type PlatformClient = ReturnType<typeof hc<PlatformAppType>>;
export type SupplyClient = ReturnType<typeof hc<SupplyAppType>>;
export type OperationsClient = ReturnType<typeof hc<OperationsAppType>>;
export type ApiClient = TaskClient &
  WorkspaceClient &
  PlatformClient &
  SupplyClient &
  OperationsClient;

// One client serves every piece: the routes differ only in type.
export const client = hc<TaskAppType>(apiUrl, {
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
}) as ApiClient;
