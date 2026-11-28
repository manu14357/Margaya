// What an embed block may show inline, by URL. Only a fixed list of video
// players is framed (each on its own fixed player URL, never the pasted
// one), plus plain audio and video files in the browser's own player.
// Any other site stays a link: no arbitrary iframes and no HTML.

export type EmbedSource =
  | { kind: "frame"; provider: EmbedProvider; src: string }
  | { kind: "video" | "audio"; src: string };

export type EmbedProvider = "youtube" | "vimeo" | "loom" | "dailymotion";

/** Hosts the players load from; the page's frame-src must allow them. */
export const EMBED_FRAME_ORIGINS = [
  "https://www.youtube-nocookie.com",
  "https://player.vimeo.com",
  "https://www.loom.com",
  "https://www.dailymotion.com",
] as const;

const VIDEO_EXTENSIONS = ["mp4", "m4v", "webm", "ogv", "mov"];
const AUDIO_EXTENSIONS = [
  "mp3",
  "m4a",
  "aac",
  "wav",
  "oga",
  "ogg",
  "opus",
  "flac",
];

// Ids are checked against each provider's own alphabet, so nothing from the
// pasted URL but the id reaches the player URL.
const YOUTUBE_ID = /^[\w-]{6,20}$/;
const VIMEO_ID = /^\d{1,12}$/;
const VIMEO_HASH = /^[\da-f]{6,20}$/i;
const LOOM_ID = /^[\da-f]{16,40}$/i;
const DAILYMOTION_ID = /^[a-z\d]{5,12}$/i;

function parse(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^(?:www\.|m\.)/, "");
}

function youtube(url: URL): string | null {
  const host = hostOf(url);
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = parts[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id =
      url.searchParams.get("v") ??
      (["shorts", "live", "embed"].includes(parts[0] ?? "") ? parts[1] : null);
  } else return null;
  if (!id || !YOUTUBE_ID.test(id)) return null;
  const start = Number.parseInt(
    (url.searchParams.get("t") ?? url.searchParams.get("start") ?? "").replace(
      /s$/,
      "",
    ),
    10,
  );
  const query = Number.isFinite(start) && start > 0 ? `?start=${start}` : "";
  return `https://www.youtube-nocookie.com/embed/${id}${query}`;
}

function vimeo(url: URL): string | null {
  const host = hostOf(url);
  if (host !== "vimeo.com" && host !== "player.vimeo.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const index = parts.findIndex((part) => VIMEO_ID.test(part));
  const id = index >= 0 ? parts[index] : null;
  if (!id) return null;
  // Unlisted videos carry a hash, in the path or as `h`.
  const hash = parts[index + 1] ?? url.searchParams.get("h") ?? "";
  return `https://player.vimeo.com/video/${id}${
    VIMEO_HASH.test(hash) ? `?h=${hash}` : ""
  }`;
}

function loom(url: URL): string | null {
  if (hostOf(url) !== "loom.com") return null;
  const [kind, id] = url.pathname.split("/").filter(Boolean);
  if ((kind !== "share" && kind !== "embed") || !id || !LOOM_ID.test(id)) {
    return null;
  }
  return `https://www.loom.com/embed/${id}`;
}

function dailymotion(url: URL): string | null {
  const host = hostOf(url);
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | undefined;
  if (host === "dai.ly") id = parts[0];
  else if (host === "dailymotion.com") {
    const index = parts.indexOf("video");
    id = index >= 0 ? parts[index + 1] : undefined;
  } else return null;
  // A slug may follow the id: x8abc12_some-title.
  id = id?.split("_")[0];
  if (!id || !DAILYMOTION_ID.test(id)) return null;
  return `https://www.dailymotion.com/embed/video/${id}`;
}

function fileKind(url: URL): "video" | "audio" | null {
  const extension = url.pathname.split(".").pop()?.toLowerCase() ?? "";
  if (VIDEO_EXTENSIONS.includes(extension)) return "video";
  if (AUDIO_EXTENSIONS.includes(extension)) return "audio";
  return null;
}

const PROVIDERS: ReadonlyArray<[EmbedProvider, (url: URL) => string | null]> = [
  ["youtube", youtube],
  ["vimeo", vimeo],
  ["loom", loom],
  ["dailymotion", dailymotion],
];

/** How to show `url` inline, or null when it can only be a link. */
export function embedSourceFor(url: string): EmbedSource | null {
  const parsed = parse(url);
  if (!parsed) return null;
  for (const [provider, toSrc] of PROVIDERS) {
    const src = toSrc(parsed);
    if (src) return { kind: "frame", provider, src };
  }
  const kind = fileKind(parsed);
  return kind ? { kind, src: parsed.toString() } : null;
}

export function isEmbeddableUrl(url: string): boolean {
  return embedSourceFor(url) !== null;
}
