import { Boxes } from "lucide-react";
import { registerEntityLink } from "@/lib/entity-links";
import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import TaskLinkedRecords from "./task-linked-records";

// What app records add to shared screens, registered once from
// src/feature-registrations.ts.

// Favorites and recents of an app record: the API sends the record's own
// path (below the workspace) in `details.path`, and marks a record whose app
// is off or that the caller can no longer read as trashed.
registerEntityLink("app_record", {
  icon: () => Boxes,
  path: (entity, workspaceId) => {
    const path = entity.details?.path;
    return typeof path === "string" && path && !path.includes("..")
      ? `/dashboard/workspace/${workspaceId}/${path}`
      : null;
  },
});

registerTaskPropertySlot("sidebar", {
  id: "appRecords",
  // After the cycle, module, estimate and time slots.
  order: 60,
  Component: TaskLinkedRecords,
});
