// What changed between two revisions of a model, part by part. Works on the
// parts a geometry service read and on those of the shown models alike.

/** One part (not an assembly) of one revision. */
export type ComparedPart = {
  id: string;
  name: string;
  /** Equal for equal shapes; null when nothing tells. */
  shape: string | null;
  /** A column-major 4x4 in millimetres; null when nothing tells. */
  transform: readonly number[] | null;
};

export type PartChange = {
  kind: "added" | "removed" | "changed" | "moved";
  name: string;
  /** Its id in the older revision; null when it is new. */
  before: string | null;
  /** Its id in the newer revision; null when it is gone. */
  after: string | null;
  /** How far it moved, in mm; null when it only turned or isn't known. */
  distance: number | null;
};

export type ModelComparison = {
  changes: PartChange[];
  same: number;
};

/** Less than this is the rounding of two exports. */
const MOVE_TOLERANCE_MM = 0.005;
const TURN_TOLERANCE = 1e-4;

type Move = { moved: boolean; distance: number | null };

function moveOf(before: ComparedPart, after: ComparedPart): Move {
  const a = before.transform;
  const b = after.transform;
  if (!a || !b) return { moved: false, distance: null };
  const at = (matrix: readonly number[], index: number) => matrix[index] ?? 0;
  const distance = Math.hypot(
    at(b, 12) - at(a, 12),
    at(b, 13) - at(a, 13),
    at(b, 14) - at(a, 14),
  );
  if (distance > MOVE_TOLERANCE_MM) return { moved: true, distance };
  const turned = [0, 1, 2, 4, 5, 6, 8, 9, 10].some(
    (index) => Math.abs(at(b, index) - at(a, index)) > TURN_TOLERANCE,
  );
  return { moved: turned, distance: null };
}

const baseName = (name: string) =>
  name
    .replace(/(?::\d+|\s*<\d+>)$/, "")
    .trim()
    .toLowerCase();

/**
 * Pairs the parts by id, then what is left by shape and name, as design
 * programs renumber the copies of a part. Of two equal copies, the one that
 * stayed in place is paired first.
 */
export function compareParts(
  before: readonly ComparedPart[],
  after: readonly ComparedPart[],
): ModelComparison {
  const changes: PartChange[] = [];
  let same = 0;
  const pair = (old: ComparedPart, now: ComparedPart) => {
    const { moved, distance } = moveOf(old, now);
    const reshaped =
      old.shape !== null && now.shape !== null && old.shape !== now.shape;
    if (!moved && !reshaped) {
      same += 1;
      return;
    }
    changes.push({
      kind: reshaped ? "changed" : "moved",
      name: now.name || old.name,
      before: old.id,
      after: now.id,
      distance,
    });
  };

  const older = new Map(before.map((part) => [part.id, part]));
  const added: ComparedPart[] = [];
  for (const now of after) {
    const old = older.get(now.id);
    if (!old) {
      added.push(now);
      continue;
    }
    older.delete(now.id);
    pair(old, now);
  }

  const left = [...older.values()];
  const keyOf = (part: ComparedPart) =>
    part.shape === null ? null : `${part.shape}|${baseName(part.name)}`;
  for (const stay of [true, false]) {
    for (const now of [...added]) {
      const key = keyOf(now);
      if (key === null) continue;
      const at = left.findIndex(
        (old) => keyOf(old) === key && (!stay || !moveOf(old, now).moved),
      );
      if (at < 0) continue;
      pair(left.splice(at, 1)[0] as ComparedPart, now);
      added.splice(added.indexOf(now), 1);
    }
  }
  for (const now of added) {
    changes.push({
      kind: "added",
      name: now.name,
      before: null,
      after: now.id,
      distance: null,
    });
  }
  for (const old of left) {
    changes.push({
      kind: "removed",
      name: old.name,
      before: old.id,
      after: null,
      distance: null,
    });
  }
  const order = ["added", "removed", "changed", "moved"];
  changes.sort(
    (a, b) =>
      order.indexOf(a.kind) - order.indexOf(b.kind) ||
      a.name.localeCompare(b.name),
  );
  return { changes, same };
}
