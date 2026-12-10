// The parts list of a model, whatever it was read from: a row per body, and
// a row above them for each assembly that holds several.

/** A node of the model's own tree. */
export type PartNode = {
  name: string;
  /** Bodies of this node itself: what they are called and which they are. */
  bodies: ReadonlyArray<{ name: string; body: number }>;
  children: readonly PartNode[];
};

export type ModelPart = {
  id: string;
  /** "" when the file names nothing here. */
  name: string;
  depth: number;
  /** An assembly: its bodies have rows of their own below it. */
  group: boolean;
  /** Every body the row shows or hides. */
  bodies: number[];
};

function bodiesUnder(node: PartNode): number[] {
  return [
    ...node.bodies.map(({ body }) => body),
    ...node.children.flatMap(bodiesUnder),
  ];
}

export function modelPartsOf(root: PartNode): ModelPart[] {
  const parts: ModelPart[] = [];
  const row = (
    name: string,
    depth: number,
    group: boolean,
    bodies: number[],
  ) => {
    parts.push({ id: `p${parts.length}`, name, depth, group, bodies });
  };
  const visit = (node: PartNode, depth: number, outerName: string) => {
    const under = bodiesUnder(node);
    if (under.length === 0) return;
    const name = node.name || outerName;
    const children = node.children.filter(
      (child) => bodiesUnder(child).length > 0,
    );
    // A node around a single node or body adds a level and says nothing.
    if (node.bodies.length === 0 && children.length === 1) {
      visit(children[0] as PartNode, depth, name);
      return;
    }
    if (node.bodies.length === 1 && children.length === 0) {
      row(name || (node.bodies[0]?.name ?? ""), depth, false, under);
      return;
    }
    // The whole model isn't a row: "Show all" is the same.
    const isAll = depth === 0 && parts.length === 0 && under.length === total;
    if (!isAll) row(name, depth, true, under);
    const inner = isAll ? 0 : depth + 1;
    for (const { name: own, body } of node.bodies) {
      row(own, inner, false, [body]);
    }
    for (const child of children) visit(child, inner, "");
  };
  const total = bodiesUnder(root).length;
  visit(root, 0, "");
  return parts;
}

/** The bodies to hide when these rows are switched off. */
export function hiddenBodies(
  parts: readonly ModelPart[],
  hidden: ReadonlySet<string>,
): Set<number> {
  const out = new Set<number>();
  for (const part of parts) {
    if (!part.group && hidden.has(part.id)) {
      for (const body of part.bodies) out.add(body);
    }
  }
  return out;
}

/**
 * The rows switched off after a click on `part`. Only body rows are kept in
 * the set; an assembly's checkbox follows its bodies.
 */
export function togglePart(
  parts: readonly ModelPart[],
  hidden: ReadonlySet<string>,
  part: ModelPart,
): Set<string> {
  const own = new Set(part.bodies);
  const rows = parts.filter(
    (row) => !row.group && row.bodies.some((body) => own.has(body)),
  );
  const next = new Set(hidden);
  const hide = rows.some((row) => !hidden.has(row.id));
  for (const row of rows) {
    if (hide) next.add(row.id);
    else next.delete(row.id);
  }
  return next;
}

/** Shown, hidden, or an assembly with some of each. */
export function partState(
  parts: readonly ModelPart[],
  hidden: ReadonlySet<string>,
  part: ModelPart,
): "shown" | "hidden" | "some" {
  if (!part.group) return hidden.has(part.id) ? "hidden" : "shown";
  const own = new Set(part.bodies);
  let shown = 0;
  let off = 0;
  for (const row of parts) {
    if (row.group || !row.bodies.some((body) => own.has(body))) continue;
    if (hidden.has(row.id)) off += 1;
    else shown += 1;
  }
  return off === 0 ? "shown" : shown === 0 ? "hidden" : "some";
}
