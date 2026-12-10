import type db from "../database";

// Make methods (BOM and routing) inside the Items app. The vocabulary lives
// with the tables in database/schema.ts; this file holds the module's own
// constants and the transaction types its contracts take.

export const ITEMS_APP_KEY = "items" as const;

/** The record type item history is written under (owned by the Items lane). */
export const ITEM_RECORD_TYPE = "item";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The pool or an open transaction. */
export type Executor = typeof db | Transaction;

// pg_advisory_xact_lock class for one workspace's BOM structure: every
// method write and every activation takes it first, so the loop check can't
// race (two lines added at once that together would close a loop).
export const BOM_STRUCTURE_LOCK = 1587;

/** Components a BOM line may use; tools and services never are. */
export const COMPONENT_KINDS = ["part", "material", "consumable"] as const;

/** Levels the loop walk follows before it refuses as too deep. */
export const MAX_BOM_LEVELS = 100;

/** Explode defaults and ceilings. */
export const DEFAULT_EXPLODE_DEPTH = 20;
export const MAX_EXPLODE_DEPTH = 50;
export const DEFAULT_EXPLODE_NODES = 2000;
export const MAX_EXPLODE_NODES = 10000;

/** Rows per method kept in check, so one method can't grow without bound. */
export const MAX_LINES_PER_METHOD = 2000;
export const MAX_OPERATIONS_PER_METHOD = 500;
export const MAX_STEPS_PER_OPERATION = 200;
export const MAX_TOOLS_PER_OPERATION = 100;
export const MAX_PARAMETERS_PER_OPERATION = 100;

export const METHOD_NOT_FOUND = "Method not found";
export const ITEM_NOT_FOUND = "Item not found";
export const LINE_NOT_FOUND = "BOM line not found";
export const OPERATION_NOT_FOUND = "Operation not found";
export const STEP_NOT_FOUND = "Step not found";
export const TOOL_NOT_FOUND = "Tool not found";
export const PARAMETER_NOT_FOUND = "Parameter not found";
export const ROLLUP_NOT_FOUND = "Cost roll-up not found";
