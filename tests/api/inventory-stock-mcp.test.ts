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

function call(name: string, args: unknown) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`Tool ${name} is not registered`);
  return tool(args);
}

let apiFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  apiFetch = vi.fn(async () => Response.json({ ok: true }));
  vi.stubGlobal("fetch", apiFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function lastUrl() {
  const [input, init] = apiFetch.mock.calls.at(-1) as [
    RequestInfo | URL,
    RequestInit | undefined,
  ];
  expect(init?.method ?? "GET").toBe("GET");
  return new URL(String(input));
}

describe("stock level MCP tools", () => {
  it("are registered read-only", () => {
    for (const name of [
      "list_stock",
      "get_item_stock",
      "list_stock_movements",
      "list_stock_locations",
    ]) {
      expect(tools.has(name), name).toBe(true);
      expect(mcpToolAnnotations(name).readOnlyHint, name).toBe(true);
      expect(mcpToolAnnotations(name).destructiveHint, name).toBe(false);
    }
  });

  it("list stock with only the filters given", async () => {
    await call("list_stock", { workspaceId: "ws 1" });
    expect(lastUrl().href).toBe("http://api.test/api/inventory/ws%201/stock");

    await call("list_stock", {
      workspaceId: "ws1",
      q: "bolt",
      siteId: "s1",
      view: "below",
      cursor: "next",
    });
    expect(Object.fromEntries(lastUrl().searchParams)).toEqual({
      q: "bolt",
      siteId: "s1",
      view: "below",
      cursor: "next",
    });
  });

  it("read one item's stock", async () => {
    await call("get_item_stock", { workspaceId: "ws1", itemId: "it/1" });
    expect(lastUrl().pathname).toBe("/api/inventory/ws1/stock/items/it%2F1");
  });

  it("list movements, naming a location as the route does", async () => {
    await call("list_stock_movements", {
      workspaceId: "ws1",
      locationId: "b1",
      kind: "scrap",
      from: "2026-12-01",
      to: "2026-12-10",
    });
    const url = lastUrl();
    expect(url.pathname).toBe("/api/inventory/ws1/stock/movements");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      binId: "b1",
      kind: "scrap",
      from: "2026-12-01",
      to: "2026-12-10",
    });
  });

  it("list locations", async () => {
    await call("list_stock_locations", { workspaceId: "ws1", q: "A-01" });
    const url = lastUrl();
    expect(url.pathname).toBe("/api/inventory/ws1/locations");
    expect(url.searchParams.get("q")).toBe("A-01");
  });

  it("refuse bad input before calling the API", async () => {
    const answers = await Promise.all([
      call("list_stock", { workspaceId: "ws1", view: "cheap" }),
      call("list_stock_movements", { workspaceId: "ws1", from: "yesterday" }),
      call("get_item_stock", { workspaceId: "ws1" }),
    ]);
    expect(answers.every((answer) => answer.isError)).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
