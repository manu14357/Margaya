import type { Box, PartNode, Vec3 } from "./types";

// The parts tree as rows, and the rows grouped the way a bill of materials
// counts them.

export type PartRow = Omit<PartNode, "children"> & {
  parentId: string | null;
  assembly: boolean;
};

/** Every node, parents before their children. */
export function partRows(tree: PartNode): PartRow[] {
  const rows: PartRow[] = [];
  const add = (node: PartNode, parentId: string | null) => {
    const { children, ...own } = node;
    rows.push({ ...own, parentId, assembly: children.length > 0 });
    for (const child of children) add(child, node.id);
  };
  add(tree, null);
  return rows;
}

/** "Bracket:2" and "Bracket<2>" are the second place of one part. */
export function partName(name: string): string {
  return name.replace(/(?::\d+|\s*<\d+>)$/, "").trim() || name.trim() || "Part";
}

export type PartGroup = {
  key: string;
  name: string;
  assembly: boolean;
  quantity: number;
  partIds: string[];
  size: Vec3 | null;
  volumeMm3: number | null;
};

const sizeOf = (box: Box | null): Vec3 | null =>
  box
    ? [
        box.max[0] - box.min[0],
        box.max[1] - box.min[1],
        box.max[2] - box.min[2],
      ]
    : null;

/** Equal for parts a person would order as one. */
function keyOf(node: PartNode): string {
  const name = partName(node.name).toLowerCase();
  if (node.children.length === 0) return `${node.shape ?? "?"}|${name}`;
  const inside = new Map<string, number>();
  for (const child of node.children) {
    const key = keyOf(child);
    inside.set(key, (inside.get(key) ?? 0) + 1);
  }
  const list = [...inside].sort(([a], [b]) => (a < b ? -1 : 1));
  return `[${name}|${list.map(([key, count]) => `${count}x${key}`).join(",")}]`;
}

/** A model whose root only wraps another assembly starts there. */
function topOf(tree: PartNode): PartNode {
  let top = tree;
  while (top.children.length === 1 && top.children[0]?.children.length) {
    top = top.children[0] as PartNode;
  }
  return top;
}

export const BOM_LEVELS = ["top", "parts"] as const;
export type BomLevels = (typeof BOM_LEVELS)[number];

/**
 * What the assembly is made of: its direct sub-assemblies and parts, or
 * with "parts" every single part whatever holds it. Empty for a model that
 * is one part.
 */
export function groupParts(tree: PartNode, levels: BomLevels): PartGroup[] {
  const groups = new Map<string, PartGroup>();
  const add = (node: PartNode) => {
    const assembly = node.children.length > 0;
    if (assembly && levels === "parts") {
      node.children.forEach(add);
      return;
    }
    const key = keyOf(node);
    const group = groups.get(key);
    if (group) {
      group.quantity += 1;
      group.partIds.push(node.id);
      return;
    }
    groups.set(key, {
      // Short, and the same for the same model.
      key: String(groups.size + 1),
      name: partName(node.name),
      assembly,
      quantity: 1,
      partIds: [node.id],
      size: sizeOf(node.bounds),
      volumeMm3: node.volumeMm3,
    });
  };
  const top = topOf(tree);
  top.children.forEach(add);
  return [...groups.values()];
}
