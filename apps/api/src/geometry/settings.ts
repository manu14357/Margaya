import { cadFormatOf } from "../model-conversion/geometry/kernel";
import { modelExtensionOf } from "../model-conversion/settings";
import { parsePositiveInt } from "../storage/s3";
import { normalizeApiServerUrl } from "../utils/openapi-spec";

// The optional geometry service. The address being set is the switch:
// without it files are converted by the API itself or read in the browser.

export type GeometrySettings = {
  /** Without a trailing slash. */
  url: string;
  token: string;
  timeoutMs: number;
};

const warned = new Set<string>();
function warnOnce(message: string) {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message);
}

function httpUrl(name: string): URL | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:") return url;
  } catch {
    // Reported below.
  }
  warnOnce(`[geometry] ${name} is not an http or https address; ignored.`);
  return null;
}

/** The service's settings, or null when it is off. */
export function geometrySettings(): GeometrySettings | null {
  const url = httpUrl("GEOMETRY_SERVICE_URL");
  if (!url) return null;
  const token = process.env.GEOMETRY_SERVICE_TOKEN?.trim() ?? "";
  if (!token) {
    warnOnce(
      "[geometry] GEOMETRY_SERVICE_TOKEN is empty; the geometry service stays off.",
    );
    return null;
  }
  return {
    url: url.href.replace(/\/+$/, ""),
    token,
    timeoutMs:
      parsePositiveInt(process.env.GEOMETRY_TIMEOUT_SECONDS, 600) * 1000,
  };
}

/**
 * This API as the geometry service reaches it, ending in /api. Inside one
 * network that is often not the public address.
 */
export function geometrySourceBase(): string {
  const url =
    httpUrl("GEOMETRY_SOURCE_URL")?.href ||
    process.env.MARGAYA_API_URL ||
    `http://localhost:${process.env.PORT || 1337}`;
  return normalizeApiServerUrl(url);
}

/** Whether the geometry service, when it is on, reads this file. */
export function geometryReads(file: { fileName: string; kind?: string }) {
  if (file.kind !== undefined && file.kind !== "file") return false;
  return (
    cadFormatOf(modelExtensionOf(file.fileName)) !== null &&
    geometrySettings() !== null
  );
}
