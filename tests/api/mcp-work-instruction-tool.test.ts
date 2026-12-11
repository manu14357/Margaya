import { readFileSync } from "node:fs";
import path from "node:path";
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

const call = (args: unknown) => {
  const tool = tools.get("get_work_instruction");
  if (!tool) throw new Error("get_work_instruction is not registered");
  return tool(args);
};

const BASE = "/api/work-instructions/ws%201/instructions";
const instruction = {
  id: "wi1",
  number: "WI-00012",
  name: "Fit the pump",
  createdBy: "Ada",
  versions: [
    { id: "v2", version: 2, status: "draft" },
    { id: "v1", version: 1, status: "published", publishedBy: "Ada" },
  ],
};
const answers: Record<string, unknown> = {
  [`${BASE}/wi1`]: instruction,
  [`${BASE}/wi1/versions/v1`]: {
    id: "v1",
    version: 1,
    status: "published",
    steps: [
      {
        id: "s1",
        title: "Read",
        content: "Slowly",
        secret: "later field",
        media: [
          {
            kind: "image",
            caption: null,
            file: { fileName: "a.png", url: "/private" },
          },
        ],
      },
    ],
  },
  [BASE]: {
    instructions: [
      { id: "other", number: "WI-000121" },
      { id: "wi1", number: "WI-00012" },
    ],
  },
};

let asked: string[] = [];

beforeEach(() => {
  asked = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      const { pathname } = new URL(String(input));
      asked.push(pathname);
      return pathname in answers
        ? Response.json(answers[pathname])
        : new Response("Not found", { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("get_work_instruction", () => {
  it("only reads", () => {
    expect(mcpToolAnnotations("get_work_instruction")).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
  });

  it("answers the published version with its steps, and only known fields", async () => {
    const result = await call({ workspaceId: "ws 1", instructionId: "wi1" });
    const text = result.content[0]?.text ?? "";
    expect(JSON.parse(text)).toMatchObject({
      number: "WI-00012",
      version: {
        version: 1,
        steps: [
          {
            number: 1,
            title: "Read",
            media: [{ kind: "image", fileName: "a.png" }],
          },
        ],
      },
    });
    for (const hidden of ["later field", "/private", "Ada"]) {
      expect(text).not.toContain(hidden);
    }
  });

  it("finds one by its exact number", async () => {
    await call({ workspaceId: "ws 1", number: "wi-00012" });
    expect(asked).toEqual([BASE, `${BASE}/wi1`, `${BASE}/wi1/versions/v1`]);
    const missing = await call({ workspaceId: "ws 1", number: "WI-9" });
    expect(missing.isError).toBe(true);
  });

  it("is the same file in the API and the package", () => {
    const root = path.resolve(__dirname, "../..");
    const read = (file: string) =>
      readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");
    expect(read("packages/mcp/src/tools/work-instruction-tools.ts")).toBe(
      read("apps/api/src/mcp/work-instruction-tools.ts"),
    );
  });
});
