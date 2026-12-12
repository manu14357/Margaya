// The same build of the registry the API service loads.

import { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APP_DEFINITIONS } from "../../../packages/apps/dist/index.js";

type Row = {
  workspaceId: string;
  appKey: string;
  enabled: boolean;
  settings: Record<string, unknown>;
  enabledAt: Date | null;
  disabledAt: Date | null;
};

// One workspace's switch rows; the fake database reads and writes them.
let rows: Row[] = [];
const writes: string[] = [];
const published = vi.fn();

function row(appKey: string, enabled: boolean): Row {
  return {
    workspaceId: "w1",
    appKey,
    enabled,
    settings: {},
    enabledAt: enabled ? new Date() : null,
    disabledAt: null,
  };
}

vi.mock("../../../apps/api/src/events", () => ({
  publishEvent: (...args: unknown[]) => published(...args),
}));

vi.mock("../../../apps/api/src/database", () => {
  const reader = () => {
    const query = {
      from: () => query,
      where: () => query,
      limit: async () => rows.slice(0, 1),
      // biome-ignore lint/suspicious/noThenProperty: a thenable query, like drizzle's
      then: (resolve: (value: Row[]) => unknown) => resolve(rows),
    };
    return query;
  };
  const tx = {
    execute: async () => {
      writes.push("lock");
    },
    select: reader,
    insert: () => ({
      values: (value: Partial<Row> & { appKey: string }) => ({
        onConflictDoUpdate: async ({ set }: { set: Partial<Row> }) => {
          writes.push(`upsert:${value.appKey}`);
          const existing = rows.find((item) => item.appKey === value.appKey);
          if (existing) Object.assign(existing, set);
          else rows.push({ ...row(value.appKey, false), ...value } as Row);
        },
      }),
    }),
    update: () => ({
      set: (set: Partial<Row>) => ({
        where: async () => {
          writes.push("update");
          pendingUpdate = set;
        },
      }),
    }),
  };
  let pendingUpdate: Partial<Row> | null = null;
  return {
    default: {
      select: reader,
      transaction: async (work: (t: typeof tx) => Promise<unknown>) => {
        pendingUpdate = null;
        const result = await work(tx);
        // The service updates the one row it switches off.
        if (pendingUpdate) {
          const target = rows.find(
            (item) => item.enabled && switchingOff.has(item.appKey),
          );
          if (target) Object.assign(target, pendingUpdate);
        }
        return result;
      },
    },
  };
});

const switchingOff = new Set<string>();

const { setWorkspaceApp, listWorkspaceApps } = await import(
  "../../../apps/api/src/workspace-app/service"
);
// Every app ships today; these cases mark one as not shipped yet.
async function withUnshippedSales<T>(run: () => Promise<T>) {
  const { sales } = APP_DEFINITIONS;
  sales.available = false;
  try {
    return await run();
  } finally {
    sales.available = true;
  }
}

const { registerAppDisableGuard, registerAppEnableHook, resetAppHooks } =
  await import("../../../apps/api/src/workspace-app/registry");

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HTTPException) {
      return {
        status: error.status,
        body: await error
          .getResponse()
          .json()
          .catch(() => null),
      };
    }
    throw error;
  }
  throw new Error("Expected a refusal");
}

beforeEach(() => {
  rows = [];
  writes.length = 0;
  published.mockReset();
  switchingOff.clear();
  resetAppHooks();
});

describe("switching an app on", () => {
  it("writes the row, runs the app's setup and publishes once", async () => {
    const setup = vi.fn(async () => {});
    registerAppEnableHook("quality", setup);
    const result = await setWorkspaceApp({
      workspaceId: "w1",
      appKey: "quality",
      enabled: true,
      userId: "u1",
    });
    expect(writes).toEqual(["lock", "upsert:quality"]);
    expect(setup).toHaveBeenCalledOnce();
    expect(published).toHaveBeenCalledWith("workspace.app_enabled", {
      workspaceId: "w1",
      appKey: "quality",
      userId: "u1",
    });
    expect(result.enabled).toEqual(["quality"]);
  });

  it("changes nothing and publishes nothing when already on", async () => {
    rows = [row("quality", true)];
    await setWorkspaceApp({
      workspaceId: "w1",
      appKey: "quality",
      enabled: true,
      userId: "u1",
    });
    expect(writes).toEqual(["lock"]);
    expect(published).not.toHaveBeenCalled();
  });

  it("refuses an app this version does not ship", async () => {
    const result = await withUnshippedSales(() =>
      refusal(
        setWorkspaceApp({
          workspaceId: "w1",
          appKey: "sales",
          enabled: true,
          userId: "u1",
        }),
      ),
    );
    expect(result.status).toBe(400);
    expect(published).not.toHaveBeenCalled();
  });
});

describe("switching an app off", () => {
  it("keeps the row (data stays) and publishes app_disabled", async () => {
    rows = [row("maintenance", true)];
    switchingOff.add("maintenance");
    const result = await setWorkspaceApp({
      workspaceId: "w1",
      appKey: "maintenance",
      enabled: false,
      userId: "u1",
    });
    expect(writes).toEqual(["lock", "update"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.enabled).toBe(false);
    expect(result.enabled).toEqual([]);
    expect(published).toHaveBeenCalledWith("workspace.app_disabled", {
      workspaceId: "w1",
      appKey: "maintenance",
      userId: "u1",
    });
  });

  it("refuses while the app says it is in use", async () => {
    rows = [row("costing", true)];
    registerAppDisableGuard("costing", async () => "Open cost periods remain");
    const result = await refusal(
      setWorkspaceApp({
        workspaceId: "w1",
        appKey: "costing",
        enabled: false,
        userId: "u1",
      }),
    );
    expect(result).toEqual({
      status: 409,
      body: {
        code: "APP_IN_USE",
        message: "Open cost periods remain",
        apps: [],
      },
    });
    expect(published).not.toHaveBeenCalled();
  });

  it("refuses while an enabled app requires it", async () => {
    // Inventory requires Items; Inventory does not ship yet, but a row can exist.
    rows = [row("items", true), row("inventory", true)];
    const result = await refusal(
      setWorkspaceApp({
        workspaceId: "w1",
        appKey: "items",
        enabled: false,
        userId: "u1",
      }),
    );
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({
      code: "APP_REQUIRED_BY",
      apps: ["inventory"],
    });
  });
});

describe("the app list", () => {
  it("lists available apps, plus unshipped ones only while on", async () => {
    rows = [row("lots", true)];
    const { apps, enabled } = await withUnshippedSales(() =>
      listWorkspaceApps("w1"),
    );
    const keys = apps.map((app) => app.key);
    expect(keys).toContain("quality");
    expect(keys).toContain("lots");
    expect(keys).not.toContain("sales");
    expect(enabled).toEqual(["lots"]);
    expect(apps.find((app) => app.key === "quality")).toMatchObject({
      enabled: false,
      enabledAt: null,
    });
  });
});
