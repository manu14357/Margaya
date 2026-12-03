import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";
import {
  basePathOf,
  DEFAULT_SITE_URL,
  DEV_SITE_URL,
  resolveSiteUrl,
} from "./lib/site-url";

/**
 * The site ships as a static export. `next dev` enforces the export rules by
 * throwing, which answers HTTP 500 for any dynamic path that is not in
 * generateStaticParams (for example an unknown /guides/<slug>). The dev
 * server therefore runs as a regular server, where `dynamicParams = false`
 * answers 404 exactly like the exported files; `next build` still exports.
 *
 * MARGAYA_SITE_URL is where the export will be published (see
 * lib/site-url.ts); its path becomes the basePath. `next dev` serves the
 * root of localhost:3001 unless it is set.
 */
export default function nextConfig(phase: string): NextConfig {
  const dev = phase === PHASE_DEVELOPMENT_SERVER;
  const siteUrl = resolveSiteUrl(
    process.env.MARGAYA_SITE_URL,
    dev ? DEV_SITE_URL : DEFAULT_SITE_URL,
  );
  const basePath = basePathOf(siteUrl);
  return {
    output: dev ? undefined : "export",
    ...(basePath ? { basePath } : {}),
    env: { MARGAYA_SITE_URL: siteUrl },
    images: {
      unoptimized: true,
    },
    reactStrictMode: true,
    // @margaya/landing ships TypeScript source; Next compiles it with the app.
    transpilePackages: ["@margaya/landing"],
  };
}
