import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import TaskOpportunity from "./task-opportunity";

// What the Sales app adds to shared screens, registered once from
// src/feature-registrations.ts. The slot renders nothing while the app is
// off or the task is in another project.

registerTaskPropertySlot("sidebar", {
  id: "opportunity",
  // The first thing to know about a deal, before the planning slots.
  order: 4,
  Component: TaskOpportunity,
});
