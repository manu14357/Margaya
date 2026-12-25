import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import useProjectRights from "@/hooks/queries/project/use-project-rights";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { myWorkspacePermissionsQuery } from "@/hooks/queries/workspace/use-my-workspace-permissions";
import { useProjectScope } from "@/hooks/use-project-scope";
import { isGuestRole } from "@/lib/guest-access";

export type PermissionLevel = "owner" | "admin" | "member";

// Capabilities are named permission bundles checked against what the SERVER
// says I hold: one `GET /api/workspace/{id}/permissions` answers every
// permission with the API's own rules. Going through the server is what makes
// custom workspace roles work in the UI: the local `checkRolePermission` only
// knows about the static roles compiled into the auth client, so it would
// silently return false for any custom role that grants the permission.
const CAPABILITIES = {
  manageProjects: { project: ["create", "update", "delete"] },
  createProjects: { project: ["create"] },
  updateProjects: { project: ["update"] },
  deleteProjects: { project: ["delete"] },
  // Publish, unpublish and moderate a project's public board.
  shareProjects: { project: ["share"] },
  updateTasks: { task: ["update"] },
  createTasks: { task: ["create"] },
  deleteTasks: { task: ["delete"] },
  assignTasks: { task: ["assign"] },
  createLabels: { label: ["create"] },
  updateLabels: { label: ["update"] },
  deleteLabels: { label: ["delete"] },
  createCycles: { cycle: ["create"] },
  updateCycles: { cycle: ["update"] },
  deleteCycles: { cycle: ["delete"] },
  createModules: { module: ["create"] },
  updateModules: { module: ["update"] },
  deleteModules: { module: ["delete"] },
  createViews: { view: ["create"] },
  updateViews: { view: ["update"] },
  deleteViews: { view: ["delete"] },
  createIntake: { intake: ["create"] },
  readIntake: { intake: ["read"] },
  triageIntake: { intake: ["triage"] },
  readAnalytics: { analytics: ["read"] },
  readProjects: { project: ["read"] },
  readTasks: { task: ["read"] },
  readPages: { page: ["read"] },
  createPages: { page: ["create"] },
  updatePages: { page: ["update"] },
  deletePages: { page: ["delete"] },
  readWhiteboards: { whiteboard: ["read"] },
  createWhiteboards: { whiteboard: ["create"] },
  updateWhiteboards: { whiteboard: ["update"] },
  // Manage any board: lock, archive, trash, delete and publish it.
  deleteWhiteboards: { whiteboard: ["delete"] },
  manageWorkspace: { workspace: ["update", "manage_settings"] },
  // workspace:manage_settings alone: workspace webhooks, and everyone's
  // exports in the Exports history.
  manageWebhooks: { workspace: ["manage_settings"] },
  deleteWorkspace: { workspace: ["delete"] },
  // The workspace audit log (owners and admins by default).
  readAuditLog: { audit_log: ["read"] },
  // AI features, and the workspace's AI settings and usage.
  useAi: { ai: ["use"] },
  manageAi: { ai: ["manage"] },
  // A project's wallboards and their screen links.
  manageWallboards: { wallboard: ["manage"] },
  // The asset and location register.
  readAssets: { asset: ["read"] },
  createAssets: { asset: ["create"] },
  updateAssets: { asset: ["update"] },
  deleteAssets: { asset: ["delete"] },
  // The Costing app (hidden from members by default) and hold.
  holdProjects: { project: ["hold"] },
  readCosts: { cost: ["read"] },
  readCostRates: { cost_rate: ["read"] },
  manageCostRates: { cost_rate: ["manage"] },
  createExpenses: { expense: ["create"] },
  readExpenses: { expense: ["read"] },
  approveExpenses: { expense: ["approve"] },
  // Project budgets (see them; set them).
  readBudgets: { budget: ["read"] },
  updateBudgets: { budget: ["update"] },
  // The Maintenance app.
  readMaintenance: { maintenance: ["read"] },
  createMaintenance: { maintenance: ["create"] },
  updateMaintenance: { maintenance: ["update"] },
  deleteMaintenance: { maintenance: ["delete"] },
  readWorkCenters: { work_center: ["read"] },
  manageWorkCenters: { work_center: ["manage"] },
  // The Quality app. NCRs live in projects, so a project role caps
  // them there; gauges are workspace-wide.
  readQualityIssues: { quality_issue: ["read"] },
  createQualityIssues: { quality_issue: ["create"] },
  updateQualityIssues: { quality_issue: ["update"] },
  closeQualityIssues: { quality_issue: ["close"] },
  readGauges: { gauge: ["read"] },
  updateGauges: { gauge: ["update"] },
  // Quality II: inspection plans and lots, controlled documents and
  // the risk register (FMEA rows go with risks).
  readInspectionPlans: { inspection_plan: ["read"] },
  updateInspectionPlans: { inspection_plan: ["update"] },
  readControlledDocuments: { controlled_document: ["read"] },
  createControlledDocuments: { controlled_document: ["create"] },
  updateControlledDocuments: { controlled_document: ["update"] },
  approveControlledDocuments: { controlled_document: ["approve"] },
  deleteControlledDocuments: { controlled_document: ["delete"] },
  readRisks: { risk: ["read"] },
  createRisks: { risk: ["create"] },
  updateRisks: { risk: ["update"] },
  deleteRisks: { risk: ["delete"] },
  // The Items app's change requests. Each is a task, so inside its project
  // a project role caps them, as the API does.
  readChangeRequests: { change_request: ["read"] },
  createChangeRequests: { change_request: ["create"] },
  updateChangeRequests: { change_request: ["update"] },
  // Releasing also activates make methods, so it needs both rights.
  releaseChangeRequests: {
    change_request: ["release"],
    item_method: ["release"],
  },
  // The Items app's make methods (workspace-wide, never per project).
  readItemMethods: { item_method: ["read"] },
  updateItemMethods: { item_method: ["update"] },
  releaseItemMethods: { item_method: ["release"] },
  // Running a BOM cost roll-up (report only; amounts need readCosts).
  runItemCostRollups: { item_cost: ["update"] },
  // The Items app's item master (workspace-wide, never per project).
  readItems: { item: ["read"] },
  createItems: { item: ["create"] },
  updateItems: { item: ["update"] },
  deleteItems: { item: ["delete"] },
  manageItemSettings: { item_settings: ["manage"] },
  // The Inventory app (workspace-wide, never per project).
  readStock: { stock: ["read"] },
  moveStock: { stock: ["move"] },
  countStock: { stock: ["count"] },
  adjustStock: { stock: ["adjust"] },
  // The Purchasing app (workspace-wide too). Prices show with
  // purchase_order:update or cost:read.
  readSuppliers: { supplier: ["read"] },
  createSuppliers: { supplier: ["create"] },
  updateSuppliers: { supplier: ["update"] },
  deleteSuppliers: { supplier: ["delete"] },
  approveSuppliers: { supplier: ["approve"] },
  readPurchaseOrders: { purchase_order: ["read"] },
  createPurchaseOrders: { purchase_order: ["create"] },
  updatePurchaseOrders: { purchase_order: ["update"] },
  deletePurchaseOrders: { purchase_order: ["delete"] },
  releasePurchaseOrders: { purchase_order: ["release"] },
  receivePurchaseOrders: { purchase_order: ["receive"] },
  closePurchaseOrders: { purchase_order: ["close"] },
  // Supplier bills.
  readSupplierBills: { supplier_bill: ["read"] },
  createSupplierBills: { supplier_bill: ["create"] },
  updateSupplierBills: { supplier_bill: ["update"] },
  approveSupplierBills: { supplier_bill: ["approve"] },
  voidSupplierBills: { supplier_bill: ["void"] },
  readRfqs: { rfq: ["read"] },
  createRfqs: { rfq: ["create"] },
  updateRfqs: { rfq: ["update"] },
  deleteRfqs: { rfq: ["delete"] },
  sendRfqs: { rfq: ["send"] },
  // The Production and Lots apps. Which orders show follows the project of
  // the order's task; what may be done to them is workspace-wide.
  readWorkOrders: { work_order: ["read"] },
  createWorkOrders: { work_order: ["create"] },
  updateWorkOrders: { work_order: ["update"] },
  releaseWorkOrders: { work_order: ["release"] },
  reportWorkOrders: { work_order: ["report"] },
  completeWorkOrders: { work_order: ["complete"] },
  closeWorkOrders: { work_order: ["close"] },
  cancelWorkOrders: { work_order: ["cancel"] },
  superviseWorkOrders: { work_order: ["supervise"] },
  readWorkInstructions: { work_instruction: ["read"] },
  runWorkInstructions: { work_instruction: ["run"] },
  manageWorkInstructions: { work_instruction: ["manage"] },
  readLots: { lot: ["read"] },
  updateLots: { lot: ["update"] },
  holdLots: { lot: ["hold"] },
  recallLots: { lot: ["recall"] },
  // Customers and the Sales, Service, People and Scheduling apps.
  readCustomers: { customer: ["read"] },
  createCustomers: { customer: ["create"] },
  updateCustomers: { customer: ["update"] },
  deleteCustomers: { customer: ["delete"] },
  shareWithCustomers: { customer: ["share"] },
  readSalesPrices: { sales_price: ["read"] },
  updateSalesPrices: { sales_price: ["update"] },
  readPricingRules: { pricing_rule: ["read"] },
  updatePricingRules: { pricing_rule: ["update"] },
  readSalesQuotes: { sales_quote: ["read"] },
  createSalesQuotes: { sales_quote: ["create"] },
  updateSalesQuotes: { sales_quote: ["update"] },
  deleteSalesQuotes: { sales_quote: ["delete"] },
  sendSalesQuotes: { sales_quote: ["send"] },
  readSalesOrders: { sales_order: ["read"] },
  createSalesOrders: { sales_order: ["create"] },
  updateSalesOrders: { sales_order: ["update"] },
  deleteSalesOrders: { sales_order: ["delete"] },
  confirmSalesOrders: { sales_order: ["confirm"] },
  closeSalesOrders: { sales_order: ["close"] },
  readSalesInvoices: { sales_invoice: ["read"] },
  createSalesInvoices: { sales_invoice: ["create"] },
  updateSalesInvoices: { sales_invoice: ["update"] },
  sendSalesInvoices: { sales_invoice: ["send"] },
  readServiceJobs: { service_job: ["read"] },
  createServiceJobs: { service_job: ["create"] },
  updateServiceJobs: { service_job: ["update"] },
  deleteServiceJobs: { service_job: ["delete"] },
  dispatchServiceJobs: { service_job: ["dispatch"] },
  billServiceJobs: { service_job: ["bill"] },
  readServiceUnits: { service_unit: ["read"] },
  createServiceUnits: { service_unit: ["create"] },
  updateServiceUnits: { service_unit: ["update"] },
  deleteServiceUnits: { service_unit: ["delete"] },
  readServiceReturns: { service_return: ["read"] },
  createServiceReturns: { service_return: ["create"] },
  updateServiceReturns: { service_return: ["update"] },
  deleteServiceReturns: { service_return: ["delete"] },
  // Service contracts.
  readServiceContracts: { service_contract: ["read"] },
  createServiceContracts: { service_contract: ["create"] },
  updateServiceContracts: { service_contract: ["update"] },
  deleteServiceContracts: { service_contract: ["delete"] },
  readPeople: { people: ["read"] },
  updatePeople: { people: ["update"] },
  readSkills: { skill: ["read"] },
  updateSkills: { skill: ["update"] },
  readAttendance: { attendance: ["read"] },
  updateAttendance: { attendance: ["update"] },
  approveTimeWeeks: { time_week: ["approve"] },
  manageCalendars: { calendar: ["manage"] },
  readSchedule: { schedule: ["read"] },
  updateSchedule: { schedule: ["update"] },
  manageMachineSignals: { machine_signal: ["manage"] },
  readMachines: { machine_signal: ["read"] },
  // Training, the tool crib and the suggestion box.
  readTraining: { training: ["read"] },
  createTraining: { training: ["create"] },
  updateTraining: { training: ["update"] },
  deleteTraining: { training: ["delete"] },
  assignTraining: { training: ["assign"] },
  readTools: { tool: ["read"] },
  updateTools: { tool: ["update"] },
  issueTools: { tool: ["issue"] },
  createSuggestions: { suggestion: ["create"] },
  readSuggestions: { suggestion: ["read"] },
  manageSuggestions: { suggestion: ["manage"] },
  // Label printing, printers and PDF layouts.
  readPrinting: { printing: ["read"] },
  managePrinting: { printing: ["manage"] },
  // Material planning.
  readPlanning: { planning: ["read"] },
  updatePlanning: { planning: ["update"] },
  runPlanning: { planning: ["run"] },
  applyPlanning: { planning: ["apply"] },
  // The configurator.
  readConfigurator: { configurator: ["read"] },
  updateConfigurator: { configurator: ["update"] },
  reopenLockedTasks: { locked_task: ["reopen"] },
  inviteUsers: { invitation: ["create"] },
  // Change a pending invitation's role (re-issuing it, in effect).
  manageInvitations: { invitation: ["create", "cancel"] },
  manageTeam: { member: ["update", "delete"] },
  removeMembers: { member: ["delete"] },
  // Workspace groups (people picked together in assignments).
  manageGroups: { team: ["create", "update", "delete"] },
  // Settings → Roles: the API checks ac:update for the role editor.
  manageRoles: { ac: ["update"] },
} as const satisfies Record<string, Record<string, string[]>>;

export type Capability = keyof typeof CAPABILITIES;

type CapabilityMap = Record<Capability, boolean>;

// About the workspace itself, so a project role never caps them.
const WORKSPACE_CAPABILITIES: ReadonlySet<Capability> = new Set([
  "createProjects",
  "manageWorkspace",
  "manageWebhooks",
  "deleteWorkspace",
  "readAuditLog",
  "manageAi",
  "inviteUsers",
  "manageInvitations",
  "manageTeam",
  "removeMembers",
  "manageGroups",
  "manageRoles",
  // Rates are workspace-wide, never per project.
  "readCostRates",
  "manageCostRates",
  // Maintenance is workspace-wide; orders also check their project.
  "readMaintenance",
  "createMaintenance",
  "updateMaintenance",
  "deleteMaintenance",
  "readWorkCenters",
  "manageWorkCenters",
  "readGauges",
  "updateGauges",
  "readInspectionPlans",
  "updateInspectionPlans",
  "readControlledDocuments",
  "createControlledDocuments",
  "updateControlledDocuments",
  "approveControlledDocuments",
  "deleteControlledDocuments",
  "readRisks",
  "createRisks",
  "updateRisks",
  "deleteRisks",
  // Make methods are workspace records.
  "readItemMethods",
  "updateItemMethods",
  "releaseItemMethods",
  "runItemCostRollups",
  // Items are workspace records too.
  "readItems",
  "createItems",
  "updateItems",
  "deleteItems",
  "manageItemSettings",
  // So are stock and purchasing.
  "readStock",
  "moveStock",
  "countStock",
  "adjustStock",
  "readSuppliers",
  "createSuppliers",
  "updateSuppliers",
  "deleteSuppliers",
  "approveSuppliers",
  "readPurchaseOrders",
  "createPurchaseOrders",
  "updatePurchaseOrders",
  "deletePurchaseOrders",
  "releasePurchaseOrders",
  "receivePurchaseOrders",
  "closePurchaseOrders",
  "readSupplierBills",
  "createSupplierBills",
  "updateSupplierBills",
  "approveSupplierBills",
  "voidSupplierBills",
  "readRfqs",
  "createRfqs",
  "updateRfqs",
  "deleteRfqs",
  "sendRfqs",
  "readWorkOrders",
  "createWorkOrders",
  "updateWorkOrders",
  "releaseWorkOrders",
  "reportWorkOrders",
  "completeWorkOrders",
  "closeWorkOrders",
  "cancelWorkOrders",
  "superviseWorkOrders",
  "readWorkInstructions",
  "runWorkInstructions",
  "manageWorkInstructions",
  "readLots",
  "updateLots",
  "holdLots",
  "recallLots",
  "readCustomers",
  "createCustomers",
  "updateCustomers",
  "deleteCustomers",
  "shareWithCustomers",
  "readSalesPrices",
  "updateSalesPrices",
  "readPricingRules",
  "updatePricingRules",
  "readSalesQuotes",
  "createSalesQuotes",
  "updateSalesQuotes",
  "deleteSalesQuotes",
  "sendSalesQuotes",
  "readSalesOrders",
  "createSalesOrders",
  "updateSalesOrders",
  "deleteSalesOrders",
  "confirmSalesOrders",
  "closeSalesOrders",
  "readSalesInvoices",
  "createSalesInvoices",
  "updateSalesInvoices",
  "sendSalesInvoices",
  "readServiceJobs",
  "createServiceJobs",
  "updateServiceJobs",
  "deleteServiceJobs",
  "dispatchServiceJobs",
  "billServiceJobs",
  "readServiceUnits",
  "createServiceUnits",
  "updateServiceUnits",
  "deleteServiceUnits",
  "readServiceReturns",
  "createServiceReturns",
  "updateServiceReturns",
  "deleteServiceReturns",
  "readServiceContracts",
  "createServiceContracts",
  "updateServiceContracts",
  "deleteServiceContracts",
  "readPeople",
  "updatePeople",
  "readSkills",
  "updateSkills",
  "readAttendance",
  "updateAttendance",
  "approveTimeWeeks",
  "manageCalendars",
  "readSchedule",
  "updateSchedule",
  "manageMachineSignals",
  "readMachines",
  "readTraining",
  "createTraining",
  "updateTraining",
  "deleteTraining",
  "assignTraining",
  "readTools",
  "updateTools",
  "issueTools",
  "createSuggestions",
  "readSuggestions",
  "manageSuggestions",
  "readPrinting",
  "managePrinting",
  "readPlanning",
  "updatePlanning",
  "runPlanning",
  "applyPlanning",
  "readConfigurator",
  "updateConfigurator",
]);

type Statements = Record<string, readonly string[]>;

function grants(statements: Statements, required: Record<string, string[]>) {
  return Object.entries(required).every(([resource, actions]) =>
    actions.every((action) => statements[resource]?.includes(action)),
  );
}

function emptyCapabilityMap(): CapabilityMap {
  const out = {} as CapabilityMap;
  for (const key of Object.keys(CAPABILITIES) as Capability[]) {
    out[key] = false;
  }
  return out;
}

function toCapabilityMap(granted: Statements): CapabilityMap {
  const out = {} as CapabilityMap;
  for (const key of Object.keys(CAPABILITIES) as Capability[]) {
    out[key] = grants(granted, CAPABILITIES[key]);
  }
  return out;
}

/**
 * What I may do, asked of the server. Inside a project (ProjectScope: project
 * routes, a task sheet) the project's capabilities are also capped by my
 * project role there, as the API caps them: a guest, or a restricted
 * project's member, added as viewer gets no edit controls in that project.
 */
export function useWorkspacePermission() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { data: activeWorkspace, isResolvingRoute } = useActiveWorkspace();
  const workspaceId = activeWorkspace?.id;
  const scopeProjectId = useProjectScope();
  // One map for the whole workspace, so a list over many projects (and each
  // of its rows) asks once.
  const rights = useProjectRights(workspaceId);
  const scopeRights = scopeProjectId
    ? (rights.data?.get(scopeProjectId) ?? null)
    : null;
  // Off until the project's rights load, as the workspace's are until
  // theirs do. If they can't load, the API still refuses what isn't allowed.
  const rightsPending =
    Boolean(scopeProjectId) && rights.isPending && !rights.isError;
  const ceiling: Statements | null = scopeRights?.statements ?? null;

  // One request for my role and every permission it grants, cached per
  // workspace. Role edits, role changes and membership changes invalidate it
  // (mutations, and WORKSPACE_MEMBERS_UPDATED on the user socket).
  const userId = user?.id;
  const permissionsQuery = useMemo(
    () => myWorkspacePermissionsQuery(workspaceId, userId),
    [workspaceId, userId],
  );
  const {
    data: mine,
    isPending,
    isError,
    refetch: refetchPermissions,
    isFetching,
  } = useQuery(permissionsQuery);
  const role = mine?.role;
  const activeMember = useMemo(
    () =>
      mine
        ? { userId: mine.userId, role: mine.role, createdAt: mine.joinedAt }
        : undefined,
    [mine],
  );
  const capabilities = useMemo(
    () => (mine ? toCapabilityMap(mine.permissions) : undefined),
    [mine],
  );

  const can: CapabilityMap = useMemo(() => {
    const base = capabilities ?? emptyCapabilityMap();
    if (!ceiling && !rightsPending) return base;
    const capped = { ...base };
    for (const key of Object.keys(CAPABILITIES) as Capability[]) {
      if (WORKSPACE_CAPABILITIES.has(key)) continue;
      capped[key] =
        base[key] &&
        !rightsPending &&
        (!ceiling || grants(ceiling, CAPABILITIES[key]));
    }
    return capped;
  }, [capabilities, ceiling, rightsPending]);

  const rightsData = rights.data;
  const rightsLoading = rights.isPending && !rights.isError;
  // A task's own project, for lists over many projects whose rows don't each
  // run this hook: the workspace's answer capped by my role there.
  const canInProject = useCallback(
    (projectId: string | null | undefined, capability: Capability) => {
      const base = capabilities?.[capability] ?? false;
      if (!base || WORKSPACE_CAPABILITIES.has(capability)) return base;
      if (rightsLoading) return false;
      const statements = projectId
        ? rightsData?.get(projectId)?.statements
        : undefined;
      return !statements || grants(statements, CAPABILITIES[capability]);
    },
    [capabilities, rightsData, rightsLoading],
  );

  const known = Boolean(capabilities) && !rightsPending;
  const helpers = useMemo(() => {
    return {
      canManageProjects: () => can.manageProjects,
      canCreateProjects: () => can.createProjects,
      canUpdateProjects: () => can.updateProjects,
      canDeleteProjects: () => can.deleteProjects,
      canShareProjects: () => can.shareProjects,
      canUpdateTasks: () => can.updateTasks,
      canCreateTasks: () => can.createTasks,
      canDeleteTasks: () => can.deleteTasks,
      canAssignTasks: () => can.assignTasks,
      canCreateLabels: () => can.createLabels,
      canUpdateLabels: () => can.updateLabels,
      canDeleteLabels: () => can.deleteLabels,
      canCreateCycles: () => can.createCycles,
      canUpdateCycles: () => can.updateCycles,
      canDeleteCycles: () => can.deleteCycles,
      canCreateModules: () => can.createModules,
      canUpdateModules: () => can.updateModules,
      canDeleteModules: () => can.deleteModules,
      canCreateViews: () => can.createViews,
      canUpdateViews: () => can.updateViews,
      canDeleteViews: () => can.deleteViews,
      canCreateIntake: () => can.createIntake,
      canReadIntake: () => can.readIntake,
      canTriageIntake: () => can.triageIntake,
      canReadAnalytics: () => can.readAnalytics,
      // Known to be without the read. Unlike the others these are false until
      // the answer is in, and without one: nearly everyone has both, and a
      // slow or lost connection must not take their work off the screen.
      cannotReadProjects: () => known && !can.readProjects,
      cannotReadTasks: () => known && !can.readTasks,
      canReadPages: () => can.readPages,
      canCreatePages: () => can.createPages,
      canUpdatePages: () => can.updatePages,
      canDeletePages: () => can.deletePages,
      canReadWhiteboards: () => can.readWhiteboards,
      canCreateWhiteboards: () => can.createWhiteboards,
      canUpdateWhiteboards: () => can.updateWhiteboards,
      canDeleteWhiteboards: () => can.deleteWhiteboards,
      canManageWorkspace: () => can.manageWorkspace,
      canManageWebhooks: () => can.manageWebhooks,
      canDeleteWorkspace: () => can.deleteWorkspace,
      canReadAuditLog: () => can.readAuditLog,
      canUseAi: () => can.useAi,
      canManageAi: () => can.manageAi,
      canManageWallboards: () => can.manageWallboards,
      canReadAssets: () => can.readAssets,
      canCreateAssets: () => can.createAssets,
      canUpdateAssets: () => can.updateAssets,
      canDeleteAssets: () => can.deleteAssets,
      canHoldProjects: () => can.holdProjects,
      canReadCosts: () => can.readCosts,
      canReadCostRates: () => can.readCostRates,
      canManageCostRates: () => can.manageCostRates,
      canCreateExpenses: () => can.createExpenses,
      canReadExpenses: () => can.readExpenses,
      canApproveExpenses: () => can.approveExpenses,
      canReadBudgets: () => can.readBudgets,
      canUpdateBudgets: () => can.updateBudgets,
      canReadMaintenance: () => can.readMaintenance,
      canCreateMaintenance: () => can.createMaintenance,
      canUpdateMaintenance: () => can.updateMaintenance,
      canDeleteMaintenance: () => can.deleteMaintenance,
      canReadWorkCenters: () => can.readWorkCenters,
      canManageWorkCenters: () => can.manageWorkCenters,
      canReadQualityIssues: () => can.readQualityIssues,
      canCreateQualityIssues: () => can.createQualityIssues,
      canUpdateQualityIssues: () => can.updateQualityIssues,
      canCloseQualityIssues: () => can.closeQualityIssues,
      canReadGauges: () => can.readGauges,
      canUpdateGauges: () => can.updateGauges,
      canReadInspectionPlans: () => can.readInspectionPlans,
      canUpdateInspectionPlans: () => can.updateInspectionPlans,
      canReadControlledDocuments: () => can.readControlledDocuments,
      canCreateControlledDocuments: () => can.createControlledDocuments,
      canUpdateControlledDocuments: () => can.updateControlledDocuments,
      canApproveControlledDocuments: () => can.approveControlledDocuments,
      canDeleteControlledDocuments: () => can.deleteControlledDocuments,
      canReadRisks: () => can.readRisks,
      canCreateRisks: () => can.createRisks,
      canUpdateRisks: () => can.updateRisks,
      canDeleteRisks: () => can.deleteRisks,
      canReadChangeRequests: () => can.readChangeRequests,
      canCreateChangeRequests: () => can.createChangeRequests,
      canUpdateChangeRequests: () => can.updateChangeRequests,
      canReleaseChangeRequests: () => can.releaseChangeRequests,
      canReadItemMethods: () => can.readItemMethods,
      canUpdateItemMethods: () => can.updateItemMethods,
      canReleaseItemMethods: () => can.releaseItemMethods,
      canRunItemCostRollups: () => can.runItemCostRollups,
      canReadItems: () => can.readItems,
      canCreateItems: () => can.createItems,
      canUpdateItems: () => can.updateItems,
      canDeleteItems: () => can.deleteItems,
      canManageItemSettings: () => can.manageItemSettings,
      canReadStock: () => can.readStock,
      canMoveStock: () => can.moveStock,
      canCountStock: () => can.countStock,
      canAdjustStock: () => can.adjustStock,
      canReadSuppliers: () => can.readSuppliers,
      canCreateSuppliers: () => can.createSuppliers,
      canUpdateSuppliers: () => can.updateSuppliers,
      canDeleteSuppliers: () => can.deleteSuppliers,
      canApproveSuppliers: () => can.approveSuppliers,
      canReadPurchaseOrders: () => can.readPurchaseOrders,
      canCreatePurchaseOrders: () => can.createPurchaseOrders,
      canUpdatePurchaseOrders: () => can.updatePurchaseOrders,
      canDeletePurchaseOrders: () => can.deletePurchaseOrders,
      canReleasePurchaseOrders: () => can.releasePurchaseOrders,
      canReceivePurchaseOrders: () => can.receivePurchaseOrders,
      canClosePurchaseOrders: () => can.closePurchaseOrders,
      canReadSupplierBills: () => can.readSupplierBills,
      canCreateSupplierBills: () => can.createSupplierBills,
      canUpdateSupplierBills: () => can.updateSupplierBills,
      canApproveSupplierBills: () => can.approveSupplierBills,
      canVoidSupplierBills: () => can.voidSupplierBills,
      canReadRfqs: () => can.readRfqs,
      canCreateRfqs: () => can.createRfqs,
      canUpdateRfqs: () => can.updateRfqs,
      canDeleteRfqs: () => can.deleteRfqs,
      canSendRfqs: () => can.sendRfqs,
      canReadWorkOrders: () => can.readWorkOrders,
      canCreateWorkOrders: () => can.createWorkOrders,
      canUpdateWorkOrders: () => can.updateWorkOrders,
      canReleaseWorkOrders: () => can.releaseWorkOrders,
      canReportWorkOrders: () => can.reportWorkOrders,
      canCompleteWorkOrders: () => can.completeWorkOrders,
      canCloseWorkOrders: () => can.closeWorkOrders,
      canCancelWorkOrders: () => can.cancelWorkOrders,
      canSuperviseWorkOrders: () => can.superviseWorkOrders,
      canReadWorkInstructions: () => can.readWorkInstructions,
      canRunWorkInstructions: () => can.runWorkInstructions,
      canManageWorkInstructions: () => can.manageWorkInstructions,
      canReadLots: () => can.readLots,
      canUpdateLots: () => can.updateLots,
      canHoldLots: () => can.holdLots,
      canRecallLots: () => can.recallLots,
      canReadCustomers: () => can.readCustomers,
      canCreateCustomers: () => can.createCustomers,
      canUpdateCustomers: () => can.updateCustomers,
      canDeleteCustomers: () => can.deleteCustomers,
      canShareWithCustomers: () => can.shareWithCustomers,
      canReadSalesPrices: () => can.readSalesPrices,
      canUpdateSalesPrices: () => can.updateSalesPrices,
      canReadPricingRules: () => can.readPricingRules,
      canUpdatePricingRules: () => can.updatePricingRules,
      canReadSalesQuotes: () => can.readSalesQuotes,
      canCreateSalesQuotes: () => can.createSalesQuotes,
      canUpdateSalesQuotes: () => can.updateSalesQuotes,
      canDeleteSalesQuotes: () => can.deleteSalesQuotes,
      canSendSalesQuotes: () => can.sendSalesQuotes,
      canReadSalesOrders: () => can.readSalesOrders,
      canCreateSalesOrders: () => can.createSalesOrders,
      canUpdateSalesOrders: () => can.updateSalesOrders,
      canDeleteSalesOrders: () => can.deleteSalesOrders,
      canConfirmSalesOrders: () => can.confirmSalesOrders,
      canCloseSalesOrders: () => can.closeSalesOrders,
      canReadSalesInvoices: () => can.readSalesInvoices,
      canCreateSalesInvoices: () => can.createSalesInvoices,
      canUpdateSalesInvoices: () => can.updateSalesInvoices,
      canSendSalesInvoices: () => can.sendSalesInvoices,
      canReadServiceJobs: () => can.readServiceJobs,
      canCreateServiceJobs: () => can.createServiceJobs,
      canUpdateServiceJobs: () => can.updateServiceJobs,
      canDeleteServiceJobs: () => can.deleteServiceJobs,
      canDispatchServiceJobs: () => can.dispatchServiceJobs,
      canBillServiceJobs: () => can.billServiceJobs,
      canReadServiceUnits: () => can.readServiceUnits,
      canCreateServiceUnits: () => can.createServiceUnits,
      canUpdateServiceUnits: () => can.updateServiceUnits,
      canDeleteServiceUnits: () => can.deleteServiceUnits,
      canReadServiceReturns: () => can.readServiceReturns,
      canCreateServiceReturns: () => can.createServiceReturns,
      canUpdateServiceReturns: () => can.updateServiceReturns,
      canDeleteServiceReturns: () => can.deleteServiceReturns,
      canReadServiceContracts: () => can.readServiceContracts,
      canCreateServiceContracts: () => can.createServiceContracts,
      canUpdateServiceContracts: () => can.updateServiceContracts,
      canDeleteServiceContracts: () => can.deleteServiceContracts,
      canReadPeople: () => can.readPeople,
      canUpdatePeople: () => can.updatePeople,
      canReadSkills: () => can.readSkills,
      canUpdateSkills: () => can.updateSkills,
      canReadAttendance: () => can.readAttendance,
      canUpdateAttendance: () => can.updateAttendance,
      canApproveTimeWeeks: () => can.approveTimeWeeks,
      canManageCalendars: () => can.manageCalendars,
      canReadSchedule: () => can.readSchedule,
      canUpdateSchedule: () => can.updateSchedule,
      canManageMachineSignals: () => can.manageMachineSignals,
      canReadMachines: () => can.readMachines,
      canReadTraining: () => can.readTraining,
      canCreateTraining: () => can.createTraining,
      canUpdateTraining: () => can.updateTraining,
      canDeleteTraining: () => can.deleteTraining,
      canAssignTraining: () => can.assignTraining,
      canReadTools: () => can.readTools,
      canUpdateTools: () => can.updateTools,
      canIssueTools: () => can.issueTools,
      canCreateSuggestions: () => can.createSuggestions,
      canReadSuggestions: () => can.readSuggestions,
      canManageSuggestions: () => can.manageSuggestions,
      canReadPrinting: () => can.readPrinting,
      canManagePrinting: () => can.managePrinting,
      canReadPlanning: () => can.readPlanning,
      canUpdatePlanning: () => can.updatePlanning,
      canRunPlanning: () => can.runPlanning,
      canApplyPlanning: () => can.applyPlanning,
      canReadConfigurator: () => can.readConfigurator,
      canUpdateConfigurator: () => can.updateConfigurator,
      canReopenLockedTasks: () => can.reopenLockedTasks,
      canInviteUsers: () => can.inviteUsers,
      canManageInvitations: () => can.manageInvitations,
      canManageTeam: () => can.manageTeam,
      canRemoveMembers: () => can.removeMembers,
      canManageGroups: () => can.manageGroups,
      canManageRoles: () => can.manageRoles,
      // Escape hatch for ad-hoc permission checks, answered from the same
      // cached permissions. Prefer adding a capability above.
      hasPermission: async (permissions: Record<string, string[]>) => {
        if (!permissionsQuery.enabled) return false;
        try {
          const granted = await queryClient.ensureQueryData(permissionsQuery);
          return (
            grants(granted.permissions, permissions) &&
            (!ceiling || grants(ceiling, permissions))
          );
        } catch (error) {
          console.error("hasPermission check failed:", error);
          return false;
        }
      },
    };
  }, [can, known, ceiling, permissionsQuery, queryClient]);

  return {
    ...helpers,
    workspace: activeWorkspace,
    member: activeMember,
    role,
    isOwner: role === "owner",
    isAdmin: role === "owner" || role === "admin",
    isGuest: isGuestRole(role),
    // My role in the scope project when it caps my rights there, else null.
    projectRole: scopeRights?.projectRole ?? null,
    canInProject,
    // True until the first capability answer, also while the workspace of the
    // page is still loading. Useful for hiding action UI during the initial
    // render instead of flashing it on then off when the server check resolves.
    isCheckingPermissions:
      Boolean(isResolvingRoute) ||
      (Boolean(permissionsQuery.enabled) && isPending && !isError) ||
      rightsPending,
    isRefetchingPermissions: isFetching,
    // The question itself failed: nothing is granted, but nothing is refused
    // either, so a page says it didn't load instead of "no access".
    permissionsFailed: isError && !mine,
    retryPermissions: () => void refetchPermissions(),
  };
}
