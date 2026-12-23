import { multiplyDecimal } from "@margaya/apps";
import { and, asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCustomer, pricesFor } from "../customer/service";
import db from "../database";
import {
  type ConfiguredMaterial,
  type ConfiguredRecordType,
  itemConfigurationTable,
  itemMethodLineTable,
  itemMethodOperationTable,
  itemTable,
  unitTable,
  workOrderDependencyTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { ItemRow } from "../item/items";
import { loadItem } from "../item/items";
import { quantityPer } from "../item-method/explode";
import { loadQuote, loadQuoteLines } from "../sales-quote/core";
import { updateQuoteLine } from "../sales-quote/edit";
import { QUOTE_LINE_NOT_FOUND } from "../sales-quote/types";
import type { PostingContext } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { onOrder, orderHistory } from "../work-order/action";
import { copyMethodOnto } from "../work-order/method-copy";
import {
  combineScrap,
  materialFor,
  plannedPieces,
} from "../work-order/quantities";
import { announce, type WorkOrderRow } from "../work-order/service";
import { routingDependencies } from "../work-order/status";
import { answersHash, type EngineResult, runConfiguration } from "./engine";
import {
  engineParameters,
  engineRules,
  familyDefinition,
  loadFamily,
  methodForEngine,
  NOT_CONFIGURABLE,
} from "./family";
import { CONFIGURATOR_EVENTS } from "./types";
import {
  type ConfigurationRow,
  configurationOf,
  configuredPrice,
  linkConfiguration,
  unlinkConfiguration,
} from "./uses";

export {
  type ConfigurationRow,
  configurationOf,
  configurationsOf,
} from "./uses";

// Answers become a configuration: the engine's result frozen with the
// method version it came from. The same answers for the same rules and
// method reuse the saved one. A work order takes its operations and
// materials from it, a quote line its price.

type Executor = Pick<typeof db, "select">;

const MAX_KIT_DEPTH = 20;

/** Runs the engine for an item without saving anything. */
export async function evaluateConfiguration(
  executor: Executor,
  item: ItemRow,
  answers: Record<string, unknown>,
) {
  const family = await loadFamily(executor, item.id);
  if (!family) throw new HTTPException(409, { message: NOT_CONFIGURABLE });
  const [definition, method] = await Promise.all([
    familyDefinition(executor, item.id),
    methodForEngine(executor, item.id),
  ]);
  const result = runConfiguration({
    parameters: engineParameters(definition.parameters),
    rules: engineRules(definition.rules),
    lines: method?.lines ?? [],
    operations: method?.operations ?? [],
    answers,
  });
  return { family, method: method?.method ?? null, result };
}

function refuse(result: EngineResult): never {
  throw new HTTPException(422, {
    message: result.problems.map((p) => p.message).join(" "),
    res: new Response(
      JSON.stringify({
        message: result.problems[0]?.message ?? "These answers don't work",
        code: "CONFIGURATION_PROBLEMS",
        problems: result.problems,
      }),
      { status: 422, headers: { "content-type": "application/json" } },
    ),
  });
}

/**
 * The parts list a work order gets, kits replaced by their parts, and the
 * method versions of those kits.
 */
async function configuredMaterials(
  executor: Executor,
  result: EngineResult,
): Promise<{ materials: ConfiguredMaterial[]; kitMethodIds: string[] }> {
  const kitMethodIds = new Set<string>();
  const lineIds = result.bom.map((line) => line.lineId);
  if (lineIds.length === 0) return { materials: [], kitMethodIds: [] };
  const rows = await executor
    .select({
      id: itemMethodLineTable.id,
      itemId: itemMethodLineTable.componentItemId,
      conversionFactor: itemMethodLineTable.conversionFactor,
      scrapPercent: itemMethodLineTable.scrapPercent,
      consume: itemMethodLineTable.consume,
      lineType: itemMethodLineTable.lineType,
      componentMethodId: itemMethodLineTable.componentMethodId,
      operationId: itemMethodLineTable.operationId,
      note: itemMethodLineTable.note,
    })
    .from(itemMethodLineTable)
    .where(inArray(itemMethodLineTable.id, lineIds));
  const byId = new Map(rows.map((row) => [row.id, row]));
  type Pending = ConfiguredMaterial & { kitMethodId: string | null };
  let lines: Pending[] = result.bom.flatMap((line) => {
    const row = byId.get(line.lineId);
    if (!row) return [];
    return [
      {
        itemId: row.itemId,
        quantityPer: quantityPer({
          quantity: line.quantity,
          conversionFactor: row.conversionFactor,
        }),
        scrapPercent: row.scrapPercent,
        consume: row.consume,
        methodOperationId: row.operationId,
        note: row.note,
        kitMethodId: row.lineType === "kit" ? row.componentMethodId : null,
      },
    ];
  });
  for (let depth = 0; depth < MAX_KIT_DEPTH; depth += 1) {
    const kits = [...new Set(lines.flatMap((line) => line.kitMethodId ?? []))];
    if (kits.length === 0) {
      return {
        materials: lines.map(({ kitMethodId: _, ...line }) => line),
        kitMethodIds: [...kitMethodIds],
      };
    }
    for (const id of kits) kitMethodIds.add(id);
    const parts = await executor
      .select({
        methodId: itemMethodLineTable.methodId,
        itemId: itemMethodLineTable.componentItemId,
        quantity: itemMethodLineTable.quantity,
        conversionFactor: itemMethodLineTable.conversionFactor,
        scrapPercent: itemMethodLineTable.scrapPercent,
        consume: itemMethodLineTable.consume,
        lineType: itemMethodLineTable.lineType,
        componentMethodId: itemMethodLineTable.componentMethodId,
        note: itemMethodLineTable.note,
      })
      .from(itemMethodLineTable)
      .where(inArray(itemMethodLineTable.methodId, kits))
      .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));
    const next: Pending[] = [];
    for (const line of lines) {
      const inside = line.kitMethodId
        ? parts.filter((part) => part.methodId === line.kitMethodId)
        : [];
      if (!line.kitMethodId || inside.length === 0) {
        next.push({ ...line, kitMethodId: null });
        continue;
      }
      for (const part of inside) {
        next.push({
          itemId: part.itemId,
          quantityPer: multiplyDecimal(line.quantityPer, quantityPer(part)),
          scrapPercent: combineScrap(line.scrapPercent, part.scrapPercent),
          consume: line.consume === "backflush" ? "backflush" : part.consume,
          methodOperationId: line.methodOperationId,
          note: part.note ?? line.note,
          kitMethodId: part.lineType === "kit" ? part.componentMethodId : null,
        });
      }
    }
    lines = next;
  }
  throw new HTTPException(422, {
    message: "The kits in this parts list go too deep to copy",
  });
}

/**
 * Saves the configuration for these answers, or finds the one saved
 * before. 422 with the problems when the answers don't work.
 */
export async function saveConfiguration(
  item: ItemRow,
  answers: Record<string, unknown>,
  userId: string,
): Promise<ConfigurationRow> {
  const { family, method, result } = await evaluateConfiguration(
    db,
    item,
    answers,
  );
  if (result.problems.length > 0) refuse(result);
  if (!method) {
    throw new HTTPException(422, {
      message:
        "This item has no active make method. Activate one, so answers can pick its lines and steps.",
    });
  }
  const { materials, kitMethodIds } = await configuredMaterials(db, result);
  const hash = answersHash({
    answers: result.answers,
    familyRevision: family.revision,
    methodId: method.id,
    kitMethodIds,
  });
  const found = await findConfiguration(item.id, hash);
  if (found) return found;
  await db
    .insert(itemConfigurationTable)
    .values({
      workspaceId: item.workspaceId,
      itemId: item.id,
      methodId: method.id,
      methodVersion: method.version,
      familyRevision: family.revision,
      answersHash: hash,
      answers: result.answers,
      summary: result.summary || item.name,
      bom: result.bom.map(({ ruleId: _, lineId: __, ...line }) => line),
      routing: result.routing.map(({ ruleId: _, ...op }) => op),
      materials,
      priceAdjustment: result.priceAdjustment,
      currency: family.currency,
      priceLines: result.priceLines,
      createdBy: userId,
    })
    .onConflictDoNothing();
  const saved = await findConfiguration(item.id, hash);
  if (!saved) throw new Error("The configuration was not saved");
  return saved;
}

async function findConfiguration(itemId: string, hash: string) {
  const [row] = await db
    .select()
    .from(itemConfigurationTable)
    .where(
      and(
        eq(itemConfigurationTable.itemId, itemId),
        eq(itemConfigurationTable.answersHash, hash),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function loadConfiguration(
  workspaceId: string,
  configurationId: string,
) {
  const [row] = await db
    .select()
    .from(itemConfigurationTable)
    .where(
      and(
        eq(itemConfigurationTable.id, configurationId),
        eq(itemConfigurationTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row)
    throw new HTTPException(404, { message: "Configuration not found" });
  return row;
}

function applied(input: {
  workspaceId: string;
  itemId: string;
  configurationId: string | null;
  recordType: ConfiguredRecordType;
  recordId: string;
  userId: string;
}) {
  return publishEvent(CONFIGURATOR_EVENTS.configurationApplied, input);
}

// --- work orders ------------------------------------------------------------

/**
 * Writes a configuration onto a draft order: its routing copied from the
 * configuration's method version, without the steps the answers leave out
 * and with their minutes; its materials from the configuration.
 */
export async function writeConfigurationOnto(
  context: Pick<PostingContext, "tx">,
  order: Pick<
    WorkOrderRow,
    "id" | "workspaceId" | "quantity" | "scrapAllowance" | "number"
  >,
  configuration: ConfigurationRow,
  itemName: string,
) {
  const { tx } = context;
  await tx
    .delete(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.workOrderId, order.id));
  await tx
    .delete(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, order.id));
  await copyMethodOnto(tx, {
    workspaceId: order.workspaceId,
    workOrderId: order.id,
    quantity: order.quantity,
    scrapAllowance: order.scrapAllowance,
    itemName,
    methodId: configuration.methodId,
  });
  const operations = await tx
    .select({
      id: workOrderOperationTable.id,
      methodOperationId: workOrderOperationTable.methodOperationId,
    })
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, order.id))
    .orderBy(asc(workOrderOperationTable.position));
  const kept = new Map(
    configuration.routing.map((op) => [op.methodOperationId, op]),
  );
  const copied = operations.filter((op) => op.methodOperationId);
  const dropped = copied.filter(
    (op) => !kept.has(op.methodOperationId as string),
  );
  const remaining = operations.filter((op) => !dropped.includes(op));
  if (dropped.length > 0) {
    await tx.delete(workOrderOperationTable).where(
      inArray(
        workOrderOperationTable.id,
        dropped.map((op) => op.id),
      ),
    );
  }
  for (const op of remaining) {
    const minutes = op.methodOperationId
      ? kept.get(op.methodOperationId)
      : undefined;
    if (!minutes) continue;
    await tx
      .update(workOrderOperationTable)
      .set({
        setupMinutes: minutes.setupMinutes,
        runMinutes: minutes.runMinutes,
      })
      .where(eq(workOrderOperationTable.id, op.id));
  }
  if (remaining.length === 0) {
    const [only] = await tx
      .insert(workOrderOperationTable)
      .values({
        workspaceId: order.workspaceId,
        workOrderId: order.id,
        name: itemName.slice(0, 200),
        targetQuantity: plannedPieces(order),
      })
      .returning({ id: workOrderOperationTable.id });
    if (only) remaining.push({ id: only.id, methodOperationId: null });
  } else if (dropped.length > 0) {
    // The chain closes over the steps left out.
    await tx.delete(workOrderDependencyTable).where(
      inArray(
        workOrderDependencyTable.operationId,
        remaining.map((op) => op.id),
      ),
    );
    const sourceIds = remaining.flatMap((op) => op.methodOperationId ?? []);
    const parallel = new Set(
      sourceIds.length === 0
        ? []
        : (
            await tx
              .select({ id: itemMethodOperationTable.id })
              .from(itemMethodOperationTable)
              .where(
                and(
                  inArray(itemMethodOperationTable.id, sourceIds),
                  eq(itemMethodOperationTable.parallel, true),
                ),
              )
          ).map((row) => row.id),
    );
    const links = routingDependencies(
      remaining.map((op) => ({
        id: op.id,
        parallel: op.methodOperationId
          ? parallel.has(op.methodOperationId)
          : false,
      })),
    );
    if (links.length > 0) {
      await tx
        .insert(workOrderDependencyTable)
        .values(
          links.map((entry) => ({ ...entry, workspaceId: order.workspaceId })),
        );
    }
  }

  // Materials: replace what the method copy wrote with the configuration's.
  await tx
    .delete(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.workOrderId, order.id));
  if (configuration.materials.length > 0) {
    const itemIds = [...new Set(configuration.materials.map((m) => m.itemId))];
    const decimals = new Map(
      (
        await tx
          .select({ id: itemTable.id, decimals: unitTable.decimals })
          .from(itemTable)
          .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
          .where(inArray(itemTable.id, itemIds))
      ).map((row) => [row.id, row.decimals]),
    );
    const byMethodOperation = new Map(
      remaining.flatMap((op) =>
        op.methodOperationId ? [[op.methodOperationId, op.id] as const] : [],
      ),
    );
    const pieces = plannedPieces(order);
    await tx.insert(workOrderMaterialTable).values(
      configuration.materials.map((material, position) => ({
        workspaceId: order.workspaceId,
        workOrderId: order.id,
        position,
        operationId: material.methodOperationId
          ? (byMethodOperation.get(material.methodOperationId) ?? null)
          : null,
        itemId: material.itemId,
        quantityPer: material.quantityPer,
        scrapPercent: material.scrapPercent,
        requiredQuantity: materialFor(
          material,
          pieces,
          decimals.get(material.itemId) ?? 6,
        ),
        consume: material.consume,
        note: material.note,
      })),
    );
  }
  await tx
    .update(workOrderTable)
    .set({
      methodId: configuration.methodId,
      methodVersion: configuration.methodVersion,
      methodCopiedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(workOrderTable.id, order.id));
}

/**
 * "Copy method again" on a configured order puts its configuration back
 * instead of the plain method (called by work-order/edit.ts).
 */
export async function reapplyConfiguredOrder(
  context: Pick<PostingContext, "tx">,
  order: WorkOrderRow,
) {
  const configuration = await configurationOf(
    context.tx,
    "work_order",
    order.id,
  );
  if (!configuration) return;
  const item = await loadItem(order.itemId, context.tx);
  await writeConfigurationOnto(
    context,
    order,
    configuration,
    item?.name ?? order.number,
  );
}

function assertDraft(order: WorkOrderRow) {
  if (order.status !== "draft") {
    throw new HTTPException(409, {
      message:
        "Only a draft order can be configured: its steps and materials are fixed once it is released",
    });
  }
}

export async function configureWorkOrder(input: {
  workspaceId: string;
  orderId: string;
  userId: string;
  answers: Record<string, unknown>;
}) {
  const [order] = await db
    .select({ itemId: workOrderTable.itemId })
    .from(workOrderTable)
    .where(eq(workOrderTable.id, input.orderId))
    .limit(1);
  const item = order ? await loadItem(order.itemId) : null;
  if (!item) throw new HTTPException(404, { message: "Work order not found" });
  const configuration = await saveConfiguration(
    item,
    input.answers,
    input.userId,
  );
  await onOrder(input, "order_configure", async (locked, context) => {
    assertDraft(locked);
    await writeConfigurationOnto(context, locked, configuration, item.name);
    await linkConfiguration(context.tx, {
      workspaceId: locked.workspaceId,
      configurationId: configuration.id,
      recordType: "work_order",
      recordId: locked.id,
      userId: input.userId,
    });
    await orderHistory(context, locked, input.userId, "configured", {
      configuration: configuration.summary,
    });
    announce(context, locked, null, input.userId);
  });
  await applied({
    workspaceId: item.workspaceId,
    itemId: item.id,
    configurationId: configuration.id,
    recordType: "work_order",
    recordId: input.orderId,
    userId: input.userId,
  });
  return configuration;
}

/**
 * Gives a draft created in this same transaction the configuration its
 * source carries (a sales order line, or the order it copies), so it never
 * exists with every optional part and step.
 */
export async function configureNewOrder(
  context: PostingContext,
  input: {
    orderId: string;
    configuration: ConfigurationRow;
    userId: string;
  },
) {
  const { tx } = context;
  const { configuration, userId } = input;
  const [order] = await tx
    .select()
    .from(workOrderTable)
    .where(eq(workOrderTable.id, input.orderId))
    .limit(1);
  if (!order || order.itemId !== configuration.itemId) {
    throw new HTTPException(422, {
      message: "The chosen options belong to another item",
    });
  }
  const item = await loadItem(order.itemId, tx);
  await writeConfigurationOnto(
    context,
    order,
    configuration,
    item?.name ?? order.number,
  );
  await linkConfiguration(tx, {
    workspaceId: order.workspaceId,
    configurationId: configuration.id,
    recordType: "work_order",
    recordId: order.id,
    userId,
  });
  await orderHistory(context, order, userId, "configured", {
    configuration: configuration.summary,
  });
  context.afterCommit(() =>
    applied({
      workspaceId: order.workspaceId,
      itemId: order.itemId,
      configurationId: configuration.id,
      recordType: "work_order",
      recordId: order.id,
      userId,
    }),
  );
}

/** Takes the configuration off a draft: the item's active method again. */
export async function clearWorkOrderConfiguration(input: {
  workspaceId: string;
  orderId: string;
  userId: string;
}) {
  const { copyMethodAgain } = await import("../work-order/edit");
  let itemId = "";
  await onOrder(input, "order_unconfigure", async (locked, context) => {
    assertDraft(locked);
    itemId = locked.itemId;
    await unlinkConfiguration(context.tx, "work_order", locked.id);
  });
  await copyMethodAgain(input);
  await applied({
    workspaceId: input.workspaceId,
    itemId,
    configurationId: null,
    recordType: "work_order",
    recordId: input.orderId,
    userId: input.userId,
  });
}

// --- quote lines ------------------------------------------------------------

/**
 * Configures a quote line: saves the configuration, links it, and prices
 * each quantity at the list price plus the price rules. A quote in another
 * currency keeps its prices (never converted), and so does a caller who
 * can't see sales prices; `priced` says whether they changed.
 */
export async function configureQuoteLine(input: {
  workspaceId: string;
  quoteId: string;
  lineId: string;
  userId: string;
  answers: Record<string, unknown>;
  /** Only someone who sees sales prices sets them. */
  setPrice: boolean;
  acknowledgedWarnings?: readonly string[];
}) {
  const quote = await loadQuote(db, input.workspaceId, input.quoteId);
  if (quote.status !== "draft") {
    throw new HTTPException(409, {
      message:
        "Only a draft quote can be configured. Make a new revision to change a sent quote.",
    });
  }
  const line = (await loadQuoteLines(db, quote.id)).find(
    (entry) => entry.id === input.lineId,
  );
  if (!line?.itemId) {
    throw new HTTPException(404, { message: QUOTE_LINE_NOT_FOUND });
  }
  const item = await loadItem(line.itemId);
  if (!item) throw new HTTPException(404, { message: QUOTE_LINE_NOT_FOUND });
  const configuration = await saveConfiguration(
    item,
    input.answers,
    input.userId,
  );
  let priced = false;
  if (input.setPrice && configuration.currency === quote.currency) {
    const customer = await loadCustomer(
      db,
      quote.workspaceId,
      quote.customerId,
    );
    const listed = await pricesFor(db, {
      workspaceId: quote.workspaceId,
      customer,
      currency: quote.currency,
      onDate: await workspaceToday(quote.workspaceId),
      lines: line.breaks.map((entry) => ({
        key: entry.id,
        itemId: item.id,
        quantity: entry.quantity,
      })),
    });
    priced = line.breaks.some((entry) => listed.get(entry.id));
    if (priced) {
      await updateQuoteLine({
        workspaceId: quote.workspaceId,
        userId: input.userId,
        quoteId: quote.id,
        lineId: line.id,
        acknowledgedWarnings: input.acknowledgedWarnings,
        patch: {
          breaks: line.breaks.map((entry) => {
            const base = listed.get(entry.id);
            const kept = { id: entry.id, quantity: entry.quantity };
            // Without a list price, the quantity keeps the price it had, or
            // none: never zero plus the rules.
            if (!base) return kept;
            return {
              ...kept,
              unitPrice: configuredPrice(
                configuration,
                quote.currency,
                base.unitPrice,
              ),
            };
          }),
        },
      });
    }
  }
  await linkConfiguration(db, {
    workspaceId: quote.workspaceId,
    configurationId: configuration.id,
    recordType: "sales_quote_line",
    recordId: line.id,
    userId: input.userId,
  });
  await applied({
    workspaceId: quote.workspaceId,
    itemId: item.id,
    configurationId: configuration.id,
    recordType: "sales_quote_line",
    recordId: line.id,
    userId: input.userId,
  });
  return { configuration, priced };
}
