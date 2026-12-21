import { and, asc, eq, inArray, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  gaugeTable,
  inspectionPlanTable,
  itemTable,
  registerItemTable,
} from "../database/schema";
import {
  characteristicsOf,
  characteristicView,
  planView,
  targetLabels,
} from "./service";

// The control plan of an item, read from its active inspection plans: what
// is checked at goods-in, at each operation and on the finished item, with
// the spec, method, gauge, sampling and reaction plan. No table of its own,
// so it can never disagree with the plans the lots use.

const STAGE_ORDER = { receipt: 0, operation: 1, final: 2 } as const;

export async function itemControlPlan(workspaceId: string, itemId: string) {
  const [item] = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      name: itemTable.name,
      revision: itemTable.revision,
    })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: "Item not found" });
  const plans = await db
    .select()
    .from(inspectionPlanTable)
    .where(
      and(
        eq(inspectionPlanTable.workspaceId, workspaceId),
        eq(inspectionPlanTable.status, "active"),
        or(eq(inspectionPlanTable.itemId, itemId)),
      ),
    )
    .orderBy(asc(inspectionPlanTable.number));
  const [labels, characteristics] = await Promise.all([
    targetLabels(workspaceId, plans),
    characteristicsOf(plans.map((plan) => plan.id)),
  ]);
  const gaugeIds = [
    ...new Set(characteristics.flatMap((row) => row.gaugeId ?? [])),
  ];
  const gauges = gaugeIds.length
    ? await db
        .select({
          id: registerItemTable.id,
          name: registerItemTable.name,
          number: gaugeTable.number,
        })
        .from(gaugeTable)
        .innerJoin(
          registerItemTable,
          eq(registerItemTable.id, gaugeTable.registerItemId),
        )
        .where(inArray(gaugeTable.registerItemId, gaugeIds))
    : [];
  const gaugeById = new Map(gauges.map((row) => [row.id, row]));
  const stages = plans
    .map((plan) => ({
      stage: plan.usage,
      plan: planView(plan, labels),
      characteristics: characteristics
        .filter((row) => row.planId === plan.id)
        .map((row) => characteristicView(row, gaugeById)),
    }))
    .sort(
      (a, b) =>
        STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage] ||
        (a.plan.operation?.position ?? 0) - (b.plan.operation?.position ?? 0),
    );
  return { item, stages };
}
