import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  projectTable,
  taskTable,
  userTable,
  workInstructionTable,
  workInstructionTaskTable,
  workInstructionVersionTable,
} from "../database/schema";
import { notHiddenProject, withUnreadTasks } from "../project/visibility";
import { escapeLikePattern } from "../search/like-pattern";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { compareSteps } from "./compare";
import { INSTRUCTION_NOT_FOUND } from "./types";
import {
  listVersions,
  loadInstruction,
  loadSteps,
  loadVersion,
  stepCheckOf,
  stepCount,
} from "./versions";

// Reading work instructions: the list, one with its versions, what changed
// between two versions, and where one is used.

export type InstructionStatus = "draft" | "published" | "archived";

const hasVersion = (status: "draft" | "published") =>
  sql`exists (select 1 from ${workInstructionVersionTable} where ${workInstructionVersionTable.instructionId} = ${workInstructionTable.id} and ${workInstructionVersionTable.status} = ${status})`;

/** `archived` is the instruction's own state; its versions stay as they are. */
export const statusSql = sql<InstructionStatus>`case when ${workInstructionTable.archivedAt} is not null then 'archived' when ${hasVersion("published")} then 'published' else 'draft' end`;

/** In milliseconds, which is what the cursor keeps. */
const createdMs =
  sql<Date>`date_trunc('milliseconds', ${workInstructionTable.createdAt})`.mapWith(
    workInstructionTable.createdAt,
  );

/** Writing the steps or publishing a version is a change of the instruction. */
const changedAt =
  sql<Date>`greatest(${workInstructionTable.updatedAt}, (select max(${workInstructionVersionTable.updatedAt}) from ${workInstructionVersionTable} where ${workInstructionVersionTable.instructionId} = ${workInstructionTable.id}))`.mapWith(
    workInstructionTable.updatedAt,
  );

function select(where: SQL | undefined) {
  return db
    .select({
      id: workInstructionTable.id,
      number: workInstructionTable.number,
      name: workInstructionTable.name,
      description: workInstructionTable.description,
      status: statusSql,
      itemId: itemTable.id,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      archivedAt: workInstructionTable.archivedAt,
      createdBy: userTable.name,
      createdAt: workInstructionTable.createdAt,
      updatedAt: changedAt,
    })
    .from(workInstructionTable)
    .leftJoin(itemTable, eq(itemTable.id, workInstructionTable.itemId))
    .leftJoin(userTable, eq(userTable.id, workInstructionTable.createdBy))
    .where(where);
}

type Row = Awaited<ReturnType<typeof select>>[number];

type LiveVersion = {
  id: string;
  version: number;
  stepCount: number;
  publishedAt: Date | null;
  updatedAt: Date;
};
type Live = { published: LiveVersion | null; draft: LiveVersion | null };

/** The published and the draft version of each instruction. */
async function liveVersions(ids: readonly string[]) {
  const out = new Map<string, Live>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({
      instructionId: workInstructionVersionTable.instructionId,
      status: workInstructionVersionTable.status,
      id: workInstructionVersionTable.id,
      version: workInstructionVersionTable.version,
      stepCount,
      publishedAt: workInstructionVersionTable.publishedAt,
      updatedAt: workInstructionVersionTable.updatedAt,
    })
    .from(workInstructionVersionTable)
    .where(
      and(
        inArray(workInstructionVersionTable.instructionId, [...ids]),
        inArray(workInstructionVersionTable.status, ["draft", "published"]),
      ),
    );
  for (const { instructionId, status, ...version } of rows) {
    const entry = out.get(instructionId) ?? { published: null, draft: null };
    if (status !== "archived") entry[status] = version;
    out.set(instructionId, entry);
  }
  return out;
}

function view(row: Row, live: Live | undefined) {
  const { itemId, itemNumber, itemName, ...rest } = row;
  return {
    ...rest,
    item:
      itemId && itemNumber !== null && itemName !== null
        ? { id: itemId, number: itemNumber, name: itemName }
        : null,
    published: live?.published ?? null,
    draft: live?.draft ?? null,
  };
}

export type ListInput = {
  q?: string;
  status?: InstructionStatus;
  itemId?: string;
  cursor?: string;
  limit: number;
};

const CURSOR = /^(\d{1,16})_([A-Za-z0-9_-]{1,64})$/;

/** Newest first. Without a status, archived ones are left out. */
export async function listInstructions(workspaceId: string, input: ListInput) {
  const where: (SQL | undefined)[] = [
    eq(workInstructionTable.workspaceId, workspaceId),
    input.itemId ? eq(workInstructionTable.itemId, input.itemId) : undefined,
    input.status === "archived"
      ? isNotNull(workInstructionTable.archivedAt)
      : isNull(workInstructionTable.archivedAt),
    // "draft" is one being worked on, whether or not an older one is out.
    input.status === "published" || input.status === "draft"
      ? hasVersion(input.status)
      : undefined,
  ];
  const text = input.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    where.push(
      or(
        ilike(workInstructionTable.number, pattern),
        ilike(workInstructionTable.name, pattern),
        ilike(itemTable.number, pattern),
        ilike(itemTable.name, pattern),
      ),
    );
  }
  const filtered = and(...where);
  const [totals] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(workInstructionTable)
    .leftJoin(itemTable, eq(itemTable.id, workInstructionTable.itemId))
    .where(filtered);

  let after: SQL | undefined;
  if (input.cursor) {
    const match = CURSOR.exec(input.cursor);
    if (!match) throw new HTTPException(400, { message: "cursor: invalid" });
    const at = new Date(Number(match[1]));
    after = or(
      lt(createdMs, at),
      and(eq(createdMs, at), lt(workInstructionTable.id, match[2] as string)),
    );
  }
  const rows = await select(and(filtered, after))
    .orderBy(desc(createdMs), desc(workInstructionTable.id))
    .limit(input.limit + 1);
  const page = rows.slice(0, input.limit);
  const live = await liveVersions(page.map((row) => row.id));
  const last = page.at(-1);
  return {
    instructions: page.map((row) => view(row, live.get(row.id))),
    total: totals?.total ?? 0,
    nextCursor:
      rows.length > page.length && last
        ? `${last.createdAt.getTime()}_${last.id}`
        : null,
  };
}

export async function instructionDetail(
  workspaceId: string,
  instructionId: string,
) {
  const [row] = await select(
    and(
      eq(workInstructionTable.id, instructionId),
      eq(workInstructionTable.workspaceId, workspaceId),
    ),
  );
  if (!row) throw new HTTPException(404, { message: INSTRUCTION_NOT_FOUND });
  const [live, versions] = await Promise.all([
    liveVersions([row.id]),
    listVersions(db, row.id),
  ]);
  return {
    ...view(row, live.get(row.id)),
    versions,
    // Others may be in use, so they are archived and never deleted.
    deletable: versions.every((version) => version.status === "draft"),
  };
}

/** What changed between two versions of one instruction. */
export async function compareVersions(
  workspaceId: string,
  instructionId: string,
  input: { from: string; to: string },
) {
  const instruction = await loadInstruction(db, workspaceId, instructionId);
  const from = await loadVersion(db, instruction, input.from);
  const to = await loadVersion(db, instruction, input.to);
  const steps = async (versionId: string) =>
    (await loadSteps(db, versionId)).map((step) => ({
      ...step,
      ...stepCheckOf(step),
    }));
  const [before, after] = [await steps(from.id), await steps(to.id)];
  const titles = new Map(
    [...before, ...after].map((step) => [step.id, step.title]),
  );
  const titled = (side: { id: string; place: number } | null) =>
    side && { ...side, title: titles.get(side.id) ?? "" };
  return {
    from: { id: from.id, version: from.version, status: from.status },
    to: { id: to.id, version: to.version, status: to.status },
    changes: compareSteps(before, after).map((change) => ({
      ...change,
      from: titled(change.from),
      to: titled(change.to),
    })),
  };
}

const MAX_USES = 200;

/** Where an instruction is linked: routing operations and visible tasks. */
export async function instructionUse(
  workspaceId: string,
  instructionId: string,
  hiddenProjectIds: readonly string[],
) {
  const instruction = await loadInstruction(db, workspaceId, instructionId);
  const operations = await db
    .select({
      id: itemMethodOperationTable.id,
      name: itemMethodOperationTable.name,
      required: itemMethodOperationTable.workInstructionRequired,
      methodVersion: itemMethodTable.version,
      methodStatus: itemMethodTable.status,
      item: {
        id: itemTable.id,
        number: itemTable.number,
        name: itemTable.name,
      },
    })
    .from(itemMethodOperationTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .innerJoin(itemTable, eq(itemTable.id, itemMethodTable.itemId))
    .where(eq(itemMethodOperationTable.workInstructionId, instruction.id))
    .orderBy(itemTable.number, desc(itemMethodTable.version))
    .limit(MAX_USES);
  const tasks = await db
    .select({
      id: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      slug: projectTable.slug,
      projectId: projectTable.id,
      required: workInstructionTaskTable.required,
    })
    .from(workInstructionTaskTable)
    .innerJoin(taskTable, eq(taskTable.id, workInstructionTaskTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(workInstructionTaskTable.instructionId, instruction.id),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(
          taskTable.projectId,
          await withUnreadTasks(hiddenProjectIds),
        ),
      ),
    )
    .orderBy(desc(workInstructionTaskTable.createdAt))
    .limit(MAX_USES);
  return {
    operations,
    tasks: tasks.map(({ slug, number, ...task }) => ({
      ...task,
      key: formatTaskKey(slug, number),
    })),
  };
}
