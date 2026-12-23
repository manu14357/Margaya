import type { LandingLinks } from "@margaya/landing";
import { featurePath } from "@/lib/features";
import { BASE_PATH, sitePath } from "@/lib/site-url";

const GITHUB_URL = "https://github.com/manu14357/Margaya";

/**
 * Every href the shared landing components render on the public site, with
 * the base path in front (see lib/site-url.ts).
 */
export const siteLinks: LandingLinks = {
  home: sitePath("/"),
  // There is no hosted service, so "Get started" leads to the self-host
  // guide and the navbar leaves out Sign in.
  signUp: sitePath("/docs/core/installation"),
  selfHost: sitePath("/docs/core/installation"),
  docs: sitePath("/docs/core"),
  apiReference: sitePath("/docs/api-reference/introduction"),
  manufacturingGuide: sitePath("/docs/core/manufacturing"),
  github: GITHUB_URL,
  features: {
    plan: sitePath(featurePath("plan")),
    views: sitePath(featurePath("views")),
    ai: sitePath(featurePath("ai")),
    docs: sitePath(featurePath("docs")),
    automate: sitePath(featurePath("automate")),
    manufacturing: sitePath(featurePath("manufacturing")),
    selfHost: sitePath(featurePath("self-host")),
  },
  site: {
    download: sitePath("/download"),
    changelog: `${GITHUB_URL}/releases`,
    roadmap: `${GITHUB_URL}/issues`,
    guides: sitePath("/guides"),
    press: sitePath("/press"),
    privacy: sitePath("/privacy"),
    terms: sitePath("/terms"),
    freeForever: sitePath("/free-forever"),
    license: `${GITHUB_URL}/blob/main/LICENSE`,
    commercial: `${GITHUB_URL}/blob/main/COMMERCIAL.md`,
  },
  assetBase: BASE_PATH,
};
