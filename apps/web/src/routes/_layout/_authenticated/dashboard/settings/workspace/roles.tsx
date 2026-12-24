import {
  builtInRoles,
  DEFAULT_ROLE_NAMES,
  type PermissionArea,
  type RoleTemplate,
  roleTemplates,
} from "@margaya/permissions";
import { createFileRoute } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import {
  ChevronDown,
  LayoutTemplate,
  Plus,
  Search,
  Shield,
  Trash2,
  X,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { WhoCanSection } from "@/components/role-report/who-can-section";
import {
  areaPairs,
  buildCatalog,
  type CatalogLabels,
  type MatrixRole,
} from "@/components/roles/permission-catalog";
import { PermissionMatrix } from "@/components/roles/permission-matrix";
import {
  SettingsGroupMessage,
  SettingsPage,
  SettingsSection,
} from "@/components/settings-layout";
import {
  Accordion,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from "@/components/ui/menu";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import useCreateWorkspaceRole from "@/hooks/mutations/workspace/use-create-workspace-role";
import useDeleteWorkspaceRole from "@/hooks/mutations/workspace/use-delete-workspace-role";
import useUpdateWorkspaceRole from "@/hooks/mutations/workspace/use-update-workspace-role";
import useWorkspaceRoles, {
  type WorkspaceRole,
} from "@/hooks/queries/workspace/use-workspace-roles";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/settings/workspace/roles",
)({
  component: RouteComponent,
});

// Every permission that can be saved must also be visible and removable.
// Include provider-owned resources and persisted unknown entries in the editor.
// The exception is "team": the provider's vocabulary still has it and older
// role rows may hold it, but Teams are off, so those rights do nothing.
const HIDDEN_RESOURCES = new Set(["team"]);

const RESOURCE_LABELS: Record<string, string> = {
  organization: "Workspace administration",
  member: "Members",
  invitation: "Invitations",
  ac: "Roles and permissions",
  project: "Projects",
  task: "Tasks",
  label: "Labels",
  cycle: "Cycles",
  module: "Modules",
  view: "Views",
  intake: "Intake",
  analytics: "Analytics",
  page: "Pages",
  whiteboard: "Whiteboards",
  audit_log: "Audit log",
  locked_task: "Locked tasks",
  ai: "AI",
  wallboard: "Wallboards",
  asset: "Assets and locations",
  quality_issue: "Quality: NCRs",
  gauge: "Quality: gauges",
  // The Costing app.
  cost: "Costing: costs",
  cost_rate: "Costing: rates",
  expense: "Costing: expenses",
  // The Maintenance app.
  maintenance: "Maintenance",
  work_center: "Maintenance: work centers",
  // The Items app.
  item: "Items",
  item_cost: "Items: costs",
  item_settings: "Items: settings",
  // The Items app's engineering changes.
  change_request: "Items: change requests",
  // The Items app's make methods.
  item_method: "Items: make methods",
  // The Inventory app.
  stock: "Inventory: stock",
  // The Purchasing app.
  supplier: "Purchasing: suppliers",
  purchase_order: "Purchasing: orders",
  rfq: "Purchasing: requests for quote",
  // The Lots app.
  lot: "Lots",
  // The Production app.
  work_order: "Production: work orders",
  work_instruction: "Production: work instructions",
  // Customers and the Sales, Service, People and Scheduling apps.
  customer: "Customers",
  sales_price: "Sales: prices",
  sales_quote: "Sales: quotes",
  sales_order: "Sales: orders",
  sales_invoice: "Sales: invoices",
  service_job: "Service: jobs",
  service_unit: "Service: customer units",
  service_return: "Service: returns",
  people: "People: profiles and shifts",
  skill: "People: skills",
  attendance: "People: attendance",
  time_week: "People: weekly sign-off",
  calendar: "Holidays and working hours",
  schedule: "Scheduling",
  machine_signal: "Machine signals",
  workspace: "Workspace",
};

const PERMISSION_LABELS: Record<
  string,
  { label: string; description: string }
> = {
  "organization:update": {
    label: "Edit workspace administration",
    description: "Change workspace settings through the account service.",
  },
  "organization:delete": {
    label: "Delete workspace",
    description:
      "Permanently delete the workspace through the account service.",
  },
  "member:create": {
    label: "Add members",
    description: "Add users to this workspace.",
  },
  "member:update": {
    label: "Change member roles",
    description: "Change the roles assigned to workspace members.",
  },
  "member:delete": {
    label: "Remove members",
    description: "Remove users from this workspace.",
  },
  "invitation:create": {
    label: "Invite members",
    description: "Send workspace invitations.",
  },
  "invitation:cancel": {
    label: "Cancel invitations",
    description: "Revoke pending workspace invitations.",
  },
  "ac:create": {
    label: "Create roles",
    description: "Create workspace roles and assign their permissions.",
  },
  "ac:read": {
    label: "View roles",
    description: "Read the workspace roles and their permissions.",
  },
  "ac:update": {
    label: "Change role permissions",
    description: "Change role permissions, including administrative access.",
  },
  "ac:delete": {
    label: "Delete roles",
    description: "Delete custom workspace roles.",
  },
  "project:create": {
    label: "Create projects",
    description: "Create new projects in this workspace.",
  },
  "project:read": {
    label: "View projects",
    description: "View projects and their details.",
  },
  "project:update": {
    label: "Edit projects",
    description: "Update project name, icon, description, and settings.",
  },
  "project:delete": {
    label: "Delete projects",
    description: "Permanently delete projects in this workspace.",
  },
  "project:share": {
    label: "Share projects",
    description: "Make projects publicly accessible via share links.",
  },
  "task:create": {
    label: "Create tasks",
    description: "Create new tasks in any project.",
  },
  "task:read": {
    label: "View tasks",
    description: "View tasks across projects.",
  },
  "task:update": {
    label: "Edit tasks",
    description: "Edit task content, status, priority, due date, and labels.",
  },
  "task:delete": {
    label: "Delete tasks",
    description: "Permanently delete tasks.",
  },
  "task:assign": {
    label: "Assign tasks",
    description: "Assign tasks to other workspace members.",
  },
  "label:create": {
    label: "Create labels",
    description: "Add new labels to tasks in this workspace.",
  },
  "label:read": {
    label: "View labels",
    description: "View labels attached to tasks.",
  },
  "label:update": {
    label: "Edit labels",
    description: "Rename, recolor, and reassign labels.",
  },
  "label:delete": {
    label: "Delete labels",
    description: "Permanently delete labels from this workspace.",
  },
  "cycle:create": {
    label: "Create cycles",
    description: "Create cycles in any project.",
  },
  "cycle:read": {
    label: "View cycles",
    description: "View cycles and their progress.",
  },
  "cycle:update": {
    label: "Edit cycles",
    description: "Edit, archive and transfer cycles, and plan tasks into them.",
  },
  "cycle:delete": {
    label: "Delete cycles",
    description: "Delete any cycle. Owners can delete their own cycles.",
  },
  "module:create": {
    label: "Create modules",
    description: "Create modules in any project.",
  },
  "module:read": {
    label: "View modules",
    description: "View modules and their progress.",
  },
  "module:update": {
    label: "Edit modules",
    description:
      "Edit, archive and reorder modules, manage their links, and add or remove tasks.",
  },
  "module:delete": {
    label: "Delete modules",
    description: "Delete any module. Creators can delete their own modules.",
  },
  "view:create": {
    label: "Create views",
    description: "Save filters and layouts as views.",
  },
  "view:read": {
    label: "View views",
    description: "See shared views and your own private ones.",
  },
  "view:update": {
    label: "Edit views",
    description: "Edit, lock and delete your own views.",
  },
  "view:delete": {
    label: "Manage views",
    description: "Edit, lock and delete any shared view.",
  },
  "intake:create": {
    label: "Submit requests",
    description: "Submit requests to a project's intake.",
  },
  "intake:read": {
    label: "View requests",
    description: "See every request in intake, not only their own.",
  },
  "intake:triage": {
    label: "Triage requests",
    description: "Accept, decline, snooze and close requests as duplicates.",
  },
  "ai:use": {
    label: "Use AI",
    description:
      "Use AI features, when AI is on for the workspace and the project.",
  },
  "ai:manage": {
    label: "Manage AI",
    description:
      "Turn AI on or off for the workspace and change its key, limits and privacy, and see AI usage.",
  },
  "locked_task:reopen": {
    label: "Reopen locked tasks",
    description:
      "Move a task out of a closed column that locks its tasks, giving a reason that is kept in the task's history.",
  },
  "audit_log:read": {
    label: "View audit log",
    description:
      "See and export the workspace audit log: who changed members, roles, keys, webhooks, integrations and settings.",
  },
  "wallboard:manage": {
    label: "Manage wallboards",
    description:
      "Create, edit and delete project wallboards, and create, replace or turn off their screen links.",
  },
  "wallboard:push": {
    label: "Update wallboard numbers",
    description:
      "Set the value of a wallboard's number tiles, for example from a script through an API key.",
  },
  "asset:read": {
    label: "View assets and locations",
    description:
      "See the asset and location register and the assets linked to tasks they can see.",
  },
  "asset:create": {
    label: "Add assets and locations",
    description: "Add items to the register, one at a time or from a CSV file.",
  },
  "asset:update": {
    label: "Edit assets and locations",
    description:
      "Edit items, change their status and link them to tasks they can edit.",
  },
  "asset:delete": {
    label: "Delete assets and locations",
    description:
      "Delete items from the register. Linked tasks stay; only the link goes.",
  },
  // The Quality app.
  "quality_issue:read": {
    label: "View NCRs",
    description:
      "See nonconformance reports, their material, actions and the Quality dashboard, in projects they can see.",
  },
  "quality_issue:create": {
    label: "Open NCRs",
    description:
      "Open an NCR on a task or a failed inspection. Creating its task also needs task rights in the project.",
  },
  "quality_issue:update": {
    label: "Edit NCRs",
    description: "Edit NCR details, affected material, links and CAPA actions.",
  },
  "quality_issue:close": {
    label: "Decide and close NCRs",
    description:
      "Set dispositions (the MRB decision) and close or reopen NCRs.",
  },
  "gauge:read": {
    label: "View gauges",
    description: "See gauges, their calibration status and history.",
  },
  "gauge:update": {
    label: "Manage gauges",
    description:
      "Make assets gauges, edit their calibration interval and record calibrations.",
  },
  // The Costing app and project hold.
  "project:hold": {
    label: "Put projects on hold",
    description:
      "Put a project on hold and resume it. A held project takes no new time.",
  },
  "cost:read": {
    label: "View costs",
    description:
      "See cost amounts, budgets against actual, the cost ledger and cost exports, in projects they can see.",
  },
  "cost_rate:read": {
    label: "View cost rates",
    description:
      "See the hourly rates of people, roles and work centers, and rates in cost exports.",
  },
  "cost_rate:manage": {
    label: "Manage cost rates",
    description:
      "Add, end and delete cost and bill rates. A rate that priced work keeps its amount.",
  },
  "expense:create": {
    label: "Submit expenses",
    description:
      "Submit expenses on projects and withdraw their own before a decision.",
  },
  "expense:read": {
    label: "View all expenses",
    description: "See every expense claim in projects they can see.",
  },
  "expense:approve": {
    label: "Approve expenses",
    description:
      "Approve or reject submitted expenses, and void approved ones with a reversal.",
  },
  // The Maintenance app.
  "maintenance:read": {
    label: "View maintenance",
    description:
      "See maintenance orders in projects they can see, preventive plans, failure modes, KPIs and the scoreboard.",
  },
  "maintenance:create": {
    label: "Raise maintenance orders",
    description:
      "Raise maintenance orders and report problems from the floor (creating the order's task also needs task creation).",
  },
  "maintenance:update": {
    label: "Edit maintenance orders and plans",
    description:
      "Edit orders and their actual times, and create, edit, pause and run preventive plans.",
  },
  "maintenance:delete": {
    label: "Manage maintenance",
    description:
      "Delete orders and plans, manage failure modes and choose the project for floor reports.",
  },
  "work_center:read": {
    label: "View work centers",
    description: "See work centers, their processes and whether they are down.",
  },
  "work_center:manage": {
    label: "Manage work centers",
    description:
      "Add, edit, import, deactivate and delete work centers and processes.",
  },
  // The Items app.
  "item:read": {
    label: "View items",
    description:
      "See items, their revisions and categories, and the items linked to tasks.",
  },
  "item:create": {
    label: "Add items",
    description: "Add items, one at a time or from a CSV file.",
  },
  "item:update": {
    label: "Edit items",
    description:
      "Edit items, make and release revisions, and link items to tasks.",
  },
  "item:delete": {
    label: "Delete items",
    description: "Delete draft items that no task or make method uses.",
  },
  "item_cost:update": {
    label: "Set item costs",
    description:
      "Set an item's cost by hand and run the BOM cost roll-up. Seeing costs also needs the right to view costs.",
  },
  "item_settings:manage": {
    label: "Manage Items settings",
    description:
      "Manage item categories, change request categories, release control and numbering.",
  },
  // The Items app's engineering changes.
  "change_request:read": {
    label: "View change requests",
    description:
      "See change requests, their affected items, differences and impact.",
  },
  "change_request:create": {
    label: "Raise change requests",
    description:
      "Raise a change request. It becomes a task in the Engineering changes project.",
  },
  "change_request:update": {
    label: "Work on change requests",
    description:
      "Add affected items, edit their drafts, submit for review, cancel and reopen.",
  },
  "change_request:release": {
    label: "Release change requests",
    description:
      "Apply an approved change request. Also needs the right to release make methods.",
  },
  // The Items app's make methods (BOM and routing).
  "item_method:read": {
    label: "View make methods",
    description:
      "See make method versions, the exploded BOM and where an item is used.",
  },
  "item_method:update": {
    label: "Edit draft methods",
    description:
      "Create draft versions and edit their BOM lines, operations, steps, tools and parameters.",
  },
  "item_method:release": {
    label: "Activate make methods",
    description:
      "Make a method version active. The previous active version is archived.",
  },
  // The Inventory app.
  "stock:read": {
    label: "View stock",
    description:
      "See stock levels, locations, movements, stock documents and counts.",
  },
  "stock:move": {
    label: "Move stock",
    description: "Receive, ship and transfer stock.",
  },
  "stock:count": {
    label: "Count stock",
    description: "Create stock counts, enter results and post them.",
  },
  "stock:adjust": {
    label: "Adjust stock",
    description:
      "Correct and scrap stock, undo posted documents, import opening stock and set minimum levels.",
  },
  // The Purchasing app.
  "supplier:read": {
    label: "View suppliers",
    description: "See suppliers, their contacts and the items they sell.",
  },
  "supplier:create": {
    label: "Add suppliers",
    description: "Add suppliers, one at a time or from a CSV file.",
  },
  "supplier:update": {
    label: "Edit suppliers",
    description: "Edit suppliers, their contacts, addresses and items.",
  },
  "supplier:delete": {
    label: "Delete suppliers",
    description: "Delete suppliers that no order or quote uses.",
  },
  "supplier:approve": {
    label: "Approve suppliers",
    description: "Approve or reject suppliers.",
  },
  "purchase_order:read": {
    label: "View purchase orders",
    description:
      "See purchase orders and what has arrived. Prices also need the right to edit orders or view costs.",
  },
  "purchase_order:create": {
    label: "Create purchase orders",
    description: "Create draft purchase orders.",
  },
  "purchase_order:update": {
    label: "Edit purchase orders",
    description: "Edit draft purchase orders and see their prices.",
  },
  "purchase_order:delete": {
    label: "Delete purchase orders",
    description: "Delete draft purchase orders.",
  },
  "purchase_order:release": {
    label: "Release purchase orders",
    description: "Send orders out to suppliers and change released ones.",
  },
  "purchase_order:receive": {
    label: "Receive purchase orders",
    description: "Record goods that arrived for an order.",
  },
  "purchase_order:close": {
    label: "Close purchase orders",
    description:
      "Close, reopen and cancel orders, or close a line before everything arrived.",
  },
  "rfq:read": {
    label: "View quotes",
    description:
      "See requests for quote and supplier quotes, with their prices.",
  },
  "rfq:create": {
    label: "Create requests for quote",
    description: "Create requests for quote and type in supplier quotes.",
  },
  "rfq:update": {
    label: "Edit quotes",
    description: "Edit requests for quote and supplier quotes.",
  },
  "rfq:delete": {
    label: "Delete quotes",
    description: "Delete draft requests for quote and quotes.",
  },
  "rfq:send": {
    label: "Send requests for quote",
    description:
      "Share requests with suppliers by link and turn a quote into an order.",
  },
  // The Lots app.
  "lot:read": {
    label: "View lots",
    description: "See batches and serial numbers and trace where they went.",
  },
  "lot:update": {
    label: "Edit lots",
    description:
      "Change numbers, dates and properties, and split or merge batches.",
  },
  "lot:hold": {
    label: "Hold lots",
    description: "Hold, release and reject batches and serial numbers.",
  },
  "lot:recall": {
    label: "Run recalls",
    description:
      "Open a recall and hold every batch and serial number it finds.",
  },
  // The Production app.
  "work_order:read": {
    label: "View work orders",
    description:
      "See work orders and their progress in projects you can see. Costs also need the right to view costs.",
  },
  "work_order:create": {
    label: "Create work orders",
    description: "Create work orders, one at a time or as a series.",
  },
  "work_order:update": {
    label: "Edit work orders",
    description:
      "Edit, pause and rank work orders, and pass a check with a reason.",
  },
  "work_order:release": {
    label: "Release work orders",
    description: "Send work orders to the floor.",
  },
  "work_order:report": {
    label: "Report work",
    description:
      "Start and finish operations, and record quantities, steps and material.",
  },
  "work_order:complete": {
    label: "Complete work orders",
    description: "Complete work orders and reopen completed ones.",
  },
  "work_order:close": {
    label: "Close work orders",
    description: "Close completed work orders and settle their remaining cost.",
  },
  "work_order:cancel": {
    label: "Cancel work orders",
    description: "Cancel work orders that won't be finished.",
  },
  "work_order:supervise": {
    label: "Supervise work orders",
    description:
      "Finish a work instruction while required steps are still open, giving a reason that is kept.",
  },
  "work_instruction:read": {
    label: "View work instructions",
    description: "See work instructions.",
  },
  "work_instruction:run": {
    label: "Follow work instructions",
    description: "Go through work instructions and answer their checks.",
  },
  "work_instruction:manage": {
    label: "Manage work instructions",
    description: "Write, publish and archive work instructions.",
  },
  // Customers and the Sales, Service, People and Scheduling apps.
  "customer:read": {
    label: "View customers",
    description: "See customers, their contacts and addresses.",
  },
  "customer:create": {
    label: "Create customers",
    description: "Add customers.",
  },
  "customer:update": {
    label: "Edit customers",
    description:
      "Change customers, contacts, addresses and part numbers. Price lists also need the right to view sales prices.",
  },
  "customer:delete": {
    label: "Delete customers",
    description: "Delete customers that have no documents.",
  },
  "customer:share": {
    label: "Share with customers",
    description: "Make portal links and mark files a customer may open.",
  },
  "sales_price:read": {
    label: "View sales prices",
    description:
      "See prices, discounts and totals on quotes, orders and price lists. Margins also need the right to view costs.",
  },
  "sales_price:update": {
    label: "Edit price lists",
    description:
      "Change price lists and their prices, and an item's default sale price.",
  },
  "sales_quote:read": {
    label: "View quotes",
    description: "See quotes and the sales pipeline.",
  },
  "sales_quote:create": {
    label: "Create quotes",
    description: "Create quotes and opportunities.",
  },
  "sales_quote:update": {
    label: "Edit quotes",
    description: "Edit draft quotes and make new revisions.",
  },
  "sales_quote:delete": {
    label: "Delete quotes",
    description: "Delete draft quotes.",
  },
  "sales_quote:send": {
    label: "Send quotes",
    description:
      "Send quotes, record the customer's answer and turn a quote into an order.",
  },
  "sales_order:read": {
    label: "View sales orders",
    description: "See sales orders and what has shipped.",
  },
  "sales_order:create": {
    label: "Create sales orders",
    description: "Create sales orders.",
  },
  "sales_order:update": {
    label: "Edit sales orders",
    description: "Edit orders and start the work that makes their lines.",
  },
  "sales_order:delete": {
    label: "Delete sales orders",
    description: "Delete draft orders.",
  },
  "sales_order:confirm": {
    label: "Confirm sales orders",
    description: "Confirm orders, so they can ship and be invoiced.",
  },
  "sales_order:close": {
    label: "Close sales orders",
    description: "Close, cancel and reopen orders.",
  },
  "sales_invoice:read": {
    label: "View invoices",
    description: "See invoices and what customers owe.",
  },
  "sales_invoice:create": {
    label: "Create invoices",
    description: "Create invoices from orders and service jobs.",
  },
  "sales_invoice:update": {
    label: "Edit invoices",
    description: "Edit and delete draft invoices.",
  },
  "sales_invoice:send": {
    label: "Send invoices",
    description: "Send invoices, mark them paid and void them.",
  },
  "service_job:read": {
    label: "View service jobs",
    description: "See service jobs in projects you can see.",
  },
  "service_job:create": {
    label: "Create service jobs",
    description: "Open service jobs.",
  },
  "service_job:update": {
    label: "Edit service jobs",
    description: "Edit jobs, record parts and work, and complete them.",
  },
  "service_job:delete": {
    label: "Delete service jobs",
    description: "Delete service jobs with nothing recorded on them.",
  },
  "service_job:dispatch": {
    label: "Dispatch service jobs",
    description: "Plan who goes to which job and when.",
  },
  "service_job:bill": {
    label: "Bill service jobs",
    description:
      "See and change what a job costs the customer, send estimates and make its invoice.",
  },
  "service_unit:read": {
    label: "View customer units",
    description:
      "See the products customers have, with their warranty and history.",
  },
  "service_unit:create": {
    label: "Create customer units",
    description: "Add products customers have.",
  },
  "service_unit:update": {
    label: "Edit customer units",
    description: "Change units, their warranty and who has them.",
  },
  "service_unit:delete": {
    label: "Delete customer units",
    description: "Delete units without any history.",
  },
  "service_return:read": {
    label: "View returns",
    description: "See what customers send back.",
  },
  "service_return:create": {
    label: "Create returns",
    description: "Open returns.",
  },
  "service_return:update": {
    label: "Edit returns",
    description: "Receive returns and decide what happens to them.",
  },
  "service_return:delete": {
    label: "Delete returns",
    description: "Delete returns that were not received.",
  },
  "people:read": {
    label: "View people",
    description:
      "See profiles, departments, shifts and who is away. Never why.",
  },
  "people:update": {
    label: "Edit people",
    description:
      "Change profiles, departments, shifts, absences and profile fields.",
  },
  "skill:read": {
    label: "View skills",
    description: "See skills, who has them and until when.",
  },
  "skill:update": {
    label: "Edit skills",
    description: "Add skills, record who has them and which work needs them.",
  },
  "attendance:read": {
    label: "View attendance",
    description: "See everyone's clock times. People always see their own.",
  },
  "attendance:update": {
    label: "Correct attendance",
    description: "Add and correct clock times, with a reason.",
  },
  "time_week:approve": {
    label: "Approve weeks",
    description:
      "Approve and reopen anyone's week. Managers always can for their own people.",
  },
  "calendar:manage": {
    label: "Manage working hours",
    description: "Change holidays, site calendars and work center hours.",
  },
  "schedule:read": {
    label: "View the schedule",
    description:
      "See the plan, the load per work center and the staffing plan.",
  },
  "schedule:update": {
    label: "Edit the schedule",
    description: "Plan orders, pin and reorder them, and plan who works where.",
  },
  "machine_signal:read": {
    label: "View machines",
    description: "See what each machine does now and what it did.",
  },
  "machine_signal:manage": {
    label: "Manage machine signals",
    description:
      "Connect machines, replace their keys and sort out time no one claimed.",
  },
  "analytics:read": {
    label: "View analytics",
    description:
      "Open workspace and project analytics and export their tables.",
  },
  "page:read": {
    label: "View pages",
    description: "See the Pages section and public pages.",
  },
  "page:create": {
    label: "Create pages",
    description: "Create pages and sub-pages, and duplicate pages.",
  },
  "page:update": {
    label: "Edit pages",
    description:
      "Edit content, and lock, archive or reorganize their own pages.",
  },
  "page:delete": {
    label: "Manage all pages",
    description:
      "Lock, archive, move and delete any page they can see, not only their own.",
  },
  "whiteboard:read": {
    label: "View whiteboards",
    description: "See the Whiteboards section and open boards read-only.",
  },
  "whiteboard:create": {
    label: "Create whiteboards",
    description: "Create boards, from a template or blank, and duplicate them.",
  },
  "whiteboard:update": {
    label: "Edit whiteboards",
    description:
      "Draw and edit on boards, and lock or archive their own boards.",
  },
  "whiteboard:delete": {
    label: "Manage all whiteboards",
    description:
      "Lock, archive, publish and delete any board they can see, not only their own.",
  },
  "workspace:read": {
    label: "Access workspace",
    description: "Read workspace metadata and members.",
  },
  "workspace:update": {
    label: "Edit workspace",
    description: "Edit workspace name and description.",
  },
  "workspace:delete": {
    label: "Delete workspace",
    description: "Permanently delete this workspace.",
  },
  "workspace:manage_settings": {
    label: "Manage settings",
    description:
      "Configure integrations, notification rules, and workspace preferences.",
  },
};

// Default roles are seeded per workspace by the API (see
// `seedDefaultWorkspaceRoles` and the afterCreateOrganization hook). They show
// up in `customRoles` like any other dynamic role but get a "Default" badge,
// can't be deleted, and reserve their names against new custom roles. Owner
// and guest stay static roles on the auth side and are hidden from this UI,
// but their names are still reserved here.
const DEFAULT_ROLE_NAME_SET = new Set<string>(DEFAULT_ROLE_NAMES);
const RESERVED_ROLE_NAMES = [...DEFAULT_ROLE_NAMES, "owner", "guest"];

const DEFAULT_ROLE_DESCRIPTIONS: Record<string, string> = {
  viewer: "Read-only access to projects, tasks, and workspace.",
  member: "Can create and update projects and tasks.",
  admin: "Full project and task management plus workspace settings.",
};

function isDefaultRole(name: string) {
  return DEFAULT_ROLE_NAME_SET.has(name);
}

function permissionsEqual(
  a: Record<string, string[]>,
  b: Record<string, string[]>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const arrA = [...(a[key] ?? [])].sort();
    const arrB = [...(b[key] ?? [])].sort();
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (arrA[i] !== arrB[i]) return false;
    }
  }
  return true;
}

function permissionCount(permissions: Record<string, string[] | undefined>) {
  return Object.entries(permissions).reduce(
    (sum, [resource, actions]) =>
      HIDDEN_RESOURCES.has(resource) ? sum : sum + (actions?.length ?? 0),
    0,
  );
}

function RouteComponent() {
  const { t } = useTranslation();
  // The API guards the role editor with ac:update, not with a role name, so a
  // custom role that grants it may open the page too.
  const { workspace, canManageRoles, isCheckingPermissions } =
    useWorkspacePermission();
  const workspaceId = workspace?.id ?? "";
  const {
    data: customRoles = [],
    isLoading,
    isError: customRolesError,
    error: customRolesErrorValue,
  } = useWorkspaceRoles(workspaceId);
  const [draftActive, setDraftActive] = useState(false);
  const [draftTemplate, setDraftTemplate] = useState<RoleTemplate | null>(null);
  const [matrixShowAll, setMatrixShowAll] = useState(false);
  const apps = useWorkspaceApps(workspaceId || undefined);
  const enabledApps = useMemo<ReadonlySet<string> | null>(
    () => (apps.data ? new Set(apps.data) : null),
    [apps.data],
  );
  const catalogLabels = useCatalogLabels();
  const areaLabel = (area: PermissionArea) => t(AREA_KEYS[area]);
  const [roleToDelete, setRoleToDelete] = useState<WorkspaceRole | null>(null);
  const [openCustom, setOpenCustom] = useState<string[]>([]);

  // Defaults (viewer/member/admin) first so they anchor the list, then
  // user-created roles in their natural order.
  const sortedRoles = useMemo(() => {
    const defaults: WorkspaceRole[] = [];
    const custom: WorkspaceRole[] = [];
    for (const role of customRoles) {
      if (isDefaultRole(role.role)) defaults.push(role);
      else custom.push(role);
    }
    defaults.sort(
      (a, b) =>
        DEFAULT_ROLE_NAMES.indexOf(a.role as never) -
        DEFAULT_ROLE_NAMES.indexOf(b.role as never),
    );
    return [...defaults, ...custom];
  }, [customRoles]);

  const matrixAreas = useMemo(
    () =>
      buildCatalog({
        hidden: HIDDEN_RESOURCES,
        extra: customRoles.map((role) => role.permission),
        enabledApps,
        showAll: matrixShowAll,
        labels: catalogLabels,
      }),
    [customRoles, enabledApps, matrixShowAll, catalogLabels],
  );
  const matrixRoles = useMemo<MatrixRole[]>(
    () => [
      {
        name: "owner",
        label: t("team:roles.owner", { defaultValue: "owner" }),
        permissions: builtInRoles.owner.statements as Partial<
          Record<string, readonly string[]>
        >,
      },
      ...sortedRoles.map((role) => ({
        name: role.role,
        label: isDefaultRole(role.role)
          ? t(`team:roles.${role.role}`, { defaultValue: role.role })
          : role.role,
        permissions: role.permission,
      })),
    ],
    [sortedRoles, t],
  );

  const startDraft = (template: RoleTemplate | null) => {
    setDraftTemplate(template);
    setDraftActive(true);
    setOpenCustom((prev) =>
      prev.includes("__draft__") ? prev : [...prev, "__draft__"],
    );
  };

  if (!canManageRoles()) {
    return (
      <SettingsPage
        title={t("settings:workspaceRoles.title")}
        documentTitle={t("settings:workspaceRoles.pageTitle")}
        description={
          isCheckingPermissions
            ? undefined
            : t("settings:workspaceRoles.noAccess")
        }
      />
    );
  }

  return (
    <SettingsPage
      title={t("settings:workspaceRoles.title")}
      documentTitle={t("settings:workspaceRoles.pageTitle")}
      width="wide"
      description={t("settings:workspaceRoles.subtitle", {
        workspaceName:
          workspace?.name ?? t("settings:workspaceRoles.thisWorkspace"),
      })}
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <Menu>
            {/* Icon only on phones, so the heading keeps its width. */}
            <MenuTrigger
              render={
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={t("roles:templates.fromTemplate")}
                />
              }
            >
              <LayoutTemplate aria-hidden />
              <span className="hidden sm:inline">
                {t("roles:templates.fromTemplate")}
              </span>
              <ChevronDown aria-hidden className="opacity-60" />
            </MenuTrigger>
            <MenuPopup align="end" className="max-w-80">
              <MenuGroup>
                <MenuGroupLabel>
                  {t("roles:templates.menuLabel")}
                </MenuGroupLabel>
                {roleTemplates.map((template) => (
                  <MenuItem
                    key={template.key}
                    onClick={() => startDraft(template)}
                    className="flex-col items-start gap-0.5"
                  >
                    <span className="font-medium">
                      {t(TEMPLATE_KEYS[template.key].name)}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {t(TEMPLATE_KEYS[template.key].description)}
                    </span>
                  </MenuItem>
                ))}
              </MenuGroup>
            </MenuPopup>
          </Menu>
          <Button
            size="sm"
            onClick={() => startDraft(null)}
            disabled={draftActive && !draftTemplate}
          >
            <Plus />
            {t("settings:workspaceRoles.newRole")}
          </Button>
        </div>
      }
    >
      <SettingsSection
        title={t("settings:workspaceRoles.sectionTitle")}
        description={t("settings:workspaceRoles.sectionSubtitle")}
      >
        <div className="overflow-hidden rounded-lg border bg-card">
          {isLoading && !draftActive ? (
            <SettingsGroupMessage>
              {t("settings:workspaceRoles.loading")}
            </SettingsGroupMessage>
          ) : customRolesError ? (
            <SettingsGroupMessage tone="error">
              {customRolesErrorValue instanceof Error
                ? customRolesErrorValue.message
                : t("settings:workspaceRoles.loadError")}
            </SettingsGroupMessage>
          ) : sortedRoles.length === 0 && !draftActive ? (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Shield />
                </EmptyMedia>
                <EmptyTitle>
                  {t("settings:workspaceRoles.emptyTitle")}
                </EmptyTitle>
                <EmptyDescription>
                  {t("settings:workspaceRoles.emptyDescription")}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Accordion
              multiple
              value={openCustom}
              onValueChange={(value) =>
                setOpenCustom(Array.isArray(value) ? value : [value])
              }
            >
              {draftActive && (
                <AccordionItem
                  value="__draft__"
                  className="border-b border-border last:border-b-0"
                >
                  <AccordionTrigger className="min-w-0 px-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <Shield className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                      <p className="text-sm font-medium italic">
                        {t("settings:workspaceRoles.newRole")}
                      </p>
                    </div>
                  </AccordionTrigger>
                  <AccordionPanel className="px-0 pt-0 pb-0">
                    <DraftEditor
                      key={draftTemplate?.key ?? "blank"}
                      template={draftTemplate}
                      enabledApps={enabledApps}
                      workspaceId={workspaceId}
                      existingNames={[
                        ...RESERVED_ROLE_NAMES,
                        ...customRoles.map((r) => r.role),
                      ]}
                      onCreated={(roleName) => {
                        setDraftActive(false);
                        setDraftTemplate(null);
                        setOpenCustom((prev) => [
                          ...prev.filter((v) => v !== "__draft__"),
                          roleName,
                        ]);
                      }}
                      onDiscard={() => {
                        setDraftActive(false);
                        setDraftTemplate(null);
                        setOpenCustom((prev) =>
                          prev.filter((v) => v !== "__draft__"),
                        );
                      }}
                    />
                  </AccordionPanel>
                </AccordionItem>
              )}
              {sortedRoles.map((role) => {
                const isDefault = isDefaultRole(role.role);
                const roleLabel = isDefault
                  ? t(`team:roles.${role.role}`, {
                      defaultValue: role.role,
                    })
                  : role.role;
                const description = isDefault
                  ? t(
                      `settings:workspaceRoles.defaultRoleDescriptions.${role.role}`,
                      {
                        defaultValue:
                          DEFAULT_ROLE_DESCRIPTIONS[role.role] ?? "",
                      },
                    )
                  : undefined;
                return (
                  <AccordionItem
                    key={role.id}
                    value={role.role}
                    className="border-b border-border last:border-b-0"
                  >
                    <AccordionTrigger className="min-w-0 px-4">
                      <div className="flex items-center justify-between gap-4 flex-1 min-w-0">
                        <div className="flex items-center gap-3 min-w-0">
                          <Shield className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p
                                className={`text-sm font-medium truncate ${
                                  isDefault ? "" : "capitalize"
                                }`}
                              >
                                {roleLabel}
                              </p>
                              {isDefault && (
                                <Badge variant="secondary" size="sm">
                                  {t("settings:workspaceRoles.defaultBadge")}
                                </Badge>
                              )}
                            </div>
                            {description && (
                              <p className="text-xs font-normal text-muted-foreground truncate">
                                {description}
                              </p>
                            )}
                          </div>
                        </div>
                        <p className="text-xs font-normal text-muted-foreground shrink-0">
                          {t("settings:workspaceRoles.permissionCount", {
                            count: permissionCount(role.permission),
                          })}
                        </p>
                      </div>
                    </AccordionTrigger>
                    <AccordionPanel className="px-0 pt-0 pb-0">
                      <CustomRoleEditor
                        key={role.id}
                        workspaceId={workspaceId}
                        role={role}
                        isDefault={isDefault}
                        onDelete={() => setRoleToDelete(role)}
                        enabledApps={enabledApps}
                      />
                    </AccordionPanel>
                  </AccordionItem>
                );
              })}
            </Accordion>
          )}
        </div>
      </SettingsSection>

      <PermissionMatrix
        areas={matrixAreas}
        roles={matrixRoles}
        areaLabel={areaLabel}
        fileName={rolesCsvName(workspace?.name)}
        showAll={enabledApps ? matrixShowAll : undefined}
        onShowAllChange={setMatrixShowAll}
      />

      <WhoCanSection
        workspaceId={workspaceId}
        hiddenResources={HIDDEN_RESOURCES}
        resourceLabel={(resource) => resourceText(t, resource)}
        permissionLabel={(resource, action) =>
          permissionText(t, resource, action)
        }
      />

      <AlertDialog
        open={!!roleToDelete}
        onOpenChange={(open) => !open && setRoleToDelete(null)}
      >
        <DeleteRoleConfirm
          role={roleToDelete}
          workspaceId={workspaceId}
          onDeleted={() => {
            setOpenCustom((prev) =>
              prev.filter((v) => v !== roleToDelete?.role),
            );
            setRoleToDelete(null);
          }}
          onCancel={() => setRoleToDelete(null)}
        />
      </AlertDialog>
    </SettingsPage>
  );
}

/** `{workspace}-roles.csv`, safe as a file name. */
export function rolesCsvName(workspaceName: string | undefined) {
  const safe =
    (workspaceName ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "workspace";
  return `${safe}-roles.csv`;
}

// The labels the permission list shows, for the "who can" picker too.
function resourceText(t: TFunction, resource: string) {
  return t(`settings:workspaceRoles.resources.${resource}`, {
    defaultValue: Object.hasOwn(RESOURCE_LABELS, resource)
      ? RESOURCE_LABELS[resource]
      : resource.charAt(0).toUpperCase() + resource.slice(1),
  });
}

function permissionText(t: TFunction, resource: string, action: string) {
  return t(`settings:workspaceRoles.permissions.${resource}.${action}.label`, {
    defaultValue:
      PERMISSION_LABELS[`${resource}:${action}`]?.label ??
      `${action} ${resource}`,
  });
}

function permissionDescription(t: TFunction, resource: string, action: string) {
  const fallback = PERMISSION_LABELS[`${resource}:${action}`]?.description;
  if (!fallback) return "";
  return t(
    `settings:workspaceRoles.permissions.${resource}.${action}.description`,
    { defaultValue: fallback },
  );
}

function useCatalogLabels(): CatalogLabels {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      resource: (resource) => resourceText(t, resource),
      action: (resource, action) => permissionText(t, resource, action),
      description: (resource, action) =>
        permissionDescription(t, resource, action),
    }),
    [t],
  );
}

const AREA_KEYS = {
  work: "roles:areas.work",
  make: "roles:areas.make",
  stock: "roles:areas.stock",
  buy: "roles:areas.buy",
  sell: "roles:areas.sell",
  quality: "roles:areas.quality",
  maintenance: "roles:areas.maintenance",
  people: "roles:areas.people",
  admin: "roles:areas.admin",
} as const satisfies Record<PermissionArea, string>;

const TEMPLATE_KEYS = {
  planner: {
    name: "roles:templates.planner.name",
    description: "roles:templates.planner.description",
  },
  operator: {
    name: "roles:templates.operator.name",
    description: "roles:templates.operator.description",
  },
  warehouse: {
    name: "roles:templates.warehouse.name",
    description: "roles:templates.warehouse.description",
  },
  buyer: {
    name: "roles:templates.buyer.name",
    description: "roles:templates.buyer.description",
  },
  sales: {
    name: "roles:templates.sales.name",
    description: "roles:templates.sales.description",
  },
  technician: {
    name: "roles:templates.technician.name",
    description: "roles:templates.technician.description",
  },
  quality_inspector: {
    name: "roles:templates.quality_inspector.name",
    description: "roles:templates.quality_inspector.description",
  },
  finance: {
    name: "roles:templates.finance.name",
    description: "roles:templates.finance.description",
  },
  plant_manager: {
    name: "roles:templates.plant_manager.name",
    description: "roles:templates.plant_manager.description",
  },
} as const satisfies Record<
  RoleTemplate["key"],
  { name: string; description: string }
>;

export function PermissionList({
  permissions,
  selected,
  onToggle,
  onSetMany,
  readOnly,
  disabled,
  enabledApps = null,
}: {
  permissions: Partial<Record<string, string[]>>;
  selected?: Record<string, Set<string>>;
  onToggle?: (resource: string, action: string) => void;
  /** Turns many actions on or off at once ("All in this group"). */
  onSetMany?: (pairs: [string, string][], on: boolean) => void;
  readOnly?: boolean;
  disabled?: boolean;
  /** Apps that are on; null lists every resource. */
  enabledApps?: ReadonlySet<string> | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useCatalogLabels();
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const selectedLists = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const [resource, set] of Object.entries(selected ?? {}))
      out[resource] = [...set];
    return out;
  }, [selected]);
  const areas = useMemo(
    () =>
      buildCatalog({
        hidden: HIDDEN_RESOURCES,
        extra: [permissions, selectedLists],
        enabledApps,
        showAll,
        search,
        labels,
      }),
    [permissions, selectedLists, enabledApps, showAll, search, labels],
  );
  const filtersApps = Boolean(enabledApps);

  const isChecked = (resource: string, action: string) => {
    if (selected)
      return (
        Object.hasOwn(selected, resource) &&
        (selected[resource]?.has(action) ?? false)
      );
    return permissions[resource]?.includes(action) ?? false;
  };
  const editable = !readOnly && Boolean(onToggle);

  return (
    <div className="border-t border-border">
      <div className="flex flex-col gap-2 border-b border-border bg-muted/30 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search
            aria-hidden
            className="-translate-y-1/2 pointer-events-none absolute start-2.5 top-1/2 z-10 size-3.5 text-muted-foreground"
          />
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("roles:areas.searchPlaceholder")}
            aria-label={t("roles:areas.searchPlaceholder")}
            className="ps-8"
          />
        </div>
        {filtersApps && (
          <div className="flex items-center gap-2">
            <Switch
              id={`${id}-show-all`}
              checked={showAll}
              onCheckedChange={setShowAll}
            />
            <Label
              htmlFor={`${id}-show-all`}
              className="font-normal text-muted-foreground text-xs"
            >
              {t("roles:areas.showAll")}
            </Label>
          </div>
        )}
      </div>
      {areas.length === 0 ? (
        <p className="px-4 py-6 text-center text-muted-foreground text-sm">
          {t("roles:areas.noMatches")}
        </p>
      ) : (
        areas.map((area) => {
          const pairs = areaPairs(area);
          const onCount = pairs.filter(([r, a]) => isChecked(r, a)).length;
          const all = onCount === pairs.length;
          const areaLabel = t(AREA_KEYS[area.area]);
          return (
            <section
              key={area.area}
              aria-label={areaLabel}
              className="border-b border-border last:border-b-0"
            >
              <div className="sticky top-0 z-[1] flex items-center justify-between gap-4 bg-muted/60 px-4 py-2 backdrop-blur-sm">
                <h3 className="font-semibold text-xs uppercase tracking-wide">
                  {areaLabel}
                  <span className="ml-2 font-normal text-muted-foreground normal-case tracking-normal">
                    {t("roles:areas.count", {
                      count: pairs.length,
                      on: onCount,
                    })}
                  </span>
                </h3>
                {editable && onSetMany && (
                  <div className="flex items-center gap-2">
                    <Label
                      htmlFor={`${id}-all-${area.area}`}
                      className="font-normal text-muted-foreground text-xs"
                    >
                      {t("roles:areas.allInGroup")}
                    </Label>
                    <Switch
                      id={`${id}-all-${area.area}`}
                      aria-label={t("roles:areas.allInGroupFor", {
                        area: areaLabel,
                      })}
                      checked={all}
                      onCheckedChange={() => onSetMany(pairs, !all)}
                      disabled={disabled}
                    />
                  </div>
                )}
              </div>
              {area.resources.map(({ resource, label, actions }) => (
                <div key={resource} className="space-y-3 px-4 py-3">
                  <p className="font-medium text-muted-foreground text-xs">
                    {label}
                  </p>
                  <div className="space-y-3">
                    {actions.map((row) => (
                      <div
                        key={`${resource}:${row.action}`}
                        className="flex items-center justify-between gap-6"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <Label
                            className="font-medium text-sm"
                            htmlFor={`${id}-${resource}-${row.action}`}
                          >
                            {row.label}
                          </Label>
                          {row.description && (
                            <p className="text-muted-foreground text-xs">
                              {row.description}
                            </p>
                          )}
                        </div>
                        <Switch
                          id={`${id}-${resource}-${row.action}`}
                          checked={isChecked(resource, row.action)}
                          onCheckedChange={
                            editable && onToggle
                              ? () => onToggle(resource, row.action)
                              : undefined
                          }
                          disabled={readOnly || disabled}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          );
        })
      )}
    </div>
  );
}

/** Turns actions on or off in an editor's selection. */
function withMany(
  prev: Record<string, Set<string>>,
  pairs: [string, string][],
  on: boolean,
) {
  const next = { ...prev };
  for (const [resource, action] of pairs) {
    const set = new Set(next[resource] ?? []);
    if (on) set.add(action);
    else set.delete(action);
    next[resource] = set;
  }
  return next;
}

function toSelection(permissions: Partial<Record<string, string[]>>) {
  const out: Record<string, Set<string>> = Object.create(null);
  for (const [resource, actions] of Object.entries(permissions)) {
    if (actions?.length) out[resource] = new Set(actions);
  }
  return out;
}

/** Without these a role opens no project and no task: an empty one gets them. */
const NEW_ROLE_PERMISSIONS = {
  project: ["read"],
  task: ["read"],
  label: ["read"],
};

export function DraftEditor({
  workspaceId,
  existingNames,
  onCreated,
  onDiscard,
  template,
  enabledApps,
}: {
  workspaceId: string;
  existingNames: string[];
  onCreated: (roleName: string) => void;
  onDiscard: () => void;
  /** Fills the new role in: it is still a normal custom role. */
  template?: RoleTemplate | null;
  enabledApps: ReadonlySet<string> | null;
}) {
  const { t } = useTranslation();
  const nameId = useId();
  const [name, setName] = useState(() => {
    if (!template) return "";
    const taken = new Set(existingNames.map((n) => n.toLowerCase()));
    let candidate = template.roleName;
    for (let n = 2; taken.has(candidate); n++)
      candidate = `${template.roleName} ${n}`;
    return candidate;
  });
  const [permissions, setPermissions] = useState<Record<string, Set<string>>>(
    () => toSelection(template?.permissions ?? NEW_ROLE_PERMISSIONS),
  );
  const { mutateAsync: createRole, isPending } = useCreateWorkspaceRole();

  const togglePermission = (resource: string, action: string) => {
    setPermissions((prev) => {
      const next = { ...prev };
      const set = new Set(next[resource] ?? []);
      if (set.has(action)) set.delete(action);
      else set.add(action);
      next[resource] = set;
      return next;
    });
  };

  const handleCreate = async () => {
    const trimmed = name.trim().toLowerCase();
    if (!trimmed) {
      toast.error(t("settings:workspaceRoles.validation.nameRequired"));
      return;
    }
    if (existingNames.map((n) => n.toLowerCase()).includes(trimmed)) {
      toast.error(t("settings:workspaceRoles.validation.nameExists"));
      return;
    }
    const permission: Record<string, string[]> = {};
    for (const [r, set] of Object.entries(permissions)) {
      if (set.size > 0) permission[r] = Array.from(set);
    }
    if (Object.keys(permission).length === 0) {
      toast.error(t("settings:workspaceRoles.validation.permissionRequired"));
      return;
    }
    try {
      await createRole({ workspaceId, role: trimmed, permission });
      toast.success(t("settings:workspaceRoles.toast.created"));
      onCreated(trimmed);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("settings:workspaceRoles.toast.createError"),
      );
    }
  };

  return (
    <div>
      <div className="border-t border-border">
        <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
          <div className="space-y-0.5">
            <Label htmlFor={nameId} className="text-sm font-medium">
              {t("settings:workspaceRoles.nameLabel")}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t("settings:workspaceRoles.nameHint")}
            </p>
          </div>
          <Input
            id={nameId}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("settings:workspaceRoles.namePlaceholder")}
            maxLength={64}
            className="w-full sm:w-64"
            autoFocus
            disabled={isPending}
          />
        </div>
      </div>
      <div className="max-h-[60vh] overflow-y-auto">
        <PermissionList
          permissions={{}}
          selected={permissions}
          onToggle={togglePermission}
          onSetMany={(pairs, on) =>
            setPermissions((prev) => withMany(prev, pairs, on))
          }
          disabled={isPending}
          enabledApps={enabledApps}
        />
      </div>
      <Separator />
      <div className="flex justify-end gap-2 bg-muted/40 px-4 py-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={onDiscard}
          disabled={isPending}
        >
          <X className="w-4 h-4" />
          {t("settings:workspaceRoles.discard")}
        </Button>
        <Button size="sm" onClick={handleCreate} disabled={isPending}>
          {t("settings:workspaceRoles.createRole")}
        </Button>
      </div>
    </div>
  );
}

export function CustomRoleEditor({
  workspaceId,
  role,
  isDefault,
  onDelete,
  enabledApps = null,
}: {
  workspaceId: string;
  role: WorkspaceRole;
  isDefault?: boolean;
  onDelete: () => void;
  enabledApps?: ReadonlySet<string> | null;
}) {
  const { t } = useTranslation();
  const [permissions, setPermissions] = useState<Record<string, Set<string>>>(
    () => {
      const out: Record<string, Set<string>> = Object.create(null);
      for (const [r, actions] of Object.entries(role.permission)) {
        out[r] = new Set(actions);
      }
      return out;
    },
  );
  const { mutateAsync: updateRole, isPending } = useUpdateWorkspaceRole();

  const currentPermissions = useMemo(() => {
    const out: Record<string, string[]> = Object.create(null);
    for (const [r, set] of Object.entries(permissions)) {
      if (set.size > 0) out[r] = Array.from(set);
    }
    return out;
  }, [permissions]);

  const dirty = !permissionsEqual(currentPermissions, role.permission);

  const togglePermission = (resource: string, action: string) => {
    setPermissions((prev) => {
      const next = { ...prev };
      const set = new Set(next[resource] ?? []);
      if (set.has(action)) set.delete(action);
      else set.add(action);
      next[resource] = set;
      return next;
    });
  };

  const handleSave = async () => {
    try {
      await updateRole({
        workspaceId,
        roleName: role.role,
        permission: currentPermissions,
      });
      toast.success(t("settings:workspaceRoles.toast.updated"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("settings:workspaceRoles.toast.updateError"),
      );
    }
  };

  // AccordionPanel sets `overflow-hidden`, which kills `position: sticky`
  // relative to the page. Instead, we cap the permission list height and
  // give it its own scroll, so the action bar below stays anchored at the
  // bottom of the accordion content while the user scrolls through
  // permissions.
  return (
    <div>
      <div className="max-h-[60vh] overflow-y-auto">
        <PermissionList
          permissions={role.permission}
          selected={permissions}
          onToggle={togglePermission}
          onSetMany={(pairs, on) =>
            setPermissions((prev) => withMany(prev, pairs, on))
          }
          disabled={isPending}
          enabledApps={enabledApps}
        />
      </div>
      <Separator />
      <div className="flex items-center justify-between gap-2 bg-muted/40 px-4 py-3">
        {isDefault ? (
          <span className="text-xs text-muted-foreground">
            {t("settings:workspaceRoles.defaultRoleHelp")}
          </span>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={onDelete}
            className="text-destructive hover:text-destructive"
            disabled={isPending}
          >
            <Trash2 className="w-4 h-4" />
            {t("settings:workspaceRoles.deleteRole")}
          </Button>
        )}
        <div className="flex items-center gap-3">
          <p className="text-xs text-muted-foreground">
            {dirty
              ? t("settings:workspaceRoles.unsavedChanges")
              : t("settings:workspaceRoles.allChangesSaved")}
          </p>
          <Button size="sm" onClick={handleSave} disabled={isPending || !dirty}>
            {t("settings:workspaceRoles.saveChanges")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function DeleteRoleConfirm({
  role,
  workspaceId,
  onDeleted,
  onCancel,
}: {
  role: WorkspaceRole | null;
  workspaceId: string;
  onDeleted: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { mutateAsync: deleteRole, isPending } = useDeleteWorkspaceRole();

  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>
          {t("settings:workspaceRoles.deleteDialog.title")}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {role
            ? t("settings:workspaceRoles.deleteDialog.description", {
                role: role.role,
              })
            : ""}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogClose
          render={
            <Button
              variant="outline"
              size="sm"
              disabled={isPending}
              onClick={onCancel}
            />
          }
        >
          {t("common:actions.cancel")}
        </AlertDialogClose>
        <Button
          variant="destructive"
          size="sm"
          disabled={isPending || !role}
          onClick={async () => {
            if (!role) return;
            try {
              await deleteRole({ workspaceId, roleName: role.role });
              toast.success(t("settings:workspaceRoles.toast.deleted"));
              // Caller closes the dialog after the mutation succeeds so a
              // failed delete leaves the confirmation visible.
              onDeleted();
            } catch (error) {
              toast.error(
                error instanceof Error
                  ? error.message
                  : t("settings:workspaceRoles.toast.deleteError"),
              );
            }
          }}
        >
          <Trash2 className="w-4 h-4 mr-2" />
          {t("common:actions.delete")}
        </Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}
