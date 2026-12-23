import { and, eq } from "drizzle-orm";
import db from "../../../apps/api/src/database";
import {
  customerSiteTable,
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
  serviceSettingsTable,
  siteTable,
} from "../../../apps/api/src/database/schema";
import { addDecimal } from "../../../packages/apps/src";
import { createProjectFixture } from "./fixtures";
import type { Json, User } from "./purchasing";
import { sellingScene } from "./sales-invoices";

const BASE_APPS = ["items", "sales", "service"];

/**
 * Two customers ("Acme" and "Bolt"), a project for repair jobs, and, with
 * `stock`, the Inventory app with a site, a shelf and an inspection bay.
 */
export async function unitScene({
  stock = false,
  sales = true,
}: {
  stock?: boolean;
  sales?: boolean;
} = {}) {
  const s = await sellingScene({
    apps: [
      ...BASE_APPS.filter((key) => sales || key !== "sales"),
      ...(stock ? ["inventory", "lots"] : []),
    ],
  });
  const { workspaceId, owner } = s;
  const acme = await s.customer("Acme");
  const bolt = await s.customer("Bolt");
  const { project } = await createProjectFixture({ workspaceId });
  await db
    .insert(serviceSettingsTable)
    .values({ workspaceId, jobProjectId: project.id });
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  const bin = async (
    code: string,
    options: Partial<typeof inventoryLocationTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(registerItemTable)
      .values({ workspaceId, kind: "location", name: code, code })
      .returning();
    const id = row?.id ?? "";
    await db
      .insert(inventoryLocationTable)
      .values({ registerItemId: id, workspaceId, siteId, ...options });
    return id;
  };
  const shelf = await bin("SHELF");
  const bay = await bin("BAY", { nettable: false });
  const item = async (
    number: string,
    tracking: "none" | "quantity" | "batch" | "serial" = "quantity",
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: `${number} name`,
        unitId: s.unitId,
        tracking,
      })
      .returning();
    return row?.id ?? "";
  };
  /** Puts stock on the shelf, as a posted receipt. */
  const stockUp = async (
    itemId: string,
    quantity: string,
    serials?: readonly string[],
  ) => {
    const draft = await s.ok(
      owner,
      "POST",
      `/inventory/${workspaceId}/documents`,
      {
        kind: "receipt",
        siteId,
        lines: [
          {
            itemId,
            quantity,
            toBinId: shelf,
            ...(serials
              ? { lots: serials.map((number) => ({ number, quantity: "1" })) }
              : {}),
          },
        ],
      },
    );
    return s.ok(
      owner,
      "POST",
      `/inventory/${workspaceId}/documents/${draft.id}/post`,
      {},
    );
  };
  /** How much of an item is in a location, whatever its lots. */
  const inBin = async (itemId: string, binId: string) => {
    const rows = await db
      .select({ quantity: inventoryBalanceTable.onHand })
      .from(inventoryBalanceTable)
      .where(
        and(
          eq(inventoryBalanceTable.itemId, itemId),
          eq(inventoryBalanceTable.binId, binId),
        ),
      );
    return Number(
      rows.reduce((sum, row) => addDecimal(sum, row.quantity), "0"),
    );
  };
  const addressOf = async (customerId: string) => {
    const [row] = await db
      .select({ id: customerSiteTable.id })
      .from(customerSiteTable)
      .where(eq(customerSiteTable.customerId, customerId));
    return row?.id ?? "";
  };
  const units = `/service/${workspaceId}/units`;
  const returns = `/service/${workspaceId}/returns`;
  const voidDocument = (id: string, as: User = owner) =>
    s.request(as, "POST", `/inventory/${workspaceId}/documents/${id}/void`, {
      reason: "Wrong",
    });
  const history = async (recordType: string, id: string): Promise<string[]> => {
    const page = await s.ok(
      owner,
      "GET",
      `/workspace/${workspaceId}/records/${recordType}/${id}/history`,
    );
    return ((page.events ?? page.items) as Json[]).map((event) => event.action);
  };
  return {
    ...s,
    acme,
    bolt,
    project,
    projectId: project.id,
    siteId,
    shelf,
    bay,
    item,
    stockUp,
    inBin,
    addressOf,
    units,
    returns,
    voidDocument,
    history,
    unit: (body: Json, as: User = owner) => s.ok(as, "POST", units, body),
    newReturn: (body: Json, as: User = owner) =>
      s.ok(as, "POST", returns, body),
  };
}
export type UnitScene = Awaited<ReturnType<typeof unitScene>>;
