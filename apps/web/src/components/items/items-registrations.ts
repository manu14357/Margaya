import {
  BomTree,
  ItemCostRollupPanel,
  ItemMethodSummary,
  ItemMethodTab,
  WhereUsedList,
} from "@/components/item-method";
import { registerAppSettingsSection } from "@/lib/app-settings-registry";
import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import { registerItemPagePart } from "./item-changes-slot";
import { ItemSettingsSection } from "./item-settings-section";
import TaskItemsProperty from "./task-items-property";

// What the Items app adds to shared screens, registered once from
// src/feature-registrations.ts. The task property hides itself while the
// app is off or without item:read.

registerTaskPropertySlot("sidebar", {
  id: "items",
  // Right after the task's assets (5), before the planning slots.
  order: 6,
  Component: TaskItemsProperty,
});

registerAppSettingsSection("items", ItemSettingsSection);

// The item page's make-method parts: the Method tab and its summary, the "How it is made"
// and "Where it is used" lists, and the Cost tab.
registerItemPagePart("method", ItemMethodTab);
registerItemPagePart("methodSummary", ItemMethodSummary);
registerItemPagePart("bomTree", BomTree);
registerItemPagePart("whereUsed", WhereUsedList);
registerItemPagePart("cost", ItemCostRollupPanel);
