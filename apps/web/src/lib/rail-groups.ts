import { APP_GROUP_OF, APP_GROUPS, type AppGroup } from "@margaya/apps";
import {
  isModuleDestination,
  type ShellDestination,
} from "@/components/common/shell-destinations";

// The rail's groups: the work tools first, then the plant apps under short
// headings (Make, Stock, Buy, Sell, Quality, Maintenance, People), in that
// order. Within a group the person's own order holds. Headings show only
// when more than one plant group is on; a workspace with only Quality on
// sees no heading at all.

/** Static i18n keys, written out so the i18n report sees them. */
export const APP_GROUP_LABEL_KEYS: Record<AppGroup, string> = {
  work: "appRail:groups.work",
  make: "appRail:groups.make",
  stock: "appRail:groups.stock",
  buy: "appRail:groups.buy",
  sell: "appRail:groups.sell",
  quality: "appRail:groups.quality",
  maintenance: "appRail:groups.maintenance",
  people: "appRail:groups.people",
};

/**
 * Groups whose heading would only repeat their one app's name: the rail
 * marks them with a divider, without a label.
 */
export const DIVIDER_ONLY_GROUPS: ReadonlySet<AppGroup> = new Set([
  "quality",
  "maintenance",
  "people",
]);

/** The group a destination sits in; the work tools (and Costing) are "work". */
export function railGroupOf(destination: ShellDestination): AppGroup {
  return isModuleDestination(destination) ? APP_GROUP_OF[destination] : "work";
}

export type RailSection = {
  group: AppGroup;
  items: ShellDestination[];
};

/**
 * The destinations in sections: work first, then each plant group that has
 * an item, in the fixed group order, each in the given (personal) order.
 * `showHeadings` is true when two or more plant groups are present.
 */
export function groupRailDestinations(
  destinations: readonly ShellDestination[],
): {
  sections: RailSection[];
  showHeadings: boolean;
} {
  const byGroup = new Map<AppGroup, ShellDestination[]>();
  for (const destination of destinations) {
    const group = railGroupOf(destination);
    const list = byGroup.get(group) ?? [];
    list.push(destination);
    byGroup.set(group, list);
  }
  const sections = APP_GROUPS.flatMap((group) => {
    const items = byGroup.get(group);
    return items && items.length > 0 ? [{ group, items }] : [];
  });
  const plantGroups = sections.filter((section) => section.group !== "work");
  return { sections, showHeadings: plantGroups.length > 1 };
}

/** The destinations in rail order (work first, then the plant groups). */
export function orderRailDestinations(
  destinations: readonly ShellDestination[],
): ShellDestination[] {
  return groupRailDestinations(destinations).sections.flatMap(
    (section) => section.items,
  );
}
