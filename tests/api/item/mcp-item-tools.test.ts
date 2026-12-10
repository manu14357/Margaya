import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mcpToolAnnotations } from "../../../apps/api/src/mcp/annotations";
import {
  type McpToolRegistrar,
  registerMcpTools,
} from "../../../apps/api/src/mcp/tools";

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

function lastRequest() {
  const [input, init] = apiFetch.mock.calls.at(-1) as [
    RequestInfo | URL,
    RequestInit | undefined,
  ];
  return { url: String(input), method: init?.method ?? "GET" };
}

describe("Items MCP tools", () => {
  it("are registered read-only", () => {
    for (const name of [
      "search_items",
      "get_item",
      "get_item_bom",
      "list_item_used_in",
    ]) {
      expect(tools.has(name), name).toBe(true);
      expect(mcpToolAnnotations(name).readOnlyHint, name).toBe(true);
      expect(mcpToolAnnotations(name).destructiveHint, name).toBe(false);
    }
  });

  it("searches with only the filters given", async () => {
    await call("search_items", { workspaceId: "ws 1" });
    expect(lastRequest()).toEqual({
      url: "http://api.test/api/items/workspace/ws%201",
      method: "GET",
    });

    await call("search_items", {
      workspaceId: "ws1",
      q: "bracket",
      kind: "part",
      status: "released",
      allRevisions: true,
    });
    const url = new URL(lastRequest().url);
    expect(url.pathname).toBe("/api/items/workspace/ws1");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "bracket",
      kind: "part",
      status: "released",
      allRevisions: "true",
    });
  });

  it("reads one item, its BOM and where it is used", async () => {
    await call("get_item", { id: "it/1" });
    expect(lastRequest().url).toBe("http://api.test/api/items/item/it%2F1");

    await call("get_item_bom", { id: "it1" });
    expect(lastRequest().url).toBe("http://api.test/api/items/item/it1/bom");
    await call("get_item_bom", { id: "it1", depth: 2 });
    expect(lastRequest().url).toBe(
      "http://api.test/api/items/item/it1/bom?depth=2",
    );

    await call("list_item_used_in", { id: "it1" });
    expect(lastRequest()).toEqual({
      url: "http://api.test/api/items/item/it1/used-in",
      method: "GET",
    });
  });
});
