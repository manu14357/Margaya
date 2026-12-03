import { stdin as input } from "node:process";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, readServerConfig } from "./config.js";
import { runInstall } from "./install/index.js";
import { createMcpServer } from "./server.js";

const SERVE_ALIASES = new Set(["serve", "server", "stdio", "run"]);

export async function runCli(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === "-h" || argv[0] === "--help" || argv[0] === "help") {
    printMainHelp();
    return;
  }
  if (argv[0] === "install" || argv[0] === "setup") {
    await runInstall(argv.slice(1));
    return;
  }
  if (argv[0] !== undefined) {
    if (SERVE_ALIASES.has(argv[0])) {
      await startMcpServer();
      return;
    }
    console.error(`Unknown command: ${argv[0]}`);
    printMainHelp();
    process.exitCode = 1;
    return;
  }
  if (input.isTTY) {
    await runInstall([]);
    return;
  }
  await startMcpServer();
}

// stdout carries the protocol, so every word for a person goes to stderr.
async function startMcpServer(): Promise<void> {
  let config: ReturnType<typeof readServerConfig>;
  try {
    config = readServerConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(`[margaya-mcp] ${error.message}`);
    process.exitCode = 1;
    return;
  }
  for (const notice of config.notices) console.error(`[margaya-mcp] ${notice}`);
  const server = createMcpServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function printMainHelp(): void {
  console.log(`margaya-mcp: Margaya MCP server (stdio transport)

Usage:
  npx @margaya/mcp       Interactive installer (terminal only; no global install)
  margaya-mcp            Same: installer in a TTY; MCP server when stdin is piped
  margaya-mcp install    Register in Cursor / Claude / a custom path (explicit)
  margaya-mcp serve      Run the MCP server (use from a terminal to test stdio)
  margaya-mcp help

Options:
  -h, --help             Show this help

MCP clients (Cursor, etc.) run this process with a pipe, so they get the server.
In a normal terminal, the default is the interactive installer.

See also: margaya-mcp install --help
`);
}
