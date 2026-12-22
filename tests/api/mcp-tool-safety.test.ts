import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mcpToolAnnotations } from "../../apps/api/src/mcp/annotations";
import {
  MAX_API_RESPONSE_BYTES,
  type McpToolRegistrar,
  registerMcpTools,
} from "../../apps/api/src/mcp/tools";

// Rules every MCP tool must keep, checked over the whole catalog rather
// than tool by tool: a tool is a thin client of the REST API (so the API's
// authorization is the only authorization), ids can't change the route a
// call reaches, and the safety hints say what the tool really does.

type ToolResult = { content: Array<{ text: string }>; isError?: boolean };
type Tool = {
  name: string;
  description: string;
  inputSchema: z.ZodObject;
  call: (args: unknown) => Promise<ToolResult>;
};

const API = "http://api.test";
const TOKEN = "test-token";

function catalog(): Tool[] {
  const tools: Tool[] = [];
  const registrar: McpToolRegistrar = {
    registerTool: (name, config, callback) =>
      tools.push({
        name,
        description: config.description,
        inputSchema: config.inputSchema,
        call: (args) => callback(args) as Promise<ToolResult>,
      }),
  };
  registerMcpTools(registrar, API, TOKEN);
  return tools;
}

const tools = catalog();

// An id that would leave its path segment, add a query or a fragment if it
// were pasted into a URL as it is.
const HOSTILE = "a/../b?x=1&injected=1#frag";

type JsonSchema = {
  type?: string;
  enum?: unknown[];
  const?: unknown;
  anyOf?: JsonSchema[];
  format?: string;
  pattern?: string;
  maxLength?: number;
  minimum?: number;
  exclusiveMinimum?: number;
  minItems?: number;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
};

/** A value the schema accepts, hostile wherever any string is allowed. */
function sample(schema: JsonSchema, key = ""): unknown {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.anyOf) {
    const choice =
      schema.anyOf.find((option) => option.type !== "null") ?? schema.anyOf[0];
    return choice ? sample(choice, key) : null;
  }
  switch (schema.type) {
    case "string": {
      if (schema.format === "date-time") return "2099-01-01T00:00:00.000Z";
      if (/color/i.test(key) || schema.pattern?.includes("#")) return "#ff6600";
      if (
        /date|^(from|to)$/i.test(key) ||
        schema.pattern?.startsWith("^\\d{4}-")
      ) {
        return "2099-01-01";
      }
      // Amounts travel as decimal text, so they accept nothing hostile.
      if (schema.pattern?.startsWith("^\\d")) return "1.5";
      if (/^(locale|timeZone)$/.test(key)) {
        return key === "locale" ? "en-US" : "UTC";
      }
      return schema.maxLength !== undefined && schema.maxLength < HOSTILE.length
        ? "x"
        : HOSTILE;
    }
    case "integer":
    case "number":
      return (
        schema.minimum ??
        (schema.exclusiveMinimum === undefined
          ? 1
          : schema.exclusiveMinimum + 1)
      );
    case "boolean":
      return true;
    case "array":
      return Array.from({ length: Math.max(1, schema.minItems ?? 1) }, () =>
        schema.items ? sample(schema.items, key) : HOSTILE,
      );
    case "object":
      return Object.fromEntries(
        Object.entries(schema.properties ?? {}).map(([name, property]) => [
          name,
          sample(property, name),
        ]),
      );
    default:
      return null;
  }
}

// Tools whose arguments depend on each other; the rest take the sample.
const ARGS: Record<string, (args: Record<string, unknown>) => unknown> = {
  // A filter is a lower-case name, so it takes no hostile text.
  find_records: (args) => ({ ...args, filter: "open" }),
};

function argsFor(tool: Tool): unknown {
  const generated = sample(
    z.toJSONSchema(tool.inputSchema, { io: "input" }) as JsonSchema,
  ) as Record<string, unknown>;
  return ARGS[tool.name]?.(generated) ?? generated;
}

// A read that fits every tool that reads before it writes.
const ANSWER = {
  id: "id-1",
  name: "Name",
  title: "Title",
  description: "",
  status: "to-do",
  priority: "low",
  projectId: "p1",
  workspaceId: "w1",
  taskId: "t1",
  position: 1,
  slug: "slug",
  icon: "Layout",
  elements: [],
  createdAt: "2026-01-01T00:00:00.000Z",
};

type Seen = { method: string; raw: string; url: URL; auth: string | null };

async function requestsOf(tool: Tool): Promise<Seen[]> {
  const seen: Seen[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        method: (init?.method ?? "GET").toUpperCase(),
        raw: String(input),
        url: new URL(String(input)),
        auth: new Headers(init?.headers).get("authorization"),
      });
      return Response.json(ANSWER);
    },
  );
  const result = await tool.call(argsFor(tool));
  expect(
    result.isError,
    `${tool.name} refused its sample arguments: ${result.content[0]?.text}`,
  ).toBeFalsy();
  return seen;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// Reads that the API serves as POST; they change nothing.
const READ_POSTS: Record<string, RegExp> = {
  query_tasks: /^\/api\/task-query$/,
  draft_project_update: /^\/api\/project-update\/project\/[^/]+\/draft$/,
};

// Tools that answer from the server's own tool list and call no route.
const LOCAL_TOOLS = new Set(["search_tools"]);

describe("every MCP tool", () => {
  it.each(tools.map((tool) => [tool.name, tool] as const))(
    "%s calls only the API, as the caller, on the route it names",
    async (name, tool) => {
      const seen = await requestsOf(tool);
      if (LOCAL_TOOLS.has(name)) expect(seen).toEqual([]);
      else expect(seen.length).toBeGreaterThan(0);
      for (const request of seen) {
        expect(request.url.origin).toBe(API);
        expect(request.auth).toBe(`Bearer ${TOKEN}`);
        // Hostile ids stay inside their own path segment or query value:
        // the URL as written has no dot segment, extra query or fragment.
        expect(request.raw).not.toContain("/..");
        expect(request.raw).not.toContain("#");
        expect(request.raw.split("?").length).toBeLessThanOrEqual(2);
        expect(request.url.pathname.startsWith("/api/")).toBe(true);
        expect(request.url.searchParams.has("injected")).toBe(false);
      }
    },
  );

  it.each(tools.map((tool) => [tool.name, tool] as const))(
    "%s has safety hints that match its requests",
    async (name, tool) => {
      const seen = await requestsOf(tool);
      const hints = mcpToolAnnotations(name);
      const writes = seen.filter(
        (request) =>
          request.method !== "GET" &&
          !READ_POSTS[name]?.test(request.url.pathname),
      );
      // A host may run a read-only tool without asking: it must only read.
      if (hints.readOnlyHint) expect(writes).toEqual([]);
      // And a tool that only reads says so.
      else expect(writes.length).toBeGreaterThan(0);
      if (/^(delete|remove)_/.test(name)) {
        expect(hints.destructiveHint).toBe(true);
      }
      // Adding one thing is not destructive just because of its name.
      if (/^(create|add)_/.test(name)) {
        expect(hints.destructiveHint).toBe(false);
      }
      expect(hints.readOnlyHint && hints.destructiveHint).toBe(false);
      // Only starting an agent can reach beyond this Margaya instance.
      expect(hints.openWorldHint).toBe(name === "run_agent");
    },
  );
});

describe("MCP tool answers", () => {
  const getProject = tools.find((tool) => tool.name === "get_project") as Tool;

  it("refuses an answer that announces more than the ceiling", async () => {
    let cancelled = false;
    vi.stubGlobal("fetch", async () => {
      const body = new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      });
      return new Response(body, {
        headers: { "content-length": String(MAX_API_RESPONSE_BYTES + 1) },
      });
    });
    const result = await getProject.call({ id: "p1" });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("larger than 8 MB");
    expect(cancelled).toBe(true);
  });

  it("stops reading an unannounced answer at the ceiling", async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    let sent = 0;
    let cancelled = false;
    vi.stubGlobal("fetch", async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          sent += chunk.byteLength;
          controller.enqueue(chunk);
        },
        cancel() {
          cancelled = true;
        },
      });
      return new Response(body);
    });
    const result = await getProject.call({ id: "p1" });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("larger than 8 MB");
    expect(cancelled).toBe(true);
    // It gave up just past the ceiling instead of draining the stream.
    expect(sent).toBeLessThanOrEqual(MAX_API_RESPONSE_BYTES + 2 * chunk.length);
  });

  it("passes an answer under the ceiling through whole", async () => {
    const big = { id: "p1", name: "x".repeat(2 * 1024 * 1024) };
    vi.stubGlobal("fetch", async () => Response.json(big));
    const result = await getProject.call({ id: "p1" });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual(big);
  });
});

describe("the MCP tool files", () => {
  const source = (path: string) =>
    readFileSync(
      fileURLToPath(new URL(`../../apps/api/src/mcp/${path}`, import.meta.url)),
      "utf8",
    );
  const imports = (text: string) =>
    [...text.matchAll(/^import[\s\S]*?from\s+"([^"]+)";/gm)].map(
      (match) => match[1],
    );

  it("reach the data only through the API: no database, controller or auth imports", () => {
    expect(imports(source("tools.ts")).sort()).toEqual([
      "../project/features",
      "../task-query/schema",
      "./annotations",
      "./customer-tools",
      "./engineering-import-tools",
      "./lot-tools",
      "./machine-tools",
      "./output",
      "./people-skill-tools",
      "./planning-tools",
      "./purchasing-tools",
      "./record-tools",
      "./sales-order-tools",
      "./sales-quote-tools",
      "./service-job-tools",
      "./service-unit-tools",
      "./tasks",
      "./tool-search-tools",
      "./work-instruction-tools",
      "./work-order-tools",
      "zod",
    ]);
    expect(imports(source("customer-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("lot-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("engineering-import-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("machine-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("planning-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("people-skill-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("purchasing-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("sales-quote-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("service-job-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("service-unit-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("work-instruction-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("work-order-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("tool-search-tools.ts"))).toEqual(["zod"]);
    expect(imports(source("tasks.ts"))).toEqual([
      "@modelcontextprotocol/server",
    ]);
    expect(imports(source("annotations.ts"))).toEqual([]);
    expect(imports(source("output.ts"))).toEqual(["zod"]);
  });

  it("build every description from fixed text", () => {
    for (const tool of tools) {
      expect(tool.description.length, tool.name).toBeGreaterThan(10);
      expect(tool.description.length, tool.name).toBeLessThan(2_000);
    }
    // The catalog is the same whoever asks and whatever the API answers.
    const again = catalog();
    expect(again.map((tool) => [tool.name, tool.description])).toEqual(
      tools.map((tool) => [tool.name, tool.description]),
    );
    expect(new Set(tools.map((tool) => tool.name)).size).toBe(tools.length);
  });
});
