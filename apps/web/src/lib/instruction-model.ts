import type { ModelPose, PosedPart, ShownPart } from "@margaya/file-preview";

// A work instruction step on the 3D model: the pose it shows, a free way in
// for its parts, and which parts and BOM lines no step uses. Lengths are
// millimetres along the file's own axes. Pure.

export type Vec3 = [number, number, number];

export type StepView = {
  shown: readonly string[];
  ghosted: readonly string[];
  hidden: readonly string[];
  camera: { position: number[]; target: number[] } | null;
  move: {
    partIds: readonly string[];
    direction: readonly number[];
    distanceMm: number;
  } | null;
};

const vec = (value: readonly number[]): Vec3 => [
  value[0] ?? 0,
  value[1] ?? 0,
  value[2] ?? 0,
];

/**
 * The pose of a step. "start" holds the moving parts away from their place,
 * "end" has them in it; the viewer moves from one to the other.
 */
export function stepPose(
  view: StepView,
  phase: "start" | "end" = "end",
): ModelPose {
  const offsets: Record<string, Vec3> = {};
  if (view.move && phase === "start") {
    const [x, y, z] = vec(view.move.direction);
    const d = view.move.distanceMm;
    for (const id of view.move.partIds) offsets[id] = [x * d, y * d, z * d];
  }
  return {
    ghosted: view.ghosted,
    hidden: view.hidden,
    marked: [...view.shown, ...(view.move?.partIds ?? [])],
    offsets,
    camera: view.camera
      ? { position: vec(view.camera.position), target: vec(view.camera.target) }
      : null,
  };
}

/**
 * The single parts an id list names: an assembly stands for every part
 * under it. `parts` is in viewer order, where an assembly's parts follow it
 * with a larger depth.
 */
export function partsUnder(
  parts: readonly PosedPart[],
  ids: Iterable<string>,
): Set<string> {
  const wanted = new Set(ids);
  const found = new Set<string>();
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] as PosedPart;
    if (!wanted.has(part.id)) continue;
    if (!part.group) {
      found.add(part.id);
      continue;
    }
    for (let next = index + 1; next < parts.length; next += 1) {
      const inner = parts[next] as PosedPart;
      if (inner.depth <= part.depth) break;
      if (!inner.group) found.add(inner.id);
    }
  }
  return found;
}

type Box = { min: Vec3; max: Vec3 };

const boxOf = (part: ShownPart): Box => {
  const t = part.transform;
  // No transform: the part sits where it was drawn, around the origin.
  const centre: Vec3 = t ? [t[12] ?? 0, t[13] ?? 0, t[14] ?? 0] : [0, 0, 0];
  const half = part.size.map((value) => Math.abs(value) / 2);
  return {
    min: [0, 1, 2].map((i) => (centre[i] ?? 0) - (half[i] ?? 0)) as Vec3,
    max: [0, 1, 2].map((i) => (centre[i] ?? 0) + (half[i] ?? 0)) as Vec3,
  };
};

const union = (boxes: readonly Box[]): Box | null =>
  boxes.length === 0
    ? null
    : boxes.reduce((a, b) => ({
        min: a.min.map((v, i) => Math.min(v, b.min[i] ?? v)) as Vec3,
        max: a.max.map((v, i) => Math.max(v, b.max[i] ?? v)) as Vec3,
      }));

/** Up first: most parts go in from above. */
const DIRECTIONS: Array<{ axis: 0 | 1 | 2; sign: 1 | -1 }> = [
  { axis: 2, sign: 1 },
  { axis: 1, sign: 1 },
  { axis: 0, sign: 1 },
  { axis: 0, sign: -1 },
  { axis: 1, sign: -1 },
  { axis: 2, sign: -1 },
];

export type MoveSuggestion = {
  direction: Vec3;
  distanceMm: number;
  /** Nothing in place stands in the way, as far as the boxes tell. */
  free: boolean;
  /** Parts in the way. */
  blockers: string[];
};

/**
 * Ways in for the moving parts, best first, judged from boxes: a part in
 * place stands in the way when it shares the moving parts' cross-section
 * and reaches past their far side. Boxes can't see holes, so this only
 * proposes; the geometry service checks the real shapes when there is one.
 */
export function suggestMoves(
  parts: readonly ShownPart[],
  moving: ReadonlySet<string>,
  inPlace: ReadonlySet<string>,
): MoveSuggestion[] {
  const own = union(parts.filter((p) => moving.has(p.id)).map(boxOf));
  if (!own) return [];
  const others = parts
    .filter((p) => !moving.has(p.id) && inPlace.has(p.id))
    .map((p) => ({ id: p.id, box: boxOf(p) }));
  const all = union([own, ...others.map((o) => o.box)]) ?? own;
  const diagonal = Math.hypot(...all.max.map((v, i) => v - (all.min[i] ?? 0)));
  const tolerance = Math.max(0.05, diagonal * 0.002);
  const ranked = DIRECTIONS.map(({ axis, sign }, order) => {
    const across = ([0, 1, 2] as const).filter((i) => i !== axis);
    const far = sign > 0 ? own.max[axis] : own.min[axis];
    const near = sign > 0 ? own.min[axis] : own.max[axis];
    const blockers: string[] = [];
    let clear = 0;
    for (const { id, box } of others) {
      const overlaps = across.every(
        (i) =>
          box.min[i] < own.max[i] - tolerance &&
          box.max[i] > own.min[i] + tolerance,
      );
      if (!overlaps) continue;
      const reach = sign > 0 ? box.max[axis] - near : near - box.min[axis];
      if (reach <= 0) continue;
      clear = Math.max(clear, reach);
      const past = sign > 0 ? box.max[axis] - far : far - box.min[axis];
      if (past > tolerance) blockers.push(id);
    }
    const size = own.max[axis] - own.min[axis];
    const direction: Vec3 = [0, 0, 0];
    direction[axis] = sign;
    return {
      direction,
      // Out of everything it shares room with, and a little more.
      distanceMm: round(Math.max(clear, size) + diagonal * 0.15),
      free: blockers.length === 0,
      blockers,
      clear,
      order,
    };
  });
  ranked.sort(
    (a, b) =>
      a.blockers.length - b.blockers.length ||
      a.clear - b.clear ||
      a.order - b.order,
  );
  return ranked.map(({ clear: _c, order: _o, ...suggestion }) => suggestion);
}

const round = (value: number) =>
  value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;

/** A step and the parts it is about. */
export type CoveredStep = {
  id: string;
  number: number;
  view: Pick<StepView, "shown" | "move"> | null;
};

/** Per single part, the numbers of the steps about it. */
export function partSteps(
  parts: readonly PosedPart[],
  steps: readonly CoveredStep[],
): Map<string, number[]> {
  const result = new Map<string, number[]>();
  for (const part of parts) if (!part.group) result.set(part.id, []);
  for (const step of steps) {
    if (!step.view) continue;
    const named = [...step.view.shown, ...(step.view.move?.partIds ?? [])];
    for (const id of partsUnder(parts, named)) {
      result.get(id)?.push(step.number);
    }
  }
  return result;
}

/** "Bracket:2", "Bracket<2>" and "1001_Bracket.step" name one part. */
export function partName(name: string): string {
  return name
    .replace(/\.(?:step|stp|iges|igs|brep|stl|obj|glb|gltf)$/i, "")
    .replace(/(?::\d+|\s*<\d+>)$/, "")
    .trim();
}

/** What a BOM line's item may be called in a model. */
function namesOf(name: string): string[] {
  const plain = partName(name).toLowerCase();
  const first = plain.split(/[\s_]+/)[0] ?? "";
  return [...new Set([plain, /\d/.test(first) ? first : ""])].filter(Boolean);
}

export type BomLineRef = {
  lineId: string;
  itemId: string;
  number: string;
  name: string;
};

/** The BOM line a part is, by item number first, then by name. */
export function lineOfPart<Line extends BomLineRef>(
  name: string,
  lines: readonly Line[],
): Line | null {
  const names = namesOf(name);
  return (
    lines.find((line) => names.includes(line.number.toLowerCase())) ??
    lines.find((line) => names.includes(line.name.trim().toLowerCase())) ??
    null
  );
}

export type Coverage<Line extends BomLineRef> = {
  /** Single parts no step is about, with the BOM line each is. */
  parts: Array<{ id: string; name: string; line: Line | null }>;
  /** BOM lines whose parts no step is about, or with no part in the model. */
  lines: Line[];
  /** Per line, the steps about its parts. */
  lineSteps: Map<string, number[]>;
};

export function coverage<Line extends BomLineRef>(
  parts: readonly PosedPart[],
  steps: readonly CoveredStep[],
  lines: readonly Line[],
): Coverage<Line> {
  const used = partSteps(parts, steps);
  const lineSteps = new Map<string, number[]>(
    lines.map((line) => [line.lineId, []]),
  );
  const unused: Coverage<Line>["parts"] = [];
  for (const part of parts) {
    if (part.group) continue;
    const line = lineOfPart(part.name, lines);
    const numbers = used.get(part.id) ?? [];
    if (line) {
      const list = lineSteps.get(line.lineId) ?? [];
      lineSteps.set(line.lineId, [...new Set([...list, ...numbers])].sort());
    }
    if (numbers.length === 0) {
      unused.push({ id: part.id, name: partName(part.name), line });
    }
  }
  return {
    parts: unused,
    lines: lines.filter((line) => !lineSteps.get(line.lineId)?.length),
    lineSteps,
  };
}
