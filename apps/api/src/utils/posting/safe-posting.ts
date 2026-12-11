import { and, eq, lt } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { postingKeyTable } from "../../database/schema";

// Safe posting: the one helper every post*, void* and complete* controller
// uses (20 §11.1 item 2).
//
// - One transaction: everything (rows, counters, status) or nothing. There
//   is no visible "pending" half-state.
// - The source record's row is locked first (the caller's `lock` runs
//   SELECT ... FOR UPDATE), then child rows in a fixed order (by id, see
//   `lockOrder`), so two postings cannot deadlock. `run` re-reads the status
//   under the lock and checks it with the status machine, so a second,
//   concurrent post or void sees the new status and stops.
// - An idempotency key, written in the same transaction: a replay with the
//   same key returns the first result and writes nothing. A concurrent
//   replay waits on the first one's key row and then sees its result. A key
//   reused for another record, scope or user is refused (422).
// - Side steps that may fail (events, PDF, email, print) go in `afterCommit`:
//   they run after the commit, and a failure is logged and never undoes the
//   posting.

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const POSTING_KEY_PATTERN = /^[A-Za-z0-9_.:-]{8,200}$/;
/** How long a posting key and its result are kept. */
export const POSTING_KEY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 60 * 1000;

export const POSTING_KEY_REUSED =
  "This idempotency key was already used for another posting";

export type SafePostingInput<Row> = {
  workspaceId: string;
  userId: string | null;
  /** What is posted, for example "maintenance.order_complete". */
  scope: string;
  recordType: string;
  recordId: string;
  /** From the request's Idempotency-Key header or body; optional. */
  idempotencyKey?: string | null;
  /** Locks and returns the source row, or undefined when it is gone. */
  lock: (tx: Transaction) => Promise<Row | undefined>;
  /** The 404 message when `lock` finds nothing. */
  notFoundMessage?: string;
};

export type PostingContext = {
  tx: Transaction;
  /** Runs after the commit; errors are logged, never thrown. */
  afterCommit: (step: () => unknown) => void;
};

export type SafePostingResult<Result> = {
  result: Result;
  /** True when the key was seen before and nothing was written now. */
  replayed: boolean;
};

const MAX_TRIES = 3;

function isDeadlock(error: unknown): boolean {
  const raised = (error as { code?: string; cause?: { code?: string } }) ?? {};
  return (raised.cause?.code ?? raised.code) === "40P01";
}

let lastSweepAt = 0;

function sweepExpiredKeys(now: number) {
  if (now - lastSweepAt < SWEEP_EVERY_MS) return;
  lastSweepAt = now;
  void db
    .delete(postingKeyTable)
    .where(lt(postingKeyTable.createdAt, new Date(now - POSTING_KEY_TTL_MS)))
    .catch((error: unknown) => {
      console.warn("Posting key sweep failed:", error);
    });
}

/** Ids in the order postings lock child rows, so locks never cross. */
export function lockOrder(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort();
}

function jsonCopy<T>(value: T): unknown {
  return value === undefined ? null : JSON.parse(JSON.stringify(value));
}

export async function withSafePosting<Row, Result>(
  input: SafePostingInput<Row>,
  run: (row: Row, context: PostingContext) => Promise<Result>,
): Promise<SafePostingResult<Result>> {
  const key = input.idempotencyKey?.trim() || null;
  if (key && !POSTING_KEY_PATTERN.test(key)) {
    throw new HTTPException(400, {
      message:
        "Idempotency key: 8 to 200 letters, digits, dots, colons, dashes or underscores",
    });
  }
  const steps: Array<() => unknown> = [];

  const attempt = () =>
    db.transaction(async (tx) => {
      steps.length = 0;
      if (key) {
        const claimed = await tx
          .insert(postingKeyTable)
          .values({
            workspaceId: input.workspaceId,
            key,
            scope: input.scope,
            recordType: input.recordType,
            recordId: input.recordId,
            userId: input.userId,
          })
          .onConflictDoNothing()
          .returning({ key: postingKeyTable.key });
        if (claimed.length === 0) {
          const [existing] = await tx
            .select()
            .from(postingKeyTable)
            .where(
              and(
                eq(postingKeyTable.workspaceId, input.workspaceId),
                eq(postingKeyTable.key, key),
              ),
            )
            .limit(1);
          if (
            !existing ||
            existing.scope !== input.scope ||
            existing.recordType !== input.recordType ||
            existing.recordId !== input.recordId ||
            existing.userId !== input.userId
          ) {
            throw new HTTPException(422, { message: POSTING_KEY_REUSED });
          }
          return { result: existing.result as Result, replayed: true };
        }
      }

      const row = await input.lock(tx);
      if (row === undefined) {
        throw new HTTPException(404, {
          message: input.notFoundMessage ?? "Record not found",
        });
      }
      const result = await run(row, {
        tx,
        afterCommit: (step) => {
          steps.push(step);
        },
      });
      if (key) {
        await tx
          .update(postingKeyTable)
          .set({ result: jsonCopy(result) })
          .where(
            and(
              eq(postingKeyTable.workspaceId, input.workspaceId),
              eq(postingKeyTable.key, key),
            ),
          );
      }
      return { result, replayed: false };
    });
  let outcome: Awaited<ReturnType<typeof attempt>>;
  for (let tries = 1; ; tries += 1) {
    try {
      outcome = await attempt();
      break;
    } catch (error) {
      // Postgres rolled this one back so that the other could go on.
      if (!isDeadlock(error) || tries === MAX_TRIES) throw error;
    }
  }

  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      console.error(
        `Posting ${input.scope}: a step after commit failed`,
        error,
      );
    }
  }
  sweepExpiredKeys(Date.now());
  return outcome;
}
