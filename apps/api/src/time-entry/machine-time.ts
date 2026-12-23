import { sql } from "drizzle-orm";
import { timeEntryTable } from "../database/schema";

// Machine time of the Production app sits in time_entry next to people's
// time, but nobody worked it: what people logged leaves it out.

/** SQL: the entry is a person's time (plain, setup or labour). */
export const notMachineTime = sql`${timeEntryTable.workKind} is distinct from 'machine'`;
