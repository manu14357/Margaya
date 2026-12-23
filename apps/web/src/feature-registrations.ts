// Feature slices register their project sections (lib/project-sections),
// task property slots (lib/task-property-slots) and entity links
// (lib/entity-links) from their own modules. Import each such module here,
// for its side effect, so the registrations exist before the first render:
//
//   import "@/components/cycle/cycle-registrations";
import "@/components/module/module-registrations";
//
// main.tsx imports this file once.
import "@/components/analytics/analytics-registrations";
import "@/components/app-record/app-record-registrations";
import "@/components/asset-register/asset-register-registrations";
// Engineering change requests (the Items app).
import "@/components/change-request/change-request-registrations";
// The Costing app.
import "@/components/costing/costing-registrations";
import "@/components/cycle/cycle-registrations";
import "@/components/estimate/estimate-registrations";
import "@/components/inspection/inspection-registrations";
import "@/components/intake/intake-registrations";
// The Items app.
import "@/components/items/items-registrations";
// The Maintenance app.
import "@/components/maintenance/maintenance-registrations";
import "@/components/page/page-registrations";
// The Planning app (its section on the item page).
import "@/components/material-planning/planning-registrations";
// The Production app.
import "@/components/production/production-registrations";
// Work instructions (the Production app).
import "@/components/production/instruction-registrations";
import "@/components/project/custom-field-registrations";
import "@/components/project-update/project-update-registrations";
// The Quality app.
import "@/components/quality/quality-registrations";
// The Sales app.
import "@/components/sales/sales-registrations";
// The Service app.
import "@/components/service/service-registrations";
// Files, custom fields and tags on app records (the item page first).
import "@/components/record-page/record-registrations";
import "@/components/task/register-task-parent-slot";
import "@/components/task-approval/task-approval-registrations";
import "@/components/time-entry/time-entry-registrations";
import "@/components/view/view-registrations";
import "@/components/whiteboard/whiteboard-registrations";
// Extensions: the project Apps tab and task sidebar buttons.
import "@/components/workspace-extension/extension-registrations";
