import { fillPath, type OperationIndex } from "./openapi.ts";

// A small client for Margaya's REST API: an API key in the x-api-key header
// and operations called by their OpenAPI operationId. A key acts as the
// person who made it, with their role in each workspace.

export type CallInput = {
  path?: Record<string, string>;
  query?: Record<string, string | undefined>;
  body?: unknown;
};

export class MargayaError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "MargayaError";
    this.status = status;
  }
}

export type MargayaClient = {
  call: <T = unknown>(operationId: string, input?: CallInput) => Promise<T>;
};

export function createClient(options: {
  /** The instance, for example https://pm.example.com (no /api). */
  baseUrl: string;
  apiKey: string;
  operations: OperationIndex;
  fetch?: typeof fetch;
}): MargayaClient {
  const send = options.fetch ?? fetch;
  const apiBase = `${options.baseUrl.replace(/\/+$/, "")}/api`;

  return {
    async call<T>(operationId: string, input: CallInput = {}) {
      const operation = options.operations.get(operationId);
      if (!operation) throw new Error(`Unknown operation "${operationId}"`);
      const url = new URL(`${apiBase}${fillPath(operation.path, input.path)}`);
      for (const [key, value] of Object.entries(input.query ?? {})) {
        if (value !== undefined) url.searchParams.set(key, value);
      }
      const headers: Record<string, string> = { "x-api-key": options.apiKey };
      if (input.body !== undefined)
        headers["Content-Type"] = "application/json";
      const response = await send(url, {
        method: operation.method,
        headers,
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        // Never follow a redirect with the key to another host.
        redirect: "manual",
      });
      const text = await response.text();
      if (!response.ok) {
        throw new MargayaError(
          response.status,
          text.slice(0, 500) || response.statusText,
        );
      }
      return (text ? JSON.parse(text) : null) as T;
    },
  };
}
