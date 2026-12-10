import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it, vi } from "vitest";

// One fake table of switches: { workspaceId:appKey → enabled }.
const switches = new Map<string, boolean>();
const lookups: string[] = [];

vi.mock("../../../apps/api/src/database", async () => {
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const dialect = new PgDialect();
  return {
    default: {
      select: () => {
        let params: unknown[] = [];
        const rows = () => {
          const key = `${params[0]}:${params[1]}`;
          lookups.push(key);
          return switches.has(key) ? [{ enabled: switches.get(key) }] : [];
        };
        const query = {
          from: () => query,
          // The gate's condition is and(eq(workspaceId), eq(appKey)).
          where: (condition: Parameters<typeof dialect.sqlToQuery>[0]) => {
            params = dialect.sqlToQuery(condition).params;
            return query;
          },
          limit: async () => rows(),
        };
        return query;
      },
    },
  };
});

const {
  APP_DISABLED_CODE,
  appDisabledMessage,
  isWorkspaceAppEnabled,
  requireWorkspaceApp,
} = await import("../../../apps/api/src/workspace-app/gate");

function appWith(
  middleware: ReturnType<typeof requireWorkspaceApp>,
  preset?: string,
) {
  const app = new Hono<{ Variables: { workspaceId: string } }>();
  app.onError((error, c) =>
    error instanceof HTTPException
      ? error.getResponse()
      : c.text(String(error), 500),
  );
  if (preset) {
    app.use("*", async (c, next) => {
      c.set("workspaceId", preset);
      await next();
    });
  }
  app.get("/workspace/:workspaceId/quality", middleware, (c) => c.text("ok"));
  app.get("/record/:id", middleware, (c) => c.text("ok"));
  return app;
}

beforeEach(() => {
  switches.clear();
  lookups.length = 0;
});

describe("isWorkspaceAppEnabled", () => {
  it("is off without a row, off when switched off, on when switched on", async () => {
    expect(await isWorkspaceAppEnabled("w1", "quality")).toBe(false);
    switches.set("w1:quality", false);
    expect(await isWorkspaceAppEnabled("w1", "quality")).toBe(false);
    switches.set("w1:quality", true);
    expect(await isWorkspaceAppEnabled("w1", "quality")).toBe(true);
    expect(await isWorkspaceAppEnabled("w2", "quality")).toBe(false);
  });
});

describe("requireWorkspaceApp", () => {
  it("answers 403 with code APP_DISABLED while the app is off", async () => {
    const response = await appWith(requireWorkspaceApp("quality")).request(
      "/workspace/w1/quality",
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      code: APP_DISABLED_CODE,
      appKey: "quality",
      message: appDisabledMessage("quality"),
    });
  });

  it("lets the request through once the app is on", async () => {
    switches.set("w1:quality", true);
    const response = await appWith(requireWorkspaceApp("quality")).request(
      "/workspace/w1/quality",
    );
    expect(response.status).toBe(200);
  });

  it("refuses again after the app is switched off (data kept, route closed)", async () => {
    switches.set("w1:quality", false);
    const response = await appWith(requireWorkspaceApp("quality")).request(
      "/workspace/w1/quality",
    );
    expect(response.status).toBe(403);
  });

  it("checks the workspace an access middleware resolved before the path", async () => {
    switches.set("w1:quality", true);
    // The path names w1 (on), but the resolved workspace is w2 (off).
    const response = await appWith(
      requireWorkspaceApp("quality"),
      "w2",
    ).request("/workspace/w1/quality");
    expect(response.status).toBe(403);
    expect(lookups).toEqual(["w2:quality"]);
  });

  it("uses the resolved workspace for routes keyed by a record id", async () => {
    switches.set("w3:quality", true);
    const response = await appWith(
      requireWorkspaceApp("quality"),
      "w3",
    ).request("/record/r1");
    expect(response.status).toBe(200);
  });

  it("fails closed when no workspace can be told", async () => {
    const response = await appWith(requireWorkspaceApp("quality")).request(
      "/record/r1",
    );
    expect(response.status).toBe(500);
  });

  it("rejects an unknown app when the route is defined", () => {
    expect(() => requireWorkspaceApp("warehouse" as never)).toThrow(
      /Unknown app/,
    );
  });

  it("names the app in the message", () => {
    expect(appDisabledMessage("maintenance")).toBe(
      "The Maintenance app is turned off for this workspace.",
    );
  });
});
