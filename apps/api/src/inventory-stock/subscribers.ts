import { subscribeToEvent } from "../events";
import { isInventoryAppOn } from "../inventory/platform";
import {
  STOCK_CHANGED_EVENT,
  type StockChangedEvent,
} from "../inventory/types";
import { carryPlanning } from "./item-settings";
import { checkLevels } from "./kanban-refill";
import { checkMinimums } from "./reorder";

// Stock that moved may have fallen below a minimum or a kanban level. A
// newly released revision takes over the planning of the one it replaces.
// The nightly job (jobs.ts) repeats the checks for anything missed here.

const CHUNK = 500;

void subscribeToEvent<StockChangedEvent>(STOCK_CHANGED_EVENT, async (data) => {
  if (!data?.workspaceId || !(await isInventoryAppOn(data.workspaceId))) return;
  const { workspaceId, siteIds } = data;
  for (let start = 0; start < data.itemIds.length; start += CHUNK) {
    const itemIds = data.itemIds.slice(start, start + CHUNK);
    await checkMinimums({ workspaceId, itemIds, siteIds });
    await checkLevels({ workspaceId, itemIds });
  }
});

void subscribeToEvent<{ workspaceId?: string; itemId?: string }>(
  "item.status_changed",
  async (data) => {
    if (!data?.workspaceId || !data.itemId) return;
    if (!(await isInventoryAppOn(data.workspaceId))) return;
    await carryPlanning(data.workspaceId, data.itemId);
  },
);
