import { registerTaskPropertySlot } from "@/lib/task-property-slots";
// Registers the "Asset or location" filter subject.
import "./asset-filter-subject";
import TaskAssetsProperty from "./task-assets-property";

// The task sidebar's "Assets" property, after Parent (order 0) and before the
// planning slots (order 10 and up). The register is workspace-wide, so no
// project feature gates it; the asset:read capability does.
registerTaskPropertySlot("sidebar", {
  id: "assets",
  order: 5,
  Component: TaskAssetsProperty,
});
