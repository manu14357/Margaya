import { PenTool } from "lucide-react";
import { registerEntityLink } from "@/lib/entity-links";
import { registerProjectSection } from "@/lib/project-sections";
import { whiteboardEntityLink } from "@/lib/whiteboards/whiteboard-paths";

// The project's Whiteboards section, registered once from
// src/feature-registrations.ts. Hidden while the project's whiteboards
// feature is off.

registerProjectSection({
  id: "whiteboards",
  labelKey: "navigation:projectNav.whiteboards",
  icon: PenTool,
  feature: "whiteboards",
  segment: "whiteboards",
  shortcutKey: "w",
});

// Favorites and recent visits of boards.
registerEntityLink("whiteboard", whiteboardEntityLink);
