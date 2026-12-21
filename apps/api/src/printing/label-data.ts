import { and, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../database";
import {
  inventoryDocumentTable,
  inventoryLocationTable,
  itemTable,
  type LabelKind,
  lotTable,
  registerItemTable,
  siteTable,
  unitTable,
} from "../database/schema";
import { workspaceToday } from "../utils/timezone";

// Where a label's values come from: per kind, the app record type whose
// read right and visibility the print checks (app-record/access.ts), and a
// loader that returns the label's fields for one record of the workspace.
// Display text only: never costs or prices. Logistics registers handling
// units with registerLabelSource.

export type LabelSource = {
  recordType: string;
  load: (
    workspaceId: string,
    recordId: string,
  ) => Promise<{ fields: Record<string, string>; label: string } | null>;
};

const sources = new Map<LabelKind, LabelSource>();

export function registerLabelSource(kind: LabelKind, source: LabelSource) {
  sources.set(kind, source);
}

export function labelSource(kind: LabelKind): LabelSource | undefined {
  return sources.get(kind);
}

/** The label's fields, with today's date in the workspace's zone. */
export async function loadLabelData(
  kind: LabelKind,
  workspaceId: string,
  recordId: string,
) {
  const source = sources.get(kind);
  if (!source) return null;
  const loaded = await source.load(workspaceId, recordId);
  if (!loaded) return null;
  return {
    label: loaded.label,
    fields: { ...loaded.fields, today: await workspaceToday(workspaceId) },
  };
}

const text = (value: string | null | undefined) => value ?? "";

registerLabelSource("item", {
  recordType: "item",
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        description: itemTable.description,
        unit: unitTable.code,
      })
      .from(itemTable)
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(
        and(eq(itemTable.id, recordId), eq(itemTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!row) return null;
    return {
      label: row.number,
      fields: {
        number: row.number,
        revision: row.revision,
        name: row.name,
        description: text(row.description),
        unit: row.unit,
      },
    };
  },
});

async function loadLot(workspaceId: string, recordId: string) {
  const [row] = await db
    .select({
      number: lotTable.number,
      kind: lotTable.kind,
      manufacturedOn: lotTable.manufacturedOn,
      expiresOn: lotTable.expiresOn,
      supplierLot: lotTable.supplierLot,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
    })
    .from(lotTable)
    .innerJoin(itemTable, eq(itemTable.id, lotTable.itemId))
    .where(
      and(eq(lotTable.id, recordId), eq(lotTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!row) return null;
  return {
    label: row.number,
    fields: {
      number: row.number,
      item_number: row.itemNumber,
      item_name: row.itemName,
      manufactured_on: text(row.manufacturedOn),
      expires_on: text(row.expiresOn),
      supplier_lot: text(row.supplierLot),
    },
  };
}

registerLabelSource("lot", { recordType: "inventory_lot", load: loadLot });
registerLabelSource("serial", { recordType: "inventory_lot", load: loadLot });

registerLabelSource("bin", {
  recordType: "inventory_location",
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        code: registerItemTable.code,
        name: registerItemTable.name,
        site: siteTable.code,
      })
      .from(inventoryLocationTable)
      .innerJoin(
        registerItemTable,
        eq(registerItemTable.id, inventoryLocationTable.registerItemId),
      )
      .innerJoin(siteTable, eq(siteTable.id, inventoryLocationTable.siteId))
      .where(
        and(
          eq(inventoryLocationTable.registerItemId, recordId),
          eq(inventoryLocationTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      label: row.code,
      fields: { code: row.code, name: row.name, site: row.site },
    };
  },
});

const shipSite = alias(siteTable, "label_ship_site");

registerLabelSource("shipping", {
  recordType: "inventory_document",
  load: async (workspaceId, recordId) => {
    const [row] = await db
      .select({
        number: inventoryDocumentTable.number,
        partner: inventoryDocumentTable.partnerName,
        reference: inventoryDocumentTable.reference,
        carrier: inventoryDocumentTable.carrier,
        tracking: inventoryDocumentTable.trackingNumber,
        postingDate: inventoryDocumentTable.postingDate,
        site: shipSite.code,
      })
      .from(inventoryDocumentTable)
      .leftJoin(shipSite, eq(shipSite.id, inventoryDocumentTable.siteId))
      .where(
        and(
          eq(inventoryDocumentTable.id, recordId),
          eq(inventoryDocumentTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      label: row.number,
      fields: {
        number: row.number,
        partner: text(row.partner),
        reference: text(row.reference),
        carrier: text(row.carrier),
        tracking: text(row.tracking),
        site: text(row.site),
        date: text(row.postingDate),
      },
    };
  },
});
