import { isIP } from "node:net";

// Which browser origins may read API responses with credentials.
//
// Configured origins (CORS_ORIGINS, else MARGAYA_CLIENT_URL) always decide.
// Without them, production refuses every cross-origin request. Development
// reflects any origin only while the API listens on a loopback address
// (MARGAYA_LISTEN_HOST), where no other machine can reach it; a development
// server reachable from the network falls back to the default web app
// address, the one sign-in already trusts, so a page elsewhere can't read
// a signed-in developer's data.

const DEFAULT_CLIENT_ORIGIN = "http://localhost:5173";

type CorsEnv = Partial<
  Record<
    "CORS_ORIGINS" | "MARGAYA_CLIENT_URL" | "MARGAYA_LISTEN_HOST" | "NODE_ENV",
    string
  >
>;

/** The address the API listens on, or undefined for every interface. */
export function listenHost(env: CorsEnv = process.env): string | undefined {
  return env.MARGAYA_LISTEN_HOST?.trim() || undefined;
}

export function isLoopbackHost(host: string | undefined): boolean {
  if (!host) return false;
  const bare = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (bare === "localhost") return true;
  if (isIP(bare) === 4) return bare.startsWith("127.");
  if (isIP(bare) === 6) return bare === "::1" || bare === "0:0:0:0:0:0:0:1";
  return false;
}

export type CorsPolicy = {
  /** The Access-Control-Allow-Origin value for a request origin, or null. */
  allow: (origin: string | undefined) => string | null;
  /** Said once at startup when cross-origin requests are all refused. */
  warning?: string;
};

export function corsPolicy(env: CorsEnv = process.env): CorsPolicy {
  const configured = [env.CORS_ORIGINS, env.MARGAYA_CLIENT_URL]
    .find((value) => value?.trim())
    ?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (configured?.length) {
    return {
      allow: (origin) =>
        origin && configured.includes(origin) ? origin : null,
    };
  }

  if (env.NODE_ENV === "production") {
    return {
      allow: () => null,
      warning:
        "[cors] Neither CORS_ORIGINS nor MARGAYA_CLIENT_URL is set, so cross-origin requests are refused. Same-origin deployments (the bundled image) are unaffected; set MARGAYA_CLIENT_URL if the web app is served from another origin.",
    };
  }

  // Reflecting an arbitrary origin alongside credentials lets any site read
  // authenticated responses: only safe when nothing but this machine can
  // reach the server.
  if (isLoopbackHost(listenHost(env))) {
    return { allow: (origin) => origin || "*" };
  }

  return {
    allow: (origin) => (origin === DEFAULT_CLIENT_ORIGIN ? origin : null),
  };
}
