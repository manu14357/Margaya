import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import TaskMaintenanceOrder from "./task-maintenance-order";

// What the Maintenance app adds to shared screens, registered once from
// src/feature-registrations.ts. The slot renders nothing while the app is
// off or the task is no maintenance order.

registerTaskPropertySlot("sidebar", {
  id: "maintenanceOrder",
  // Beside the Quality NCR (58), before the linked app records (60).
  order: 57,
  Component: TaskMaintenanceOrder,
});
