import { and, desc, eq, lt, max } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  userTable,
  workspaceAutomationRuleTable,
  workspaceAutomationRuleVersionTable,
} from "../database/schema";
import { type WorkspaceFlow, workspaceFlowSchema } from "./flow";
import {
  type WorkspaceAction,
  type WorkspaceTrigger,
  workspaceActionSchema,
  workspaceTriggerSchema,
} from "./vocabulary";

// Earlier saves of a workspace rule. Every save that changes its name,
// trigger, actions or canvas keeps the result as a numbered version (turning
// it on or off does not); the newest MAX_RULE_VERSIONS stay. Restoring a
// version is an ordinary checked save (controllers.ts), so it is checked
// against today's projects, people and rights and becomes a version itself.
// Versions hold ids and rule texts only, like the rule: never a URL or secret.

export const MAX_RULE_VERSIONS = 20;

type RuleRow = typeof workspaceAutomationRuleTable.$inferSelect;
type Executor = Pick<typeof db, "select" | "insert" | "delete">;

/** What a version stores, compared to see whether a save changed it. */
function snapshot(row: Pick<RuleRow, "name" | "trigger" | "actions" | "flow">) {
  return JSON.stringify([row.name, row.trigger, row.actions, row.flow ?? null]);
}

export function changesDefinition(
  before: Pick<RuleRow, "name" | "trigger" | "actions" | "flow">,
  after: Pick<RuleRow, "name" | "trigger" | "actions" | "flow">,
) {
  return snapshot(before) !== snapshot(after);
}

/** Keeps the rule as it is now as its next version. */
export async function recordRuleVersion(
  row: RuleRow,
  savedBy: string | null,
  executor: Executor = db,
) {
  const [last] = await executor
    .select({ value: max(workspaceAutomationRuleVersionTable.version) })
    .from(workspaceAutomationRuleVersionTable)
    .where(eq(workspaceAutomationRuleVersionTable.ruleId, row.id));
  const version = (last?.value ?? 0) + 1;
  await executor.insert(workspaceAutomationRuleVersionTable).values({
    ruleId: row.id,
    workspaceId: row.workspaceId,
    version,
    name: row.name,
    trigger: row.trigger,
    actions: row.actions,
    flow: row.flow ?? null,
    savedBy,
  });
  if (version > MAX_RULE_VERSIONS) {
    await executor
      .delete(workspaceAutomationRuleVersionTable)
      .where(
        and(
          eq(workspaceAutomationRuleVersionTable.ruleId, row.id),
          lt(
            workspaceAutomationRuleVersionTable.version,
            version - MAX_RULE_VERSIONS + 1,
          ),
        ),
      );
  }
}

type StoredVersion = typeof workspaceAutomationRuleVersionTable.$inferSelect;

/** The version's rule, or null when it no longer fits the vocabulary. */
export function versionDefinition(row: StoredVersion): {
  name: string;
  trigger: WorkspaceTrigger;
  actions: WorkspaceAction[];
  flow: WorkspaceFlow | null;
} | null {
  const trigger = workspaceTriggerSchema.safeParse(row.trigger);
  const actions = workspaceActionSchema.array().safeParse(row.actions);
  if (!trigger.success || !actions.success) return null;
  let flow: WorkspaceFlow | null = null;
  if (row.flow) {
    const parsed = workspaceFlowSchema.safeParse(row.flow);
    if (!parsed.success) return null;
    flow = parsed.data;
  }
  return { name: row.name, trigger: trigger.data, actions: actions.data, flow };
}

/** A rule's versions, newest first; the first is the rule as it is now. */
export async function listRuleVersions(workspaceId: string, ruleId: string) {
  const [rule] = await db
    .select({ id: workspaceAutomationRuleTable.id })
    .from(workspaceAutomationRuleTable)
    .where(
      and(
        eq(workspaceAutomationRuleTable.id, ruleId),
        eq(workspaceAutomationRuleTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!rule) {
    throw new HTTPException(404, { message: "Automation rule not found" });
  }
  const rows = await db
    .select({
      version: workspaceAutomationRuleVersionTable,
      savedByName: userTable.name,
    })
    .from(workspaceAutomationRuleVersionTable)
    .leftJoin(
      userTable,
      eq(userTable.id, workspaceAutomationRuleVersionTable.savedBy),
    )
    .where(eq(workspaceAutomationRuleVersionTable.ruleId, ruleId))
    .orderBy(desc(workspaceAutomationRuleVersionTable.version))
    .limit(MAX_RULE_VERSIONS);
  return {
    versions: rows.map(({ version, savedByName }, index) => {
      const definition = versionDefinition(version);
      return {
        id: version.id,
        version: version.version,
        current: index === 0,
        name: version.name,
        trigger: definition?.trigger ?? null,
        actions: definition?.actions ?? [],
        flow: definition?.flow ?? null,
        // An older vocabulary: shown, but it can't be restored.
        restorable: definition !== null,
        savedBy: version.savedBy
          ? { id: version.savedBy, name: savedByName ?? null }
          : null,
        createdAt: version.createdAt,
      };
    }),
  };
}

/** One version of a rule of the workspace, or a 404. */
export async function loadRuleVersion(
  workspaceId: string,
  ruleId: string,
  versionId: string,
): Promise<StoredVersion> {
  const [row] = await db
    .select()
    .from(workspaceAutomationRuleVersionTable)
    .where(
      and(
        eq(workspaceAutomationRuleVersionTable.id, versionId),
        eq(workspaceAutomationRuleVersionTable.ruleId, ruleId),
        eq(workspaceAutomationRuleVersionTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Version not found" });
  return row;
}
