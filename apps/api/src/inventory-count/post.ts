import { compareDecimal } from "@margaya/apps";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryCountLineTable,
  inventoryCountTable,
  inventoryLocationTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { checkStock, postStock, type StockEntry } from "../inventory/ledger";
import { recordEvent } from "../inventory/platform";
import { STOCK_COUNT_RECORD_TYPE } from "../inventory/types";
import {
  acknowledgementChanges,
  assertPreflight,
  assertTransition,
  type PostingContext,
  withSafePosting,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { lockCount } from "./counts";
import { type CountRow, differenceOf } from "./queries";
import { COUNT_POSTED_EVENT, type CountEvent, countMachine } from "./types";

// Posting a count. Each counted line books the difference it found, and only
// that: the books when it was counted plus the difference is what was on the
// shelf, and whatever moved since stays as it was booked. Lines without a
// result are left alone. Nothing is set to the counted figure.

const ROWS = 1_000;

async function countedLines(executor: Executor, countId: string) {
  return executor
    .select({
      id: inventoryCountLineTable.id,
      itemId: inventoryCountLineTable.itemId,
      binId: inventoryCountLineTable.binId,
      lotId: inventoryCountLineTable.lotId,
      countedQuantity: inventoryCountLineTable.countedQuantity,
      expectedQuantity: inventoryCountLineTable.expectedQuantity,
      systemQuantity: inventoryCountLineTable.systemQuantity,
    })
    .from(inventoryCountLineTable)
    .where(
      and(
        eq(inventoryCountLineTable.countId, countId),
        isNotNull(inventoryCountLineTable.countedQuantity),
      ),
    );
}

function entriesOf(
  count: Pick<CountRow, "id" | "siteId">,
  lines: Awaited<ReturnType<typeof countedLines>>,
): StockEntry[] {
  return lines.flatMap((line): StockEntry[] => {
    const difference = differenceOf(line) ?? "0";
    const sign = compareDecimal(difference, "0");
    if (sign === 0) return [];
    return [
      {
        itemId: line.itemId,
        siteId: count.siteId,
        binId: line.binId,
        lotId: line.lotId,
        quantity: difference,
        entryType: sign > 0 ? "count_in" : "count_out",
        countId: count.id,
      },
    ];
  });
}

// A count records where stock already is: storage rules don't stop it, and
// a shortage is always refused, whatever the site allows for shipments.
const STOCK_RULES = { shortStock: "refuse", skipStorageRules: true } as const;

/** What would stop the posting, without writing; and whether it changes stock. */
export async function checkPosting(executor: Executor, count: CountRow) {
  const entries = entriesOf(count, await countedLines(executor, count.id));
  const problems =
    entries.length === 0
      ? []
      : await checkStock(executor, {
          workspaceId: count.workspaceId,
          userId: null,
          postingDate: "",
          entries,
          ...STOCK_RULES,
        });
  return { changes: entries.length, problems };
}

async function postLocked(
  context: PostingContext,
  count: CountRow,
  input: {
    userId: string | null;
    postingDate?: string;
    acknowledgedWarnings?: readonly string[];
  },
) {
  const { tx, afterCommit } = context;
  const { workspaceId } = count;
  const status = assertTransition(countMachine, count.status, "post");
  const today = await workspaceToday(workspaceId, tx);
  const postingDate = input.postingDate ?? today;
  if (postingDate > today) {
    throw new HTTPException(400, {
      message: "The posting date can't be in the future",
    });
  }
  const lines = await countedLines(tx, count.id);
  const entries = entriesOf(count, lines);
  const { entries: written, acknowledged } =
    entries.length === 0
      ? { entries: [], ...assertPreflight([]) }
      : await postStock(context, {
          workspaceId,
          userId: input.userId,
          postingDate,
          entries,
          acknowledgedWarnings: input.acknowledgedWarnings,
          ...STOCK_RULES,
        });

  const place = (
    at: Pick<(typeof lines)[number], "itemId" | "binId" | "lotId">,
  ) => `${at.itemId}|${at.binId ?? ""}|${at.lotId ?? ""}`;
  const lineAt = new Map(lines.map((line) => [place(line), line.id]));
  for (let at = 0; at < written.length; at += ROWS) {
    const pairs = written.slice(at, at + ROWS).flatMap((entry) => {
      const lineId = lineAt.get(place(entry));
      return lineId ? [sql`(${lineId}, ${entry.id})`] : [];
    });
    if (pairs.length === 0) continue;
    await tx.execute(sql`
      update inventory_count_line as line
      set ledger_entry_id = posted.entry_id
      from (values ${sql.join(pairs, sql`, `)}) as posted(line_id, entry_id)
      where line.id = posted.line_id and line.count_id = ${count.id}`);
  }
  const now = new Date();
  const binIds = [...new Set(lines.flatMap((line) => line.binId ?? []))];
  for (let at = 0; at < binIds.length; at += ROWS) {
    await tx
      .update(inventoryLocationTable)
      .set({ lastCountedAt: now })
      .where(
        and(
          eq(inventoryLocationTable.workspaceId, workspaceId),
          inArray(
            inventoryLocationTable.registerItemId,
            binIds.slice(at, at + ROWS),
          ),
        ),
      );
  }
  const updated = await tx
    .update(inventoryCountTable)
    .set({ status, postedBy: input.userId, postedAt: now })
    .where(
      and(
        eq(inventoryCountTable.id, count.id),
        eq(inventoryCountTable.status, count.status),
      ),
    )
    .returning({ id: inventoryCountTable.id });
  if (updated.length !== 1) {
    // Under the row lock this can't happen; the last word against posting
    // a count twice.
    throw new HTTPException(409, { message: "This count was posted already" });
  }
  await recordEvent(tx, {
    workspaceId,
    recordType: STOCK_COUNT_RECORD_TYPE,
    recordId: count.id,
    action: "posted",
    actorId: input.userId,
    changes: {
      lines: lines.length,
      changed: entries.length,
      ...(acknowledged.length > 0 ? acknowledgementChanges(acknowledged) : {}),
    },
  });
  const event: CountEvent = {
    workspaceId,
    countId: count.id,
    number: count.number,
    siteId: count.siteId,
    userId: input.userId,
    lines: lines.length,
    changed: entries.length,
  };
  afterCommit(() => publishEvent(COUNT_POSTED_EVENT, event));
  return { status, changed: entries.length };
}

export function runPosting(
  input: {
    workspaceId: string;
    countId: string;
    userId: string | null;
    postingDate?: string;
    acknowledgedWarnings?: readonly string[];
    idempotencyKey?: string;
  },
  /** Runs under the count's lock before anything is written. */
  guard: (context: PostingContext, count: CountRow) => Promise<void>,
) {
  return withSafePosting(
    {
      workspaceId: input.workspaceId,
      userId: input.userId,
      scope: "inventory.count_post",
      recordType: STOCK_COUNT_RECORD_TYPE,
      recordId: input.countId,
      idempotencyKey: input.idempotencyKey,
      lock: (tx) => lockCount(tx, input.workspaceId, input.countId),
    },
    async (count, context) => {
      await guard(context, count);
      return postLocked(context, count, input);
    },
  );
}
