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

const call = (args: unknown) => {
  const tool = tools.get("list_people_skills");
  if (!tool) throw new Error("list_people_skills is not registered");
  return tool(args);
};

// What the API's matrix may carry, more than the tool lets out.
const matrix = {
  skills: [
    { id: "s1", name: "Forklift", description: "secret description" },
    { id: "s2", name: "TIG welding" },
  ],
  people: [
    {
      id: "u1",
      name: "Ada",
      email: "ada@example.test",
      title: "Welder",
      phone: "+1 555",
      skills: [
        {
          skillId: "s1",
          level: 2,
          expiresOn: "2027-01-31",
          state: "valid",
          note: "private note",
        },
        { skillId: "s2", level: 3, expiresOn: null, state: "valid" },
      ],
    },
    {
      id: "u2",
      name: "Noah",
      skills: [
        { skillId: "s2", level: 1, expiresOn: "2026-12-20", state: "expiring" },
      ],
    },
  ],
  truncated: false,
};

let apiFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  apiFetch = vi.fn(async () => Response.json(matrix));
  vi.stubGlobal("fetch", apiFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("list_people_skills", () => {
  it("is registered read-only and identical to the stdio package's file", () => {
    expect(tools.has("list_people_skills")).toBe(true);
    expect(mcpToolAnnotations("list_people_skills")).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
    });
    const root = resolve(__dirname, "../..");
    expect(
      readFileSync(
        resolve(root, "apps/api/src/mcp/people-skill-tools.ts"),
        "utf8",
      ),
    ).toBe(
      readFileSync(
        resolve(root, "packages/mcp/src/tools/people-skill-tools.ts"),
        "utf8",
      ),
    );
  });

  it("reads the matrix with the filters and lets out names and skills only", async () => {
    const result = await call({
      workspaceId: "ws 1",
      departmentId: "d1",
      workCenterId: "wc1",
    });
    expect(result.isError).toBeFalsy();
    const [input, init] = apiFetch.mock.calls[0] ?? [];
    const url = new URL(String(input));
    expect(url.pathname).toBe("/api/people/ws%201/skills/matrix");
    expect(url.searchParams.get("departmentId")).toBe("d1");
    expect(url.searchParams.get("workCenterId")).toBe("wc1");
    expect((init as RequestInit).method).toBe("GET");

    const text = result.content[0]?.text ?? "";
    for (const leak of [
      "ada@example.test",
      "Welder",
      "+1 555",
      "private note",
      "secret description",
    ]) {
      expect(text).not.toContain(leak);
    }
    expect(JSON.parse(text)).toEqual({
      skills: [
        { id: "s1", name: "Forklift" },
        { id: "s2", name: "TIG welding" },
      ],
      people: [
        {
          id: "u1",
          name: "Ada",
          skills: [
            {
              id: "s1",
              name: "Forklift",
              level: 2,
              expiresOn: "2027-01-31",
              state: "valid",
            },
            {
              id: "s2",
              name: "TIG welding",
              level: 3,
              expiresOn: null,
              state: "valid",
            },
          ],
        },
        {
          id: "u2",
          name: "Noah",
          skills: [
            {
              id: "s2",
              name: "TIG welding",
              level: 1,
              expiresOn: "2026-12-20",
              state: "expiring",
            },
          ],
        },
      ],
      truncated: false,
    });
  });

  it("keeps only the people who have a named skill", async () => {
    const result = await call({ workspaceId: "ws1", skill: "fork" });
    const answer = JSON.parse(result.content[0]?.text ?? "{}");
    expect(answer.skills).toEqual([{ id: "s1", name: "Forklift" }]);
    expect(answer.people.map((one: { name: string }) => one.name)).toEqual([
      "Ada",
    ]);
  });

  it("passes the API's refusal on as an error", async () => {
    apiFetch.mockImplementation(async () =>
      Response.json({ message: "Not found" }, { status: 404 }),
    );
    const result = await call({ workspaceId: "ws1" });
    expect(result.isError).toBe(true);
  });
});
