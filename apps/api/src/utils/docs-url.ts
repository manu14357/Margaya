/**
 * Where the public documentation lives. Margaya has no domain of its own, so
 * the default is the project's GitHub Pages site. Instances that host the
 * docs elsewhere set MARGAYA_DOCS_URL.
 *
 * Keep this in step with DEFAULT_SITE_URL in apps/site/lib/site-url.ts (plus
 * /docs); a site test checks they match.
 */
export const DEFAULT_DOCS_URL = "https://manu14357.github.io/Margaya/docs";

/** The docs root, or a page under it ("/core/integrations/mcp"). */
export function docsUrl(page = ""): string {
  const base = process.env.MARGAYA_DOCS_URL?.trim() || DEFAULT_DOCS_URL;
  return `${base.replace(/\/+$/, "")}${page}`;
}
