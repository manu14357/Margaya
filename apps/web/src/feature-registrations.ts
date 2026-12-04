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
import "@/components/asset-register/asset-register-registrations";
import "@/components/cycle/cycle-registrations";
import "@/components/estimate/estimate-registrations";
import "@/components/inspection/inspection-registrations";
import "@/components/intake/intake-registrations";
import "@/components/page/page-registrations";
import "@/components/project/custom-field-registrations";
import "@/components/project-update/project-update-registrations";
import "@/components/task/register-task-parent-slot";
import "@/components/task-approval/task-approval-registrations";
import "@/components/time-entry/time-entry-registrations";
import "@/components/view/view-registrations";
import "@/components/whiteboard/whiteboard-registrations";
