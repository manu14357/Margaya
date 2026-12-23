import { sql } from "drizzle-orm";
import { userTable } from "../database/schema";

/** Banned now: the flag is set and the ban has not run out. */
export const bannedNow = sql<boolean>`(${userTable.banned} is true and (${userTable.banExpires} is null or ${userTable.banExpires} > now()))`;
