import { addDecimal, multiplyDecimal } from "@margaya/apps";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryCountTable,
  itemCategoryTable,
  itemTable,
  lotTable,
  projectTable,
  registerItemTable,
  siteTable,
  taskApprovalRequestTable,
  taskTable,
  unitTable,
  userTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { withUnreadTasks } from "../project/visibility";
import { escapeLikePattern } from "../search/like-pattern";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { allowedActions } from "../utils/posting";
import { maySeeExpected, type StockViewer } from "./access";
import {
  COUNT_LINE_NOT_FOUND,
  COUNT_NOT_FOUND,
  type CountView,
  countMachine,
} from "./types";

// Reading counts. Every line leaves through `lineView`, which drops what the
// books expect unless maySeeExpected allows it; no other code returns lines.

export type CountRow = typeof inventoryCountTable.$inferSelect;
export type CountLineRow = typeof inventoryCountLineTable.$inferSelect;

export async function loadCount(
  executor: Executor,
  workspaceId: string,
  countId: string,
): Promise<CountRow> {
  const [row] = await executor
    .select()
    .from(inventoryCountTable)
    .where(
      and(
        eq(inventoryCountTable.id, countId),
        eq(inventoryCountTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: COUNT_NOT_FOUND });
  return row;
}

const plain = (value: string) => addDecimal(value, "0");
const plainOrNull = (value: string | null) =>
  value === null ? null : plain(value);

/** Counted minus what the books held when it was counted. */
export function differenceOf(line: {
  countedQuantity: string | null;
  expectedQuantity: string | null;
  systemQuantity: string;
}): string | null {
  if (line.countedQuantity === null) return null;
  return addDecimal(
    line.countedQuantity,
    multiplyDecimal(line.expectedQuantity ?? line.systemQuantity, "-1"),
  );
}

/** SQL of differenceOf(...) <> 0. */
export const differs = sql`(${inventoryCountLineTable.countedQuantity} is not null and ${inventoryCountLineTable.countedQuantity} <> coalesce(${inventoryCountLineTable.expectedQuantity}, ${inventoryCountLineTable.systemQuantity}))`;

type Progress = {
  lines: number;
  counted: number;
  found: number;
  different: number | null;
};

async function progressOf(
  executor: Executor,
  countIds: readonly string[],
): Promise<Map<string, Progress>> {
  if (countIds.length === 0) return new Map();
  const rows = await executor
    .select({
      countId: inventoryCountLineTable.countId,
      lines: sql<number>`count(*)::int`,
      counted: sql<number>`count(${inventoryCountLineTable.countedQuantity})::int`,
      found: sql<number>`(count(*) filter (where ${inventoryCountLineTable.found}))::int`,
      different: sql<number>`(count(*) filter (where ${differs}))::int`,
    })
    .from(inventoryCountLineTable)
    .where(inArray(inventoryCountLineTable.countId, [...countIds]))
    .groupBy(inventoryCountLineTable.countId);
  return new Map(rows.map(({ countId, ...row }) => [countId, row]));
}

const creator = alias(userTable, "count_creator");
const confirmer = alias(userTable, "count_confirmer");
const poster = alias(userTable, "count_poster");
const counter = alias(userTable, "count_counter");

const person = (id: string | null, name: string | null) =>
  id && name ? { id, name } : null;

function summary(
  row: CountRow,
  site: { id: string; code: string; name: string },
  createdBy: { id: string; name: string } | null,
  progress: Progress | undefined,
  viewer: StockViewer,
) {
  const known = progress ?? { lines: 0, counted: 0, found: 0, different: 0 };
  const visible = maySeeExpected(row, viewer);
  return {
    id: row.id,
    number: row.number,
    name: row.name,
    status: row.status,
    blind: row.blind,
    site,
    snapshotAt: row.snapshotAt,
    postedAt: row.postedAt,
    createdAt: row.createdAt,
    createdBy,
    progress: {
      ...known,
      // Which lines a counter added tells which the books expected.
      different: visible ? known.different : null,
    },
  };
}

export type ListCountsInput = {
  q?: string;
  status?: "open" | CountRow["status"];
  siteId?: string;
  cursor?: string;
  limit: number;
};

function encodeCursor(keys: readonly string[]) {
  return Buffer.from(JSON.stringify(keys)).toString("base64url");
}
function decodeCursor(raw: string, length: number): string[] {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    );
    if (
      Array.isArray(value) &&
      value.length === length &&
      value.every((key) => typeof key === "string")
    ) {
      return value;
    }
  } catch {
    // fall through
  }
  throw new HTTPException(400, { message: "cursor: invalid" });
}

export async function listCounts(
  workspaceId: string,
  viewer: StockViewer,
  input: ListCountsInput,
) {
  const where: (SQL | undefined)[] = [
    eq(inventoryCountTable.workspaceId, workspaceId),
    input.status === "open"
      ? inArray(inventoryCountTable.status, [
          "draft",
          "counting",
          "confirmed",
          "in_approval",
        ])
      : input.status
        ? eq(inventoryCountTable.status, input.status)
        : undefined,
    input.siteId ? eq(inventoryCountTable.siteId, input.siteId) : undefined,
  ];
  const text = input.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    where.push(
      or(
        ilike(inventoryCountTable.number, pattern),
        ilike(inventoryCountTable.name, pattern),
      ),
    );
  }
  if (input.cursor) {
    const [at = "", id = ""] = decodeCursor(input.cursor, 2);
    if (!/^\d{4}-\d\d-\d\d[ T][\d:.+-]+$/.test(at)) {
      throw new HTTPException(400, { message: "cursor: invalid" });
    }
    where.push(
      sql`(${inventoryCountTable.createdAt}, ${inventoryCountTable.id}) < (${at}::timestamptz, ${id})`,
    );
  }
  const rows = await db
    .select({
      row: inventoryCountTable,
      // Full precision: a Date would drop microseconds and skip rows.
      at: sql<string>`${inventoryCountTable.createdAt}::text`,
      site: { id: siteTable.id, code: siteTable.code, name: siteTable.name },
      createdById: creator.id,
      createdByName: creator.name,
    })
    .from(inventoryCountTable)
    .innerJoin(siteTable, eq(siteTable.id, inventoryCountTable.siteId))
    .leftJoin(creator, eq(creator.id, inventoryCountTable.createdBy))
    .where(and(...where))
    .orderBy(desc(inventoryCountTable.createdAt), desc(inventoryCountTable.id))
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const progress = await progressOf(
    db,
    page.map(({ row }) => row.id),
  );
  const last = page.at(-1);
  return {
    counts: page.map(({ row, site, createdById, createdByName }) =>
      summary(
        row,
        site,
        person(createdById, createdByName),
        progress.get(row.id),
        viewer,
      ),
    ),
    nextCursor:
      rows.length > input.limit && last
        ? encodeCursor([last.at, last.row.id])
        : null,
  };
}

export const itemColumns = {
  id: itemTable.id,
  number: itemTable.number,
  revision: itemTable.revision,
  name: itemTable.name,
  unit: unitTable.code,
  decimals: unitTable.decimals,
  tracking: itemTable.tracking,
};
export const binColumns = {
  id: registerItemTable.id,
  code: registerItemTable.code,
  name: registerItemTable.name,
};

async function scopeView(workspaceId: string, row: CountRow) {
  const { binIds, itemIds, categoryIds, includeZero } = row.scope;
  const [bins, items, categories] = await Promise.all([
    binIds.length > 0
      ? db
          .select(binColumns)
          .from(registerItemTable)
          .where(
            and(
              eq(registerItemTable.workspaceId, workspaceId),
              inArray(registerItemTable.id, binIds),
            ),
          )
          .orderBy(asc(registerItemTable.code))
      : [],
    itemIds.length > 0
      ? db
          .select(itemColumns)
          .from(itemTable)
          .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
          .where(
            and(
              eq(itemTable.workspaceId, workspaceId),
              inArray(itemTable.id, itemIds),
            ),
          )
          .orderBy(asc(itemTable.number))
      : [],
    categoryIds.length > 0
      ? db
          .select({ id: itemCategoryTable.id, name: itemCategoryTable.name })
          .from(itemCategoryTable)
          .where(
            and(
              eq(itemCategoryTable.workspaceId, workspaceId),
              inArray(itemCategoryTable.id, categoryIds),
            ),
          )
          .orderBy(asc(itemCategoryTable.name))
      : [],
  ]);
  return { bins, items, categories, includeZero };
}

/** The linked task, unless its project is hidden from the caller. */
async function taskView(taskId: string | null, hidden: readonly string[]) {
  if (!taskId) return null;
  const [task] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      number: taskTable.number,
      title: taskTable.title,
      slug: projectTable.slug,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(eq(taskTable.id, taskId), isNull(taskTable.deletedAt)))
    .limit(1);
  if (!task) return null;
  if ((await withUnreadTasks(hidden)).includes(task.projectId)) return null;
  return {
    id: task.id,
    projectId: task.projectId,
    key: formatTaskKey(task.slug, task.number),
    title: task.title,
  };
}

async function approvalView(
  requestId: string | null,
  hidden: readonly string[],
) {
  if (!requestId) return null;
  const [row] = await db
    .select({
      status: taskApprovalRequestTable.status,
      taskId: taskTable.id,
      projectId: taskTable.projectId,
    })
    .from(taskApprovalRequestTable)
    .innerJoin(taskTable, eq(taskTable.id, taskApprovalRequestTable.taskId))
    .where(eq(taskApprovalRequestTable.id, requestId))
    .limit(1);
  if (!row) return null;
  const canSee = !hidden.includes(row.projectId);
  return {
    status: row.status,
    taskId: canSee ? row.taskId : "",
    projectId: canSee ? row.projectId : "",
    canSee,
  };
}

export async function getCount(
  workspaceId: string,
  countId: string,
  viewer: StockViewer,
  /** Projects the caller can't see: their tasks stay out of the answer. */
  hiddenProjects: readonly string[],
) {
  const [found] = await db
    .select({
      row: inventoryCountTable,
      site: { id: siteTable.id, code: siteTable.code, name: siteTable.name },
      createdById: creator.id,
      createdByName: creator.name,
      confirmedById: confirmer.id,
      confirmedByName: confirmer.name,
      postedById: poster.id,
      postedByName: poster.name,
    })
    .from(inventoryCountTable)
    .innerJoin(siteTable, eq(siteTable.id, inventoryCountTable.siteId))
    .leftJoin(creator, eq(creator.id, inventoryCountTable.createdBy))
    .leftJoin(confirmer, eq(confirmer.id, inventoryCountTable.confirmedBy))
    .leftJoin(poster, eq(poster.id, inventoryCountTable.postedBy))
    .where(
      and(
        eq(inventoryCountTable.id, countId),
        eq(inventoryCountTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!found) throw new HTTPException(404, { message: COUNT_NOT_FOUND });
  const { row } = found;
  const [progress, scope, task, approval] = await Promise.all([
    progressOf(db, [row.id]),
    scopeView(workspaceId, row),
    taskView(row.taskId, hiddenProjects),
    approvalView(row.approvalRequestId, hiddenProjects),
  ]);
  // Counting alone needs stock:count; running the count (freezing, changing
  // what it covers, cancelling it) also needs stock:read.
  const actions = viewer.count
    ? allowedActions(
        countMachine,
        row.status,
        (permission) =>
          viewer.read &&
          (!permission.stock?.includes("adjust") || viewer.adjust),
      ).filter((action) => viewer.read || action === "confirm")
    : [];
  return {
    ...summary(
      row,
      found.site,
      person(found.createdById, found.createdByName),
      progress.get(row.id),
      viewer,
    ),
    scope,
    notes: row.notes,
    task,
    approval,
    confirmedBy: person(found.confirmedById, found.confirmedByName),
    confirmedAt: row.confirmedAt,
    postedBy: person(found.postedById, found.postedByName),
    expectedVisible: maySeeExpected(row, viewer),
    allowedActions: actions,
  };
}

const lineSelection = {
  line: inventoryCountLineTable,
  item: itemColumns,
  bin: binColumns,
  lot: {
    id: lotTable.id,
    number: lotTable.number,
    status: lotTable.status,
    expiresOn: lotTable.expiresOn,
  },
  counterId: counter.id,
  counterName: counter.name,
  onHand: inventoryBalanceTable.onHand,
  binSort: sql<string>`coalesce(${registerItemTable.code}, '')`,
  lotSort: sql<string>`coalesce(${lotTable.number}, '')`,
};

// By place, item and lot, in an order no database collation changes.
const LINE_ORDER = [
  sql`coalesce(${registerItemTable.code}, '') collate "C"`,
  sql`${itemTable.number} collate "C"`,
  sql`coalesce(${lotTable.number}, '') collate "C"`,
  sql`${inventoryCountLineTable.id} collate "C"`,
];

function linesQuery(executor: Executor, siteId: string) {
  return executor
    .select(lineSelection)
    .from(inventoryCountLineTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryCountLineTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .leftJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryCountLineTable.binId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryCountLineTable.lotId))
    .leftJoin(counter, eq(counter.id, inventoryCountLineTable.countedBy))
    .leftJoin(
      inventoryBalanceTable,
      and(
        eq(inventoryBalanceTable.itemId, inventoryCountLineTable.itemId),
        eq(inventoryBalanceTable.siteId, siteId),
        eq(inventoryBalanceTable.binKey, inventoryCountLineTable.binKey),
        eq(inventoryBalanceTable.lotKey, inventoryCountLineTable.lotKey),
      ),
    );
}

type LineRecord = Awaited<ReturnType<typeof linesQuery>>[number];

function lineView(record: LineRecord, visible: boolean) {
  const { line } = record;
  return {
    id: line.id,
    item: record.item,
    bin: line.binId ? record.bin : null,
    lot: line.lotId ? record.lot : null,
    found: line.found,
    countedQuantity: plainOrNull(line.countedQuantity),
    countedBy: person(record.counterId, record.counterName),
    countedAt: line.countedAt,
    note: line.note,
    systemQuantity: visible ? plain(line.systemQuantity) : null,
    expectedQuantity: visible ? plainOrNull(line.expectedQuantity) : null,
    difference: visible ? differenceOf(line) : null,
    onHand: visible ? plain(record.onHand ?? "0") : null,
  };
}
export type CountLineView = ReturnType<typeof lineView>;

export async function listLines(
  count: CountRow,
  viewer: StockViewer,
  input: {
    q?: string;
    binId?: string;
    view: CountView;
    cursor?: string;
    limit: number;
  },
) {
  const visible = maySeeExpected(count, viewer);
  if (input.view === "different" && !visible) {
    throw new HTTPException(403, {
      message: "This is a blind count: differences show after it is confirmed",
    });
  }
  const where: (SQL | undefined)[] = [
    eq(inventoryCountLineTable.countId, count.id),
    input.binId
      ? eq(
          inventoryCountLineTable.binKey,
          input.binId === "none" ? "" : input.binId,
        )
      : undefined,
    input.view === "uncounted"
      ? isNull(inventoryCountLineTable.countedQuantity)
      : input.view === "counted"
        ? isNotNull(inventoryCountLineTable.countedQuantity)
        : input.view === "different"
          ? differs
          : input.view === "found"
            ? eq(inventoryCountLineTable.found, true)
            : undefined,
  ];
  const text = input.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    where.push(
      or(
        ilike(itemTable.number, pattern),
        ilike(itemTable.name, pattern),
        ilike(registerItemTable.code, pattern),
        ilike(lotTable.number, pattern),
      ),
    );
  }
  if (input.cursor) {
    const after = decodeCursor(input.cursor, LINE_ORDER.length).map(
      (key) => sql`${key} collate "C"`,
    );
    where.push(
      sql`(${sql.join(LINE_ORDER, sql`, `)}) > (${sql.join(after, sql`, `)})`,
    );
  }
  const rows = await linesQuery(db, count.siteId)
    .where(and(...where))
    .orderBy(...LINE_ORDER)
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  return {
    lines: page.map((record) => lineView(record, visible)),
    nextCursor:
      rows.length > input.limit && last
        ? encodeCursor([
            last.binSort,
            last.item.number,
            last.lotSort,
            last.line.id,
          ])
        : null,
  };
}

/** Every line, in the order of the list: for the CSV export. */
export async function allLines(count: CountRow, visible: boolean) {
  const rows = await linesQuery(db, count.siteId)
    .where(eq(inventoryCountLineTable.countId, count.id))
    .orderBy(...LINE_ORDER);
  return rows.map((record) => lineView(record, visible));
}

export async function getLine(
  executor: Executor,
  count: CountRow,
  lineId: string,
  viewer: StockViewer,
): Promise<CountLineView> {
  const [record] = await linesQuery(executor, count.siteId)
    .where(
      and(
        eq(inventoryCountLineTable.id, lineId),
        eq(inventoryCountLineTable.countId, count.id),
      ),
    )
    .limit(1);
  if (!record) {
    throw new HTTPException(404, { message: COUNT_LINE_NOT_FOUND });
  }
  return lineView(record, maySeeExpected(count, viewer));
}
