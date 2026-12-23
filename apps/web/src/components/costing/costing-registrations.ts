import { registerAppSettingsSection } from "@/lib/app-settings-registry";
import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import { CostingSettingsSection } from "./costing-settings-section";
import TaskCostCard from "./task-cost-card";

// What the Costing app adds to shared screens, registered once from
// src/feature-registrations.ts. The task row hides itself while the app is
// off and, without cost:read, shows no amounts.

registerTaskPropertySlot("sidebar", {
  id: "costing",
  // Right after time spent (40).
  order: 45,
  Component: TaskCostCard,
});

registerAppSettingsSection("costing", CostingSettingsSection);
