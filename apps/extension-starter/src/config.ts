import { fileURLToPath } from "node:url";

// Settings from the environment. The default spec is the one committed in
// this repository; point MARGAYA_OPENAPI at another file or URL to follow a
// different instance version.

export type StarterConfig = {
  baseUrl: string;
  apiKey: string;
  openapi: string;
};

const DEFAULT_SPEC = fileURLToPath(
  new URL("../../docs/openapi.json", import.meta.url),
);

export function readConfig(
  env: NodeJS.ProcessEnv = process.env,
): StarterConfig {
  const baseUrl = env.MARGAYA_URL?.trim();
  const apiKey = env.MARGAYA_API_KEY?.trim();
  if (!baseUrl || !apiKey) {
    throw new Error(
      "Set MARGAYA_URL (for example http://localhost:1337) and MARGAYA_API_KEY (Settings → Account → API keys).",
    );
  }
  const url = new URL(baseUrl);
  if (
    url.protocol !== "https:" &&
    url.hostname !== "localhost" &&
    url.hostname !== "127.0.0.1"
  ) {
    // An API key sent over plain HTTP can be read on the way.
    throw new Error("MARGAYA_URL must use https:// outside localhost.");
  }
  return {
    baseUrl: url.origin,
    apiKey,
    openapi: env.MARGAYA_OPENAPI?.trim() || DEFAULT_SPEC,
  };
}
