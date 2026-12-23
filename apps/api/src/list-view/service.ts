import { and, asc, count, eq, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { listViewTable, userTable } from "../database/schema";
import type { ListKey } from "./lists";

// Saved views of an app list. A private view is its owner's alone, even
// for admins. A shared one is read by everyone who can read the list;
// sharing it, and changing or deleting it once shared, needs
// workspace:manage_settings, like other settings everyone sees. Its owner
// may always delete their own view. A shared view outlives its owner's
// account; whoever unshares it then becomes its owner, or no one could see it.

export const MAX_VIEWS_PER_LIST = 50;

export type ViewCaller = {
  workspaceId: string;
  userId: string;
  /** workspace:manage_settings */
  canShare: boolean;
};

type ViewRow = typeof listViewTable.$inferSelect;

const NOT_FOUND = "List view not found";

function rightsOf(caller: ViewCaller, row: ViewRow) {
  const mine = row.ownerId === caller.userId;
  const canEdit = row.shared ? caller.canShare : mine;
  return { mine, canEdit, canDelete: canEdit || mine };
}

function present(
  caller: ViewCaller,
  row: ViewRow,
  ownerName: string | null = null,
) {
  const { mine, canEdit } = rightsOf(caller, row);
  return {
    id: row.id,
    list: row.list as ListKey,
    name: row.name,
    filters: row.filters,
    hiddenColumns: row.hiddenColumns ?? null,
    shared: row.shared,
    mine,
    canEdit,
    ownerName,
    updatedAt: row.updatedAt,
  };
}

const visible = (caller: ViewCaller) =>
  and(
    eq(listViewTable.workspaceId, caller.workspaceId),
    or(
      eq(listViewTable.shared, true),
      eq(listViewTable.ownerId, caller.userId),
    ),
  );

export async function listViews(caller: ViewCaller, list: ListKey) {
  const rows = await db
    .select({ view: listViewTable, ownerName: userTable.name })
    .from(listViewTable)
    .leftJoin(userTable, eq(userTable.id, listViewTable.ownerId))
    .where(and(visible(caller), eq(listViewTable.list, list)))
    .orderBy(asc(listViewTable.name), asc(listViewTable.createdAt));
  return rows.map((row) => present(caller, row.view, row.ownerName ?? null));
}

/** The view if the caller may see it, else 404. */
export async function loadVisible(caller: ViewCaller, viewId: string) {
  const [row] = await db
    .select()
    .from(listViewTable)
    .where(and(visible(caller), eq(listViewTable.id, viewId)))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: NOT_FOUND });
  return row;
}

export async function createView(
  caller: ViewCaller,
  input: {
    list: ListKey;
    name: string;
    filters: Record<string, string>;
    hiddenColumns?: string[] | null;
    shared?: boolean;
  },
) {
  if (input.shared && !caller.canShare) {
    throw new HTTPException(403, {
      message: "Sharing a view needs workspace:manage_settings",
    });
  }
  const [mine] = await db
    .select({ total: count() })
    .from(listViewTable)
    .where(
      and(
        eq(listViewTable.workspaceId, caller.workspaceId),
        eq(listViewTable.ownerId, caller.userId),
        eq(listViewTable.list, input.list),
      ),
    );
  if ((mine?.total ?? 0) >= MAX_VIEWS_PER_LIST) {
    throw new HTTPException(400, {
      message: `At most ${MAX_VIEWS_PER_LIST} views per list`,
    });
  }
  const [row] = await db
    .insert(listViewTable)
    .values({
      workspaceId: caller.workspaceId,
      ownerId: caller.userId,
      list: input.list,
      name: input.name,
      filters: input.filters,
      hiddenColumns: input.hiddenColumns ?? null,
      shared: input.shared ?? false,
    })
    .returning();
  if (!row) throw new HTTPException(500, { message: "View not saved" });
  return present(caller, row);
}

export async function updateView(
  caller: ViewCaller,
  viewId: string,
  input: {
    name?: string;
    filters?: Record<string, string>;
    hiddenColumns?: string[] | null;
    shared?: boolean;
  },
) {
  const row = await loadVisible(caller, viewId);
  const { canEdit } = rightsOf(caller, row);
  if (!canEdit || (input.shared && !caller.canShare)) {
    throw new HTTPException(403, {
      message: row.shared
        ? "Changing a shared view needs workspace:manage_settings"
        : "Sharing a view needs workspace:manage_settings",
    });
  }
  const [saved] = await db
    .update(listViewTable)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.filters !== undefined ? { filters: input.filters } : {}),
      ...(input.hiddenColumns !== undefined
        ? { hiddenColumns: input.hiddenColumns }
        : {}),
      ...(input.shared !== undefined ? { shared: input.shared } : {}),
      ...(input.shared === false && row.ownerId === null
        ? { ownerId: caller.userId }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(listViewTable.id, row.id))
    .returning();
  if (!saved) throw new HTTPException(404, { message: NOT_FOUND });
  return present(caller, saved);
}

export async function deleteView(caller: ViewCaller, viewId: string) {
  const row = await loadVisible(caller, viewId);
  if (!rightsOf(caller, row).canDelete) {
    throw new HTTPException(403, {
      message: "Deleting a shared view needs workspace:manage_settings",
    });
  }
  await db.delete(listViewTable).where(eq(listViewTable.id, row.id));
}
