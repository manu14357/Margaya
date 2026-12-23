import { addDecimal, divideDecimal, multiplyDecimal } from "@margaya/apps";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  unitTable,
} from "../database/schema";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import {
  DEFAULT_EXPLODE_DEPTH,
  DEFAULT_EXPLODE_NODES,
  type Executor,
  ITEM_NOT_FOUND,
  MAX_EXPLODE_DEPTH,
  MAX_EXPLODE_NODES,
  METHOD_NOT_FOUND,
} from "./types";

// The exploded BOM: "how it is made", down through each made component's
// method. Level by level (one query per level), with quantities rolled up
// from the root, a depth cap, a node cap and cycle detection (the loop guard
// keeps loops out; this only stops a walk if one slipped in). No costs.

export type MethodRef = { id: string; version: number; status: string };

export type ExplodeLine = {
  lineId: string;
  methodId: string;
  componentItemId: string;
  componentMethodId: string | null;
  quantity: string;
  conversionFactor: string | null;
  scrapPercent: string;
  lineType: string;
  position: number;
  number: string;
  revision: string;
  name: string;
  kind: string;
  supply: string;
  unitCode: string | null;
  operationName: string | null;
};

export type ExplodeLoader = {
  linesOf: (methodIds: readonly string[]) => Promise<ExplodeLine[]>;
  /**
   * Each item's default method: its active version, else its newest draft.
   * Items without one are left out.
   */
  activeMethodsOf: (
    itemIds: readonly string[],
  ) => Promise<Map<string, MethodRef>>;
  /**
   * Methods that win over the version a line points at: when the root is a
   * change request's draft, that change's other drafts.
   */
  preferredMethodsOf?: (
    itemIds: readonly string[],
  ) => Promise<Map<string, MethodRef>>;
  methodsByIds: (ids: readonly string[]) => Promise<Map<string, MethodRef>>;
};

export type BomNode = {
  /** Unique within this answer: the path of line ids from the root. */
  key: string;
  parentKey: string | null;
  level: number;
  lineId: string;
  itemId: string;
  number: string;
  revision: string;
  name: string;
  kind: string;
  supply: string;
  lineType: string;
  /** Component units per one parent unit (line quantity × factor). */
  quantityPer: string;
  /** Per one root unit, without and with scrap compounded down the tree. */
  extendedQuantity: string;
  extendedWithScrap: string;
  scrapPercent: string;
  unitCode: string | null;
  operationName: string | null;
  /** The method version this made node explodes through, if any. */
  method: MethodRef | null;
  hasChildren: boolean;
  /** The component is one of its own ancestors: not walked further. */
  cycle: boolean;
};

export type Explosion = {
  nodes: BomNode[];
  /** True when the depth or node cap cut the walk short. */
  truncated: boolean;
  depth: number;
  maxNodes: number;
};

const MADE_LINE_TYPES = new Set(["sub_assembly", "kit"]);

/** Component units per parent unit: the line quantity times its factor. */
export function quantityPer(line: {
  quantity: string;
  conversionFactor: string | null;
}): string {
  return line.conversionFactor
    ? multiplyDecimal(line.quantity, line.conversionFactor)
    : multiplyDecimal(line.quantity, "1");
}

/**
 * What must be issued so that `quantity` is left after `scrapPercent` is
 * lost. Work orders and planning count the same way: 10% lost out of 111.1
 * leaves 100.
 */
export function withScrap(quantity: string, scrapPercent: string): string {
  return divideDecimal(
    quantity,
    addDecimal("1", multiplyDecimal(scrapPercent, "-0.01", 9), 9),
  );
}

export async function buildExplosion(
  root: { itemId: string; method: MethodRef },
  loader: ExplodeLoader,
  options: { depth?: number; maxNodes?: number } = {},
): Promise<Explosion> {
  const depth = Math.min(
    Math.max(1, options.depth ?? DEFAULT_EXPLODE_DEPTH),
    MAX_EXPLODE_DEPTH,
  );
  const maxNodes = Math.min(
    Math.max(1, options.maxNodes ?? DEFAULT_EXPLODE_NODES),
    MAX_EXPLODE_NODES,
  );
  type Pending = {
    key: string | null;
    methodId: string;
    ancestors: ReadonlySet<string>;
    extended: string;
    extendedWithScrap: string;
  };
  const children = new Map<string | null, BomNode[]>();
  let count = 0;
  let truncated = false;
  let frontier: Pending[] = [
    {
      key: null,
      methodId: root.method.id,
      ancestors: new Set([root.itemId]),
      extended: "1",
      extendedWithScrap: "1",
    },
  ];

  for (let level = 1; frontier.length > 0; level++) {
    if (level > depth) {
      // Cut short only when something is below.
      truncated =
        (await loader.linesOf([...new Set(frontier.map((p) => p.methodId))]))
          .length > 0;
      break;
    }
    const lines = await loader.linesOf([
      ...new Set(frontier.map((p) => p.methodId)),
    ]);
    const byMethod = new Map<string, ExplodeLine[]>();
    for (const line of lines) {
      const list = byMethod.get(line.methodId) ?? [];
      list.push(line);
      byMethod.set(line.methodId, list);
    }
    const madeWithout = lines
      .filter(
        (line) =>
          MADE_LINE_TYPES.has(line.lineType) && line.componentMethodId === null,
      )
      .map((line) => line.componentItemId);
    const pinned = lines
      .map((line) => line.componentMethodId)
      .filter((id): id is string => id !== null);
    const made = lines
      .filter((line) => MADE_LINE_TYPES.has(line.lineType))
      .map((line) => line.componentItemId);
    const [active, byId, preferred] = await Promise.all([
      madeWithout.length
        ? loader.activeMethodsOf([...new Set(madeWithout)])
        : Promise.resolve(new Map<string, MethodRef>()),
      pinned.length
        ? loader.methodsByIds([...new Set(pinned)])
        : Promise.resolve(new Map<string, MethodRef>()),
      made.length && loader.preferredMethodsOf
        ? loader.preferredMethodsOf([...new Set(made)])
        : Promise.resolve(new Map<string, MethodRef>()),
    ]);

    const next: Pending[] = [];
    for (const parent of frontier) {
      const list = (byMethod.get(parent.methodId) ?? []).sort(
        (a, b) => a.position - b.position || a.lineId.localeCompare(b.lineId),
      );
      const siblings: BomNode[] = [];
      for (const line of list) {
        if (count >= maxNodes) {
          truncated = true;
          break;
        }
        count++;
        const per = quantityPer(line);
        const extended = multiplyDecimal(parent.extended, per);
        const extendedScrap = withScrap(
          multiplyDecimal(parent.extendedWithScrap, per),
          line.scrapPercent,
        );
        const made = MADE_LINE_TYPES.has(line.lineType);
        const method = made
          ? (preferred.get(line.componentItemId) ??
            (line.componentMethodId
              ? byId.get(line.componentMethodId)
              : active.get(line.componentItemId)) ??
            null)
          : null;
        const cycle = parent.ancestors.has(line.componentItemId);
        const key = parent.key ? `${parent.key}/${line.lineId}` : line.lineId;
        siblings.push({
          key,
          parentKey: parent.key,
          level,
          lineId: line.lineId,
          itemId: line.componentItemId,
          number: line.number,
          revision: line.revision,
          name: line.name,
          kind: line.kind,
          supply: line.supply,
          lineType: line.lineType,
          quantityPer: per,
          extendedQuantity: extended,
          extendedWithScrap: extendedScrap,
          scrapPercent: line.scrapPercent,
          unitCode: line.unitCode,
          operationName: line.operationName,
          method,
          hasChildren: false,
          cycle,
        });
        if (method && !cycle) {
          next.push({
            key,
            methodId: method.id,
            ancestors: new Set([...parent.ancestors, line.componentItemId]),
            extended,
            extendedWithScrap: extendedScrap,
          });
        }
      }
      if (siblings.length) children.set(parent.key, siblings);
      if (truncated) break;
    }
    frontier = truncated ? [] : next;
  }

  // Depth-first order, so a flat list reads as an indented tree.
  const nodes: BomNode[] = [];
  const visit = (key: string | null) => {
    for (const node of children.get(key) ?? []) {
      node.hasChildren = (children.get(node.key) ?? []).length > 0;
      nodes.push(node);
      visit(node.key);
    }
  };
  visit(null);
  return { nodes, truncated, depth, maxNodes };
}

/**
 * The default method of each item: the active version, else the newest draft
 * no change request owns. One query; never an archived version.
 */
export async function defaultMethodsOf(
  itemIds: readonly string[],
  executor: Executor = db,
): Promise<Map<string, MethodRef>> {
  if (itemIds.length === 0) return new Map();
  const rows = await executor
    .select({
      id: itemMethodTable.id,
      itemId: itemMethodTable.itemId,
      version: itemMethodTable.version,
      status: itemMethodTable.status,
    })
    .from(itemMethodTable)
    .where(
      and(
        inArray(itemMethodTable.itemId, [...itemIds]),
        or(
          eq(itemMethodTable.status, "active"),
          and(
            eq(itemMethodTable.status, "draft"),
            isNull(itemMethodTable.changeId),
          ),
        ),
      ),
    );
  return pickDefaults(rows);
}

/** Active first, then the highest version: pure, for the unit tests. */
export function pickDefaults(
  rows: readonly (MethodRef & { itemId: string })[],
): Map<string, MethodRef> {
  const out = new Map<string, MethodRef>();
  for (const row of rows) {
    const seen = out.get(row.itemId);
    const better =
      !seen ||
      (seen.status !== "active" &&
        (row.status === "active" || row.version > seen.version));
    if (better) {
      out.set(row.itemId, {
        id: row.id,
        version: row.version,
        status: row.status,
      });
    }
  }
  return out;
}

/** The drafts a change request owns, by item. */
export async function changeDraftsOf(
  changeId: string,
  itemIds: readonly string[],
  executor: Executor = db,
): Promise<Map<string, MethodRef>> {
  if (itemIds.length === 0) return new Map();
  const rows = await executor
    .select({
      id: itemMethodTable.id,
      itemId: itemMethodTable.itemId,
      version: itemMethodTable.version,
      status: itemMethodTable.status,
    })
    .from(itemMethodTable)
    .where(
      and(
        inArray(itemMethodTable.itemId, [...itemIds]),
        eq(itemMethodTable.status, "draft"),
        eq(itemMethodTable.changeId, changeId),
      ),
    );
  return pickDefaults(rows);
}

export function databaseExplodeLoader(
  executor: Executor = db,
  options: { changeId?: string | null } = {},
): ExplodeLoader {
  const { changeId } = options;
  return {
    ...(changeId
      ? {
          preferredMethodsOf: (itemIds: readonly string[]) =>
            changeDraftsOf(changeId, itemIds, executor),
        }
      : {}),
    async linesOf(methodIds) {
      if (methodIds.length === 0) return [];
      const rows = await executor
        .select({
          lineId: itemMethodLineTable.id,
          methodId: itemMethodLineTable.methodId,
          componentItemId: itemMethodLineTable.componentItemId,
          componentMethodId: itemMethodLineTable.componentMethodId,
          quantity: itemMethodLineTable.quantity,
          conversionFactor: itemMethodLineTable.conversionFactor,
          scrapPercent: itemMethodLineTable.scrapPercent,
          lineType: itemMethodLineTable.lineType,
          position: itemMethodLineTable.position,
          number: itemTable.number,
          revision: itemTable.revision,
          name: itemTable.name,
          kind: itemTable.kind,
          supply: itemTable.supply,
          unitCode: unitTable.code,
          operationName: itemMethodOperationTable.name,
        })
        .from(itemMethodLineTable)
        .innerJoin(
          itemTable,
          eq(itemTable.id, itemMethodLineTable.componentItemId),
        )
        .leftJoin(unitTable, eq(unitTable.id, itemTable.unitId))
        .leftJoin(
          itemMethodOperationTable,
          eq(itemMethodOperationTable.id, itemMethodLineTable.operationId),
        )
        .where(inArray(itemMethodLineTable.methodId, [...methodIds]));
      return rows.map((row) => ({
        ...row,
        quantity: String(row.quantity),
        conversionFactor:
          row.conversionFactor === null ? null : String(row.conversionFactor),
        scrapPercent: String(row.scrapPercent),
      }));
    },
    activeMethodsOf: (itemIds) => defaultMethodsOf(itemIds, executor),
    async methodsByIds(ids) {
      const rows = await executor
        .select({
          id: itemMethodTable.id,
          version: itemMethodTable.version,
          status: itemMethodTable.status,
        })
        .from(itemMethodTable)
        .where(inArray(itemMethodTable.id, [...ids]));
      return new Map(rows.map((row) => [row.id, row]));
    },
  };
}

/**
 * The method a whole-item read starts from: the active version, else the
 * newest draft no change request owns. Never an archived one.
 */
export async function defaultMethodOf(
  itemId: string,
  executor: Executor = db,
): Promise<MethodRef | null> {
  return (await defaultMethodsOf([itemId], executor)).get(itemId) ?? null;
}

/**
 * Explodes an item's BOM: from `methodId` when given (a version of the
 * item, for example a change request's draft), else its default method.
 */
export async function explodeBom(
  workspaceId: string,
  itemId: string,
  options: { depth?: number; maxNodes?: number; methodId?: string | null } = {},
) {
  const [item] = await db
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  let method: MethodRef | null;
  let changeId: string | null = null;
  if (options.methodId) {
    const [row] = await db
      .select({
        id: itemMethodTable.id,
        version: itemMethodTable.version,
        status: itemMethodTable.status,
        changeId: itemMethodTable.changeId,
      })
      .from(itemMethodTable)
      .where(
        and(
          eq(itemMethodTable.id, options.methodId),
          eq(itemMethodTable.itemId, itemId),
        ),
      )
      .limit(1);
    if (!row) throw new HTTPException(404, { message: METHOD_NOT_FOUND });
    method = { id: row.id, version: row.version, status: row.status };
    changeId = row.status === "draft" ? row.changeId : null;
  } else {
    method = await defaultMethodOf(itemId);
  }
  if (!method) {
    return {
      itemId,
      method: null,
      nodes: [],
      truncated: false,
      depth: options.depth ?? DEFAULT_EXPLODE_DEPTH,
      maxNodes: options.maxNodes ?? DEFAULT_EXPLODE_NODES,
    };
  }
  const explosion = await buildExplosion(
    { itemId, method },
    databaseExplodeLoader(db, { changeId }),
    options,
  );
  return { itemId, method, ...explosion };
}

export const BOM_CSV_COLUMNS = [
  "level",
  "number",
  "revision",
  "name",
  "kind",
  "line_type",
  "quantity_per",
  "unit",
  "scrap_percent",
  "extended_quantity",
  "extended_with_scrap",
  "operation",
  "method_version",
] as const;

/** The exploded BOM as CSV (the shared dialect; formula-safe). No costs. */
export function bomCsv(nodes: readonly BomNode[]): string {
  const lines = [csvLine([...BOM_CSV_COLUMNS])];
  for (const node of nodes) {
    lines.push(
      csvLine([
        node.level,
        node.number,
        node.revision,
        node.name,
        node.kind,
        node.lineType,
        node.quantityPer,
        node.unitCode,
        node.scrapPercent,
        node.extendedQuantity,
        node.extendedWithScrap,
        node.operationName,
        node.method?.version ?? null,
      ]),
    );
  }
  return CSV_BOM + lines.join("");
}
