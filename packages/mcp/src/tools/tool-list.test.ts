import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { ServerConfig } from "../config.js";
import { createMcpServer } from "../server.js";

// What an MCP client is shown (names, descriptions, input and output
// schemas, hints) is part of what a person approved when they added the
// server. It is fixed per package version: tool-list.snapshot.json records
// it, and this test fails when it changes while the version stays the same.
// After a wanted change: bump "version" in package.json and server.json,
// then run `pnpm --filter @margaya/mcp snapshot:tools`.

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const SNAPSHOT = path.join(ROOT, "tool-list.snapshot.json");

type Snapshot = {
  version: string;
  sha256: string;
  tools: Record<string, string>;
};

const readJson = <T>(file: string) =>
  JSON.parse(readFileSync(path.join(ROOT, file), "utf8")) as T;

/** JSON with object keys in a fixed order, so equal lists hash equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** The tool list exactly as a client receives it from `tools/list`. */
async function listedTools(config: ServerConfig) {
  const server = createMcpServer(config);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "snapshot", version: "0.0.0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const tools = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined);
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor);
  await client.close();
  await server.close();
  return tools.sort((a, b) => (a.name < b.name ? -1 : 1));
}

async function currentSnapshot(
  config: ServerConfig,
): Promise<Omit<Snapshot, "version">> {
  const tools = await listedTools(config);
  return {
    sha256: sha256(canonical(tools)),
    tools: Object.fromEntries(
      tools.map((tool) => [tool.name, sha256(canonical(tool)).slice(0, 16)]),
    ),
  };
}

const CONFIG: ServerConfig = {
  baseUrl: "https://margaya.example.com",
  clientId: "margaya-mcp",
  apiKey: "the-api-key",
  notices: [],
};

describe("the tool list", () => {
  it("is the one recorded for this version", async () => {
    const { version } = readJson<{ version: string }>("package.json");
    const saved = readJson<Snapshot>("tool-list.snapshot.json");
    const current = await currentSnapshot(CONFIG);

    const names = new Set([
      ...Object.keys(saved.tools),
      ...Object.keys(current.tools),
    ]);
    const changed = [...names]
      .filter((name) => saved.tools[name] !== current.tools[name])
      .sort();
    const same = current.sha256 === saved.sha256;

    if (process.env.UPDATE_TOOL_SNAPSHOT === "1") {
      if (!same && version === saved.version) {
        throw new Error(
          `The tool list changed (${changed.join(", ")}) but the version is still ${version}. Bump "version" in package.json and server.json first, then record the list again.`,
        );
      }
      if (!same) {
        writeFileSync(
          SNAPSHOT,
          `${JSON.stringify({ version, ...current }, null, "\t")}\n`,
        );
      }
      return;
    }

    if (same) return;
    throw new Error(
      version === saved.version
        ? `The tool list changed (${changed.join(", ")}) but the version is still ${version}. Bump "version" in package.json and server.json, then run: pnpm --filter @margaya/mcp snapshot:tools`
        : `The tool list changed (${changed.join(", ")}) since version ${saved.version}. Record it for ${version} with: pnpm --filter @margaya/mcp snapshot:tools`,
    );
  });

  it("does not depend on the server it talks to or on who signs in", async () => {
    const other = await currentSnapshot({
      baseUrl: "http://localhost:1337",
      clientId: "another-client",
      notices: [],
    });
    expect(other).toEqual(await currentSnapshot(CONFIG));
  });

  it("gives every tool a description, a hint set and an object input schema", async () => {
    for (const tool of await listedTools(CONFIG)) {
      expect(tool.name, tool.name).toMatch(/^[a-z][a-z0-9_]{1,63}$/);
      expect(tool.description?.length ?? 0, tool.name).toBeGreaterThan(10);
      expect(tool.inputSchema.type, tool.name).toBe("object");
      expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe("boolean");
      expect(typeof tool.annotations?.destructiveHint, tool.name).toBe(
        "boolean",
      );
    }
  });

  it("is published with provenance, from an allow-list, with no install scripts", () => {
    const manifest = readJson<{
      files: string[];
      publishConfig: Record<string, unknown>;
      scripts: Record<string, string>;
    }>("package.json");
    expect(manifest.publishConfig).toEqual({
      access: "public",
      provenance: true,
    });
    expect(manifest.files).toEqual(["dist", "README.md", "LICENSE"]);
    for (const hook of ["preinstall", "install", "postinstall", "prepare"]) {
      expect(manifest.scripts[hook], hook).toBeUndefined();
    }

    const workflow = readFileSync(
      path.join(ROOT, "../../.github/workflows/publish-mcp.yml"),
      "utf8",
    );
    // Read-only by default; only the two publishing jobs may ask for a token.
    expect(workflow).toContain("permissions:\n  contents: read\n");
    expect(workflow.match(/id-token: write/g)).toHaveLength(2);
    expect(workflow).toContain("npm publish --access public --provenance");
  });

  it("carries the same version in package.json and server.json", () => {
    const { version } = readJson<{ version: string }>("package.json");
    const registry = readJson<{
      version: string;
      packages: { version: string }[];
    }>("server.json");
    expect(registry.version).toBe(version);
    expect(registry.packages.map((entry) => entry.version)).toEqual([version]);
  });
});
