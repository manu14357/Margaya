import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import { TaskJobProperty } from "./task-job-property";

// What the Service app adds to shared screens, registered once from
// src/feature-registrations.ts. It hides itself while the app is off.

registerTaskPropertySlot("sidebar", {
  id: "serviceJob",
  // Right after the task's work order (7).
  order: 8,
  Component: TaskJobProperty,
});
