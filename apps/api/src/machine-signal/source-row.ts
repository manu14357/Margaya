import { eq } from "drizzle-orm";
import { machineSourceTable } from "../database/schema";
import type { Transaction } from "../utils/posting";

export type MachineSourceRow = typeof machineSourceTable.$inferSelect;

/**
 * Everything written about a machine takes its source's lock first, so a
 * push, the minute's check and a change of settings take turns.
 */
export async function lockSource(tx: Transaction, id: string) {
  const [source] = await tx
    .select()
    .from(machineSourceTable)
    .where(eq(machineSourceTable.id, id))
    .for("update");
  return source ?? null;
}
