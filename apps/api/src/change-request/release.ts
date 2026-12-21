import {
  and,
  count,
  eq,
  exists,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  changeRequestItemTable,
  changeRequestTable,
  columnTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  taskRelationTable,
  taskTable,
} from "../database/schema";
import { type ItemRow, publishItemEvent } from "../item/items";
import { releaseRevision } from "../item/revisions";
import {
  setSupersessionInTx,
  validateSupersession,
} from "../item/supersession";
import {
  type ActivationResult,
  activateMethod,
  announceActivation,
} from "../item-method/activate";
import { lockBomStructure } from "../item-method/lock";
import { storeRecordPdf } from "../pdf";
import { taskColumnJoin, taskGroupSql } from "../task/scope";
import {
  acknowledgementChanges,
  assertPreflight,
  type PostingProblem,
} from "../utils/posting/preflight";
import { withSafePosting } from "../utils/posting/safe-posting";
import { assertTransition } from "../utils/posting/status-machine";
import { CHANGE_REQUEST_NOT_FOUND, loadChangeRequest } from "./access";
import { itemsOfChange } from "./affected-items";
import {
  assertExpectedStage,
  eventBase,
  type LockedChangeRequest,
  lockChangeRequest,
  moveTaskForStage,
  publishChangeEvent,
} from "./core";
import { itemDiff } from "./diff";
import { type Transaction, writeHistory } from "./platform";
import { type AffectedItem, affectedItemsOf } from "./queries";
import { changeRequestMachine } from "./stages";
import { CHANGE_REQUEST_RECORD_TYPE, OPEN_STAGES } from "./types";

// Releasing a change request: every affected item's draft becomes real in
// one transaction, item by item and idempotently (an item already released
// is skipped, so a retry after a failure resumes instead of repeating):
//   1. new parts first (released, active, current),
//   2. revisions next (the new revision becomes current),
//   3. each draft method is activated with the one activation function,
//      which archives the old active version and repoints parent lines,
//   4. a new part that replaces an item records the supersession,
//   5. the change request lets go of its drafts last (change_id cleared),
//   6. the stage moves approved -> released, compare-and-swap under the
//      row lock.
// Problems a person should see first are warnings they acknowledge; the
// check route runs the same checks without writing.

export const RELEASE_SCOPE = "change_request.release";

const ORDER: Record<string, number> = { new_part: 0, revision: 1, version: 2 };

/** New parts, then revisions, then versions; position within each. */
export function releaseOrder<
  T extends { changeType: string; position: number },
>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (ORDER[a.changeType] ?? 9) - (ORDER[b.changeType] ?? 9) ||
      a.position - b.position,
  );
}

function itemLabel(ref: { number: string; revision: string }) {
  return `${ref.number}${ref.revision ? ` ${ref.revision}` : ""}`;
}

function label(item: AffectedItem) {
  const ref = item.newItem ?? item.item;
  return ref ? itemLabel(ref) : "";
}

const MAX_NAMES = 5;

/** Pure: "IT-00001, IT-00004 A (+3)": the first few names, then how many. */
export function listNames(names: readonly string[]): string {
  const unique = [...new Set(names)];
  const shown = unique.slice(0, MAX_NAMES).join(", ");
  return unique.length > MAX_NAMES
    ? `${shown} (+${unique.length - MAX_NAMES})`
    : shown;
}

/**
 * Pure: whose bill of materials keeps the old revision after the release.
 * An active method the change replaces is judged by the change's own draft.
 */
export function parentsKeepingOld(
  uses: readonly {
    parentItemId: string;
    parent: string;
    status: string;
    changeId: string | null;
  }[],
  change: { id: string; replacedItemIds: ReadonlySet<string> },
): string[] {
  return uses
    .filter((use) =>
      use.status === "active"
        ? !change.replacedItemIds.has(use.parentItemId)
        : use.changeId === change.id,
    )
    .map((use) => use.parent);
}

/** What the workspace looks like now, for the checks of every item at once. */
async function releaseFacts(
  cr: Pick<LockedChangeRequest, "id">,
  items: readonly AffectedItem[],
) {
  const pending = items.filter((item) => !item.releasedAt);
  const sources = pending.flatMap((item) =>
    item.changeType !== "new_part" && item.item ? [item.item.id] : [],
  );
  const revised = pending.flatMap((item) =>
    item.changeType === "revision" && item.item ? [item.item.id] : [],
  );
  const drafts = pending.flatMap((item) =>
    item.draftMethod ? [item.draftMethod.id] : [],
  );
  const source = alias(itemTable, "cr_release_source");
  const [active, current, uses, filled] = await Promise.all([
    sources.length
      ? db
          .select({
            id: itemMethodTable.id,
            itemId: itemMethodTable.itemId,
            version: itemMethodTable.version,
          })
          .from(itemMethodTable)
          .where(
            and(
              inArray(itemMethodTable.itemId, sources),
              eq(itemMethodTable.status, "active"),
            ),
          )
      : [],
    revised.length
      ? db
          .select({
            sourceId: source.id,
            id: itemTable.id,
            number: itemTable.number,
            revision: itemTable.revision,
          })
          .from(source)
          .innerJoin(
            itemTable,
            and(
              eq(itemTable.workspaceId, source.workspaceId),
              eq(itemTable.kind, source.kind),
              sql`lower(${itemTable.number}) = lower(${source.number})`,
              eq(itemTable.isCurrentRevision, true),
            ),
          )
          .where(inArray(source.id, revised))
      : [],
    revised.length
      ? db
          .select({
            componentItemId: itemMethodLineTable.componentItemId,
            parentItemId: itemTable.id,
            number: itemTable.number,
            revision: itemTable.revision,
            status: itemMethodTable.status,
            changeId: itemMethodTable.changeId,
          })
          .from(itemMethodLineTable)
          .innerJoin(
            itemMethodTable,
            eq(itemMethodTable.id, itemMethodLineTable.methodId),
          )
          .innerJoin(itemTable, eq(itemTable.id, itemMethodTable.itemId))
          .where(
            and(
              inArray(itemMethodLineTable.componentItemId, revised),
              ne(itemMethodTable.status, "archived"),
              // An obsolete parent is no longer made.
              ne(itemTable.revisionStatus, "obsolete"),
            ),
          )
          .orderBy(itemTable.number)
      : [],
    drafts.length
      ? db
          .select({ id: itemMethodTable.id })
          .from(itemMethodTable)
          .where(
            and(
              inArray(itemMethodTable.id, drafts),
              or(
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(itemMethodLineTable)
                    .where(
                      eq(itemMethodLineTable.methodId, itemMethodTable.id),
                    ),
                ),
                exists(
                  db
                    .select({ one: sql`1` })
                    .from(itemMethodOperationTable)
                    .where(
                      eq(itemMethodOperationTable.methodId, itemMethodTable.id),
                    ),
                ),
              ),
            ),
          )
      : [],
  ]);
  const replacedItemIds = new Set(sources);
  const filledIds = new Set(filled.map((row) => row.id));
  return {
    activeVersions: new Map(active.map((row) => [row.itemId, row])),
    currentRevisions: new Map(current.map((row) => [row.sourceId, row])),
    emptyDrafts: new Set(drafts.filter((id) => !filledIds.has(id))),
    parentsOf: new Map(
      revised.map((id) => [
        id,
        parentsKeepingOld(
          uses
            .filter((use) => use.componentItemId === id)
            .map((use) => ({ ...use, parent: itemLabel(use) })),
          { id: cr.id, replacedItemIds },
        ),
      ]),
    ),
  };
}

/** Sub-tasks of the change request's task that are still to do. */
async function openSubtasks(taskId: string): Promise<number> {
  const [row] = await db
    .select({ open: count() })
    .from(taskRelationTable)
    .innerJoin(taskTable, eq(taskTable.id, taskRelationTable.targetTaskId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(
      and(
        eq(taskRelationTable.sourceTaskId, taskId),
        eq(taskRelationTable.relationType, "subtask"),
        isNull(taskTable.deletedAt),
        isNull(taskTable.archivedAt),
        sql`${taskGroupSql} not in ('completed', 'cancelled')`,
      ),
    );
  return Number(row?.open ?? 0);
}

/**
 * Everything that blocks or warns before a release. Reads only. A change
 * request in one of `hiddenProjectIds` is never named to the caller.
 */
export async function releaseProblems(
  cr: Pick<LockedChangeRequest, "id" | "workspaceId" | "taskId">,
  hiddenProjectIds: readonly string[] = [],
): Promise<PostingProblem[]> {
  const items = await affectedItemsOf([cr.id]);
  const problems: PostingProblem[] = [];
  if (items.length === 0) {
    return [
      {
        code: "change_request.no_items",
        severity: "block",
        message: "This change request has no affected items.",
      },
    ];
  }
  const sourceIds = items
    .map((item) => item.item?.id)
    .filter((id): id is string => Boolean(id));
  const others = sourceIds.length
    ? await db
        .select({
          itemId: changeRequestItemTable.itemId,
          number: changeRequestTable.number,
          projectId: taskTable.projectId,
        })
        .from(changeRequestItemTable)
        .innerJoin(
          changeRequestTable,
          eq(changeRequestTable.id, changeRequestItemTable.changeRequestId),
        )
        .innerJoin(taskTable, eq(taskTable.id, changeRequestTable.taskId))
        .where(
          and(
            isNull(taskTable.deletedAt),
            inArray(changeRequestItemTable.itemId, sourceIds),
            ne(changeRequestItemTable.changeRequestId, cr.id),
            inArray(changeRequestTable.stage, [...OPEN_STAGES]),
          ),
        )
    : [];

  const hidden = new Set(hiddenProjectIds);
  const [facts, open] = await Promise.all([
    releaseFacts(cr, items),
    openSubtasks(cr.taskId),
  ]);
  if (open > 0) {
    problems.push({
      code: "change_request.open_subtasks",
      severity: "warn",
      message: `${open} sub-tasks of this change request are not done yet.`,
      values: { count: open },
      target: { type: "change_request", id: cr.id },
    });
  }

  for (const item of items) {
    if (item.releasedAt) continue;
    const target = { type: "change_request_item", id: item.id };
    const values = { item: label(item) };
    const needsNewItem = item.changeType !== "version";
    if (needsNewItem && !item.newItem) {
      problems.push({
        code: "change_request.draft_missing",
        severity: "block",
        message: `The new item of ${label(item) || "an affected item"} is gone. Remove it from the change request and add it again.`,
        values,
        target,
      });
      continue;
    }
    if (item.changeType === "version" && !item.draftMethod) {
      problems.push({
        code: "change_request.draft_missing",
        severity: "block",
        message: `The draft method of ${label(item)} is gone. Remove the item and add it again.`,
        values,
        target,
      });
      continue;
    }
    if (item.changeType === "version") {
      // Only "unchanged" is read here; files the releaser can't open count.
      const diff = await itemDiff(item, "all");
      if (diff.unchanged) {
        problems.push({
          code: "change_request.draft_unchanged",
          severity: "warn",
          message: `The draft of ${label(item)} is the same as its active method.`,
          values,
          target,
        });
      }
    }
    const source = item.changeType === "new_part" ? null : item.item;
    if (source) {
      // Someone activated another version after this draft was copied: the
      // draft does not carry what that version changed.
      const active = facts.activeVersions.get(source.id);
      if (active && active.id !== item.baseMethod?.id) {
        problems.push({
          code: "change_request.base_changed",
          severity: "warn",
          message: `${itemLabel(source)} now runs on method v${active.version}, which came after this draft was started. Releasing drops what v${active.version} changed, unless the draft has it too.`,
          values: { item: itemLabel(source), version: active.version },
          target,
        });
      }
    }
    if (item.changeType === "revision" && source) {
      const current = facts.currentRevisions.get(source.id);
      if (current && current.id !== source.id) {
        problems.push({
          code: "change_request.source_not_current",
          severity: "warn",
          message: `${itemLabel(current)} is the current revision, but ${label(item)} was drafted from ${itemLabel(source)}. Releasing makes ${label(item)} current and drops what ${itemLabel(current)} changed, unless the draft has it too.`,
          values: {
            ...values,
            source: itemLabel(source),
            current: itemLabel(current),
          },
          target,
        });
      }
      const parents = facts.parentsOf.get(source.id) ?? [];
      if (parents.length > 0) {
        const names = listNames(parents);
        problems.push({
          code: "change_request.parents_keep_old",
          severity: "warn",
          message: `${names} will still use ${itemLabel(source)}, not ${label(item)}. Add them to this change request to switch their bills of materials.`,
          values: { ...values, source: itemLabel(source), parents: names },
          target,
        });
      }
    }
    if (
      item.changeType !== "version" &&
      item.draftMethod &&
      facts.emptyDrafts.has(item.draftMethod.id)
    ) {
      problems.push({
        code: "change_request.draft_empty",
        severity: "warn",
        message: `The method of ${label(item)} has no bill of materials and no operations.`,
        values,
        target,
      });
    }
    if (
      item.changeType === "new_part" &&
      item.newItem &&
      !item.draftMethod &&
      item.newItem.kind === "part"
    ) {
      // Bought parts need no method; a made part without one is unusual.
      const [row] = await db
        .select({ supply: itemTable.supply })
        .from(itemTable)
        .where(eq(itemTable.id, item.newItem.id))
        .limit(1);
      if (row?.supply === "make") {
        problems.push({
          code: "change_request.new_part_without_method",
          severity: "warn",
          message: `${label(item)} is made in-house but has no method.`,
          values,
          target,
        });
      }
    }
    if (item.changeType === "new_part" && item.item && item.newItem) {
      if (!item.supersessionMode) {
        problems.push({
          code: "change_request.no_cutover",
          severity: "warn",
          message: `${item.item.number} stays in use: no cutover to ${item.newItem.number} is set.`,
          values: { item: item.item.number, newItem: item.newItem.number },
          target,
        });
      } else {
        const [old] = await db
          .select()
          .from(itemTable)
          .where(eq(itemTable.id, item.item.id))
          .limit(1);
        try {
          if (old) {
            await validateSupersession(db, old, {
              mode: item.supersessionMode,
              successorItemId: item.newItem.id,
              discontinuedOn: item.discontinuedOn,
              effectiveFrom: item.effectiveFrom,
            });
          }
        } catch (error) {
          problems.push({
            code: "change_request.cutover_invalid",
            severity: "block",
            message:
              error instanceof HTTPException
                ? error.message
                : "The cutover is not valid.",
            values,
            target,
          });
        }
      }
    }
    const elsewhere = others
      .filter((row) => row.itemId === item.item?.id)
      .map((row) => (hidden.has(row.projectId) ? "\u2026" : row.number))
      .filter((name, index, all) => all.indexOf(name) === index);
    if (elsewhere.length > 0) {
      problems.push({
        code: "change_request.item_in_other_change",
        severity: "warn",
        message: `${label(item)} is also in ${elsewhere.join(", ")}.`,
        values: { ...values, changes: elsewhere.join(", ") },
        target,
      });
    }
  }
  return problems;
}

type ReleaseOutcome = {
  changeRequestId: string;
  stage: "released";
  released: number;
  activatedMethodIds: string[];
};

/** Releases one affected item inside the release transaction. */
async function releaseOne(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: {
    cr: LockedChangeRequest;
    row: typeof changeRequestItemTable.$inferSelect;
    actorId: string;
    activations: ActivationResult[];
    releasedItems: { row: ItemRow; from: string }[];
  },
) {
  const { cr, row, actorId } = input;
  if (row.newItemId) {
    const [minted] = await tx
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, row.newItemId))
      .for("update");
    if (!minted) {
      throw new HTTPException(409, {
        message: "An affected item's new item is gone; check the release again",
      });
    }
    if (minted.revisionStatus === "draft") {
      const { released, replacedDrafts } = await releaseRevision(tx, {
        itemId: minted.id,
        actorId,
        fromChange: true,
      });
      input.releasedItems.push(
        { row: released, from: minted.revisionStatus },
        ...replacedDrafts.map((draft) => ({ row: draft, from: "draft" })),
      );
    }
  }
  if (row.draftMethodId) {
    const [method] = await tx
      .select({
        id: itemMethodTable.id,
        status: itemMethodTable.status,
        changeId: itemMethodTable.changeId,
      })
      .from(itemMethodTable)
      .where(eq(itemMethodTable.id, row.draftMethodId))
      .limit(1);
    if (method?.status === "draft" && method.changeId === cr.id) {
      input.activations.push(
        await activateMethod(tx, { methodId: method.id, actorId }),
      );
    }
  }
  if (
    row.changeType === "new_part" &&
    row.itemId &&
    row.newItemId &&
    row.supersessionMode
  ) {
    const [old] = await tx
      .select()
      .from(itemTable)
      .where(eq(itemTable.id, row.itemId))
      .limit(1);
    if (old) {
      await setSupersessionInTx(tx, {
        item: old,
        actorId,
        values: {
          mode: row.supersessionMode,
          successorItemId: row.newItemId,
          discontinuedOn: row.discontinuedOn,
          effectiveFrom: row.effectiveFrom,
          note: null,
        },
      });
    }
  }
  // The owner link goes last: from here on the method is an ordinary one.
  if (row.draftMethodId) {
    await tx
      .update(itemMethodTable)
      .set({ changeId: null })
      .where(
        and(
          eq(itemMethodTable.id, row.draftMethodId),
          eq(itemMethodTable.changeId, cr.id),
        ),
      );
  }
  await tx
    .update(changeRequestItemTable)
    .set({ releasedAt: new Date(), updatedAt: new Date() })
    .where(eq(changeRequestItemTable.id, row.id));
}

export async function releaseChangeRequest(input: {
  changeRequestId: string;
  userId: string;
  expectedStage: "approved";
  acknowledgedWarnings?: string[];
  idempotencyKey?: string | null;
  hiddenProjectIds?: readonly string[];
  /** Stores the electronic signature with the release (signature/). */
  sign?: (
    tx: Transaction,
    content: { changeRequest: LockedChangeRequest; items: unknown[] },
  ) => Promise<unknown>;
}): Promise<ReleaseOutcome & { replayed: boolean; pdfStored: boolean | null }> {
  const peek = await loadChangeRequest(input.changeRequestId);
  if (!peek)
    throw new HTTPException(404, { message: CHANGE_REQUEST_NOT_FOUND });
  // The checks read outside the transaction; the stage is checked again
  // under the lock, and a change made since can only be a stage move.
  const acknowledged =
    peek.stage === "approved"
      ? assertPreflight(
          await releaseProblems(peek, input.hiddenProjectIds),
          input.acknowledgedWarnings,
        ).acknowledged
      : [];

  const activations: ActivationResult[] = [];
  const releasedItems: { row: ItemRow; from: string }[] = [];
  let pdfStored: boolean | null = null;
  const { result, replayed } = await withSafePosting(
    {
      workspaceId: peek.workspaceId,
      userId: input.userId,
      scope: RELEASE_SCOPE,
      recordType: CHANGE_REQUEST_RECORD_TYPE,
      recordId: peek.id,
      idempotencyKey: input.idempotencyKey,
      notFoundMessage: CHANGE_REQUEST_NOT_FOUND,
      lock: (tx) => lockChangeRequest(tx, peek.id, { nowait: true }),
    },
    async (cr, { tx, afterCommit }): Promise<ReleaseOutcome> => {
      assertExpectedStage(cr.stage, input.expectedStage);
      const to = assertTransition(changeRequestMachine, cr.stage, "release");
      const rows = releaseOrder(await itemsOfChange(tx, cr.id));
      await input.sign?.(tx, { changeRequest: cr, items: rows });
      // Before any item row is locked, the order every method write uses.
      await lockBomStructure(tx, cr.workspaceId);
      for (const row of rows) {
        if (row.releasedAt) continue;
        await releaseOne(tx, {
          cr,
          row,
          actorId: input.userId,
          activations,
          releasedItems,
        });
      }
      const now = new Date();
      const [flipped] = await tx
        .update(changeRequestTable)
        .set({
          stage: to,
          stageChangedAt: now,
          releasedAt: now,
          releasedBy: input.userId,
          updatedAt: now,
        })
        .where(
          and(
            eq(changeRequestTable.id, cr.id),
            eq(changeRequestTable.stage, cr.stage),
          ),
        )
        .returning({ id: changeRequestTable.id });
      if (!flipped) {
        throw new HTTPException(409, {
          message: "This change request moved on. Reload and try again.",
        });
      }
      await writeHistory(tx, {
        workspaceId: cr.workspaceId,
        changeRequestId: cr.id,
        action: "released",
        actorId: input.userId,
        changes: {
          stage: { from: cr.stage, to },
          items: rows.length,
          ...(acknowledged.length ? acknowledgementChanges(acknowledged) : {}),
        },
      });

      afterCommit(async () => {
        for (const activation of activations) {
          await announceActivation(activation, input.userId);
        }
        for (const { row, from } of releasedItems) {
          await publishItemEvent("item.status_changed", row, input.userId, {
            from,
            to: row.revisionStatus,
            changeRequestId: cr.id,
          });
        }
        const base = await eventBase(cr.id, input.userId);
        if (base) {
          await publishChangeEvent("change_request.stage_changed", base, {
            from: cr.stage,
            to,
            action: "release",
          });
          await publishChangeEvent("change_request.released", base, {
            itemCount: rows.length,
          });
          await moveTaskForStage({
            taskId: base.taskId,
            stage: to,
            userId: input.userId,
          });
        }
        // Evidence of what was released, kept with the record. A failed
        // store never undoes the release (storeRecordPdf logs and returns
        // null); without file storage it is skipped.
        const stored = await storeRecordPdf({
          workspaceId: cr.workspaceId,
          recordType: CHANGE_REQUEST_RECORD_TYPE,
          recordId: cr.id,
          actorId: input.userId,
          document: "summary",
        });
        pdfStored = stored !== null;
      });

      return {
        changeRequestId: cr.id,
        stage: "released",
        released: rows.filter((row) => !row.releasedAt).length,
        activatedMethodIds: activations.map(
          (activation) => activation.method.id,
        ),
      };
    },
  );
  return { ...result, replayed, pdfStored: replayed ? null : pdfStored };
}
