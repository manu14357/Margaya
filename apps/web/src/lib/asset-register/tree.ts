// The register as a location tree for the "Locations" view: locations hold
// sub-locations and assets; anything whose parent isn't in the list sits at
// the top. Locations come before assets, then names in alphabetical order.

export type TreeItem = {
  id: string;
  kind: "asset" | "location";
  name: string;
  code: string;
  parentId: string | null;
};

export type TreeNode<T extends TreeItem> = {
  item: T;
  depth: number;
  children: TreeNode<T>[];
};

function compare(a: TreeItem, b: TreeItem) {
  if (a.kind !== b.kind) return a.kind === "location" ? -1 : 1;
  return (
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
    a.code.localeCompare(b.code)
  );
}

export function buildAssetTree<T extends TreeItem>(items: readonly T[]) {
  const ids = new Set(items.map((item) => item.id));
  const byParent = new Map<string | null, T[]>();
  for (const item of items) {
    const parent =
      item.parentId && ids.has(item.parentId) ? item.parentId : null;
    const list = byParent.get(parent) ?? [];
    list.push(item);
    byParent.set(parent, list);
  }
  const seen = new Set<string>();
  const build = (parent: string | null, depth: number): TreeNode<T>[] =>
    (byParent.get(parent) ?? [])
      .slice()
      .sort(compare)
      .flatMap((item) => {
        // Guards against a loop in stale data: each item shows once.
        if (seen.has(item.id)) return [];
        seen.add(item.id);
        return [{ item, depth, children: build(item.id, depth + 1) }];
      });
  return build(null, 0);
}

/** Depth-first rows of the tree, leaving out what sits under a collapsed id. */
export function flattenAssetTree<T extends TreeItem>(
  nodes: readonly TreeNode<T>[],
  collapsed: ReadonlySet<string>,
): TreeNode<T>[] {
  const out: TreeNode<T>[] = [];
  const walk = (list: readonly TreeNode<T>[]) => {
    for (const node of list) {
      out.push(node);
      if (!collapsed.has(node.item.id)) walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

/** Each location's name with its path, for pickers ("Plant 1 › Line 2"). */
export function locationPaths<T extends TreeItem>(items: readonly T[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  const paths = new Map<string, string>();
  for (const item of items) {
    if (item.kind !== "location") continue;
    const names: string[] = [];
    let current: T | undefined = item;
    const visited = new Set<string>();
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      names.unshift(current.name);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    paths.set(item.id, names.join(" › "));
  }
  return paths;
}

/** Ids of `id` and everything under it, so a location can't move into itself. */
export function descendantIds<T extends TreeItem>(
  items: readonly T[],
  id: string,
): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const item of items) {
      if (item.parentId && out.has(item.parentId) && !out.has(item.id)) {
        out.add(item.id);
        grew = true;
      }
    }
  }
  return out;
}
