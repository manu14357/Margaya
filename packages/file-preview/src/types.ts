import type { DetectedFile } from "./detect";

/**
 * A file to preview. `load` wins over `url`: hosts with their own transport
 * (an archive entry, a desktop file handle) hand the bytes over directly.
 * Keep the object stable between renders; the preview reloads when `url`,
 * `name`, `size` or `mimeType` change.
 */
export type PreviewSource = {
  name: string;
  mimeType?: string;
  size?: number;
  url?: string;
  /** Sent with `fetch(url)`; default "same-origin". */
  credentials?: RequestCredentials;
  load?: (signal: AbortSignal) => Promise<Blob | ArrayBuffer>;
  /**
   * A 3D model the host already converted: a binary glTF shown instead of
   * the file, which is read only when this one can't be.
   */
  webModel?: { url: string };
  /** A picture of a 3D model, for a browser that can't draw it. */
  poster?: string | null;
};

/** What a renderer receives once its file is ready. */
export type RendererProps = {
  source: PreviewSource;
  file: DetectedFile;
  /** Playable or displayable address: image, video and audio kinds. */
  url?: string;
  /** The file's bytes: every other kind. */
  bytes?: Uint8Array;
  /** Only the first part of the file was read. */
  truncated: boolean;
  /** `bytes` are the source's web model, not the file. */
  webModel?: boolean;
};
