import { registerItemPagePart } from "@/components/items/item-changes-slot";
import { ItemPlanningSection } from "./item-planning-section";

// What the Planning app adds to shared screens, registered once from
// src/feature-registrations.ts: its section on the item page. The section
// hides itself while the app is off or without planning:read.

registerItemPagePart("planning", ItemPlanningSection);
