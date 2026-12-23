import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import type db from "../database";
import {
  type ConfiguredRecordType,
  itemConfigurationTable,
  itemConfigurationUseTable,
} from "../database/schema";

// Which record carries which configuration. A quote line gets one by hand;
// its copies, the order line made from it and the work order made for that
// line carry the same one on. Only tables are imported here, so quotes,
// orders and production can all use it.

type Reader = Pick<typeof db, "select">;
type Writer = Pick<typeof db, "insert">;
type Remover = Pick<typeof db, "delete">;
export type ConfigurationRow = typeof itemConfigurationTable.$inferSelect;

/** The configurations of several records of one type, by record id. */
export async function configurationsOf(
  executor: Reader,
  recordType: ConfiguredRecordType,
  recordIds: readonly string[],
) {
  if (recordIds.length === 0) return new Map<string, ConfigurationRow>();
  const rows = await executor
    .select({
      recordId: itemConfigurationUseTable.recordId,
      configuration: itemConfigurationTable,
    })
    .from(itemConfigurationUseTable)
    .innerJoin(
      itemConfigurationTable,
      eq(itemConfigurationTable.id, itemConfigurationUseTable.configurationId),
    )
    .where(
      and(
        eq(itemConfigurationUseTable.recordType, recordType),
        inArray(itemConfigurationUseTable.recordId, [...recordIds]),
      ),
    );
  return new Map(rows.map((row) => [row.recordId, row.configuration]));
}

/** Saved configurations by their own id. */
export async function configurationsById(
  executor: Reader,
  workspaceId: string,
  ids: readonly string[],
) {
  if (ids.length === 0) return new Map<string, ConfigurationRow>();
  const rows = await executor
    .select()
    .from(itemConfigurationTable)
    .where(
      and(
        eq(itemConfigurationTable.workspaceId, workspaceId),
        inArray(itemConfigurationTable.id, [...new Set(ids)]),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/** The configuration one record carries, or null. */
export async function configurationOf(
  executor: Reader,
  recordType: ConfiguredRecordType,
  recordId: string,
): Promise<ConfigurationRow | null> {
  const rows = await configurationsOf(executor, recordType, [recordId]);
  return rows.get(recordId) ?? null;
}

/** Gives a record its configuration, in place of one it had. */
export async function linkConfiguration(
  tx: Writer,
  input: {
    workspaceId: string;
    configurationId: string;
    recordType: ConfiguredRecordType;
    recordId: string;
    userId: string | null;
  },
) {
  const { userId, ...use } = input;
  await tx
    .insert(itemConfigurationUseTable)
    .values({ ...use, createdBy: userId })
    .onConflictDoUpdate({
      target: [
        itemConfigurationUseTable.recordType,
        itemConfigurationUseTable.recordId,
      ],
      set: {
        configurationId: input.configurationId,
        createdBy: userId,
        createdAt: new Date(),
      },
    });
}

/** Takes the configuration off a record, e.g. when it sells another item. */
export async function unlinkConfiguration(
  tx: Remover,
  recordType: ConfiguredRecordType,
  recordId: string,
) {
  await tx
    .delete(itemConfigurationUseTable)
    .where(
      and(
        eq(itemConfigurationUseTable.recordType, recordType),
        eq(itemConfigurationUseTable.recordId, recordId),
      ),
    );
}

/**
 * A list price with the configuration's price rules added, never below
 * zero. Null when there is no list price, or when the rules are in another
 * currency: then the price has to be typed. Zero plus the rules, or the
 * plain list price, would be a wrong price.
 */
export function configuredPrice(
  configuration: Pick<ConfigurationRow, "priceAdjustment" | "currency">,
  currency: string,
  listPrice: string | null | undefined,
): string | null {
  if (listPrice === null || listPrice === undefined) return null;
  if (!changesPrice(configuration)) return listPrice;
  if (configuration.currency !== currency) return null;
  const price = addDecimal(listPrice, configuration.priceAdjustment);
  return price.startsWith("-") ? "0" : price;
}

/** Whether the answers make the item dearer or cheaper at all. */
export function changesPrice(
  configuration: Pick<ConfigurationRow, "priceAdjustment">,
) {
  return compareDecimal(configuration.priceAdjustment, "0") !== 0;
}
