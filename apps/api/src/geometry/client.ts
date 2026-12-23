import { Agent, fetch as httpFetch, type RequestInit } from "undici";
import { z } from "zod";
import { type GeometrySettings, geometrySettings } from "./settings";
import {
  type Box,
  DIMENSION_KINDS,
  GeometryError,
  type GeometrySummary,
  type ModelDimension,
  type PartNode,
  type Vec3,
} from "./types";

// Talks to the geometry service. It gets one short-lived file address and
// answers with the results; it never gets a user's session or key. Its
// messages are for administrators, so only codes leave this file.

/** More than any answer needs; a broken service can't fill the memory. */
const MAX_ANSWER_BYTES = 256 * 1024 * 1024;
export const MAX_PARTS = 20_000;
const MAX_DIMENSIONS = 20_000;
const MAX_DEPTH = 64;

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const box = z.object({ min: vec3, max: vec3 });

type WireNode = {
  id: string;
  name?: string | null;
  colour?: string | null;
  shape?: string | null;
  count?: number;
  transform?: number[] | null;
  bounds?: Box | null;
  volumeMm3?: number | null;
  children?: WireNode[];
};
const wireNode: z.ZodType<WireNode> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(200),
    name: z.string().nullish(),
    colour: z.string().nullish(),
    shape: z.string().max(200).nullish(),
    count: z.number().int().min(1).optional(),
    transform: z.array(z.number()).length(16).nullish(),
    bounds: box.nullish(),
    volumeMm3: z.number().nullish(),
    children: z.array(wireNode).optional(),
  }),
);

const wireDimension = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(DIMENSION_KINDS),
  type: z.string().max(100).nullish(),
  text: z.string().nullish(),
  nominal: z.number().nullish(),
  upper: z.number().nullish(),
  lower: z.number().nullish(),
  unit: z.enum(["mm", "deg"]).nullish(),
  datums: z.array(z.string().max(100)).nullish(),
  modifiers: z.array(z.string().max(100)).nullish(),
  partIds: z.array(z.string().max(200)).nullish(),
  position: vec3.nullish(),
});

const wireResult = z.object({
  format: z.string().max(40).nullish(),
  bounds: box.nullish(),
  partCount: z.number().int().nullish(),
  triangles: z.number().int().nullish(),
  tree: wireNode.nullish(),
  pmi: z.array(wireDimension).max(MAX_DIMENSIONS).nullish(),
  mass: z
    .object({
      volumeMm3: z.number().nullish(),
      areaMm2: z.number().nullish(),
      centreOfGravity: vec3.nullish(),
    })
    .nullish(),
  warnings: z.array(z.object({ code: z.string() })).nullish(),
});

export type GeometryAnswer = {
  summary: GeometrySummary;
  tree: PartNode | null;
  dimensions: ModelDimension[];
  webModel: Uint8Array | null;
  thumbnail: Uint8Array | null;
};

const clean = (value: string | null | undefined, max: number) =>
  (value ?? "")
    .replace(/\p{Cc}+/gu, " ")
    .trim()
    .slice(0, max);

function partNode(
  node: WireNode,
  depth: number,
  budget: { left: number },
): PartNode {
  budget.left -= 1;
  if (budget.left < 0 || depth > MAX_DEPTH) {
    throw new GeometryError("too_large");
  }
  return {
    id: node.id,
    shape: node.shape ?? null,
    name: clean(node.name, 300),
    color:
      node.colour && /^#[0-9a-f]{6}$/i.test(node.colour) ? node.colour : null,
    count: node.count ?? 1,
    transform: node.transform ?? null,
    bounds: node.bounds ?? null,
    volumeMm3: node.volumeMm3 ?? null,
    children: (node.children ?? []).map((child) =>
      partNode(child, depth + 1, budget),
    ),
  };
}

/** The service's `result` part in this app's own shapes. */
export function readResult(
  raw: unknown,
): Omit<GeometryAnswer, "webModel" | "thumbnail"> {
  const parsed = wireResult.safeParse(raw);
  if (!parsed.success) throw new GeometryError("unreadable");
  const { bounds, mass, pmi, tree, warnings } = parsed.data;
  const dimensions = (pmi ?? []).map(
    (item): ModelDimension => ({
      id: item.id,
      kind: item.kind,
      type: item.type ?? "other",
      text: clean(item.text, 500),
      nominal: item.nominal ?? null,
      upper: item.upper ?? null,
      lower: item.lower ?? null,
      unit: item.unit ?? null,
      datums: item.datums ?? [],
      modifiers: item.modifiers ?? [],
      partIds: item.partIds ?? [],
      position: item.position ?? null,
    }),
  );
  return {
    tree: tree ? partNode(tree, 0, { left: MAX_PARTS }) : null,
    dimensions,
    summary: {
      size: bounds
        ? (bounds.max.map(
            (value, axis) => value - (bounds.min[axis] ?? 0),
          ) as Vec3)
        : null,
      area: mass?.areaMm2 ?? null,
      volume: mass?.volumeMm3 ?? null,
      triangles: parsed.data.triangles ?? 0,
      parts: parsed.data.partCount ?? 0,
      centre: mass?.centreOfGravity ?? null,
      dimensions: dimensions.length,
      format: parsed.data.format ?? null,
      warnings: [
        ...new Set(
          (warnings ?? [])
            .map((entry) => entry.code)
            .filter((code) => /^[a-z_]{1,60}$/.test(code)),
        ),
      ].slice(0, 50),
    },
  };
}

/** What a refusal means for the file and whether another try may help. */
export function failureOf(
  status: number,
  code: string,
  retryAfter: string | null,
): GeometryError {
  if (status === 401 || code === "host_not_allowed") {
    // The set-up is wrong, not the file.
    return new GeometryError("refused", true);
  }
  if (code === "source_unavailable") return new GeometryError("storage", true);
  if (status === 429) {
    const seconds = Number(retryAfter);
    return new GeometryError(
      "unavailable",
      true,
      seconds > 0 ? Math.min(seconds, 600) * 1000 : 15_000,
    );
  }
  if (status === 413) return new GeometryError("too_large");
  if (status === 415) return new GeometryError("unsupported");
  if (status === 504) return new GeometryError("timeout");
  if (status === 400 || status === 422) return new GeometryError("unreadable");
  return new GeometryError("unavailable", true);
}

/** The body, refused when it is larger than any real answer. */
async function readCapped(
  body: AsyncIterable<Uint8Array> | null,
  max: number,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.length;
    if (size > max) throw new GeometryError("too_large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function post(
  settings: GeometrySettings,
  path: string,
  body: object,
  signal?: AbortSignal,
): Promise<{ type: string; bytes: Buffer }> {
  // The answer starts when the work is done, which may take longer than an
  // HTTP client waits for headers by default.
  const dispatcher = new Agent({
    headersTimeout: settings.timeoutMs,
    bodyTimeout: 60_000,
    connectTimeout: 10_000,
  });
  const timeout = AbortSignal.timeout(settings.timeoutMs);
  try {
    const init: RequestInit = {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${settings.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      dispatcher,
    };
    const response = await httpFetch(`${settings.url}${path}`, init);
    const bytes = await readCapped(
      response.body as AsyncIterable<Uint8Array> | null,
      response.ok ? MAX_ANSWER_BYTES : 64 * 1024,
    );
    if (!response.ok) {
      let code = "";
      try {
        code = String(JSON.parse(bytes.toString("utf8")).code ?? "");
      } catch {
        // A proxy's own page.
      }
      throw failureOf(
        response.status,
        code,
        response.headers.get("retry-after"),
      );
    }
    return { type: response.headers.get("content-type") ?? "", bytes };
  } catch (error) {
    if (error instanceof GeometryError) throw error;
    if (signal?.aborted) throw new GeometryError("interrupted", true);
    if (timeout.aborted) throw new GeometryError("timeout");
    throw new GeometryError("unavailable", true);
  } finally {
    void dispatcher.destroy().catch(() => undefined);
  }
}

function serviceOrThrow(): GeometrySettings {
  const settings = geometrySettings();
  if (!settings) throw new GeometryError("unavailable", true);
  return settings;
}

const startsWith = (bytes: Uint8Array | null, magic: string) =>
  bytes !== null &&
  Buffer.from(bytes.subarray(0, 4)).toString("latin1") === magic;

/** Converts one file; `sourceUrl` is its short-lived address. */
export async function convertGeometry(
  input: { sourceUrl: string; fileName: string },
  signal?: AbortSignal,
): Promise<GeometryAnswer> {
  const { type, bytes } = await post(
    serviceOrThrow(),
    "/v1/convert",
    { ...input, outputs: ["glb", "tree", "thumbnail", "pmi", "mass"] },
    signal,
  );
  const files = new Map<string, Uint8Array>();
  let raw: unknown;
  try {
    const form = await new Response(new Uint8Array(bytes), {
      headers: { "Content-Type": type },
    }).formData();
    for (const name of ["result", "model.glb", "thumbnail.png"]) {
      const part = form.get(name);
      if (part === null) continue;
      files.set(
        name,
        typeof part === "string"
          ? new TextEncoder().encode(part)
          : new Uint8Array(await part.arrayBuffer()),
      );
    }
    raw = JSON.parse(new TextDecoder().decode(files.get("result")));
  } catch {
    throw new GeometryError("unavailable", true);
  }
  const webModel = files.get("model.glb") ?? null;
  const thumbnail = files.get("thumbnail.png") ?? null;
  return {
    ...readResult(raw),
    // Kept only when they are what their name says.
    webModel: startsWith(webModel, "glTF") ? webModel : null,
    thumbnail: startsWith(thumbnail, "\x89PNG") ? thumbnail : null,
  };
}

export type InterferenceInput = {
  pairs?: Array<[string, string]>;
  motion?: { partIds: string[]; direction: Vec3; distanceMm: number };
};

const wireContacts = z.object({
  contacts: z.array(
    z.object({
      a: z.string(),
      b: z.string(),
      depthMm: z.number(),
      atMm: z.number().nullish(),
    }),
  ),
  checkedPairs: z.number().int(),
  truncated: z.boolean(),
});
export type InterferenceAnswer = z.infer<typeof wireContacts>;

/** Which parts overlap, at rest or along a straight move. */
export async function checkInterference(
  input: { sourceUrl: string; fileName: string } & InterferenceInput,
  signal?: AbortSignal,
): Promise<InterferenceAnswer> {
  const settings = serviceOrThrow();
  const { bytes } = await post(
    // Someone is waiting for this one.
    { ...settings, timeoutMs: Math.min(settings.timeoutMs, 60_000) },
    "/v1/interference",
    input,
    signal,
  );
  try {
    return wireContacts.parse(JSON.parse(bytes.toString("utf8")));
  } catch {
    throw new GeometryError("unavailable", true);
  }
}

export type GeometryHealth = {
  status: "ok" | "error" | "off";
  code: string | null;
  latencyMs: number | null;
};

/** The health page's check: whether the service answers. */
export async function checkGeometryHealth(
  timeoutMs = 5_000,
): Promise<GeometryHealth> {
  const settings = geometrySettings();
  if (!settings) {
    return { status: "off", code: "not_configured", latencyMs: null };
  }
  const started = performance.now();
  try {
    const response = await httpFetch(`${settings.url}/health`, {
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error("not ok");
    return {
      status: "ok",
      code: null,
      latencyMs: Math.round(performance.now() - started),
    };
  } catch {
    return { status: "error", code: "unreachable", latencyMs: null };
  }
}
