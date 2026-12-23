import { sql } from "drizzle-orm";
import { floorOperatorTable, userTable } from "../database/schema";

/**
 * Of a row of user: a person who can still open Margaya and decide something.
 * Not an AI agent, not someone banned (a ban that ran out is over), and not a
 * floor operator who was deactivated.
 */
export const canStillAct = sql<boolean>`(
  ${userTable.kind} = 'human'
  and (${userTable.banned} is not true or (${userTable.banExpires} is not null and ${userTable.banExpires} <= now()))
  and not exists (
    select 1 from ${floorOperatorTable} o
    where o.user_id = ${userTable.id} and o.deactivated_at is not null
  )
)`;
