import { beforeAll, describe, expect, it } from "vitest";
import { auth } from "../../apps/api/src/auth";
import { AUTH_ROUTES } from "../../apps/api/src/auth-route-inventory";
import { isClosedIdentityPath } from "../../apps/api/src/identity/saml-policy";
import { createApp } from "../../apps/api/src/index";

type Operation = {
  operationId?: string;
  summary?: string;
  description?: string;
  responses: Record<string, unknown>;
  security?: unknown[];
};
type Spec = {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, Operation>>;
  security?: Array<Record<string, unknown>>;
  components: {
    schemas: Record<string, unknown>;
    securitySchemes: Record<string, { type: string; scheme?: string }>;
  };
};

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

function operations(spec: Spec): Array<[string, string, Operation]> {
  const out: Array<[string, string, Operation]> = [];
  for (const [path, item] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (HTTP_METHODS.includes(method)) out.push([method, path, operation]);
    }
  }
  return out;
}

let spec: Spec;

beforeAll(async () => {
  const { app } = createApp();
  const response = await app.request("/api/openapi");
  expect(response.status).toBe(200);
  spec = (await response.json()) as Spec;
});

describe("Margaya API OpenAPI spec", () => {
  it("is a valid OpenAPI 3.1 document", () => {
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info.title).toBe("Margaya API");
  });

  it("requires bearer auth globally", () => {
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({
      type: "http",
      scheme: "bearer",
    });
    expect(spec.security).toContainEqual({ bearerAuth: [] });
  });

  it("documents the routes the clients depend on", () => {
    const keys = new Set(
      operations(spec).map(
        ([method, path]) => `${method.toUpperCase()} ${path}`,
      ),
    );
    for (const op of [
      "GET /config",
      "GET /mattermost-integration/project/{projectId}",
      "POST /mattermost-integration/project/{projectId}",
      "PATCH /mattermost-integration/project/{projectId}",
      "DELETE /mattermost-integration/project/{projectId}",
      "GET /label/{id}",
      "POST /label",
      "GET /project",
      "GET /task/tasks/{projectId}",
      "PATCH /task/bulk",
      "GET /search",
      "GET /notification",
      "POST /auth/organization/create",
    ]) {
      expect(keys.has(op), `missing operation ${op}`).toBe(true);
    }
  });

  describe("the /api/auth inventory", () => {
    // The OpenAPI plugin's own reference page and document.
    const SERVED_OUTSIDE_SCHEMA = new Set([
      "GET /auth/reference",
      "GET /auth/open-api/generate-schema",
    ]);
    let served: Set<string>;

    beforeAll(async () => {
      const api = auth.api as unknown as {
        generateOpenAPISchema: () => Promise<{
          paths: Record<string, Record<string, unknown>>;
        }>;
      };
      const generated = await api.generateOpenAPISchema();
      served = new Set();
      for (const [path, item] of Object.entries(generated.paths)) {
        if (isClosedIdentityPath(path)) continue;
        for (const method of Object.keys(item)) {
          if (HTTP_METHODS.includes(method)) {
            served.add(`${method.toUpperCase()} /auth${path}`);
          }
        }
      }
    });

    it("documents every route the sign-in service answers", () => {
      const keys = new Set(
        operations(spec).map(
          ([method, path]) => `${method.toUpperCase()} ${path}`,
        ),
      );
      const missing = [...served].filter((key) => !keys.has(key));
      expect(missing).toEqual([]);
    });

    it("lists only routes the sign-in service answers", () => {
      const stale = AUTH_ROUTES.map(
        (route) => `${route.method.toUpperCase()} ${route.path}`,
      ).filter((key) => !served.has(key) && !SERVED_OUTSIDE_SCHEMA.has(key));
      expect(stale).toEqual([]);
    });
  });

  it("gives every operation a unique operationId and a summary", () => {
    const ids: string[] = [];
    for (const [method, path, operation] of operations(spec)) {
      expect(
        operation.operationId,
        `${method} ${path} has no operationId`,
      ).toBeTruthy();
      expect(
        operation.summary,
        `${method} ${path} has no summary`,
      ).toBeTruthy();
      ids.push(operation.operationId as string);
    }
    expect(new Set(ids).size, "operationIds must be unique").toBe(ids.length);
  });

  it("describes every operation", () => {
    const missing = operations(spec)
      .filter(([, , operation]) => !operation.description?.trim())
      .map(([method, path]) => `${method.toUpperCase()} ${path}`);
    expect(missing).toEqual([]);
  });

  it("keeps the retired invitation teamId optional and deprecated", () => {
    const invitation = spec.components.schemas.WorkspaceInvitation as {
      required?: string[];
      properties: Record<string, { deprecated?: boolean; type?: unknown }>;
    };
    expect(invitation.required).not.toContain("teamId");
    expect(invitation.properties.teamId).toMatchObject({
      deprecated: true,
      type: ["string", "null"],
    });
  });

  it("names its entity schemas as reusable components", () => {
    expect(Object.keys(spec.components.schemas)).toEqual(
      expect.arrayContaining([
        "Task",
        "Project",
        "Label",
        "Column",
        "Comment",
        "Activity",
        "TimeEntry",
        "Notification",
        "Config",
        "SearchResult",
        "WorkspaceMember",
        "MattermostIntegration",
      ]),
    );
  });

  it("documents a 401 on every operation that requires auth", () => {
    const missing: string[] = [];
    for (const [method, path, operation] of operations(spec)) {
      const isPublic =
        Array.isArray(operation.security) && operation.security.length === 0;
      if (isPublic) continue;
      if (!operation.responses["401"])
        missing.push(`${method.toUpperCase()} ${path}`);
    }
    expect(missing).toEqual([]);
  });
});
