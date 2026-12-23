import {
  APP_KEYS,
  type AppKey,
  isManufacturingApp,
  workspaceKindOf,
} from "@margaya/apps";
import { and, count, eq, isNull, ne } from "drizzle-orm";
import db from "../database";
import {
  implementationStepCheckTable,
  pageTable,
  projectTable,
  siteTable,
  taskTable,
  userTable,
  workspaceCompanyProfileTable,
  workspaceTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { moduleHelpProvider } from "../module-help/registry";
import { moduleSetup } from "../module-help/service";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { type StepPlan, stepPlans } from "./plan";
import { type CoreStep, coreSections, type ManualStepKey } from "./steps";

// The implementation hub: one set-up checklist per workspace, shaped by its
// type. Steps tick themselves from cheap signals in the workspace's own data
// ("has a project", "has a site"); the few that no data can prove (roles
// reviewed, people trained, live) are ticked by hand and stored. Module
// sections reuse each module's setup checklist, only for modules that are
// on and that the reader may read. Every signal is an existence check: it
// says whether something exists, never what.

type HubStep = {
  key: string;
  done: boolean;
  manual: boolean;
  checkedAt: Date | null;
} & StepPlan;

export type ImplementationHub = {
  kind: "projects" | "manufacturing" | "both";
  sections: { key: string; appKey: string | null; steps: HubStep[] }[];
  done: number;
  total: number;
};

async function exists(query: Promise<{ value: number }[]>) {
  const [row] = await query;
  return (row?.value ?? 0) > 0;
}

const SIGNALS: Record<
  string,
  (workspaceId: string, apps: readonly string[]) => Promise<boolean>
> = {
  invitePeople: async (workspaceId) => {
    const [row] = await db
      .select({ value: count() })
      .from(workspaceUserTable)
      .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
      .where(
        and(
          eq(workspaceUserTable.workspaceId, workspaceId),
          eq(userTable.kind, "human"),
        ),
      );
    return (row?.value ?? 0) > 1;
  },
  companyProfile: (workspaceId) =>
    exists(
      db
        .select({ value: count() })
        .from(workspaceCompanyProfileTable)
        .where(
          and(
            eq(workspaceCompanyProfileTable.workspaceId, workspaceId),
            ne(workspaceCompanyProfileTable.legalName, ""),
          ),
        ),
    ),
  firstProject: (workspaceId) =>
    exists(
      db
        .select({ value: count() })
        .from(projectTable)
        .where(
          and(
            eq(projectTable.workspaceId, workspaceId),
            isNull(projectTable.deletedAt),
          ),
        ),
    ),
  firstTask: (workspaceId) =>
    exists(
      db
        .select({ value: count() })
        .from(taskTable)
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(
          and(
            eq(projectTable.workspaceId, workspaceId),
            isNull(projectTable.deletedAt),
            isNull(taskTable.deletedAt),
          ),
        ),
    ),
  firstPage: (workspaceId) =>
    exists(
      db
        .select({ value: count() })
        .from(pageTable)
        .where(
          and(
            eq(pageTable.workspaceId, workspaceId),
            isNull(pageTable.deletedAt),
          ),
        ),
    ),
  site: (workspaceId) =>
    exists(
      db
        .select({ value: count() })
        .from(siteTable)
        .where(eq(siteTable.workspaceId, workspaceId)),
    ),
  apps: async (_workspaceId, apps) =>
    apps.some((key) => isManufacturingApp(key as AppKey)),
};

async function stepState(
  workspaceId: string,
  step: CoreStep,
  apps: readonly string[],
  checks: Map<string, Date>,
): Promise<Omit<HubStep, keyof StepPlan>> {
  if (step.manual) {
    const checkedAt = checks.get(step.key) ?? null;
    return { key: step.key, done: Boolean(checkedAt), manual: true, checkedAt };
  }
  const signal = SIGNALS[step.key];
  return {
    key: step.key,
    done: signal ? await signal(workspaceId, apps) : false,
    manual: false,
    checkedAt: null,
  };
}

/**
 * The hub for one reader. `mayRead` says whether they may read a module
 * (its app's read permission); modules they may not read are left out.
 */
export async function implementationHub(
  workspaceId: string,
  mayRead: (appKey: AppKey) => Promise<boolean>,
): Promise<ImplementationHub> {
  const [workspace] = await db
    .select({ kind: workspaceTable.kind })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const kind = workspaceKindOf(workspace?.kind);
  const apps = await enabledWorkspaceApps(workspaceId);
  const checks = new Map(
    (
      await db
        .select({
          stepKey: implementationStepCheckTable.stepKey,
          checkedAt: implementationStepCheckTable.checkedAt,
        })
        .from(implementationStepCheckTable)
        .where(eq(implementationStepCheckTable.workspaceId, workspaceId))
    ).map((row) => [row.stepKey, row.checkedAt]),
  );

  const planOf = await stepPlans(workspaceId);
  const sections: ImplementationHub["sections"] = [];
  for (const section of coreSections(kind)) {
    if (section.key === "golive") {
      // Module sections come just before going live, in the app order.
      for (const appKey of APP_KEYS) {
        if (!apps.includes(appKey) || !moduleHelpProvider(appKey)) continue;
        if (!(await mayRead(appKey))) continue;
        const setup = await moduleSetup(workspaceId, appKey);
        if (setup.steps.length === 0) continue;
        sections.push({
          key: `app:${appKey}`,
          appKey,
          steps: setup.steps.map((step) => ({
            key: step.key,
            done: step.done,
            manual: false,
            checkedAt: null,
            ...planOf(`app:${appKey}`, step.key),
          })),
        });
      }
    }
    sections.push({
      key: section.key,
      appKey: null,
      steps: await Promise.all(
        section.steps.map(async (step) => ({
          ...(await stepState(workspaceId, step, apps, checks)),
          ...planOf(section.key, step.key),
        })),
      ),
    });
  }
  const steps = sections.flatMap((section) => section.steps);
  return {
    kind,
    sections,
    done: steps.filter((step) => step.done).length,
    total: steps.length,
  };
}

/** Ticks or unticks a manual step; repeating either changes nothing. */
export async function checkStep(input: {
  workspaceId: string;
  stepKey: ManualStepKey;
  userId: string;
  done: boolean;
}): Promise<boolean> {
  const { workspaceId, stepKey, userId, done } = input;
  const changed = done
    ? await db
        .insert(implementationStepCheckTable)
        .values({ workspaceId, stepKey, checkedBy: userId })
        .onConflictDoNothing()
        .returning({ id: implementationStepCheckTable.id })
    : await db
        .delete(implementationStepCheckTable)
        .where(
          and(
            eq(implementationStepCheckTable.workspaceId, workspaceId),
            eq(implementationStepCheckTable.stepKey, stepKey),
          ),
        )
        .returning({ id: implementationStepCheckTable.id });
  if (changed.length > 0) {
    await publishEvent("implementation.step_checked", {
      workspaceId,
      stepKey,
      done,
      userId,
    });
  }
  return changed.length > 0;
}
