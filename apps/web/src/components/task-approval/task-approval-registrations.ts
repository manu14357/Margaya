import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import TaskApprovalChip from "./task-approval-chip";
import TaskApprovalProperty from "./task-approval-property";

// Approval records and lock-on-close on shared screens, registered once from
// src/feature-registrations.ts. There is no project feature switch: the
// sidebar row is one line, and cards show a chip only for tasks that have
// an approval record or sit in a locking column.

const SLOT_ID = "approval";
// After the cycle, module and estimate slots.
const SLOT_ORDER = 50;

registerTaskPropertySlot("sidebar", {
  id: SLOT_ID,
  order: SLOT_ORDER,
  Component: TaskApprovalProperty,
});

registerTaskPropertySlot("cardChip", {
  id: SLOT_ID,
  order: SLOT_ORDER,
  Component: TaskApprovalChip,
});
