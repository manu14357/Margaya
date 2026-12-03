import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AuthService } from "./auth/auth-service.js";
import { readServerConfig, type ServerConfig } from "./config.js";
import { MargayaClient } from "./margaya/client.js";
import { registerTools } from "./tools/register.js";

const require = createRequire(import.meta.url);
const { version: packageVersion } = require("../package.json") as {
  version: string;
};

/**
 * The stdio server. Its settings come from environment variables only
 * (config.ts); pass `config` to build one for a test.
 */
export function createMcpServer(
  config: ServerConfig = readServerConfig(),
): McpServer {
  const { baseUrl, clientId, apiKey } = config;
  const auth = new AuthService({ baseUrl, clientId, apiKey });
  const client = new MargayaClient({ baseUrl, auth });
  const server = new McpServer({
    name: "margaya-mcp",
    version: packageVersion,
  });
  registerTools(server, { client });
  return server;
}
