import { and, eq, inArray, or } from "drizzle-orm";
import { guardRuleTable } from "../database/schema";
import type { PostingProblem } from "../utils/posting";
import {
  type Executor,
  type StockBin,
  type StockItem,
  stockItemLabel,
} from "./catalog";

// The guard-rule engine: rules people write themselves, checked before a
// posting and answered through warn-and-acknowledge. Storage rules are the
// first kind: an item (or every item of a category) may only be put in bins
// that carry at least one of the rule's storage types. Every active rule
// that matches applies; a rule without storage types asks for nothing.

export type StoragePlacement = { item: StockItem; bin: StockBin | null };

export async function storageRuleProblems(
  executor: Executor,
  workspaceId: string,
  placements: readonly StoragePlacement[],
): Promise<PostingProblem[]> {
  if (placements.length === 0) return [];
  const itemIds = [...new Set(placements.map((place) => place.item.id))];
  const categoryIds = [
    ...new Set(placements.flatMap((place) => place.item.categoryId ?? [])),
  ];
  const rules = await executor
    .select()
    .from(guardRuleTable)
    .where(
      and(
        eq(guardRuleTable.workspaceId, workspaceId),
        eq(guardRuleTable.kind, "storage"),
        eq(guardRuleTable.active, true),
        or(
          inArray(guardRuleTable.itemId, itemIds),
          categoryIds.length > 0
            ? inArray(guardRuleTable.categoryId, categoryIds)
            : undefined,
        ),
      ),
    );
  const problems: PostingProblem[] = [];
  for (const { item, bin } of placements) {
    for (const rule of rules) {
      const applies =
        rule.itemId === item.id ||
        (rule.categoryId !== null && rule.categoryId === item.categoryId);
      if (!applies || rule.storageTypes.length === 0) continue;
      if (bin?.storageTypes.some((type) => rule.storageTypes.includes(type))) {
        continue;
      }
      const label = stockItemLabel(item);
      const needed = rule.storageTypes.join(", ");
      problems.push({
        code: "storage_rule",
        severity: rule.severity,
        message: bin
          ? `${label} needs a location of type ${needed}; ${bin.code} is not one (rule "${rule.name}").`
          : `${label} needs a location of type ${needed} (rule "${rule.name}").`,
        values: {
          rule: rule.name,
          item: label,
          bin: bin?.code ?? null,
          storageTypes: needed,
        },
        target: { type: "item", id: item.id },
      });
    }
  }
  return problems;
}
