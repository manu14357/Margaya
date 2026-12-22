import { and, desc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { itemMethodTable, itemTable } from "../database/schema";
import { stillUsedProblems } from "../item-method/component-change";
import { copyMethod } from "../item-method/copy";
import { lockBomStructure } from "../item-method/lock";
import { carryLotSettings } from "../lot/item-settings";
import { carryRecordFiles } from "../record-file/carry";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingProblem,
} from "../utils/posting";
import {
  announceMethods,
  cleanRevision,
  familyCondition,
  ITEM_NOT_FOUND,
  type ItemRow,
  publishItemEvent,
} from "./items";
import { type Transaction, writeItemHistory } from "./platform";
import { getItemSettings } from "./settings";
import { ITEM_RECORD_TYPE } from "./types";
import { moveUsesToRevision } from "./use-in-boms";

// Revisions: one item row per revision of a number, with status draft,
// released or obsolete. Rules (stricter than the reference, 20 A-11 to A-15):
// - A new revision and its method copy are written in ONE transaction, so a
//   revision never stands with an empty method when the copy fails.
// - The current-revision flag moves only on release, never on create.
// - A revision drafted inside a change request is inactive and owned by
//   that change until the change releases it.
// - Releasing again, or obsoleting twice, is refused (the state is checked
//   under a row lock).

export const REVISION_TAKEN = "This number already has that revision";

/** Letters count A..Z, AA..; digits count up; "" (initial) starts at A. */
export function nextRevisionLabel(
  from: string,
  taken: ReadonlySet<string> = new Set(),
): string {
  const bump = (label: string): string => {
    if (label === "") return "A";
    if (/^\d+$/.test(label)) {
      return String(Number.parseInt(label, 10) + 1).padStart(label.length, "0");
    }
    if (/^[A-Z]+$/.test(label)) {
      const chars = label.split("");
      let index = chars.length - 1;
      while (index >= 0) {
        if (chars[index] !== "Z") {
          chars[index] = String.fromCharCode(
            (chars[index] ?? "A").charCodeAt(0) + 1,
          );
          return chars.join("");
        }
        chars[index] = "A";
        index -= 1;
      }
      return `A${chars.join("")}`;
    }
    if (/^[a-z]+$/.test(label)) return bump(label.toUpperCase()).toLowerCase();
    // Anything else (1.2, B-3): append a counter rather than guess.
    return `${label}.1`;
  };
  const lowered = new Set([...taken].map((label) => label.toLowerCase()));
  let label = bump(from);
  for (
    let guard = 0;
    lowered.has(label.toLowerCase()) && guard < 1000;
    guard++
  ) {
    label = bump(label);
  }
  return label;
}

/**
 * The method a new revision starts from: active, else the newest draft.
 * Never a draft another change request is still working on.
 */
async function sourceMethodId(
  tx: Transaction,
  itemId: string,
  changeId: string | null,
): Promise<string | null> {
  const [method] = await tx
    .select({ id: itemMethodTable.id })
    .from(itemMethodTable)
    .where(
      and(
        eq(itemMethodTable.itemId, itemId),
        ne(itemMethodTable.status, "archived"),
        or(
          isNull(itemMethodTable.changeId),
          changeId ? eq(itemMethodTable.changeId, changeId) : undefined,
        ),
      ),
    )
    .orderBy(
      sql`(${itemMethodTable.status} = 'active') desc`,
      desc(itemMethodTable.version),
    )
    .limit(1);
  return method?.id ?? null;
}

/**
 * The workspace's BOM structure lock, taken before an item row: method
 * writes hold it while they reference items, so the other order deadlocks.
 */
async function lockStructureOfItem(tx: Transaction, itemId: string) {
  const [row] = await tx
    .select({ workspaceId: itemTable.workspaceId })
    .from(itemTable)
    .where(eq(itemTable.id, itemId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  await lockBomStructure(tx, row.workspaceId);
}

/**
 * Creates the next revision of `itemId` inside `tx`: a copy of its
 * attributes as a draft, not current, with its 3D models and picture, plus
 * a draft copy of its method when it has one. With `changeId` the revision is inactive
 * and the copied method belongs to the change. Contract used by change
 * requests (Lane J).
 */
export async function createRevision(
  tx: Transaction,
  input: {
    itemId: string;
    actorId: string | null;
    changeId?: string | null;
    /** The label to use; the next one after the source when left out. */
    revision?: string | null;
  },
): Promise<{ item: ItemRow; methodId: string | null }> {
  await lockStructureOfItem(tx, input.itemId);
  const [source] = await tx
    .select()
    .from(itemTable)
    .where(eq(itemTable.id, input.itemId))
    .for("update");
  if (!source) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  // Serialises revision numbering of one family.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`item_revision:${source.workspaceId}:${source.number.toLowerCase()}:${source.kind}`}))`,
  );
  const family = await tx
    .select({ revision: itemTable.revision })
    .from(itemTable)
    .where(familyCondition(source));
  const taken = new Set(family.map((row) => row.revision.toLowerCase()));
  const label = input.revision?.trim()
    ? cleanRevision(input.revision)
    : nextRevisionLabel(
        source.revision,
        new Set(family.map((row) => row.revision)),
      );
  if (taken.has(label.toLowerCase())) {
    throw new HTTPException(409, { message: REVISION_TAKEN });
  }
  const changeId = input.changeId ?? null;
  const [created] = await tx
    .insert(itemTable)
    .values({
      workspaceId: source.workspaceId,
      number: source.number,
      revision: label,
      isCurrentRevision: false,
      kind: source.kind,
      name: source.name,
      description: source.description,
      unitId: source.unitId,
      supply: source.supply,
      tracking: source.tracking,
      categoryId: source.categoryId,
      active: changeId ? false : source.active,
      revisionStatus: "draft",
      createdByChangeId: changeId,
      // Carried over below, once the revision has an id.
      thumbnailFileId: null,
      externalRef: source.externalRef,
      externalUrl: source.externalUrl,
      properties: source.properties,
      weightKg: source.weightKg,
      createdBy: input.actorId,
      updatedBy: input.actorId,
    })
    .returning();
  if (!created) throw new Error("The revision was not saved");

  const { thumbnailFileId } = await carryRecordFiles(tx, {
    from: {
      workspaceId: source.workspaceId,
      recordType: ITEM_RECORD_TYPE,
      recordId: source.id,
    },
    toRecordId: created.id,
    thumbnailFileId: source.thumbnailFileId,
  });
  if (thumbnailFileId) {
    await tx
      .update(itemTable)
      .set({ thumbnailFileId })
      .where(eq(itemTable.id, created.id));
    created.thumbnailFileId = thumbnailFileId;
  }

  await carryLotSettings(tx, {
    workspaceId: source.workspaceId,
    fromItemId: source.id,
    toItemId: created.id,
  });

  const fromMethodId = await sourceMethodId(tx, source.id, changeId);
  let methodId: string | null = null;
  if (fromMethodId) {
    const copied = await copyMethod(tx, {
      fromMethodId,
      toItemId: created.id,
      status: "draft",
      changeId,
      actorId: input.actorId,
    });
    methodId = copied.method.id;
  }

  await writeItemHistory(tx, {
    workspaceId: source.workspaceId,
    itemId: created.id,
    action: "revision_created",
    actorId: input.actorId,
    changes: {
      revision: created.revision,
      fromRevision: source.revision,
      fromItemId: source.id,
      ...(changeId ? { changeRequestId: changeId } : {}),
    },
  });
  await writeItemHistory(tx, {
    workspaceId: source.workspaceId,
    itemId: source.id,
    action: "revision_added",
    actorId: input.actorId,
    changes: { revision: created.revision, itemId: created.id },
  });
  return { item: created, methodId };
}

/** Route wrapper: one transaction, then the event. */
export async function createItemRevision(input: {
  item: ItemRow;
  userId: string;
  revision?: string | null;
}) {
  const result = await db.transaction((tx) =>
    createRevision(tx, {
      itemId: input.item.id,
      actorId: input.userId,
      revision: input.revision ?? null,
    }),
  );
  await publishItemEvent("item.revision_created", result.item, input.userId, {
    fromItemId: input.item.id,
  });
  return result;
}

/** Warnings before a release, answered with warn-and-acknowledge. */
async function releaseProblems(
  tx: Transaction,
  item: ItemRow,
): Promise<PostingProblem[]> {
  if (item.supply !== "make") return [];
  const [active] = await tx
    .select({ id: itemMethodTable.id })
    .from(itemMethodTable)
    .where(
      and(
        eq(itemMethodTable.itemId, item.id),
        eq(itemMethodTable.status, "active"),
      ),
    )
    .limit(1);
  if (active) return [];
  return [
    {
      code: "no_active_method",
      severity: "warn",
      message: `${item.number} is made in house but has no active method yet.`,
      values: { number: item.number, revision: item.revision },
      target: { type: ITEM_RECORD_TYPE, id: item.id },
    },
  ];
}

/**
 * Releases a draft (or brings back an obsolete) revision inside `tx`: it
 * becomes released, active and the current revision of its number; the
 * flag leaves every other revision. Refuses a revision that is released
 * already. Contract used by change requests (Lane J), which pass
 * `fromChange` to release the parts and revisions they own. Answers the
 * released row and the drafts it made obsolete, for the caller's events.
 */
export async function releaseRevision(
  tx: Transaction,
  input: {
    itemId: string;
    actorId: string | null;
    fromChange?: boolean;
    acknowledgedWarnings?: string[];
  },
): Promise<{ released: ItemRow; replacedDrafts: ItemRow[] }> {
  await lockStructureOfItem(tx, input.itemId);
  const [item] = await tx
    .select()
    .from(itemTable)
    .where(eq(itemTable.id, input.itemId))
    .for("update");
  if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  if (item.revisionStatus === "released") {
    throw new HTTPException(409, {
      message: "This revision is released already",
    });
  }
  if (
    item.createdByChangeId &&
    item.revisionStatus === "draft" &&
    !input.fromChange
  ) {
    throw new HTTPException(409, {
      message:
        "This revision belongs to a change request; it is released when the change is released.",
    });
  }
  const { acknowledged } = input.fromChange
    ? { acknowledged: [] }
    : assertPreflight(
        await releaseProblems(tx, item),
        input.acknowledgedWarnings,
      );
  // The revision this one replaces, when nobody ever released it: it was the
  // working draft until now and would stay "draft" for good, so it becomes
  // obsolete. A draft a change request owns is that change's to settle.
  const replacedDrafts = await tx
    .update(itemTable)
    .set({
      revisionStatus: "obsolete",
      updatedBy: input.actorId,
      updatedAt: new Date(),
    })
    .where(
      and(
        familyCondition(item),
        ne(itemTable.id, item.id),
        eq(itemTable.isCurrentRevision, true),
        eq(itemTable.revisionStatus, "draft"),
        isNull(itemTable.createdByChangeId),
      ),
    )
    .returning();
  for (const replaced of replacedDrafts) {
    await writeItemHistory(tx, {
      workspaceId: item.workspaceId,
      itemId: replaced.id,
      action: "status_changed",
      actorId: input.actorId,
      changes: { status: { from: "draft", to: "obsolete" } },
    });
  }
  // The partial unique index allows one current revision: clear first.
  await tx
    .update(itemTable)
    .set({ isCurrentRevision: false })
    .where(and(familyCondition(item), ne(itemTable.id, item.id)));
  const [released] = await tx
    .update(itemTable)
    .set({
      revisionStatus: "released",
      isCurrentRevision: true,
      active: true,
      releasedAt: new Date(),
      releasedBy: input.actorId,
      updatedBy: input.actorId,
      updatedAt: new Date(),
    })
    .where(eq(itemTable.id, item.id))
    .returning();
  if (!released) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
  await writeItemHistory(tx, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    action: "status_changed",
    actorId: input.actorId,
    changes: { status: { from: item.revisionStatus, to: "released" } },
  });
  if (acknowledged.length > 0) {
    await writeItemHistory(tx, {
      workspaceId: item.workspaceId,
      itemId: item.id,
      action: "warnings_acknowledged",
      actorId: input.actorId,
      changes: acknowledgementChanges(acknowledged),
    });
  }
  return { released, replacedDrafts };
}

/**
 * Releases a revision. With `useInBoms`, the BOMs that use an older revision
 * of the number move to it in the same transaction (the "Use this revision
 * in BOMs" box of the release dialog, ticked by default): a released part
 * nobody's BOM uses yet is rarely what a person meant.
 */
export async function releaseItem(input: {
  item: ItemRow;
  userId: string;
  acknowledgedWarnings?: string[];
  useInBoms?: boolean;
}) {
  const releaseControl = input.useInBoms
    ? (await getItemSettings(input.item.workspaceId)).releaseControl
    : null;
  const {
    released: row,
    replacedDrafts,
    moved,
  } = await db.transaction(async (tx) => {
    const result = await releaseRevision(tx, {
      itemId: input.item.id,
      actorId: input.userId,
      acknowledgedWarnings: input.acknowledgedWarnings,
    });
    const moved = releaseControl
      ? await moveUsesToRevision(tx, {
          itemId: input.item.id,
          userId: input.userId,
          acknowledgedWarnings: ["item_boms_will_change"],
          releaseControl,
        })
      : null;
    return { ...result, moved };
  });
  await publishItemEvent("item.status_changed", row, input.userId, {
    from: input.item.revisionStatus,
    to: "released",
  });
  for (const draft of replacedDrafts) {
    await publishItemEvent("item.status_changed", draft, input.userId, {
      from: "draft",
      to: "obsolete",
    });
  }
  if (moved)
    await announceMethods(row.workspaceId, moved.methodIds, input.userId);
  return row;
}

/**
 * Marks a released revision obsolete. It stays listed and linked; new use
 * of it warns. When it was the current revision the flag stays, so the
 * number keeps showing until a newer revision is released. BOMs that still
 * use it ask for an acknowledgement first.
 */
export async function obsoleteItem(input: {
  item: ItemRow;
  userId: string;
  acknowledgedWarnings?: string[];
}) {
  const row = await db.transaction(async (tx) => {
    const [item] = await tx
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, input.item.id))
      .for("update");
    if (!item) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
    if (item.revisionStatus !== "released") {
      throw new HTTPException(409, {
        message: "Only a released revision can be marked obsolete",
      });
    }
    const { acknowledged } = assertPreflight(
      await stillUsedProblems(tx, item),
      input.acknowledgedWarnings,
    );
    const [updated] = await tx
      .update(itemTable)
      .set({
        revisionStatus: "obsolete",
        updatedBy: input.userId,
        updatedAt: new Date(),
      })
      .where(eq(itemTable.id, item.id))
      .returning();
    if (!updated) throw new HTTPException(404, { message: ITEM_NOT_FOUND });
    await writeItemHistory(tx, {
      workspaceId: item.workspaceId,
      itemId: item.id,
      action: "status_changed",
      actorId: input.userId,
      changes: { status: { from: "released", to: "obsolete" } },
    });
    if (acknowledged.length > 0) {
      await writeItemHistory(tx, {
        workspaceId: item.workspaceId,
        itemId: item.id,
        action: "warnings_acknowledged",
        actorId: input.userId,
        changes: acknowledgementChanges(acknowledged),
      });
    }
    return updated;
  });
  await publishItemEvent("item.status_changed", row, input.userId, {
    from: "released",
    to: "obsolete",
  });
  return row;
}
