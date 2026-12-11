import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import TaskInstruction from "./task-instruction";

// What work instructions add to shared screens, registered once from
// src/feature-registrations.ts. The slot renders nothing while the
// Production app is off.

registerTaskPropertySlot("sidebar", {
  id: "workInstruction",
  // After the Quality NCR (58), before the linked app records (60).
  order: 59,
  Component: TaskInstruction,
});
