import { registerItemPagePart } from "@/components/items/item-changes-slot";
import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import { ChangeRequestsList } from "./change-requests-list";
import {
  ItemChangeBanner,
  ItemChangesTab,
  ItemNewChangeDialog,
} from "./item-changes-tab";
import TaskChangeRequestChip from "./task-change-request-chip";

// Engineering change requests (the Items app), registered once from
// src/feature-registrations.ts: the Changes tab of /items, an item's Changes
// tab, its open-changes line at the top of the item page and the dialog its
// menu opens, and the task sidebar line. The task panel section is rendered by the
// task details page itself.

registerItemPagePart("changesList", ChangeRequestsList);
registerItemPagePart("itemChanges", ItemChangesTab);
registerItemPagePart("changeBanner", ItemChangeBanner);
registerItemPagePart("newChange", ItemNewChangeDialog);

registerTaskPropertySlot("sidebar", {
  id: "changeRequest",
  // Right after the approval line, which decides the change's approval.
  order: 52,
  Component: TaskChangeRequestChip,
});
