import { ModelConversionError } from "../types";
import { smoothMesh } from "./mesh-tools";
import { FloatList, IndexList, MAX_TRIANGLES } from "./numbers";
import { type Body, type ModelScene, srgbToLinear } from "./scene";

// STL, PLY and OBJ: triangle files without units, taken as millimetres.

const unreadable = () => new ModelConversionError("unreadable");

/** A body from loose triangles, welded and shaded. */
export function bodyFromTriangles(
  name: string,
  position: Float32Array,
  index: Uint32Array | null,
  vertexColor: Float32Array | null = null,
): Body | null {
  for (const value of position) {
    if (!Number.isFinite(value)) throw unreadable();
  }
  const mesh = smoothMesh(position, index, vertexColor);
  if (mesh.index.length === 0) return null;
  return {
    name,
    position: mesh.position,
    normal: mesh.normal,
    index: mesh.index,
    groups: [{ color: null, first: 0, count: mesh.index.length }],
    vertexColor: mesh.vertexColor,
  };
}

function sceneOf(bodies: Array<Body | null>, up: "y" | "z"): ModelScene {
  const kept = bodies.filter((body): body is Body => body !== null);
  return {
    root: { name: "", bodies: kept.map((_, at) => at), children: [] },
    bodies: kept,
    up,
    unit: 1,
    cad: false,
  };
}

export function readStl(bytes: Buffer): ModelScene {
  // The length says which kind it is: binary files may start with "solid".
  const count = bytes.length >= 84 ? bytes.readUInt32LE(80) : -1;
  if (count >= 0 && 84 + count * 50 === bytes.length) {
    return readBinaryStl(bytes, count);
  }
  if (/^\s*solid/.test(bytes.toString("latin1", 0, 512))) {
    return readTextStl(bytes);
  }
  // Some writers leave bytes after the last triangle.
  if (count > 0 && 84 + count * 50 < bytes.length) {
    return readBinaryStl(bytes, count);
  }
  throw unreadable();
}

function readBinaryStl(bytes: Buffer, count: number): ModelScene {
  if (count > MAX_TRIANGLES) throw new ModelConversionError("too_complex");
  const position = new Float32Array(count * 9);
  for (let triangle = 0; triangle < count; triangle += 1) {
    const from = 84 + triangle * 50 + 12;
    for (let value = 0; value < 9; value += 1) {
      position[triangle * 9 + value] = bytes.readFloatLE(from + value * 4);
    }
  }
  return sceneOf([bodyFromTriangles("", position, null)], "z");
}

/** Calls `visit` for every line without holding the text as one string. */
function eachLine(bytes: Buffer, visit: (line: string) => void): void {
  let from = 0;
  while (from < bytes.length) {
    let to = bytes.indexOf(10, from);
    if (to < 0) to = bytes.length;
    visit(bytes.toString("latin1", from, to));
    from = to + 1;
  }
}

function readTextStl(bytes: Buffer): ModelScene {
  const bodies: Array<Body | null> = [];
  let name = "";
  let points = new FloatList();
  const close = () => {
    const usable = points.length - (points.length % 9);
    if (usable > 0) {
      bodies.push(
        bodyFromTriangles(name, points.done().slice(0, usable), null),
      );
    }
    points = new FloatList();
  };
  eachLine(bytes, (raw) => {
    const line = raw.trim();
    if (line.startsWith("vertex")) {
      if (points.length / 9 > MAX_TRIANGLES) {
        throw new ModelConversionError("too_complex");
      }
      const [, x, y, z] = line.split(/\s+/);
      points.push3(Number(x), Number(y), Number(z));
    } else if (line.startsWith("solid")) {
      close();
      name = line.slice(5).trim();
    }
  });
  close();
  return sceneOf(bodies, "z");
}

type PlyProperty = { name: string; type: string; list: string | null };
type PlyElement = { name: string; count: number; properties: PlyProperty[] };

const PLY_SIZES: Readonly<Record<string, number>> = {
  char: 1,
  int8: 1,
  uchar: 1,
  uint8: 1,
  short: 2,
  int16: 2,
  ushort: 2,
  uint16: 2,
  int: 4,
  int32: 4,
  uint: 4,
  uint32: 4,
  float: 4,
  float32: 4,
  double: 8,
  float64: 8,
};

function plyScale(type: string): number {
  if (type === "uchar" || type === "uint8") return 255;
  if (type === "ushort" || type === "uint16") return 65535;
  return 1;
}

export function readPly(bytes: Buffer): ModelScene {
  const marker = bytes.indexOf("end_header", 0, "latin1");
  if (marker < 0 || marker > 65536) throw unreadable();
  const bodyStart = bytes.indexOf(10, marker) + 1;
  if (bodyStart <= 0) throw unreadable();
  const header = bytes.toString("latin1", 0, marker).split(/\r?\n/);
  if (header[0]?.trim() !== "ply") throw unreadable();
  let format = "";
  const elements: PlyElement[] = [];
  for (const raw of header) {
    const words = raw.trim().split(/\s+/);
    if (words[0] === "format") format = words[1] ?? "";
    else if (words[0] === "element") {
      const count = Number(words[2]);
      if (!Number.isInteger(count) || count < 0) throw unreadable();
      elements.push({ name: words[1] ?? "", count, properties: [] });
    } else if (words[0] === "property") {
      const list = words[1] === "list";
      elements.at(-1)?.properties.push({
        name: words[list ? 4 : 2] ?? "",
        type: words[list ? 3 : 1] ?? "",
        list: list ? (words[2] ?? "") : null,
      });
    }
  }

  let next: (type: string) => number;
  if (format === "ascii") {
    let at = bodyStart;
    next = () => {
      while (at < bytes.length && (bytes[at] as number) <= 32) at += 1;
      const from = at;
      while (at < bytes.length && (bytes[at] as number) > 32) at += 1;
      if (from === at) throw unreadable();
      return Number(bytes.toString("latin1", from, at));
    };
  } else if (
    format === "binary_little_endian" ||
    format === "binary_big_endian"
  ) {
    const little = format === "binary_little_endian";
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let at = bodyStart;
    next = (type) => {
      const size = PLY_SIZES[type];
      if (!size || at + size > bytes.length) throw unreadable();
      const from = at;
      at += size;
      switch (type) {
        case "char":
        case "int8":
          return view.getInt8(from);
        case "uchar":
        case "uint8":
          return view.getUint8(from);
        case "short":
        case "int16":
          return view.getInt16(from, little);
        case "ushort":
        case "uint16":
          return view.getUint16(from, little);
        case "int":
        case "int32":
          return view.getInt32(from, little);
        case "uint":
        case "uint32":
          return view.getUint32(from, little);
        case "float":
        case "float32":
          return view.getFloat32(from, little);
        default:
          return view.getFloat64(from, little);
      }
    };
  } else {
    throw unreadable();
  }

  const points = new FloatList();
  const colors = new FloatList();
  const index = new IndexList();
  for (const element of elements) {
    const isVertex = element.name === "vertex";
    const isFace = element.name === "face";
    for (let row = 0; row < element.count; row += 1) {
      let x = 0;
      let y = 0;
      let z = 0;
      let red = -1;
      let green = -1;
      let blue = -1;
      for (const property of element.properties) {
        if (property.list !== null) {
          const length = next(property.list);
          const corners =
            isFace &&
            (property.name === "vertex_indices" ||
              property.name === "vertex_index");
          let first = 0;
          let before = 0;
          for (let corner = 0; corner < length; corner += 1) {
            const value = next(property.type);
            if (!corners) continue;
            if (corner === 0) first = value;
            else if (corner > 1) index.push3(first, before, value);
            before = value;
          }
          continue;
        }
        const value = next(property.type);
        if (!isVertex) continue;
        if (property.name === "x") x = value;
        else if (property.name === "y") y = value;
        else if (property.name === "z") z = value;
        else if (property.name === "red")
          red = srgbToLinear(value / plyScale(property.type));
        else if (property.name === "green")
          green = srgbToLinear(value / plyScale(property.type));
        else if (property.name === "blue")
          blue = srgbToLinear(value / plyScale(property.type));
      }
      if (!isVertex) continue;
      points.push3(x, y, z);
      if (red >= 0 && green >= 0 && blue >= 0) colors.push3(red, green, blue);
    }
  }
  const triangles = index.done();
  const vertices = points.length / 3;
  for (const value of triangles) if (value >= vertices) throw unreadable();
  return sceneOf(
    [
      bodyFromTriangles(
        "",
        points.done(),
        triangles,
        colors.length === points.length ? colors.done() : null,
      ),
    ],
    "z",
  );
}

export function readObj(bytes: Buffer): ModelScene {
  const points = new FloatList();
  const bodies: Array<Body | null> = [];
  let name = "";
  let index = new IndexList();
  const close = () => {
    const corners = index.done();
    index = new IndexList();
    if (corners.length === 0) return;
    const position = new Float32Array(corners.length * 3);
    corners.forEach((vertex, at) => {
      position[at * 3] = points.at(vertex * 3);
      position[at * 3 + 1] = points.at(vertex * 3 + 1);
      position[at * 3 + 2] = points.at(vertex * 3 + 2);
    });
    bodies.push(bodyFromTriangles(name, position, null));
  };
  let held = "";
  eachLine(bytes, (raw) => {
    let line = raw.trim();
    if (line.endsWith("\\")) {
      held += `${line.slice(0, -1)} `;
      return;
    }
    line = held + line;
    held = "";
    if (line.startsWith("v ")) {
      const [, x, y, z] = line.split(/\s+/);
      points.push3(Number(x), Number(y), Number(z));
    } else if (line.startsWith("f ")) {
      const vertices = points.length / 3;
      const corners = line
        .split(/\s+/)
        .slice(1)
        .map((corner) => {
          const value = Number.parseInt(corner, 10);
          const vertex = value < 0 ? vertices + value : value - 1;
          if (!(vertex >= 0 && vertex < vertices)) throw unreadable();
          return vertex;
        });
      for (let corner = 2; corner < corners.length; corner += 1) {
        index.push3(
          corners[0] as number,
          corners[corner - 1] as number,
          corners[corner] as number,
        );
      }
    } else if (/^[og]\s/.test(line)) {
      close();
      name = line.slice(2).trim();
    }
  });
  close();
  return sceneOf(bodies, "y");
}
