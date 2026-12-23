import { openZip } from "../../page-import/zip";
import { ModelConversionError } from "../types";
import { FloatList, IndexList, MAX_TRIANGLES } from "./numbers";
import { bodyFromTriangles } from "./read-mesh";
import {
  type Body,
  type ModelScene,
  type Rgb,
  type SceneNode,
  srgbToLinear,
} from "./scene";

// 3MF: XML in a zip. Objects hold a mesh or place other objects, also from
// other model files of the same package (the production extension). Only
// what a picture needs is read: geometry, names and whole-object colours.

const MB = 1024 * 1024;
const UNITS: Readonly<Record<string, number>> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};
const MAX_DEPTH = 16;
const MAX_PLACED = 5000;

/** Row-major 3x4 as the file writes it: x' = x*m0 + y*m3 + z*m6 + m9. */
type Matrix = number[];
const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

type Component = { path: string; id: string; matrix: Matrix };
type Solid = {
  name: string;
  points: FloatList;
  index: IndexList;
  components: Component[];
  color: Rgb | null;
};
type ModelPart = {
  unit: number;
  solids: Map<string, Solid>;
  build: Component[];
};

const unreadable = () => new ModelConversionError("unreadable");

function attributesOf(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
    out.set(match[1] as string, match[2] ?? match[3] ?? "");
  return out;
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function plain(text: string): string {
  return text.replace(/&(\w+);/g, (all, name) => ENTITIES[name] ?? all).trim();
}

function matrixOf(value: string | undefined): Matrix {
  if (!value) return IDENTITY;
  const numbers = value.trim().split(/\s+/).map(Number);
  return numbers.length === 12 && numbers.every(Number.isFinite)
    ? numbers
    : IDENTITY;
}

/** `inner` first, then `outer`. */
function combine(inner: Matrix, outer: Matrix): Matrix {
  const out: Matrix = [];
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      let sum = row === 3 ? (outer[9 + column] as number) : 0;
      for (let at = 0; at < 3; at += 1) {
        sum +=
          (inner[row * 3 + at] as number) * (outer[at * 3 + column] as number);
      }
      out.push(sum);
    }
  }
  return out;
}

function hexColor(value: string | undefined): Rgb | null {
  const match = /^#?([0-9a-f]{6})/i.exec(value ?? "");
  if (!match) return null;
  const number = Number.parseInt(match[1] as string, 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255].map(
    (channel) => srgbToLinear(channel / 255),
  ) as Rgb;
}

const pathOf = (value: string) => value.replace(/^\/+/, "").normalize("NFC");

function parseModel(xml: string, path: string): ModelPart {
  const part: ModelPart = { unit: 1, solids: new Map(), build: [] };
  const palettes = new Map<string, Array<Rgb | null>>();
  let palette: Array<Rgb | null> | null = null;
  let solid: Solid | null = null;
  const component = (attributes: Map<string, string>): Component => {
    const other = [...attributes].find(([key]) => key.endsWith(":path"))?.[1];
    return {
      path: other ? pathOf(other) : path,
      id: attributes.get("objectid") ?? "",
      matrix: matrixOf(attributes.get("transform")),
    };
  };
  for (const match of xml.matchAll(/<(\/?)([\w:.-]+)([^>]*)>/g)) {
    const tag = (match[2] as string).replace(/^[^:]*:/, "");
    if (match[1]) {
      if (tag === "object") solid = null;
      continue;
    }
    const text = match[3] as string;
    if (tag === "vertex" && solid) {
      const at = attributesOf(text);
      solid.points.push3(
        Number(at.get("x")),
        Number(at.get("y")),
        Number(at.get("z")),
      );
    } else if (tag === "triangle" && solid) {
      const at = attributesOf(text);
      solid.index.push3(
        Number(at.get("v1")),
        Number(at.get("v2")),
        Number(at.get("v3")),
      );
    } else if (tag === "model") {
      part.unit = UNITS[attributesOf(text).get("unit") ?? "millimeter"] ?? 1;
    } else if (tag === "basematerials" || tag === "colorgroup") {
      palette = [];
      palettes.set(attributesOf(text).get("id") ?? "", palette);
    } else if (tag === "base") {
      palette?.push(hexColor(attributesOf(text).get("displaycolor")));
    } else if (tag === "color") {
      palette?.push(hexColor(attributesOf(text).get("color")));
    } else if (tag === "object") {
      const at = attributesOf(text);
      solid = {
        name: plain(at.get("name") ?? ""),
        points: new FloatList(),
        index: new IndexList(),
        components: [],
        color:
          palettes.get(at.get("pid") ?? "")?.[Number(at.get("pindex") ?? 0)] ??
          null,
      };
      // Supports are scaffolding for the printer, not part of the model.
      if (at.get("type") !== "support") {
        part.solids.set(at.get("id") ?? "", solid);
      }
    } else if (tag === "component" && solid) {
      solid.components.push(component(attributesOf(text)));
    } else if (tag === "item") {
      part.build.push(component(attributesOf(text)));
    }
  }
  return part;
}

export async function read3mf(
  file: string,
  size: number,
  maxBytes: number,
): Promise<ModelScene> {
  const zip = await openZip(file, size, {
    maxEntries: 2000,
    maxTotalBytes: Math.max(maxBytes * 8, 64 * MB),
    maxEntryBytes: 400 * MB,
  }).catch(() => {
    throw unreadable();
  });
  try {
    const models = new Map<string, ModelPart>();
    const load = async (path: string): Promise<ModelPart | null> => {
      const known = models.get(path);
      if (known) return known;
      const entry = zip.entries.find((one) => one.path === path);
      if (!entry) return null;
      const bytes = await zip.read(entry).catch(() => {
        throw unreadable();
      });
      const part = parseModel(bytes.toString("utf8"), path);
      models.set(path, part);
      return part;
    };

    const links = zip.entries.find((one) => one.path === "_rels/.rels");
    const start = links
      ? [...(await zip.read(links)).toString("utf8").matchAll(/<[^>]+>/g)]
          .map(([tag]) => attributesOf(tag))
          .find((at) => at.get("Type")?.endsWith("/3dmodel"))
          ?.get("Target")
      : undefined;
    const main = await load(pathOf(start ?? "3D/3dmodel.model"));
    if (!main) throw unreadable();

    const bodies: Body[] = [];
    let triangles = 0;
    let placed = 0;
    const place = async (
      item: Component,
      outer: Matrix,
      depth: number,
    ): Promise<SceneNode | null> => {
      const part = await load(item.path);
      const solid = part?.solids.get(item.id);
      if (!part || !solid) return null;
      placed += 1;
      if (depth > MAX_DEPTH) throw unreadable();
      if (placed > MAX_PLACED) throw new ModelConversionError("too_complex");
      const matrix = combine(item.matrix, outer);
      const node: SceneNode = { name: solid.name, bodies: [], children: [] };
      if (solid.index.length > 0) {
        triangles += solid.index.length / 3;
        if (triangles > MAX_TRIANGLES) {
          throw new ModelConversionError("too_complex");
        }
        const body = bodyOfSolid(solid, matrix);
        if (body) {
          node.bodies.push(bodies.length);
          bodies.push(body);
        }
      }
      for (const child of solid.components) {
        const made = await place(child, matrix, depth + 1);
        if (made) node.children.push(made);
      }
      return node;
    };
    const root: SceneNode = { name: "", bodies: [], children: [] };
    for (const item of main.build) {
      const node = await place(item, IDENTITY, 0);
      if (node) root.children.push(node);
    }
    return { root, bodies, up: "z", unit: main.unit, cad: false };
  } finally {
    await zip.close().catch(() => undefined);
  }
}

function bodyOfSolid(solid: Solid, matrix: Matrix): Body | null {
  const source = solid.points.done();
  const index = solid.index.done();
  const vertices = source.length / 3;
  for (const value of index) if (value >= vertices) throw unreadable();
  const position = new Float32Array(source.length);
  for (let at = 0; at < source.length; at += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      position[at + axis] =
        (source[at] as number) * (matrix[axis] as number) +
        (source[at + 1] as number) * (matrix[3 + axis] as number) +
        (source[at + 2] as number) * (matrix[6 + axis] as number) +
        (matrix[9 + axis] as number);
    }
  }
  // A mirrored placement turns the triangles inside out.
  const [a, b, c, d, e, f, g, h, i] = matrix as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) < 0) {
    for (let at = 0; at < index.length; at += 3) {
      const held = index[at + 1] as number;
      index[at + 1] = index[at + 2] as number;
      index[at + 2] = held;
    }
  }
  const body = bodyFromTriangles(solid.name, position, index);
  if (body && solid.color) {
    body.groups = [{ color: solid.color, first: 0, count: body.index.length }];
  }
  return body;
}
