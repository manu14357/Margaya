// The server's whole configuration comes from environment variables, read
// once at start. Nothing is taken from command-line arguments, and no
// message here repeats a value that may hold a secret.

export const DEFAULT_API_URL = "http://localhost:1337";
export const DEFAULT_CLIENT_ID = "margaya-mcp";

export type ServerConfig = {
  baseUrl: string;
  clientId: string;
  apiKey?: string;
  /** Lines for stderr: what was assumed, and what deserves a second look. */
  notices: string[];
};

/** A setting the server cannot start with. Its message is safe to print. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

type Env = Record<string, string | undefined>;

function isLoopback(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    /^127(\.\d{1,3}){3}$/.test(host)
  );
}

/**
 * The API address as the client uses it: http or https only, no user name
 * or password, no trailing slash and no `/api` suffix.
 */
export function parseApiUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ConfigError(
      "MARGAYA_API_URL is not a valid address. Use the address of your Margaya API, for example https://margaya.example.com",
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(
      "MARGAYA_API_URL must start with https:// or http://",
    );
  }
  if (url.username || url.password) {
    throw new ConfigError(
      "MARGAYA_API_URL must not hold a user name or password. Put the API key in MARGAYA_API_KEY",
    );
  }
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/api$/, "");
  url.search = "";
  url.hash = "";
  return url;
}

function baseUrlOf(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export function readServerConfig(env: Env = process.env): ServerConfig {
  const notices: string[] = [];

  const rawUrl = env.MARGAYA_API_URL?.trim();
  if (!rawUrl) {
    notices.push(
      `MARGAYA_API_URL is not set: using ${DEFAULT_API_URL}. Set it to the address of your Margaya API.`,
    );
  }
  const url = parseApiUrl(rawUrl || DEFAULT_API_URL);
  if (
    url.protocol === "http:" &&
    !isLoopback(url.hostname) &&
    env.MARGAYA_MCP_ALLOW_INSECURE_HTTP !== "true"
  ) {
    notices.push(
      `MARGAYA_API_URL uses plain http to ${url.host}: the API key or sign-in token travels unencrypted. Use https, or set MARGAYA_MCP_ALLOW_INSECURE_HTTP=true if this is a private network you trust.`,
    );
  }

  const apiKey = env.MARGAYA_API_KEY?.trim() || undefined;
  // Not a check of the key's form: only of what a request header can carry.
  // Without it the runtime's own error would repeat the key.
  if (apiKey && /[^\x20-\x7e]/.test(apiKey)) {
    throw new ConfigError(
      "MARGAYA_API_KEY holds a character that cannot be sent in a request (often a stray line break). Paste the key again",
    );
  }
  if (!apiKey) {
    notices.push(
      "MARGAYA_API_KEY is not set: the first tool call asks you to sign in in the browser, unless a sign-in is already saved. Set MARGAYA_API_KEY where no browser is available.",
    );
  }

  return {
    baseUrl: baseUrlOf(url),
    clientId: env.MARGAYA_MCP_CLIENT_ID?.trim() || DEFAULT_CLIENT_ID,
    ...(apiKey ? { apiKey } : {}),
    notices,
  };
}
