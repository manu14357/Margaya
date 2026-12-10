import { and, eq, inArray, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
} from "../database/schema";
import { bomLoop } from "./errors";
import { lockBomStructure } from "./lock";
import { type Executor, MAX_BOM_LEVELS, type Transaction } from "./types";

// The BOM loop guard. A line parent -> component closes a loop when the
// parent can already be reached from the component. The walk follows every
// active AND draft method (a loop assembled through drafts is caught when
// the line is written, not only at activation), up to 100 levels; deeper
// than that is refused too. Archived versions are history and never walked.

export type EdgeLoader = (
  itemIds: readonly string[],
) => Promise<ReadonlyArray<readonly [parent: string, component: string]>>;

export type LoopWalk =
  | { kind: "clear" }
  | { kind: "loop"; path: string[] }
  | { kind: "too_deep" };

/**
 * Breadth-first from `starts` through `edges`, looking for `target`. Returns
 * the path start -> ... -> target when found. Pure but for the loader, so
 * it is unit tested with an in-memory graph.
 */
export async function findPath(
  starts: readonly string[],
  target: string,
  edges: EdgeLoader,
  maxLevels: number = MAX_BOM_LEVELS,
): Promise<LoopWalk> {
  const cameFrom = new Map<string, string | null>();
  let frontier: string[] = [];
  for (const start of new Set(starts)) {
    if (start === target) return { kind: "loop", path: [start] };
    cameFrom.set(start, null);
    frontier.push(start);
  }
  const pathTo = (node: string) => {
    const path: string[] = [];
    let at: string | null | undefined = node;
    while (at) {
      path.unshift(at);
      at = cameFrom.get(at);
    }
    return path;
  };
  for (let level = 0; frontier.length > 0; level++) {
    if (level >= maxLevels) return { kind: "too_deep" };
    const next: string[] = [];
    for (const [parent, component] of await edges(frontier)) {
      if (cameFrom.has(component)) continue;
      cameFrom.set(component, parent);
      if (component === target)
        return { kind: "loop", path: pathTo(component) };
      next.push(component);
    }
    frontier = next;
  }
  return { kind: "clear" };
}

/** parent -> component edges of every active or draft method of `itemIds`. */
export function liveBomEdges(executor: Executor): EdgeLoader {
  return async (itemIds) => {
    if (itemIds.length === 0) return [];
    const rows = await executor
      .selectDistinct({
        parent: itemMethodLineTable.parentItemId,
        component: itemMethodLineTable.componentItemId,
      })
      .from(itemMethodLineTable)
      .innerJoin(
        itemMethodTable,
        eq(itemMethodTable.id, itemMethodLineTable.methodId),
      )
      .where(
        and(
          inArray(itemMethodLineTable.parentItemId, [...itemIds]),
          ne(itemMethodTable.status, "archived"),
        ),
      );
    return rows
      .map((row) => [row.parent, row.component] as const)
      .sort((a, b) =>
        a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0]),
      );
  };
}

async function readableNumbers(executor: Executor, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const rows = await executor
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
    })
    .from(itemTable)
    .where(inArray(itemTable.id, [...ids]));
  const byId = new Map(
    rows.map((row) => [
      row.id,
      row.revision ? `${row.number} rev ${row.revision}` : row.number,
    ]),
  );
  return ids.map((id) => byId.get(id) ?? id);
}

/**
 * Refuses (422 BOM_LOOP, with the loop as readable numbers) when adding
 * `componentItemId` under `parentItemId` would make the parent part of its
 * own tree. Takes the workspace's BOM structure lock, so call it after
 * assertMethodWritable (which already holds it) and before writing.
 */
export async function assertNoCycle(
  tx: Transaction,
  parentItemId: string,
  componentItemId: string | readonly string[],
): Promise<void> {
  const components =
    typeof componentItemId === "string" ? [componentItemId] : componentItemId;
  if (components.length === 0) return;
  if (components.includes(parentItemId)) {
    throw bomLoop(await readableNumbers(tx, [parentItemId, parentItemId]));
  }
  const [parent] = await tx
    .select({ workspaceId: itemTable.workspaceId })
    .from(itemTable)
    .where(eq(itemTable.id, parentItemId))
    .limit(1);
  if (!parent) throw new HTTPException(404, { message: "Item not found" });
  await lockBomStructure(tx, parent.workspaceId);
  const walk = await findPath(components, parentItemId, liveBomEdges(tx));
  if (walk.kind === "too_deep") {
    throw new HTTPException(422, {
      message: `The bill of materials is deeper than ${MAX_BOM_LEVELS} levels.`,
    });
  }
  if (walk.kind === "loop") {
    throw bomLoop(await readableNumbers(tx, [parentItemId, ...walk.path]));
  }
}
