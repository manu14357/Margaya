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
 * Tells whether a row changed after `since`, a time of this server's clock.
 * A row is stamped by the database when it is made and by this server when it
 * is changed, so each stamp is held against the clock it came from.
 */
export async function changedAfter(since: Date) {
  const asked = Date.now();
  // Never less than the clocks are apart: the question's way counts, too.
  const ahead = (await databaseTime()).getTime() - asked;
  return (row: { createdAt: Date; updatedAt: Date }) => {
    const untouched = row.createdAt.getTime() === row.updatedAt.getTime();
    return row.updatedAt.getTime() > since.getTime() + (untouched ? ahead : 0);
  };
}

/**
 * For a `createdAt` that later changes are compared with, some stamped by the
 * database and some by this server: the earlier clock, so none is missed.
 */
export const earliestTime = () =>
  sql`least(${new Date().toISOString()}::timestamptz, clock_timestamp())`;
