import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import TaskQualityIssue from "./task-quality-issue";

// What the Quality app adds to shared screens, registered once from
// src/feature-registrations.ts. The slot renders nothing while the app is
// off.

registerTaskPropertySlot("sidebar", {
  id: "qualityIssue",
  // Just before the linked app records (60).
  order: 58,
  Component: TaskQualityIssue,
});
