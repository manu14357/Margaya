import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mcpToolAnnotations } from "../../apps/api/src/mcp/annotations";
import { mcpToolOutputSchema } from "../../apps/api/src/mcp/output";
import {
  rankTools,
  toolSearchWords,
} from "../../apps/api/src/mcp/tool-search-tools";
import {
  type McpToolRegistrar,
  registerMcpTools,
} from "../../apps/api/src/mcp/tools";

type ToolCallback = (args: unknown) => Promise<{
  content: Array<{ text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}>;

const tools = new Map<string, ToolCallback>();
const order: string[] = [];
const registrar: McpToolRegistrar = {
  registerTool: (name, _config, callback) => {
    order.push(name);
    tools.set(name, callback);
  },
};
registerMcpTools(registrar, "http://api.test", "test-token");

const search = async (query: string, limit?: number) => {
  const tool = tools.get("search_tools");
  if (!tool) throw new Error("search_tools is not registered");
  const result = await tool(limit === undefined ? { query } : { query, limit });
  return result;
};
const names = async (query: string, limit?: number) => {
  const result = await search(query, limit);
  const body = JSON.parse(result.content[0]?.text ?? "{}") as {
    tools: { name: string }[];
  };
  return body.tools.map((tool) => tool.name);
};

let apiFetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  apiFetch = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", apiFetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("search_tools", () => {
  it("is registered last, read-only, with an output schema, and identical to the stdio package's file", () => {
    expect(order.at(-1)).toBe("search_tools");
    expect(mcpToolAnnotations("search_tools")).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    expect(mcpToolOutputSchema("search_tools")).toBeDefined();
    const root = resolve(__dirname, "../..");
    expect(
      readFileSync(
        resolve(root, "apps/api/src/mcp/tool-search-tools.ts"),
        "utf8",
      ),
    ).toBe(
      readFileSync(
        resolve(root, "packages/mcp/src/tools/tool-search-tools.ts"),
        "utf8",
      ),
    );
  });

  it("finds tools by name words, description words and everyday synonyms", async () => {
    expect((await names("list machines"))[0]).toBe("list_machines");
    expect(await names("purchase order")).toContain("get_purchase_order");
    expect((await names("lot trace"))[0]).toBe("trace_lot");
    // "sprint" is what the tools call a cycle.
    expect(await names("sprint")).toContain("list_cycles");
    expect(await names("who am I")).toContain("whoami");
  });

  it("respects the limit and never lists itself", async () => {
    const found = await names("list", 3);
    expect(found).toHaveLength(3);
    expect(await names("search tools")).not.toContain("search_tools");
  });

  it("answers with name, summary and hints only, and calls no API", async () => {
    const result = await search("delete a task");
    expect(result.isError).toBeFalsy();
    const body = result.structuredContent as {
      query: string;
      tools: Record<string, unknown>[];
    };
    expect(body.query).toBe("delete a task");
    const first = body.tools.find((tool) => tool.name === "delete_task");
    expect(first).toMatchObject({ readOnly: false, destructive: true });
    for (const tool of body.tools) {
      expect(Object.keys(tool).sort()).toEqual([
        "destructive",
        "name",
        "readOnly",
        "summary",
      ]);
      expect(String(tool.summary).length).toBeLessThanOrEqual(240);
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("refuses an empty or oversized question before searching", async () => {
    expect((await search("")).isError).toBe(true);
    expect((await search("x".repeat(201))).isError).toBe(true);
    expect((await search("task", 26)).isError).toBe(true);
  });

  it("returns nothing for words that fit no tool", async () => {
    expect(await names("zzqx")).toEqual([]);
  });
});

describe("rankTools", () => {
  const catalog = [
    { name: "list_tasks", description: "List tasks of a project." },
    { name: "get_task", description: "Get one task." },
    { name: "list_lots", description: "List batches and serial numbers." },
  ];

  it("keeps registration order on ties, so the answer is stable", () => {
    expect(rankTools(catalog, "task").map((tool) => tool.name)).toEqual([
      "list_tasks",
      "get_task",
    ]);
  });

  it("puts tools matching every word first", () => {
    expect(rankTools(catalog, "get task")[0]?.name).toBe("get_task");
  });

  it("ignores stop words and plural endings", () => {
    expect(toolSearchWords("How do I list the batches?")).toEqual([
      "list",
      "batch",
    ]);
    expect(rankTools(catalog, "the of a")).toEqual([]);
  });
});
