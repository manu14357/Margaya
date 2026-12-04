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
  return {
    url: String(input),
    method: init?.method ?? "GET",
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  };
}

function call(name: string, args: unknown) {
  const tool = tools.get(name);
  if (!tool) throw new Error(`Tool ${name} is not registered`);
  return tool(args);
}

describe("MCP custom field tools", () => {
  it("lists a project's fields", async () => {
    await call("list_custom_fields", { projectId: "p 1" });
    expect(lastRequest()).toEqual({
      url: "http://api.test/api/custom-field/project/p%201",
      method: "GET",
      body: undefined,
    });
  });

  it("sets one value through the value route", async () => {
    await call("set_custom_field_value", {
      taskId: "t1",
      fieldId: "f1",
      value: '["Red","Blue"]',
    });
    expect(lastRequest()).toEqual({
      url: "http://api.test/api/custom-field/value",
      method: "PUT",
      body: { taskId: "t1", fieldId: "f1", value: '["Red","Blue"]' },
    });
  });

  it("marks reading as read-only and setting as an idempotent write", () => {
    expect(mcpToolAnnotations("list_custom_fields")).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    expect(mcpToolAnnotations("set_custom_field_value")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
  });
});
