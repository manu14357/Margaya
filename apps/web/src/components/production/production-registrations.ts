import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import { TaskOrderProperty } from "./task-order-property";

// What the Production app adds to shared screens, registered once from
// src/feature-registrations.ts. It hides itself while the app is off.

registerTaskPropertySlot("sidebar", {
  id: "workOrder",
  // Right after the task's items (6).
  order: 7,
  Component: TaskOrderProperty,
});
