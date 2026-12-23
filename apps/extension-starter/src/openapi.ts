import { readFile } from "node:fs/promises";

// Operations by operationId, read from Margaya's committed OpenAPI document
// (apps/docs/openapi.json). Calling by id instead of by hand-written path
// keeps this app right when a path changes: regenerate the spec, not the code.

export type Operation = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** The path below the API base, for example /task/{projectId}. */
  path: string;
};

export type OperationIndex = ReadonlyMap<string, Operation>;

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

type Spec = {
  paths?: Record<string, Partial<Record<string, { operationId?: unknown }>>>;
};

export function indexOperations(spec: Spec): OperationIndex {
  const index = new Map<string, Operation>();
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    for (const method of METHODS) {
      const operationId = item?.[method]?.operationId;
      if (typeof operationId === "string") {
        index.set(operationId, {
          method: method.toUpperCase() as Operation["method"],
          path,
        });
      }
    }
  }
  return index;
}

/** Reads the spec from a file path or an http(s) URL. */
export async function loadOperations(source: string): Promise<OperationIndex> {
  const text = /^https?:\/\//.test(source)
    ? await (await fetch(source)).text()
    : await readFile(source, "utf8");
  return indexOperations(JSON.parse(text) as Spec);
}

/**
 * Fills {name} placeholders. Every value is URL-encoded, so a value can't
 * add path segments; a missing value is an error, not an empty segment.
 */
export function fillPath(
  template: string,
  params: Readonly<Record<string, string>> = {},
): string {
  return template.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined || value === "") {
      throw new Error(`Missing path parameter "${name}"`);
    }
    return encodeURIComponent(value);
  });
}
