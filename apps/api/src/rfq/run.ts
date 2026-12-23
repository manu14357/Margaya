import db from "../database";
import type { PostingContext } from "../utils/posting";

/**
 * A write without an idempotency key: one transaction, then its after-commit
 * steps, whose failures are logged and never undo the write. Sending quotes
 * runs through this on purpose: its answer holds links shown once, and a
 * posting key would keep that answer in the database.
 */
export async function runWrite<T>(
  scope: string,
  write: (context: PostingContext) => Promise<T>,
): Promise<T> {
  const steps: (() => unknown)[] = [];
  const result = await db.transaction((tx) =>
    write({ tx, afterCommit: (step) => void steps.push(step) }),
  );
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      console.error(`${scope}: a step after commit failed`, error);
    }
  }
  return result;
}
