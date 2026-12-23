import { and, eq } from "drizzle-orm";
import db from "../database";
import { drawingTable, inspectionPlanTable } from "../database/schema";
import {
  type CharacteristicInput,
  type CharacteristicRow,
  characteristicsOf,
  createPlan,
  deletePlan,
  findPlan,
  MAX_CHARACTERISTICS,
  PLAN_NOT_FOUND,
  type PlanInput,
  type PlanRow,
  revisePlan,
  updatePlan,
} from "../inspection-plan/service";
import { openSecret, sealSecret } from "../utils/secret-box";
import {
  announceDrawing,
  bad,
  balloonsOf,
  conflict,
  drawingHistory,
  notFound,
} from "./service";
import type { BalloonRow, DrawingRow } from "./types";

// The kept balloons of a drawing as characteristics of a draft inspection
// plan, through the plan's own service. A balloon and its characteristic
// share their key, so doing it again updates what is there instead of adding
// it twice, and results of the last revision line up.

export type PlanTarget =
  | { planId: string }
  | { newPlan: Omit<PlanInput, "characteristics"> };

export type PlanChange = {
  action: "add" | "update" | "same" | "drop";
  number: number | null;
  name: string;
  kind: CharacteristicRow["kind"];
  nominal: number | null;
  lowerLimit: number | null;
  upperLimit: number | null;
  unit: string | null;
};

/** A plan row as the service takes it; its key and its balloon included. */
const asInput = (row: CharacteristicRow): CharacteristicInput => ({
  key: row.key,
  name: row.name,
  kind: row.kind,
  nominal: row.nominal,
  lowerLimit: row.lowerLimit,
  upperLimit: row.upperLimit,
  unit: row.unit,
  choices: row.choices,
  acceptedChoices: row.acceptedChoices,
  method: row.method,
  gaugeKind: row.gaugeKind,
  gaugeId: row.gaugeId,
  frequency: row.frequency,
  frequencyN: row.frequencyN,
  critical: row.critical,
  reactionPlan: row.reactionPlan,
  balloon:
    row.balloonNumber !== null && row.drawingId
      ? { number: row.balloonNumber, drawingId: row.drawingId }
      : null,
});

const nameOf = (balloon: BalloonRow) =>
  (balloon.name || balloon.text || `${balloon.number}`).slice(0, 200);

/** What the balloon says goes over; how it is checked stays the plan's. */
function merged(
  balloon: BalloonRow,
  before: CharacteristicInput | undefined,
): CharacteristicInput {
  // A name a person wrote in the plan stays; one copied from the callout
  // follows it.
  const copied = [balloon.text, balloon.previous?.text, ""];
  const name =
    !before || balloon.name || copied.includes(before.name)
      ? nameOf(balloon)
      : before.name;
  // The plan may ask for a choice where the drawing only says "check it".
  const kind =
    before && before.kind === "choice" && balloon.kind === "pass_fail"
      ? before.kind
      : balloon.kind;
  return {
    ...before,
    key: balloon.key,
    name,
    kind,
    nominal: balloon.nominal,
    lowerLimit: balloon.lowerLimit,
    upperLimit: balloon.upperLimit,
    unit: balloon.unit,
    method: before?.method ?? balloon.note?.slice(0, 500) ?? null,
    balloon: { number: balloon.number, drawingId: balloon.drawingId },
  };
}

const facts = (entry: CharacteristicInput) =>
  JSON.stringify([
    entry.name,
    entry.kind,
    entry.nominal ?? null,
    entry.lowerLimit ?? null,
    entry.upperLimit ?? null,
    entry.unit ?? null,
    entry.method ?? null,
    entry.balloon ?? null,
  ]);

const change = (
  action: PlanChange["action"],
  entry: CharacteristicInput,
): PlanChange => ({
  action,
  number: entry.balloon?.number ?? null,
  name: entry.name,
  kind: entry.kind,
  nominal: entry.nominal ?? null,
  lowerLimit: entry.lowerLimit ?? null,
  upperLimit: entry.upperLimit ?? null,
  unit: entry.unit ?? null,
});

/** Pure: the plan's next list, and what is different in it. */
export function planWith(
  balloons: readonly BalloonRow[],
  before: readonly CharacteristicInput[],
  familyIds: ReadonlySet<string>,
): { next: CharacteristicInput[]; changes: PlanChange[] } {
  const kept = new Map(
    balloons.filter((row) => row.state === "kept").map((row) => [row.key, row]),
  );
  const changes: PlanChange[] = [];
  const next: CharacteristicInput[] = [];
  for (const entry of before) {
    const balloon = kept.get(entry.key ?? "");
    if (balloon) {
      const after = merged(balloon, entry);
      kept.delete(balloon.key);
      changes.push(
        change(facts(after) === facts(entry) ? "same" : "update", after),
      );
      next.push(after);
    } else if (entry.balloon && familyIds.has(entry.balloon.drawingId)) {
      changes.push(change("drop", entry));
    } else {
      next.push(entry);
    }
  }
  for (const balloon of kept.values()) {
    const entry = merged(balloon, undefined);
    changes.push(change("add", entry));
    next.push(entry);
  }
  return { next, changes };
}

/** The plan to change: the one named, or its family's draft. */
async function targetPlan(drawing: DrawingRow, planId: string) {
  const plan = await findPlan(planId);
  if (!plan || plan.workspaceId !== drawing.workspaceId) {
    throw notFound(PLAN_NOT_FOUND);
  }
  if (plan.status === "draft") return plan;
  const [draft] = await db
    .select()
    .from(inspectionPlanTable)
    .where(
      and(
        eq(inspectionPlanTable.familyId, plan.familyId),
        eq(inspectionPlanTable.status, "draft"),
      ),
    )
    .limit(1);
  if (draft) return draft;
  if (plan.status !== "active") {
    throw conflict("Choose a draft or the active revision of a plan");
  }
  return plan;
}

const UNDO_KEY = "drawing-plan-undo";
const UNDO_MS = 60 * 60 * 1000;

type Undo = {
  userId: string;
  drawingId: string;
  planId: string;
  /** The draft was made here: undoing deletes it. */
  made: boolean;
  before: CharacteristicInput[];
  /** The draft as it was left; a later change is not thrown away. */
  updatedAt: string;
  until: number;
};

/**
 * Adds the drawing's kept balloons to a draft plan, or with `dryRun` only
 * says what would change. An active plan gets a new draft revision: what
 * inspectors use now is never touched.
 */
export async function addToPlan(
  drawing: DrawingRow,
  userId: string,
  target: PlanTarget,
  dryRun: boolean,
) {
  const [balloons, family] = await Promise.all([
    balloonsOf(drawing.id),
    db
      .select({ id: drawingTable.id, revision: drawingTable.revision })
      .from(drawingTable)
      .where(eq(drawingTable.familyId, drawing.familyId)),
  ]);
  if (family.some((row) => row.revision > drawing.revision)) {
    throw conflict("A newer revision of this drawing exists. Use that.");
  }
  const open = balloons.filter((row) => row.state === "proposed").length;
  if (open > 0) {
    throw conflict(`Keep or dismiss the ${open} open balloons first`);
  }
  if (!balloons.some((row) => row.state === "kept")) {
    throw conflict("The drawing has no balloons to add");
  }
  const plan =
    "planId" in target ? await targetPlan(drawing, target.planId) : null;
  const before = plan ? (await characteristicsOf([plan.id])).map(asInput) : [];
  const { next, changes } = planWith(
    balloons,
    before,
    new Set(family.map((row) => row.id)),
  );
  if (next.length > MAX_CHARACTERISTICS) {
    throw bad(
      `A plan holds ${MAX_CHARACTERISTICS} characteristics at most; this makes ${next.length}`,
    );
  }
  /** What is written: a new plan, a new draft revision, or the draft. */
  const writes = !plan
    ? ("new_plan" as const)
    : plan.status === "draft"
      ? ("draft" as const)
      : ("new_revision" as const);
  if (dryRun) {
    return { writes, changes, plan: plan && planRef(plan), undoToken: null };
  }

  let saved: PlanRow;
  if (!plan) {
    if (!("newPlan" in target)) throw bad("newPlan: name the plan");
    saved = await createPlan(drawing.workspaceId, userId, {
      ...target.newPlan,
      characteristics: next,
    });
  } else {
    const draft =
      plan.status === "draft" ? plan : await revisePlan(plan, userId);
    try {
      saved = await updatePlan(draft, userId, { characteristics: next });
    } catch (error) {
      // No empty-handed draft is left behind.
      if (draft.id !== plan.id) await deletePlan(draft, userId);
      throw error;
    }
  }
  await db.transaction((tx) =>
    drawingHistory(tx, drawing, userId, "added_to_plan", {
      plan: saved.number,
      revision: saved.revision,
      added: changes.filter((entry) => entry.action === "add").length,
      updated: changes.filter((entry) => entry.action === "update").length,
      dropped: changes.filter((entry) => entry.action === "drop").length,
    }),
  );
  announceDrawing(drawing, userId, "added_to_plan");
  const undo: Undo = {
    userId,
    drawingId: drawing.id,
    planId: saved.id,
    made: writes !== "draft",
    before,
    updatedAt: saved.updatedAt.toISOString(),
    until: Date.now() + UNDO_MS,
  };
  return {
    writes,
    changes,
    plan: planRef(saved),
    undoToken: sealSecret(UNDO_KEY, JSON.stringify(undo)),
  };
}

const planRef = (plan: PlanRow) => ({
  id: plan.id,
  number: plan.number,
  name: plan.name,
  revision: plan.revision,
  status: plan.status,
});

/** Puts the draft back as it was, or deletes the one that was made. */
export async function undoAddToPlan(
  drawing: DrawingRow,
  userId: string,
  token: string,
) {
  const gone = () => conflict("This can no longer be undone");
  let undo: Undo;
  try {
    undo = JSON.parse(openSecret(UNDO_KEY, token)) as Undo;
  } catch {
    throw gone();
  }
  if (
    undo.userId !== userId ||
    undo.drawingId !== drawing.id ||
    undo.until < Date.now()
  ) {
    throw gone();
  }
  const plan = await findPlan(undo.planId);
  if (
    !plan ||
    plan.workspaceId !== drawing.workspaceId ||
    plan.status !== "draft" ||
    plan.updatedAt.toISOString() !== undo.updatedAt
  ) {
    throw conflict("The plan changed since. Change it on its own page.");
  }
  if (undo.made) await deletePlan(plan, userId);
  else await updatePlan(plan, userId, { characteristics: undo.before });
  await db.transaction((tx) =>
    drawingHistory(tx, drawing, userId, "plan_undone", { plan: plan.number }),
  );
  announceDrawing(drawing, userId, "added_to_plan");
  return { undone: true as const };
}
