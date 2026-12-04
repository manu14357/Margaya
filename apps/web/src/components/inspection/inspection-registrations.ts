import { ClipboardCheck } from "lucide-react";
import { registerProjectSection } from "@/lib/project-sections";

// The project's Inspections section (checklist results), registered once from
// src/feature-registrations.ts. Hidden while the project's inspections
// feature is off, which it is until someone turns it on.

registerProjectSection({
  id: "inspections",
  labelKey: "navigation:projectNav.inspections",
  icon: ClipboardCheck,
  feature: "inspections",
  segment: "inspections",
});
