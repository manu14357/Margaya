import { isDisallowedAddress } from "./assert-public-destination";
import {
  extractPageTitle,
  fetchHtmlHead,
  pageTitleLimits,
} from "./fetch-page-title";

// Link-card metadata from a public page's HTML head: Open Graph and Twitter
// card tags, the description meta tag and the icon link. Everything read is
// untrusted text; URLs are resolved against the page, kept only when http(s)
// and not aimed at a private address literal (a viewer's browser loads them).

export const PAGE_METADATA_LIMITS = {
  title: 300,
  description: 500,
  siteName: 100,
  url: 2048,
};

export type PageMetadata = {
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  iconUrl: string | null;
  imageUrl: string | null;
};

type Tag = Record<string, string>;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const value =
        code[1] === "x" || code[1] === "X"
          ? Number.parseInt(code.slice(2), 16)
          : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

/** The attributes of every `<name …>` tag, names lower-cased, values decoded. */
function tagsNamed(html: string, name: "meta" | "link"): Tag[] {
  const tags: Tag[] = [];
  for (const match of html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "gi"))) {
    const attributes: Tag = {};
    for (const pair of (match[1] ?? "").matchAll(
      /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g,
    )) {
      const key = (pair[1] ?? "").toLowerCase();
      if (!(key in attributes)) {
        attributes[key] = decode(pair[2] ?? pair[3] ?? pair[4] ?? "");
      }
    }
    tags.push(attributes);
  }
  return tags;
}

function oneLine(value: string | undefined, max: number): string | null {
  if (!value) return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** An absolute, public http(s) URL, or null. */
function resolveUrl(value: string | undefined, base: URL): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (isDisallowedAddress(url.hostname)) return null;
    const href = url.toString();
    return href.length <= PAGE_METADATA_LIMITS.url ? href : null;
  } catch {
    return null;
  }
}

/** The first meta content among the given property or name keys. */
function metaContent(metas: Tag[], keys: string[]): string | undefined {
  for (const key of keys) {
    const found = metas.find(
      (meta) =>
        (meta.property ?? meta.name ?? "").toLowerCase() === key &&
        meta.content,
    );
    if (found) return found.content;
  }
  return undefined;
}

function iconHref(links: Tag[]): string | undefined {
  const rels = (link: Tag) => (link.rel ?? "").toLowerCase().split(/\s+/);
  const icons = links.filter(
    (link) => link.href && rels(link).includes("icon"),
  );
  // A plain icon first; apple-touch-icon only when there is nothing else.
  return (
    icons.find((link) => !rels(link).some((rel) => rel.startsWith("apple")))
      ?.href ??
    icons[0]?.href ??
    links.find((link) => link.href && rels(link).includes("apple-touch-icon"))
      ?.href
  );
}

/** Card metadata from an HTML head read from `pageUrl`. */
export function extractPageMetadata(html: string, pageUrl: URL): PageMetadata {
  const metas = tagsNamed(html, "meta");
  const links = tagsNamed(html, "link");
  const title =
    oneLine(
      metaContent(metas, ["og:title", "twitter:title"]),
      PAGE_METADATA_LIMITS.title,
    ) ??
    oneLine(extractPageTitle(html) ?? undefined, PAGE_METADATA_LIMITS.title);
  return {
    url: pageUrl.toString(),
    title,
    description: oneLine(
      metaContent(metas, [
        "og:description",
        "description",
        "twitter:description",
      ]),
      PAGE_METADATA_LIMITS.description,
    ),
    siteName: oneLine(
      metaContent(metas, ["og:site_name", "application-name"]),
      PAGE_METADATA_LIMITS.siteName,
    ),
    iconUrl:
      resolveUrl(iconHref(links), pageUrl) ??
      resolveUrl("/favicon.ico", pageUrl),
    imageUrl: resolveUrl(
      metaContent(metas, [
        "og:image:secure_url",
        "og:image",
        "og:image:url",
        "twitter:image",
        "twitter:image:src",
      ]),
      pageUrl,
    ),
  };
}

/** Reads a public page's head and returns its card metadata. */
export async function fetchPageMetadata(rawUrl: string): Promise<PageMetadata> {
  const { html, url } = await fetchHtmlHead(
    rawUrl,
    /<\/head>/i,
    pageTitleLimits.previewTimeoutMs,
  );
  return extractPageMetadata(html, url);
}
