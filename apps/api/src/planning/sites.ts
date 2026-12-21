import { and, asc, eq, isNull } from "drizzle-orm";
import { siteTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { loadProductionSettings } from "../work-order/settings";

/** Where something without a site is planned: Production's default, else the only or first site. */
export async function defaultPlanningSite(
  executor: Executor,
  workspaceId: string,
): Promise<string | null> {
  const settings = await loadProductionSettings(executor, workspaceId);
  if (settings.defaultSiteId) return settings.defaultSiteId;
  const [site] = await executor
    .select({ id: siteTable.id })
    .from(siteTable)
    .where(
      and(eq(siteTable.workspaceId, workspaceId), isNull(siteTable.archivedAt)),
    )
    .orderBy(asc(siteTable.code), asc(siteTable.id))
    .limit(1);
  return site?.id ?? null;
}
