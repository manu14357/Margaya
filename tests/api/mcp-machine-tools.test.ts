import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mcpToolAnnotations } from "../../apps/api/src/mcp/annotations";
import {
  type McpToolRegistrar,
  registerMcpTools,
} from "../../apps/api/src/mcp/tools";

type ToolCallback = (args: unknown) => Promise<{
  content: Array<{ text: string }>;
  isError?: boolean;
}>;

const tools = new Map<string, ToolCallback>();
const registrar: McpToolRegistrar = {
  registerTool: (name, _config, callback) => tools.set(name, callback),
};
registerMcpTools(registrar, "http://api.test", "test-token");

const call = (name: string, args: unknown) => {
  const tool = tools.get(name);
  if (!tool) throw new Error(`${name} is not registered`);
  return tool(args);
};

// What the API may carry, more than the tools let out.
const source = {
  id: "src1",
  name: "Saw sensor",
  workCenter: { id: "wc1", name: "Saw", active: true, siteName: "Plant" },
  active: true,
  state: "down",
  since: "2026-12-12T08:00:00.000Z",
  lastSignalAt: "2026-12-12T08:00:00.000Z",
  offlineAfterMinutes: 15,
  attributeTime: true,
  requestAfterMinutes: 30,
  keyPrefix: "mgym_AbCd",
  key: "mgym_AbCdSECRETKEY",
  problem: { kind: "clock_ahead", at: "2026-12-12T07:00:00.000Z" },
  createdAt: "2026-12-01T08:00:00.000Z",
};
const minutes = { running: 60, idle: 30, down: 20, offline: 10 };
const history = {
  timezone: "Europe/Berlin",
  machine: source,
  days: [
    {
      date: "2026-12-12",
      startsAt: "2026-12-11T23:00:00.000Z",
      endsAt: "2026-12-12T23:00:00.000Z",
      segments: [{ state: "down", from: "x", to: "y" }],
      minutes,
    },
  ],
  summary: { minutes, stops: 1, longestStopMinutes: 20, runningPercent: 50 },
  stops: [
    { startedAt: "2026-12-12T08:00:00.000Z", endedAt: null, note: "Alarm 12" },
  ],
};

let apiFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  apiFetch = vi.fn(async (input: unknown) =>
    Response.json(
      String(input).includes("/history")
        ? history
        : { items: [source], openTime: 3, requestsPossible: true },
    ),
  );
  vi.stubGlobal("fetch", apiFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const shown = {
  id: "src1",
  name: "Saw sensor",
  workCenter: { id: "wc1", name: "Saw", siteName: "Plant" },
  active: true,
  state: "down",
  since: "2026-12-12T08:00:00.000Z",
  lastSignalAt: "2026-12-12T08:00:00.000Z",
  offlineAfterMinutes: 15,
  requestAfterMinutes: 30,
};

describe("machine tools (P5-13)", () => {
  it("are read-only and identical to the stdio package's file", () => {
    for (const name of ["list_machines", "get_machine_state"]) {
      expect(tools.has(name)).toBe(true);
      expect(mcpToolAnnotations(name)).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
      });
    }
    const root = resolve(__dirname, "../..");
    expect(
      readFileSync(resolve(root, "apps/api/src/mcp/machine-tools.ts"), "utf8"),
    ).toBe(
      readFileSync(
        resolve(root, "packages/mcp/src/tools/machine-tools.ts"),
        "utf8",
      ),
    );
  });

  it("lists machines with their state and never a key", async () => {
    const result = await call("list_machines", { workspaceId: "ws 1" });
    expect(result.isError).toBeFalsy();
    const [input, init] = apiFetch.mock.calls[0] ?? [];
    expect(new URL(String(input)).pathname).toBe(
      "/api/machine-signals/ws%201/machines",
    );
    expect((init as RequestInit).method).toBe("GET");
    const text = result.content[0]?.text ?? "";
    for (const leak of ["mgym_", "SECRETKEY", "clock_ahead", "openTime"]) {
      expect(text).not.toContain(leak);
    }
    expect(JSON.parse(text)).toEqual({ machines: [shown] });
  });

  it("gives a machine's state and days, and asks for the days wanted", async () => {
    const result = await call("get_machine_state", {
      workspaceId: "ws1",
      workCenterId: "wc/1",
      days: 3,
    });
    const url = new URL(String(apiFetch.mock.calls[0]?.[0]));
    expect(url.pathname).toBe(
      "/api/machine-signals/ws1/machines/wc%2F1/history",
    );
    expect(url.searchParams.get("days")).toBe("3");
    const text = result.content[0]?.text ?? "";
    expect(text).not.toContain("mgym_");
    expect(text).not.toContain("segments");
    expect(JSON.parse(text)).toEqual({
      timezone: "Europe/Berlin",
      machine: shown,
      days: [{ date: "2026-12-12", minutes }],
      summary: {
        minutes,
        stops: 1,
        longestStopMinutes: 20,
        runningPercent: 50,
      },
      stops: [
        {
          startedAt: "2026-12-12T08:00:00.000Z",
          endedAt: null,
          note: "Alarm 12",
        },
      ],
    });
  });

  it("refuses bad input before calling the API", async () => {
    for (const args of [
      { workspaceId: "ws1", workCenterId: "wc1", days: 32 },
      { workspaceId: "", workCenterId: "wc1" },
      { workspaceId: "ws1" },
    ]) {
      const result = await call("get_machine_state", args);
      expect(result.isError).toBe(true);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("passes the API's refusal on as an error", async () => {
    apiFetch.mockImplementation(async () =>
      Response.json({ message: "Missing" }, { status: 403 }),
    );
    expect((await call("list_machines", { workspaceId: "ws1" })).isError).toBe(
      true,
    );
  });
});
