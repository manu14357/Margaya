import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { createCustomer, deleteCustomer } from "../customer/customers";
import { areCustomersOn } from "../customer/platform";
import db from "../database";
import {
  costLayerTable,
  inventoryBalanceTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemTable,
  moduleSampleRecordTable,
  productionSettingsTable,
  projectTable,
  siteCalendarTable,
  siteTable,
  workOrderTable,
  workspaceHolidayTable,
} from "../database/schema";
import { publishEvent } from "../events";
import {
  INVENTORY_CHANGED_EVENT,
  STOCK_CHANGED_EVENT,
  STOCK_DOCUMENT_RECORD_TYPE,
  type StockChangedEvent,
} from "../inventory/types";
import { createDraftIn } from "../inventory-document/drafts";
import { postLocked, voidDocument } from "../inventory-document/post";
import { createBin, deleteBin, loadBinRow } from "../inventory-stock/locations";
import { createItem, deleteItem, loadItem } from "../item/items";
import { getItemSettings } from "../item/settings";
import { addLine } from "../item-method/lines";
import { activateMethodVersion, createMethod } from "../item-method/methods";
import { addOperation } from "../item-method/routing";
import { createSource, deleteSource } from "../machine-signal/sources";
import {
  createWorkCenter,
  deleteWorkCenter,
  loadWorkCenter,
} from "../maintenance/work-centers";
import type { AppLocale } from "../project-template/text";
import { removeRecordData } from "../record-link/service";
import { createSite, deleteSite, loadSite } from "../site/service";
import { addSupplierItem } from "../supplier/supplier-items";
import { createSupplier, deleteSupplier } from "../supplier/suppliers";
import { trashTask } from "../trash/task-trash";
import { withSafePosting } from "../utils/posting";
import { creating, deleteOrder } from "../work-order/edit";
import { createWorkOrder } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  createSampleProject,
  freeAssetCode,
  sampleText,
  trashSampleProject,
} from "./sample-helpers";

// "Load a sample plant": one small factory across the modules that are on,
// so a new workspace can try the whole flow at once. Items must be on; the
// rest is made only where its app is on:
//
// - always: a finished product made from three bought parts, its method (a
//   BOM and a two-step routing) on two work centers, and a site for them when
//   the workspace has none;
// - Inventory: a stock location and opening stock of the bought parts;
// - Sales or Service: a customer; Purchasing: a supplier of the parts;
// - Production: a draft work order for the product (in the production
//   project, or a new sample project when none is set or usable);
// - Maintenance: a machine that sends signals, on the first work center.
//   Its key is thrown away here: nobody can use it until they replace it.
//
// Everything goes through the modules' own services (numbers, history,
// events and checks apply) and is tracked in module_sample_record under the
// app key "plant", so removal deletes exactly what the load made. No money
// is written: no prices, rates or costs.

export const PLANT_KEY = "plant";
const LOAD_MARKER = "load";

export const PLANT_ALREADY_LOADED =
  "The sample plant is already loaded. Remove it first.";
export const NO_PLANT = "No sample plant is loaded";

/** What the load makes besides the items, by the apps that are on. */
export type PlantParts = {
  inventory: boolean;
  customers: boolean;
  purchasing: boolean;
  production: boolean;
  machines: boolean;
};

export async function plantParts(workspaceId: string): Promise<PlantParts> {
  const [inventory, customers, purchasing, production, machines] =
    await Promise.all([
      isWorkspaceAppEnabled(workspaceId, "inventory"),
      areCustomersOn(workspaceId),
      isWorkspaceAppEnabled(workspaceId, "purchasing"),
      isWorkspaceAppEnabled(workspaceId, "production"),
      isWorkspaceAppEnabled(workspaceId, "maintenance"),
    ]);
  return { inventory, customers, purchasing, production, machines };
}

/** The production project new orders go to, while it is a live one. */
export async function liveProductionProject(
  workspaceId: string,
): Promise<string | null> {
  const { defaultProjectId } = await loadProductionSettings(db, workspaceId);
  if (!defaultProjectId) return null;
  const [project] = await db
    .select({ id: projectTable.id })
    .from(projectTable)
    .where(
      and(
        eq(projectTable.id, defaultProjectId),
        eq(projectTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
      ),
    )
    .limit(1);
  return project?.id ?? null;
}

/**
 * The rights a load needs, on top of workspace:manage_settings (sites and
 * stock locations are settings): each part's own create rights.
 */
export function plantLoadRights(
  parts: PlantParts,
  options: { newProject: boolean },
): Record<string, string[]> {
  const rights: Record<string, string[]> = {
    item: ["create"],
    item_method: ["update", "release"],
    work_center: ["manage"],
  };
  if (parts.inventory) rights.stock = ["read", "adjust"];
  if (parts.customers) rights.customer = ["create"];
  if (parts.purchasing) rights.supplier = ["create", "update"];
  if (parts.production) {
    rights.work_order = ["create"];
    rights.task = ["create"];
    if (options.newProject) rights.project = ["create"];
  }
  if (parts.machines) rights.machine_signal = ["manage"];
  return rights;
}

/** The rights to delete each kind of tracked record. */
const REMOVE_RIGHTS: Record<string, Record<string, string[]>> = {
  machine_source: { machine_signal: ["manage"] },
  work_order: { work_order: ["update"], task: ["delete"] },
  project: { project: ["delete"] },
  customer: { customer: ["delete"] },
  supplier: { supplier: ["delete"] },
  stock_document: { stock: ["adjust"] },
  product: { item: ["delete"] },
  item: { item: ["delete"] },
  work_center: { work_center: ["manage"] },
};

/** Newest part of the plant first: what uses a record goes before it. */
const REMOVE_ORDER = [
  "machine_source",
  "work_order",
  "project",
  "customer",
  "supplier",
  "stock_document",
  "bin",
  "product",
  "item",
  "work_center",
  "site",
];

const ofPlant = (workspaceId: string) =>
  and(
    eq(moduleSampleRecordTable.workspaceId, workspaceId),
    eq(moduleSampleRecordTable.appKey, PLANT_KEY),
  );

async function trackedRows(workspaceId: string) {
  return db
    .select()
    .from(moduleSampleRecordTable)
    .where(ofPlant(workspaceId))
    .orderBy(
      desc(moduleSampleRecordTable.createdAt),
      desc(moduleSampleRecordTable.id),
    );
}

/** The rights a removal needs for what is tracked now. */
export async function plantRemoveRights(
  workspaceId: string,
): Promise<Record<string, string[]>> {
  const rights: Record<string, string[]> = {};
  for (const row of await trackedRows(workspaceId)) {
    for (const [resource, actions] of Object.entries(
      REMOVE_RIGHTS[row.recordType] ?? {},
    )) {
      rights[resource] = [
        ...new Set([...(rights[resource] ?? []), ...actions]),
      ];
    }
  }
  return rights;
}

export async function samplePlantState(workspaceId: string) {
  const rows = await trackedRows(workspaceId);
  const marker = rows.find((row) => row.recordType === LOAD_MARKER);
  const records = rows.filter((row) => row.recordType !== LOAD_MARKER);
  const idOf = (type: string) =>
    records.find((row) => row.recordType === type)?.recordId ?? null;
  const productId = idOf("product");
  const orderId = idOf("work_order");
  const [product] = productId
    ? await db
        .select({ id: itemTable.id })
        .from(itemTable)
        .where(
          and(
            eq(itemTable.id, productId),
            eq(itemTable.workspaceId, workspaceId),
          ),
        )
        .limit(1)
    : [];
  const [order] = orderId
    ? await db
        .select({ id: workOrderTable.id })
        .from(workOrderTable)
        .where(
          and(
            eq(workOrderTable.id, orderId),
            eq(workOrderTable.workspaceId, workspaceId),
          ),
        )
        .limit(1)
    : [];
  return {
    loaded: Boolean(marker),
    loadedAt: marker?.createdAt ?? null,
    recordCount: records.length,
    workOrderId: order?.id ?? null,
    itemId: product?.id ?? null,
  };
}

const isTaken = (error: unknown) =>
  error instanceof HTTPException &&
  (error.status === 409 || error.status === 422);

/** Creates with `value`, or `value 2`, `value 3`… while it is taken. */
async function withFree<T>(
  value: string,
  create: (value: string) => Promise<T>,
  join = " ",
): Promise<T> {
  for (let n = 1; ; n += 1) {
    try {
      return await create(n === 1 ? value : `${value}${join}${n}`);
    } catch (error) {
      if (!isTaken(error) || n >= 9) throw error;
    }
  }
}

/** The workspace's oldest site that is not archived. */
async function firstSite(workspaceId: string): Promise<string | null> {
  const [site] = await db
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(eq(siteTable.workspaceId, workspaceId), isNull(siteTable.archivedAt)),
    )
    .orderBy(asc(siteTable.createdAt), asc(siteTable.id))
    .limit(1);
  return site?.id ?? null;
}

/**
 * Loads the sample plant. The marker row goes in first, so a second or
 * concurrent load is refused by the unique index instead of doubling the
 * records. A load that fails part way keeps what it tracked, and the
 * removal clears it. The route checks the apps and rights before this.
 */
export async function loadSamplePlant(input: {
  workspaceId: string;
  userId: string;
  locale: AppLocale;
  parts: PlantParts;
  /** The production project to use; null makes a sample project. */
  projectId: string | null;
}) {
  const { workspaceId, userId, locale, parts } = input;
  const [marker] = await db
    .insert(moduleSampleRecordTable)
    .values({
      workspaceId,
      appKey: PLANT_KEY,
      recordType: LOAD_MARKER,
      recordId: PLANT_KEY,
      createdBy: userId,
    })
    .onConflictDoNothing()
    .returning({ id: moduleSampleRecordTable.id });
  if (!marker) throw new HTTPException(409, { message: PLANT_ALREADY_LOADED });

  const track = async (recordType: string, recordId: string) => {
    await db
      .insert(moduleSampleRecordTable)
      .values({
        workspaceId,
        appKey: PLANT_KEY,
        recordType,
        recordId,
        createdBy: userId,
      })
      .onConflictDoNothing();
  };
  const text = (path: string) => sampleText(locale, `plant.${path}`);

  // The site the work centers, stock and order belong to.
  const sampleSite = async () => {
    const site = await withFree(
      "SMPL",
      (code) =>
        createSite({ workspaceId, userId, code, name: text("siteName") }),
      "-",
    );
    await track("site", site.id);
    return site.id;
  };
  const siteId = (await firstSite(workspaceId)) ?? (await sampleSite());

  const workCenters: string[] = [];
  for (const key of ["workCenterCut", "workCenterAssembly"]) {
    const created = await withFree(text(key), (name) =>
      createWorkCenter(workspaceId, userId, { name, siteId }),
    );
    await track("work_center", created.id);
    workCenters.push(created.id);
  }
  const [cutCenter, assemblyCenter] = workCenters as [string, string];

  // Items: three bought parts and the product made from them. A workspace
  // that types its numbers gets SAMPLE-… numbers.
  const typed = (await getItemSettings(workspaceId)).numberMode === "manual";
  const sampleItem = (fields: {
    name: string;
    number: string;
    kind: "part" | "material";
    supply: "buy" | "make";
  }) =>
    withFree(
      fields.number,
      (number) =>
        createItem({
          workspaceId,
          userId,
          number: typed ? number : null,
          kind: fields.kind,
          name: fields.name,
          supply: fields.supply,
          tracking: "quantity",
        }),
      "-",
    );
  const bought = [
    {
      key: "partPlate",
      number: "SAMPLE-PLATE",
      kind: "material",
      per: "1",
      stock: "40",
    },
    {
      key: "partBolt",
      number: "SAMPLE-BOLT",
      kind: "part",
      per: "4",
      stock: "400",
    },
    {
      key: "partFoot",
      number: "SAMPLE-FOOT",
      kind: "part",
      per: "2",
      stock: "200",
    },
  ] as const;
  const boughtItems: { id: string; per: string; stock: string }[] = [];
  for (const part of bought) {
    const row = await sampleItem({
      name: text(part.key),
      number: part.number,
      kind: part.kind,
      supply: "buy",
    });
    await track("item", row.id);
    boughtItems.push({ id: row.id, per: part.per, stock: part.stock });
  }
  const product = await sampleItem({
    name: text("productName"),
    number: "SAMPLE-BRACKET",
    kind: "part",
    supply: "make",
  });
  await track("product", product.id);

  // Its method: two operations, the plate cut on the first, all fitted on
  // the second; then the version is made the active one. It is part of the
  // product and goes with it.
  const method = await createMethod({ itemId: product.id, actorId: userId });
  const cut = await addOperation({
    methodId: method.id,
    actorId: userId,
    operation: {
      name: text("operationCut"),
      type: "process",
      workCenterId: cutCenter,
      setupMinutes: "15",
      runMinutes: "3",
    },
    hiddenProjectIds: [],
  });
  const assemble = await addOperation({
    methodId: method.id,
    actorId: userId,
    operation: {
      name: text("operationAssemble"),
      type: "assembly",
      workCenterId: assemblyCenter,
      setupMinutes: "5",
      runMinutes: "6",
    },
    hiddenProjectIds: [],
  });
  for (const [index, part] of boughtItems.entries()) {
    await addLine({
      methodId: method.id,
      actorId: userId,
      line: {
        componentItemId: part.id,
        quantity: part.per,
        operationId: index === 0 ? cut.id : assemble.id,
      },
    });
  }
  await activateMethodVersion({ methodId: method.id, actorId: userId });

  if (parts.inventory) {
    const binId = await createBin(workspaceId, userId, {
      siteId,
      code: await freeAssetCode(workspaceId, "SAMPLE-RM"),
      name: text("binName"),
    });
    await track("bin", binId);
    // A posted receipt with the purpose opening_stock, as an opening
    // stock import writes it.
    const { result: documentId } = await withSafePosting(
      {
        workspaceId,
        userId,
        scope: "inventory.sample_plant",
        recordType: STOCK_DOCUMENT_RECORD_TYPE,
        recordId: "new",
        lock: async () => ({}),
      },
      async (_row, context) => {
        const created = await createDraftIn(context, {
          workspaceId,
          userId,
          kind: "receipt",
          siteId,
          purpose: "opening_stock",
          reference: text("stockReference"),
          lines: boughtItems.map((part) => ({
            itemId: part.id,
            quantity: part.stock,
            toBinId: binId,
          })),
        });
        await postLocked(context, { ...created, userId });
        return created.document.id;
      },
    );
    await track("stock_document", documentId);
  }

  if (parts.purchasing) {
    const supplier = await withFree(text("supplierName"), (name) =>
      createSupplier({
        workspaceId,
        userId,
        fields: { name, leadTimeDays: 7 },
        acknowledgedWarnings: ["supplier_similar"],
      }),
    );
    await track("supplier", supplier.id);
    // Its items go with it.
    for (const part of boughtItems) {
      await addSupplierItem(
        { workspaceId, supplierId: supplier.id, userId },
        { itemId: part.id, preferred: true, leadTimeDays: 7 },
        false,
      );
    }
  }

  if (parts.customers) {
    const customer = await withFree(text("customerName"), (name) =>
      createCustomer({
        workspaceId,
        userId,
        fields: { name },
        acknowledgedWarnings: ["customer_similar"],
      }),
    );
    await track("customer", customer.id);
  }

  if (parts.production) {
    let projectId = input.projectId;
    if (!projectId) {
      const project = await createSampleProject({
        workspaceId,
        userId,
        locale,
        templateId: "kanban",
        name: text("projectName"),
        slugBase: "SPRD",
      });
      await track("project", project.id);
      projectId = project.id;
    }
    const order = await creating(
      { workspaceId, userId },
      "order_create",
      (context) =>
        createWorkOrder(context, {
          workspaceId,
          userId,
          itemId: product.id,
          quantity: "10",
          projectId: projectId as string,
          siteId,
        }),
    );
    await track("work_order", order.id);
  }

  if (parts.machines) {
    // The key comes back once, here, and is dropped on purpose.
    const { source } = await createSource(workspaceId, userId, {
      workCenterId: cutCenter,
      name: text("machineName"),
    });
    await track("machine_source", source.id);
  }

  const state = await samplePlantState(workspaceId);
  await publishEvent("module.sample_data_loaded", {
    workspaceId,
    appKey: PLANT_KEY,
    userId,
    records: state.recordCount,
  });
  return state;
}

type Outcome = "removed" | "kept";

/** 409 or 422 from a service's delete: something real uses the record. */
async function keptWhenInUse(remove: () => Promise<unknown>): Promise<Outcome> {
  try {
    await remove();
    return "removed";
  } catch (error) {
    if (error instanceof HTTPException) {
      if (error.status === 404) return "removed";
      if (error.status === 409 || error.status === 422) return "kept";
    }
    throw error;
  }
}

/**
 * The opening stock. While its items moved nowhere else (no other ledger
 * row names them), the receipt, its ledger rows and the items' balances are
 * deleted, so the sample leaves no movement behind and its items and bin can
 * go. Once real work used that stock, the receipt is voided instead (an
 * opposite movement, as a person would), or kept when that is refused.
 */
async function removeOpeningStock(
  workspaceId: string,
  documentId: string,
  userId: string,
): Promise<Outcome> {
  const [document] = await db
    .select({
      id: inventoryDocumentTable.id,
      status: inventoryDocumentTable.status,
    })
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.id, documentId),
        eq(inventoryDocumentTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!document) return "removed";
  const own = await db
    .select({
      itemId: inventoryLedgerTable.itemId,
      siteId: inventoryLedgerTable.siteId,
      binId: inventoryLedgerTable.binId,
    })
    .from(inventoryLedgerTable)
    .where(eq(inventoryLedgerTable.documentId, document.id));
  const itemIds = [...new Set(own.map((row) => row.itemId))];
  const [other] =
    itemIds.length > 0
      ? await db
          .select({ id: inventoryLedgerTable.id })
          .from(inventoryLedgerTable)
          .where(
            and(
              inArray(inventoryLedgerTable.itemId, itemIds),
              sql`${inventoryLedgerTable.documentId} is distinct from ${document.id}`,
            ),
          )
          .limit(1)
      : [];
  if (other) {
    if (document.status !== "posted") return "kept";
    return keptWhenInUse(() =>
      voidDocument({
        workspaceId,
        userId,
        documentId: document.id,
        reason: "Sample plant removed",
      }),
    );
  }
  await db.transaction(async (tx) => {
    // First in, first out keeps the receipt's cost layers on these rows.
    await tx
      .delete(costLayerTable)
      .where(
        inArray(
          costLayerTable.ledgerEntryId,
          tx
            .select({ id: inventoryLedgerTable.id })
            .from(inventoryLedgerTable)
            .where(eq(inventoryLedgerTable.documentId, document.id)),
        ),
      );
    await tx
      .delete(inventoryLedgerTable)
      .where(eq(inventoryLedgerTable.documentId, document.id));
    if (itemIds.length > 0) {
      await tx
        .delete(inventoryBalanceTable)
        .where(inArray(inventoryBalanceTable.itemId, itemIds));
    }
    await tx
      .delete(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, document.id));
    await removeRecordData(tx, {
      workspaceId,
      recordType: STOCK_DOCUMENT_RECORD_TYPE,
      recordId: document.id,
    });
  });
  const ids = (values: (string | null)[]) => [
    ...new Set(values.filter((value): value is string => Boolean(value))),
  ];
  await publishEvent(STOCK_CHANGED_EVENT, {
    workspaceId,
    userId,
    itemIds,
    siteIds: ids(own.map((row) => row.siteId)),
    binIds: ids(own.map((row) => row.binId)),
  } satisfies StockChangedEvent);
  await publishEvent(INVENTORY_CHANGED_EVENT, { workspaceId });
  return "removed";
}

/** A sample site stays once people gave it a calendar, holidays or a role. */
async function siteInUse(workspaceId: string, siteId: string) {
  const probes = await Promise.all([
    db
      .select({ one: sql`1` })
      .from(siteCalendarTable)
      .where(eq(siteCalendarTable.siteId, siteId))
      .limit(1),
    db
      .select({ one: sql`1` })
      .from(workspaceHolidayTable)
      .where(eq(workspaceHolidayTable.siteId, siteId))
      .limit(1),
    db
      .select({ one: sql`1` })
      .from(productionSettingsTable)
      .where(
        and(
          eq(productionSettingsTable.workspaceId, workspaceId),
          eq(productionSettingsTable.defaultSiteId, siteId),
        ),
      )
      .limit(1),
  ]);
  return probes.some((rows) => rows.length > 0);
}

async function removeRecord(
  recordType: string,
  recordId: string,
  workspaceId: string,
  userId: string,
): Promise<Outcome> {
  switch (recordType) {
    case "machine_source":
      return keptWhenInUse(() =>
        deleteSource({ workspaceId, sourceId: recordId, userId }),
      );
    case "work_order": {
      const [order] = await db
        .select({
          id: workOrderTable.id,
          status: workOrderTable.status,
          taskId: workOrderTable.taskId,
        })
        .from(workOrderTable)
        .where(
          and(
            eq(workOrderTable.id, recordId),
            eq(workOrderTable.workspaceId, workspaceId),
          ),
        )
        .limit(1);
      if (!order) return "removed";
      // Released, worked on or finished since: it is real work now.
      if (order.status !== "draft") return "kept";
      const outcome = await keptWhenInUse(() =>
        deleteOrder({ workspaceId, userId, orderId: order.id }),
      );
      if (outcome === "removed") {
        await keptWhenInUse(() => trashTask(order.taskId, userId));
      }
      return outcome;
    }
    case "project":
      return trashSampleProject(recordId, workspaceId, userId);
    case "customer":
      return keptWhenInUse(() =>
        deleteCustomer({ workspaceId, customerId: recordId, userId }),
      );
    case "supplier":
      return keptWhenInUse(() =>
        deleteSupplier({ workspaceId, supplierId: recordId, userId }),
      );
    case "stock_document":
      return removeOpeningStock(workspaceId, recordId, userId);
    case "bin":
      return keptWhenInUse(async () =>
        deleteBin(await loadBinRow(workspaceId, recordId), userId, false),
      );
    case "product":
    case "item": {
      const item = await loadItem(recordId);
      if (!item || item.workspaceId !== workspaceId) return "removed";
      return keptWhenInUse(() => deleteItem(item, userId));
    }
    case "work_center": {
      const row = await loadWorkCenter(recordId);
      if (!row || row.workspaceId !== workspaceId) return "removed";
      // In use, it answers deleted: false and stays.
      return keptWhenInUse(async () => {
        const result = await deleteWorkCenter(row, userId);
        if (!result.deleted) {
          throw new HTTPException(409, { message: "Work center in use" });
        }
      });
    }
    case "site": {
      const site = await loadSite(recordId);
      if (!site || site.workspaceId !== workspaceId) return "removed";
      if (await siteInUse(workspaceId, site.id)) return "kept";
      return keptWhenInUse(() => deleteSite(site, userId));
    }
    default:
      return "removed";
  }
}

/**
 * Removes what the load made, the users of a record before the record, and
 * forgets the load. A record people's own work uses now is kept and
 * counted; its tracking row goes too, so it is the workspace's own from
 * then on.
 */
export async function removeSamplePlant(input: {
  workspaceId: string;
  userId: string;
}) {
  const { workspaceId, userId } = input;
  const rows = await trackedRows(workspaceId);
  if (rows.length === 0) throw new HTTPException(404, { message: NO_PLANT });
  const rank = (type: string) => {
    const at = REMOVE_ORDER.indexOf(type);
    return at === -1 ? REMOVE_ORDER.length : at;
  };
  // trackedRows is newest first; a stable sort keeps that within a type.
  const records = rows
    .filter((row) => row.recordType !== LOAD_MARKER)
    .sort((a, b) => rank(a.recordType) - rank(b.recordType));
  let removed = 0;
  let kept = 0;
  for (const row of records) {
    const outcome = await removeRecord(
      row.recordType,
      row.recordId,
      workspaceId,
      userId,
    );
    if (outcome === "kept") kept += 1;
    else removed += 1;
    await db
      .delete(moduleSampleRecordTable)
      .where(eq(moduleSampleRecordTable.id, row.id));
  }
  await db
    .delete(moduleSampleRecordTable)
    .where(
      and(
        ofPlant(workspaceId),
        eq(moduleSampleRecordTable.recordType, LOAD_MARKER),
      ),
    );
  await publishEvent("module.sample_data_removed", {
    workspaceId,
    appKey: PLANT_KEY,
    userId,
    removed,
    kept,
  });
  return { removed, kept, state: await samplePlantState(workspaceId) };
}
