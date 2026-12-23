import { sql } from "drizzle-orm";
import db from "../database";

/** The database's own clock, for rows it stamps itself. */
export async function databaseTime(): Promise<Date> {
  const { rows } = await db.execute<{ now: string }>(
    sql`select floor(extract(epoch from clock_timestamp()) * 1000)::text as now`,
  );
  return new Date(Number(rows[0]?.now));
}

/**
 * Now, by the later of the two clocks. A row's `updatedAt` is stamped by the
 * database when it is made and by this server when it is changed, so a time
 * from one clock alone can lie before a change that is already there.
 */
export async function latestTime(): Promise<Date> {
  const stored = await databaseTime();
  const here = new Date();
  return stored > here ? stored : here;
}
