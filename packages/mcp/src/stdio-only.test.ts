import { readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMcpServer } from "./server.js";

// The package talks over stdin and stdout and nothing else. These tests
// fail if a network listener, an HTTP transport or a second place to read
// credentials from is added.

const SRC = path.dirname(fileURLToPath(import.meta.url));

function sourceFiles(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")
      ? [full]
      : [];
  });
}

const rel = (file: string) =>
  path.relative(SRC, file).split(path.sep).join("/");
const files = sourceFiles().map((file) => ({
  name: rel(file),
  text: readFileSync(file, "utf8"),
}));

/** The files in which `pattern` appears. */
const filesWith = (pattern: RegExp) =>
  files.filter((file) => pattern.test(file.text)).map((file) => file.name);

describe("stdio only", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("imports nothing that can accept a connection", () => {
    // A module name counts wherever it appears: import, require or import().
    const listeners =
      /["'](?:node:)?(?:http|https|http2|net|tls|dgram|cluster)["']|\bcreateServer\s*\(|\.listen\s*\(|WebSocketServer|server\/(?:sse|streamableHttp|express|webStandardStreamableHttp)|["'](?:express|hono|fastify|koa|ws)["']/;
    expect(filesWith(listeners)).toEqual([]);
  });

  it("starts the protocol only on the stdio transport", () => {
    expect(filesWith(/Transport\b/)).toEqual(["cli.ts"]);
    const cli = files.find((file) => file.name === "cli.ts")?.text ?? "";
    expect(cli.match(/new \w*Transport\(/g)).toEqual([
      "new StdioServerTransport(",
    ]);
  });

  it("opens no listener while it registers and serves tools", async () => {
    const netListen = vi.spyOn(net.Server.prototype, "listen");
    const httpCreate = vi.spyOn(http, "createServer");
    const fetchMock = vi.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      const server = createMcpServer({
        baseUrl: "https://margaya.example.com",
        clientId: "margaya-mcp",
        apiKey: "the-api-key",
        notices: [],
      });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "test", version: "0.0.0" });
      await Promise.all([
        server.connect(serverSide),
        client.connect(clientSide),
      ]);
      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThan(50);
      await client.close();
      await server.close();
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(netListen).not.toHaveBeenCalled();
    expect(httpCreate).not.toHaveBeenCalled();
    // Listing tools needs no request: nothing in the list comes from a server.
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("where credentials come from", () => {
  it("reads the server's settings in one file, from the environment", () => {
    // token-store reads XDG_CONFIG_HOME and install/targets APPDATA: both
    // only choose a folder.
    expect(filesWith(/process\.env/).sort()).toEqual([
      "auth/token-store.ts",
      "config.ts",
      "install/targets.ts",
    ]);
    expect(filesWith(/env\??\.MARGAYA_|env\[/).sort()).toEqual(["config.ts"]);
  });

  it("reads command-line arguments only to pick a command", () => {
    expect(filesWith(/process\.argv/)).toEqual(["cli.ts"]);
    const install = files.find((f) => f.name === "install/index.ts")?.text;
    // The installer has no option that takes a key.
    expect(install).not.toMatch(/--(?:api-)?key|--token|--secret/i);
  });

  it("reads files only for its own saved sign-in and the installer's target", () => {
    expect(filesWith(/\breadFile(?:Sync)?\b/).sort()).toEqual([
      "auth/token-store.ts",
      "install/index.ts",
    ]);
  });

  it("makes every request through the one helper that refuses redirects", () => {
    expect(filesWith(/\bfetch\s*\(/)).toEqual(["utils/http.ts"]);
    const http = files.find((f) => f.name === "utils/http.ts")?.text ?? "";
    expect(http.match(/\bfetch\s*\([^)]*\)/g)).toEqual([
      'fetch(url, { ...init, signal, redirect: "manual" })',
    ]);
  });

  it("writes to stdout only in the installer and the help text", () => {
    expect(
      filesWith(/console\.log|process\.stdout|stdout\.write/).sort(),
    ).toEqual(["cli.ts", "install/index.ts", "install/wizard.ts"]);
    const cli = files.find((file) => file.name === "cli.ts")?.text ?? "";
    const serve = cli.slice(cli.indexOf("async function startMcpServer"));
    expect(serve.slice(0, serve.indexOf("function printMainHelp"))).not.toMatch(
      /console\.log/,
    );
  });
});
