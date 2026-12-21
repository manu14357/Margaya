import { Puzzle } from "lucide-react";
import { registerProjectSection } from "@/lib/project-sections";
import { registerTaskPropertySlot } from "@/lib/task-property-slots";
import TaskExtensionButtons from "./task-extension-buttons";

// Extensions: a project "Apps" tab while the workspace has project-tab
// extensions the viewer may open, and task sidebar buttons for task-button
// ones. Both stay hidden until an admin adds one.
registerProjectSection({
  id: "apps",
  labelKey: "navigation:projectNav.apps",
  icon: Puzzle,
  feature: null,
  requires: "projectExtensions",
  segment: "apps",
});

registerTaskPropertySlot("sidebar", {
  id: "extensions",
  order: 95,
  Component: TaskExtensionButtons,
});
