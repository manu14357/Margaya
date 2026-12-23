import db from "../../../apps/api/src/database";
import {
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  productionSettingsTable,
  siteTable,
  unitTable,
  workspaceAppTable,
} from "../../../apps/api/src/database/schema";
import {
  type PostingContext,
  withSafePosting,
} from "../../../apps/api/src/utils/posting";
import { createProjectFixture, createWorkspaceMember } from "./fixtures";

/** Runs `run` as one posting, the way the routes do. */
export async function posting<Result>(
  workspaceId: string,
  userId: string,
  run: (context: PostingContext) => Promise<Result>,
): Promise<Result> {
  const { result } = await withSafePosting(
    {
      workspaceId,
      userId,
      scope: "test",
      recordType: "work_order",
      recordId: "test",
      lock: async () => true,
    },
    (_, context) => run(context),
  );
  return result;
}

/**
 * A workspace with Items and Production on (and `apps`), a site, a project
 * for new orders and a made item "BRACKET" with three operations (Cut, then
 * Weld and Paint at the same time) and one bought material, 2 of "STEEL" each
 * with 10% loss, taken at Cut.
 */
export async function productionScene(
  options: { apps?: string[]; role?: string } = {},
) {
  const { user, workspace } = await createWorkspaceMember({
    role: options.role ?? "owner",
  });
  const workspaceId = workspace.id;
  await db.insert(workspaceAppTable).values(
    ["items", "production", ...(options.apps ?? [])].map((appKey) => ({
      workspaceId,
      appKey: appKey as "items",
      enabled: true,
      enabledBy: user.id,
    })),
  );
  const { project, columns } = await createProjectFixture({ workspaceId });
  const [site] = await db
    .insert(siteTable)
    .values({ workspaceId, code: "MAIN", name: "Main" })
    .returning();
  const siteId = site?.id ?? "";
  await db.insert(productionSettingsTable).values({
    workspaceId,
    defaultProjectId: project.id,
    defaultSiteId: siteId,
  });
  const [unit] = await db
    .insert(unitTable)
    .values({ workspaceId, code: "EA", name: "Each", dimension: "count" })
    .returning();
  const unitId = unit?.id ?? "";
  const item = async (
    number: string,
    values: Partial<typeof itemTable.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(itemTable)
      .values({
        workspaceId,
        number,
        kind: "part",
        name: number,
        unitId,
        tracking: "quantity",
        ...values,
      })
      .returning();
    return row?.id ?? "";
  };
  const itemId = await item("BRACKET", { supply: "make" });
  const materialId = await item("STEEL", { kind: "material" });
  const [method] = await db
    .insert(itemMethodTable)
    .values({
      workspaceId,
      itemId,
      version: 1,
      status: "active",
      activatedAt: new Date(),
    })
    .returning();
  const methodId = method?.id ?? "";
  const routing = await db
    .insert(itemMethodOperationTable)
    .values([
      { workspaceId, methodId, position: 0, name: "Cut", setupMinutes: "5" },
      { workspaceId, methodId, position: 1, name: "Weld", runMinutes: "2" },
      { workspaceId, methodId, position: 2, name: "Paint", parallel: true },
    ])
    .returning();
  await db.insert(itemMethodLineTable).values({
    workspaceId,
    methodId,
    parentItemId: itemId,
    componentItemId: materialId,
    quantity: "2",
    unitId,
    scrapPercent: "10",
    lineType: "bought",
    operationId: routing[0]?.id,
  });
  return {
    user,
    workspaceId,
    project,
    columns,
    siteId,
    unitId,
    item,
    itemId,
    materialId,
    methodId,
    routing,
  };
}
