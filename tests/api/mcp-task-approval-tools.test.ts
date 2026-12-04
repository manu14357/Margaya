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

describe("MCP approval record tools", () => {
  it("reads a task's approval records", async () => {
    await call("get_task_approvals", { taskId: "t 1" });
    expect(lastRequest()).toEqual({
      url: "http://api.test/api/task-approval/task/t%201",
      method: "GET",
      body: undefined,
    });
  });

  it("requests approval with only the options given", async () => {
    await call("request_task_approval", {
      taskId: "t1",
      approverIds: ["a", "b"],
      reason: "Change board",
      requiredCount: 1,
    });
    expect(lastRequest()).toEqual({
      url: "http://api.test/api/task-approval/task/t1",
      method: "POST",
      body: {
        approverIds: ["a", "b"],
        reason: "Change board",
        requiredCount: 1,
      },
    });
  });

  it("rejects a request without approvers before calling the API", async () => {
    const result = await call("request_task_approval", {
      taskId: "t1",
      approverIds: [],
      reason: "x",
    });
    expect(result.isError).toBe(true);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it("offers no tool that decides approvals", () => {
    expect(
      [...tools.keys()].filter((name) => /decide|approve_/.test(name)),
    ).toEqual([]);
  });

  it("marks reading as read-only and requesting as a non-destructive write", () => {
    expect(mcpToolAnnotations("get_task_approvals").readOnlyHint).toBe(true);
    const request = mcpToolAnnotations("request_task_approval");
    expect(request.readOnlyHint).toBe(false);
    expect(request.destructiveHint).toBe(false);
  });
});
