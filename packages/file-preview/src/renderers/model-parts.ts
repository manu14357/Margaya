// The parts list of a model, whatever it was read from: a row per body, and
// a row above them for each assembly that holds several.

/** A node of the model's own tree. */
export type PartNode = {
  name: string;
  /** The file's own id of this node, when it carries one. */
  partId?: string;
  /** Bodies of this node itself: what they are called and which they are. */
  bodies: ReadonlyArray<{ name: string; body: number; partId?: string }>;
  children: readonly PartNode[];
};

export type ModelPart = {
  id: string;
  /**
   * Names the part outside this one view: the id the model carries, or its
   * place in the tree by name. The same file always gives the same ids.
   */
  partId: string;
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

type PartIds = {
  nodes: Map<PartNode, string>;
  /** Per body: its own id, then those of everything that holds it. */
  chains: string[][];
};

/** An id for every node and body: the file's, else its place by name. */
export function partIdsOf(root: PartNode): PartIds {
  const nodes = new Map<PartNode, string>();
  const chains: string[][] = [];
  const visit = (node: PartNode, id: string, outer: readonly string[]) => {
    nodes.set(node, id);
    const chain = id ? [id, ...outer] : outer;
    const seen = new Map<string, number>();
    const idOf = (name: string, own: string | undefined) => {
      if (own) return own;
      const label = name || "part";
      const count = (seen.get(label) ?? 0) + 1;
      seen.set(label, count);
      const place = count > 1 ? `${label}#${count}` : label;
      return id ? `${id}/${place}` : place;
    };
    for (const { name, body, partId } of node.bodies) {
      chains[body] = [idOf(name, partId), ...chain];
    }
    for (const child of node.children) {
      visit(child, idOf(child.name, child.partId), chain);
    }
  };
  visit(root, root.partId ?? "", []);
  return { nodes, chains };
}

export function modelPartsOf(root: PartNode): ModelPart[] {
  const parts: ModelPart[] = [];
  const { chains, nodes } = partIdsOf(root);
  const row = (
    partId: string,
    name: string,
    depth: number,
    group: boolean,
    bodies: number[],
  ) => {
    parts.push({ id: `p${parts.length}`, partId, name, depth, group, bodies });
  };
  const bodyId = (body: number) => chains[body]?.[0] ?? "";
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
    const only = node.bodies[0];
    if (only && node.bodies.length === 1 && children.length === 0) {
      row(bodyId(only.body), name || only.name, depth, false, under);
      return;
    }
    // The whole model isn't a row: "Show all" is the same.
    const isAll = depth === 0 && parts.length === 0 && under.length === total;
    if (!isAll) row(nodes.get(node) ?? "", name, depth, true, under);
    const inner = isAll ? 0 : depth + 1;
    for (const { name: own, body } of node.bodies) {
      row(bodyId(body), own, inner, false, [body]);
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

/** The body rows a row stands for: itself, or an assembly's. */
function rowsUnder(parts: readonly ModelPart[], part: ModelPart): ModelPart[] {
  if (!part.group) return [part];
  const own = new Set(part.bodies);
  return parts.filter(
    (row) => !row.group && row.bodies.some((body) => own.has(body)),
  );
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
  const rows = rowsUnder(parts, part);
  const next = new Set(hidden);
  const hide = rows.some((row) => !hidden.has(row.id));
  for (const row of rows) {
    if (hide) next.add(row.id);
    else next.delete(row.id);
  }
  return next;
}

/** The rows switched off so that only `part` is left. */
export function isolatePart(
  parts: readonly ModelPart[],
  part: ModelPart,
): Set<string> {
  const kept = new Set(rowsUnder(parts, part).map((row) => row.id));
  return new Set(
    parts.filter((row) => !row.group && !kept.has(row.id)).map((row) => row.id),
  );
}

/** Shown, hidden, or an assembly with some of each. */
export function partState(
  parts: readonly ModelPart[],
  hidden: ReadonlySet<string>,
  part: ModelPart,
): "shown" | "hidden" | "some" {
  if (!part.group) return hidden.has(part.id) ? "hidden" : "shown";
  let shown = 0;
  let off = 0;
  for (const row of rowsUnder(parts, part)) {
    if (hidden.has(row.id)) off += 1;
    else shown += 1;
  }
  return off === 0 ? "shown" : shown === 0 ? "hidden" : "some";
}

/**
 * The rows to list: those whose name holds every searched word, with the
 * assemblies above them, or without a search everything not inside a
 * folded assembly.
 */
export function visibleParts(
  parts: readonly ModelPart[],
  search: string,
  folded: ReadonlySet<string>,
): ModelPart[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const out: ModelPart[] = [];
  if (words.length === 0) {
    let below = Number.POSITIVE_INFINITY;
    for (const part of parts) {
      if (part.depth > below) continue;
      below =
        part.group && folded.has(part.id)
          ? part.depth
          : Number.POSITIVE_INFINITY;
      out.push(part);
    }
    return out;
  }
  const above: ModelPart[] = [];
  for (const part of parts) {
    above.length = Math.min(above.length, part.depth);
    above[part.depth] = part;
    const name = part.name.toLowerCase();
    if (!words.every((word) => name.includes(word))) continue;
    for (const row of above) {
      if (row && !out.includes(row)) out.push(row);
    }
  }
  return out;
}
