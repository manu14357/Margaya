// The page tours: one short tour per page or module tab (ids from
// tip-pages.ts plus the open tab). A step whose control is not on the screen
// (no right to it, an app off, a phone layout) is left out, and a tour with
// no step left does not start.

export type TipStep = {
  /** A data-tip value on the page ("page.primary", "board.addTask" …). */
  anchor: string;
  /** Static i18n key; <b>…</b> marks the control's name. */
  text: string;
  /**
   * Static i18n key of the card's title. Left out, it is the anchor's name
   * (`ANCHOR_NAMES`), else the control's own label on the screen.
   */
  title?: string;
};

/** What the controls without a label of their own are called on the card. */
export const ANCHOR_NAMES: Record<string, string> = {
  "shell.rail": "tips:names.rail",
  "shell.search": "tips:names.commandField",
  "page.title": "tips:names.screen",
  "page.tabs": "tips:names.sections",
  "page.search": "tips:names.search",
  "page.apps": "tips:names.app",
  "page.editor": "tips:names.editor",
  "home.widgets": "tips:names.widgets",
  "inbox.toolbar": "tips:names.inboxToolbar",
  "views.tabs": "tips:names.views",
  "settings.heading": "tips:names.page",
  "settings.search": "tips:names.settingsSearch",
  "settings.nav": "tips:names.settingsNav",
  "board.addTask": "tips:names.addTask",
  "board.filters": "tips:names.filters",
  "task.title": "tips:names.taskTitle",
  "task.properties": "tips:names.taskProperties",
  "task.activity": "tips:names.comments",
  "whiteboard.toolbar": "tips:names.tools",
  "hub.progress": "tips:names.progress",
  "groups.list": "tips:names.groups",
  "extensions.how": "tips:names.extensionsHow",
  "automation.switchOn": "tips:names.templates",
  "automation.history": "tips:names.runs",
  "security.idleLock": "tips:names.idleLock",
  "security.domains": "tips:names.domains",
  "oauthApps.list": "tips:names.oauthList",
  "oauthApps.endpoints": "tips:names.addresses",
  "printing.tabs": "tips:names.sections",
  "printing.document": "tips:names.document",
  "designer.toolbar": "tips:names.elements",
  "designer.canvas": "tips:names.canvas",
  "signatures.kinds": "tips:names.signedSteps",
  "signatures.image": "tips:names.signatureImage",
  "maintenance.mtbf": "tips:names.mtbf",
  "maintenance.oee.period": "tips:names.period",
  "maintenance.oee.table": "tips:names.results",
  "tools.where": "tips:names.toolPlace",
  "tool.history": "tips:names.history",
  "sales.pricingRules": "tips:names.pricingRules",
  "quality.scar.request": "tips:names.scarRequest",
  "quality.scar.decide": "tips:names.decision",
  "quality.risk.actions": "tips:names.riskActions",
  "quality.fmea.rows": "tips:names.fmeaRows",
  "quality.document.revision": "tips:names.revision",
  "people.suggestions.scope": "tips:names.ideas",
  "people.contractors.onSite": "tips:names.onSite",
};

/**
 * Every screen's hints, in reading order (ids from tip-pages.ts). A step
 * whose control is not on the screen (no right to it, an app off, a phone
 * layout) is left out, so each set starts with, or has, one on something
 * the screen always shows: its title, its open tab or its heading.
 */
export const TIP_SETS: Record<string, readonly TipStep[]> = {
  home: [
    { anchor: "shell.rail", text: "tips:sets.home.rail" },
    { anchor: "shell.search", text: "tips:sets.home.search" },
    { anchor: "home.widgets", text: "tips:sets.home.widgets" },
  ],
  myWork: [{ anchor: "page.tabs", text: "tips:sets.myWork.tabs" }],
  inbox: [
    { anchor: "page.title", text: "tips:sets.inbox.tabs" },
    { anchor: "inbox.toolbar", text: "tips:sets.inbox.toolbar" },
  ],
  projects: [
    { anchor: "page.title", text: "tips:sets.projects.screen" },
    { anchor: "page.primary", text: "tips:sets.projects.new" },
  ],
  board: [
    { anchor: "page.tabs", text: "tips:sets.board.views" },
    { anchor: "board.addTask", text: "tips:sets.board.add" },
    { anchor: "board.filters", text: "tips:sets.board.filters" },
  ],
  backlog: [
    { anchor: "page.tabs", text: "tips:sets.backlog.views" },
    { anchor: "board.filters", text: "tips:sets.backlog.filters" },
  ],
  task: [
    { anchor: "page.title", text: "tips:sets.task.screen" },
    { anchor: "task.title", text: "tips:sets.task.title" },
    { anchor: "task.properties", text: "tips:sets.task.properties" },
    { anchor: "task.activity", text: "tips:sets.task.activity" },
  ],
  pages: [
    { anchor: "page.title", text: "tips:sets.pages.screen" },
    { anchor: "page.primary", text: "tips:sets.pages.new" },
  ],
  page: [
    { anchor: "page.title", text: "tips:sets.page.screen" },
    { anchor: "page.editor", text: "tips:sets.page.editor" },
  ],
  whiteboards: [
    { anchor: "page.title", text: "tips:sets.whiteboards.screen" },
    { anchor: "page.primary", text: "tips:sets.whiteboards.new" },
  ],
  whiteboard: [
    { anchor: "page.title", text: "tips:sets.whiteboard.screen" },
    { anchor: "whiteboard.toolbar", text: "tips:sets.whiteboard.toolbar" },
  ],
  settings: [
    { anchor: "settings.heading", text: "tips:sets.settings.screen" },
    { anchor: "settings.search", text: "tips:sets.settings.search" },
    { anchor: "settings.nav", text: "tips:sets.settings.nav" },
  ],
  inspections: [
    { anchor: "page.title", text: "tips:sets.inspections.screen" },
    { anchor: "inspections.manage", text: "tips:sets.inspections.new" },
  ],
  inspection: [{ anchor: "page.title", text: "tips:sets.inspection.page" }],
  apps: [
    { anchor: "page.title", text: "tips:sets.projectApps.screen" },
    { anchor: "page.apps", text: "tips:sets.projectApps.frame" },
  ],
  "settings.groups": [
    { anchor: "settings.heading", text: "tips:sets.settingsGroups.screen" },
    { anchor: "groups.add", text: "tips:sets.settingsGroups.add" },
    { anchor: "groups.list", text: "tips:sets.settingsGroups.assign" },
  ],
  "settings.getStarted": [
    { anchor: "settings.heading", text: "tips:sets.settingsGetStarted.screen" },
    { anchor: "hub.progress", text: "tips:sets.settingsGetStarted.progress" },
  ],
  "settings.extensions": [
    { anchor: "settings.heading", text: "tips:sets.settingsExtensions.screen" },
    { anchor: "extensions.add", text: "tips:sets.settingsExtensions.add" },
    { anchor: "extensions.how", text: "tips:sets.settingsExtensions.token" },
  ],
  "settings.automation": [
    { anchor: "settings.heading", text: "tips:sets.settingsAutomation.screen" },
    { anchor: "automation.newRule", text: "tips:sets.settingsAutomation.new" },
    {
      anchor: "automation.switchOn",
      text: "tips:sets.settingsAutomation.templates",
    },
    {
      anchor: "automation.history",
      text: "tips:sets.settingsAutomation.history",
    },
  ],
  "settings.signInSecurity": [
    { anchor: "settings.heading", text: "tips:sets.settingsSignIn.screen" },
    { anchor: "security.idleLock", text: "tips:sets.settingsSignIn.idleLock" },
    { anchor: "security.domains", text: "tips:sets.settingsSignIn.domains" },
  ],
  "settings.printing": [
    { anchor: "settings.heading", text: "tips:sets.settingsPrinting.screen" },
    { anchor: "printing.tabs", text: "tips:sets.settingsPrinting.tabs" },
    {
      anchor: "printing.document",
      text: "tips:sets.settingsPrinting.document",
    },
  ],
  "settings.labelDesigner": [
    { anchor: "settings.heading", text: "tips:sets.labelDesigner.screen" },
    { anchor: "designer.toolbar", text: "tips:sets.labelDesigner.toolbar" },
    { anchor: "designer.canvas", text: "tips:sets.labelDesigner.canvas" },
    { anchor: "designer.preview", text: "tips:sets.labelDesigner.preview" },
  ],
  "settings.signatures": [
    { anchor: "settings.heading", text: "tips:sets.settingsSignatures.screen" },
    { anchor: "signatures.kinds", text: "tips:sets.settingsSignatures.kinds" },
    { anchor: "signatures.image", text: "tips:sets.settingsSignatures.image" },
  ],
  "settings.oauthApps": [
    { anchor: "settings.heading", text: "tips:sets.settingsOAuthApps.screen" },
    { anchor: "oauthApps.list", text: "tips:sets.settingsOAuthApps.register" },
    {
      anchor: "oauthApps.endpoints",
      text: "tips:sets.settingsOAuthApps.endpoints",
    },
  ],
  assets: [
    { anchor: "page.title", text: "tips:sets.assets.screen" },
    { anchor: "page.primary", text: "tips:sets.assets.new" },
    { anchor: "page.search", text: "tips:sets.assets.search" },
  ],
  "assets.asset": [
    { anchor: "page.title", text: "tips:sets.assetsAsset.sections" },
  ],
  "items.items": [
    { anchor: "page.tab.items", text: "tips:sets.itemsItems.tab" },
    { anchor: "page.primary", text: "tips:sets.itemsItems.new" },
    { anchor: "page.search", text: "tips:sets.itemsItems.search" },
  ],
  "items.categories": [
    { anchor: "page.tab.categories", text: "tips:sets.itemsCategories.tab" },
    { anchor: "page.primary", text: "tips:sets.itemsCategories.new" },
  ],
  "items.changes": [
    { anchor: "page.tab.changes", text: "tips:sets.itemsChanges.tab" },
  ],
  "items.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.itemsSettings.tab" },
  ],
  "items.item": [
    { anchor: "page.tabs", text: "tips:sets.itemsItem.sections" },
    { anchor: "page.primary", text: "tips:sets.itemsItem.release" },
    { anchor: "page.tab.engineering", text: "tips:sets.itemsItem.engineering" },
  ],
  "inventory.stock": [
    { anchor: "page.tab.stock", text: "tips:sets.inventoryStock.tab" },
    { anchor: "page.primary", text: "tips:sets.inventoryStock.receive" },
    { anchor: "page.search", text: "tips:sets.inventoryStock.search" },
  ],
  "inventory.documents": [
    { anchor: "page.tab.documents", text: "tips:sets.inventoryDocuments.tab" },
    { anchor: "page.primary", text: "tips:sets.inventoryDocuments.new" },
  ],
  "inventory.movements": [
    { anchor: "page.tab.movements", text: "tips:sets.inventoryMovements.tab" },
  ],
  "inventory.counts": [
    { anchor: "page.tab.counts", text: "tips:sets.inventoryCounts.tab" },
    { anchor: "page.primary", text: "tips:sets.inventoryCounts.new" },
  ],
  "inventory.locations": [
    { anchor: "page.tab.locations", text: "tips:sets.inventoryLocations.tab" },
    { anchor: "page.primary", text: "tips:sets.inventoryLocations.new" },
  ],
  "inventory.kanban": [
    { anchor: "page.tab.kanban", text: "tips:sets.inventoryKanban.tab" },
    { anchor: "page.primary", text: "tips:sets.inventoryKanban.new" },
  ],
  "inventory.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.inventorySettings.tab" },
  ],
  "inventory.units": [
    { anchor: "page.tab.units", text: "tips:sets.inventoryUnits.tab" },
    { anchor: "page.primary", text: "tips:sets.inventoryUnits.new" },
    { anchor: "page.search", text: "tips:sets.inventoryUnits.views" },
  ],
  "inventory.unit": [
    { anchor: "page.title", text: "tips:sets.inventoryUnit.screen" },
    { anchor: "page.primary", text: "tips:sets.inventoryUnit.pack" },
    { anchor: "page.more", text: "tips:sets.inventoryUnit.more" },
  ],
  "inventory.count": [
    { anchor: "page.title", text: "tips:sets.inventoryCount.page" },
  ],
  "inventory.document": [
    { anchor: "page.title", text: "tips:sets.inventoryDocument.screen" },
    { anchor: "page.primary", text: "tips:sets.inventoryDocument.post" },
  ],
  "inventory.bin": [
    { anchor: "page.title", text: "tips:sets.inventoryBin.page" },
  ],
  "inventory.scan": [
    { anchor: "page.title", text: "tips:sets.inventoryScan.scanner" },
  ],
  "lots.lots": [
    { anchor: "page.tab.lots", text: "tips:sets.lotsLots.tab" },
    { anchor: "page.search", text: "tips:sets.lotsLots.search" },
    { anchor: "page.primary", text: "tips:sets.lotsLots.recall" },
  ],
  "lots.recalls": [
    { anchor: "page.tab.recalls", text: "tips:sets.lotsRecalls.tab" },
    { anchor: "page.primary", text: "tips:sets.lotsRecalls.recall" },
  ],
  "lots.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.lotsSettings.tab" },
  ],
  "lots.lot": [{ anchor: "page.tabs", text: "tips:sets.lotsLot.sections" }],
  "lots.recall": [{ anchor: "page.title", text: "tips:sets.lotsRecall.page" }],
  readDocument: [{ anchor: "page.title", text: "tips:sets.readDocument.page" }],
  "maintenance.orders": [
    { anchor: "page.tab.orders", text: "tips:sets.maintenanceOrders.tab" },
    { anchor: "page.primary", text: "tips:sets.maintenanceOrders.new" },
    { anchor: "page.search", text: "tips:sets.maintenanceOrders.search" },
  ],
  "maintenance.plans": [
    { anchor: "page.tab.plans", text: "tips:sets.maintenancePlans.tab" },
    { anchor: "page.primary", text: "tips:sets.maintenancePlans.new" },
  ],
  "maintenance.workCenters": [
    {
      anchor: "page.tab.workCenters",
      text: "tips:sets.maintenanceWorkCenters.tab",
    },
    { anchor: "page.primary", text: "tips:sets.maintenanceWorkCenters.new" },
  ],
  "maintenance.machines": [
    { anchor: "page.tab.machines", text: "tips:sets.maintenanceMachines.tab" },
    { anchor: "page.primary", text: "tips:sets.maintenanceMachines.new" },
  ],
  "maintenance.processes": [
    {
      anchor: "page.tab.processes",
      text: "tips:sets.maintenanceProcesses.tab",
    },
    { anchor: "page.primary", text: "tips:sets.maintenanceProcesses.new" },
  ],
  "maintenance.failureModes": [
    {
      anchor: "page.tab.failureModes",
      text: "tips:sets.maintenanceFailureModes.tab",
    },
  ],
  "maintenance.tools": [
    { anchor: "page.tab.tools", text: "tips:sets.maintenanceTools.tab" },
    { anchor: "page.primary", text: "tips:sets.maintenanceTools.new" },
    { anchor: "tools.where", text: "tips:sets.maintenanceTools.where" },
  ],
  "maintenance.tool": [
    { anchor: "page.title", text: "tips:sets.maintenanceTool.screen" },
    { anchor: "page.primary", text: "tips:sets.maintenanceTool.lend" },
    { anchor: "tool.history", text: "tips:sets.maintenanceTool.history" },
  ],
  "maintenance.kpis": [
    { anchor: "page.tab.kpis", text: "tips:sets.maintenanceKpis.tab" },
    { anchor: "maintenance.mtbf", text: "tips:sets.maintenanceKpis.mtbf" },
  ],
  "maintenance.oee": [
    { anchor: "page.tab.oee", text: "tips:sets.maintenanceOee.tab" },
    {
      anchor: "maintenance.oee.period",
      text: "tips:sets.maintenanceOee.period",
    },
    { anchor: "maintenance.oee.table", text: "tips:sets.maintenanceOee.table" },
  ],
  "maintenance.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.maintenanceSettings.tab" },
  ],
  "maintenance.order": [
    { anchor: "page.tabs", text: "tips:sets.maintenanceOrder.sections" },
  ],
  "maintenance.plan": [
    { anchor: "page.title", text: "tips:sets.maintenancePlan.screen" },
    { anchor: "page.primary", text: "tips:sets.maintenancePlan.edit" },
  ],
  "maintenance.request": [
    { anchor: "page.title", text: "tips:sets.maintenanceRequest.form" },
  ],
  "maintenance.scoreboard": [
    { anchor: "page.title", text: "tips:sets.maintenanceScoreboard.page" },
  ],
  "maintenance.workCenter": [
    {
      anchor: "page.title",
      text: "tips:sets.maintenanceWorkCenter.sections",
    },
    { anchor: "page.primary", text: "tips:sets.maintenanceWorkCenter.new" },
  ],
  "production.orders": [
    { anchor: "page.tab.orders", text: "tips:sets.productionOrders.tab" },
    { anchor: "page.primary", text: "tips:sets.productionOrders.new" },
    { anchor: "page.more", text: "tips:sets.productionOrders.more" },
  ],
  "production.queue": [
    { anchor: "page.tab.queue", text: "tips:sets.productionQueue.tab" },
    { anchor: "page.primary", text: "tips:sets.productionQueue.floor" },
  ],
  "production.instructions": [
    {
      anchor: "page.tab.instructions",
      text: "tips:sets.productionInstructions.tab",
    },
    { anchor: "page.primary", text: "tips:sets.productionInstructions.new" },
  ],
  "production.dashboard": [
    { anchor: "page.tab.dashboard", text: "tips:sets.productionDashboard.tab" },
  ],
  "production.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.productionSettings.tab" },
  ],
  "production.batches": [
    { anchor: "page.tab.batches", text: "tips:sets.productionBatches.tab" },
    { anchor: "page.primary", text: "tips:sets.productionBatches.new" },
  ],
  "production.requests": [
    { anchor: "page.tab.requests", text: "tips:sets.productionRequests.tab" },
  ],
  "production.analysis": [
    { anchor: "page.tab.analysis", text: "tips:sets.productionAnalysis.tab" },
  ],
  "production.order": [
    { anchor: "page.tabs", text: "tips:sets.productionOrder.sections" },
    { anchor: "page.primary", text: "tips:sets.productionOrder.release" },
    { anchor: "page.tab.flow", text: "tips:sets.productionOrder.flow" },
  ],
  "production.floor": [
    { anchor: "page.title", text: "tips:sets.productionFloor.list" },
  ],
  "production.operation": [
    { anchor: "page.title", text: "tips:sets.productionOperation.controls" },
  ],
  "production.run": [
    { anchor: "page.title", text: "tips:sets.productionRun.page" },
  ],
  "production.unit": [
    { anchor: "page.title", text: "tips:sets.productionUnit.page" },
  ],
  "production.instruction": [
    { anchor: "page.tabs", text: "tips:sets.productionInstruction.sections" },
  ],
  "purchasing.orders": [
    { anchor: "page.tab.orders", text: "tips:sets.purchasingOrders.tab" },
    { anchor: "page.primary", text: "tips:sets.purchasingOrders.new" },
    { anchor: "page.search", text: "tips:sets.purchasingOrders.search" },
  ],
  "purchasing.requests": [
    { anchor: "page.tab.requests", text: "tips:sets.purchasingRequests.tab" },
    { anchor: "page.primary", text: "tips:sets.purchasingRequests.new" },
  ],
  "purchasing.returns": [
    { anchor: "page.tab.returns", text: "tips:sets.purchasingReturns.tab" },
  ],
  "purchasing.return": [
    { anchor: "page.title", text: "tips:sets.purchasingReturn.screen" },
    { anchor: "page.primary", text: "tips:sets.purchasingReturn.ship" },
  ],
  "purchasing.suppliers": [
    { anchor: "page.tab.suppliers", text: "tips:sets.purchasingSuppliers.tab" },
    { anchor: "page.primary", text: "tips:sets.purchasingSuppliers.new" },
  ],
  "purchasing.quotes": [
    { anchor: "page.tab.quotes", text: "tips:sets.purchasingQuotes.tab" },
    { anchor: "page.primary", text: "tips:sets.purchasingQuotes.new" },
  ],
  "purchasing.dashboard": [
    { anchor: "page.tab.dashboard", text: "tips:sets.purchasingDashboard.tab" },
  ],
  "purchasing.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.purchasingSettings.tab" },
  ],
  "purchasing.order": [
    { anchor: "page.title", text: "tips:sets.purchasingOrder.screen" },
    { anchor: "page.primary", text: "tips:sets.purchasingOrder.send" },
  ],
  "purchasing.quote": [
    { anchor: "page.title", text: "tips:sets.purchasingQuote.page" },
  ],
  "purchasing.rfq": [
    { anchor: "page.tabs", text: "tips:sets.purchasingRfq.sections" },
  ],
  "purchasing.bills": [
    { anchor: "page.tab.bills", text: "tips:sets.purchasingBills.tab" },
    { anchor: "page.primary", text: "tips:sets.purchasingBills.new" },
  ],
  "purchasing.bill": [
    { anchor: "page.primary", text: "tips:sets.purchasingBill.match" },
    { anchor: "page.tabs", text: "tips:sets.purchasingBill.sections" },
  ],
  "costing.variance": [
    { anchor: "page.tab.variance", text: "tips:sets.costingVariance.tab" },
  ],
  "costing.valuation": [
    { anchor: "page.tab.valuation", text: "tips:sets.costingValuation.tab" },
  ],
  "purchasing.supplier": [
    { anchor: "page.tabs", text: "tips:sets.purchasingSupplier.sections" },
    {
      anchor: "supplier.portalInvite",
      text: "tips:sets.purchasingSupplier.portal",
    },
  ],
  "quality.issues": [
    { anchor: "page.tab.issues", text: "tips:sets.qualityIssues.tab" },
    { anchor: "page.primary", text: "tips:sets.qualityIssues.new" },
  ],
  "quality.actions": [
    { anchor: "page.tab.actions", text: "tips:sets.qualityActions.tab" },
  ],
  "quality.gauges": [
    { anchor: "page.tab.gauges", text: "tips:sets.qualityGauges.tab" },
    { anchor: "page.primary", text: "tips:sets.qualityGauges.new" },
  ],
  "quality.dashboard": [
    { anchor: "page.tab.dashboard", text: "tips:sets.qualityDashboard.tab" },
  ],
  "quality.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.qualitySettings.tab" },
  ],
  "quality.issue": [
    { anchor: "page.title", text: "tips:sets.qualityIssue.sections" },
  ],
  "quality.gauge": [
    { anchor: "page.title", text: "tips:sets.qualityGauge.page" },
  ],
  "quality.inspections": [
    {
      anchor: "page.tab.inspections",
      text: "tips:sets.qualityInspections.tab",
    },
  ],
  "quality.plan": [
    { anchor: "page.title", text: "tips:sets.qualityPlan.screen" },
    {
      anchor: "page.primary",
      text: "tips:sets.qualityInspectionsPlan.activate",
    },
  ],
  "quality.lot": [
    { anchor: "page.title", text: "tips:sets.qualityInspectionsLot.page" },
  ],
  "quality.controlPlan": [
    { anchor: "page.title", text: "tips:sets.qualityControlPlan.page" },
  ],
  "quality.documents": [
    { anchor: "page.tab.documents", text: "tips:sets.qualityDocuments.tab" },
    { anchor: "quality.documents.new", text: "tips:sets.qualityDocuments.new" },
  ],
  "quality.document": [
    { anchor: "page.title", text: "tips:sets.qualityDocument.screen" },
    {
      anchor: "quality.document.revision",
      text: "tips:sets.qualityDocument.revision",
    },
  ],
  "quality.risks": [
    { anchor: "page.tab.risks", text: "tips:sets.qualityRisks.tab" },
  ],
  "quality.risk": [
    { anchor: "page.title", text: "tips:sets.qualityRisk.screen" },
    { anchor: "quality.risk.actions", text: "tips:sets.qualityRisk.actions" },
  ],
  "quality.fmea": [
    { anchor: "page.title", text: "tips:sets.qualityFmea.screen" },
    { anchor: "quality.fmea.rows", text: "tips:sets.qualityFmea.rows" },
  ],
  "quality.suppliers": [
    { anchor: "page.tab.suppliers", text: "tips:sets.qualitySuppliers.tab" },
  ],
  "quality.scar": [
    { anchor: "page.title", text: "tips:sets.qualityScar.screen" },
    { anchor: "quality.scar.request", text: "tips:sets.qualityScar.request" },
    { anchor: "page.primary", text: "tips:sets.qualityScar.link" },
    { anchor: "quality.scar.decide", text: "tips:sets.qualityScar.decide" },
  ],
  "quality.spc": [{ anchor: "page.tab.spc", text: "tips:sets.qualitySpc.tab" }],
  "costing.projects": [
    { anchor: "page.tab.projects", text: "tips:sets.costingProjects.tab" },
  ],
  "costing.expenses": [
    { anchor: "page.tab.expenses", text: "tips:sets.costingExpenses.tab" },
    { anchor: "page.primary", text: "tips:sets.costingExpenses.new" },
  ],
  "costing.rates": [
    { anchor: "page.tab.rates", text: "tips:sets.costingRates.tab" },
    { anchor: "page.primary", text: "tips:sets.costingRates.new" },
  ],
  "costing.exports": [
    { anchor: "page.tab.exports", text: "tips:sets.costingExports.tab" },
  ],
  "costing.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.costingSettings.tab" },
  ],
  "costing.project": [
    { anchor: "page.title", text: "tips:sets.costingProject.page" },
  ],
  "sales.orders": [
    { anchor: "page.tab.orders", text: "tips:sets.salesOrders.tab" },
    { anchor: "page.primary", text: "tips:sets.salesOrders.new" },
    { anchor: "page.search", text: "tips:sets.salesOrders.search" },
  ],
  "sales.quotes": [
    { anchor: "page.tab.quotes", text: "tips:sets.salesQuotes.tab" },
    { anchor: "page.primary", text: "tips:sets.salesQuotes.new" },
  ],
  "sales.invoices": [
    { anchor: "page.tab.invoices", text: "tips:sets.salesInvoices.tab" },
    { anchor: "page.primary", text: "tips:sets.salesInvoices.new" },
  ],
  "sales.customers": [
    { anchor: "page.tab.customers", text: "tips:sets.salesCustomers.tab" },
    { anchor: "page.primary", text: "tips:sets.salesCustomers.new" },
  ],
  "sales.pipeline": [
    { anchor: "page.tab.pipeline", text: "tips:sets.salesPipeline.tab" },
    { anchor: "page.primary", text: "tips:sets.salesPipeline.new" },
  ],
  "sales.prices": [
    { anchor: "page.tab.prices", text: "tips:sets.salesPrices.tab" },
    { anchor: "page.primary", text: "tips:sets.salesPrices.new" },
    { anchor: "sales.pricingRules", text: "tips:sets.salesPrices.rules" },
  ],
  "sales.dashboard": [
    { anchor: "page.tab.dashboard", text: "tips:sets.salesDashboard.tab" },
  ],
  "sales.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.salesSettings.tab" },
  ],
  "sales.customer": [
    { anchor: "page.tabs", text: "tips:sets.salesCustomer.sections" },
  ],
  "sales.order": [
    { anchor: "page.title", text: "tips:sets.salesOrder.screen" },
    { anchor: "page.primary", text: "tips:sets.salesOrder.confirm" },
  ],
  "sales.quote": [
    { anchor: "page.title", text: "tips:sets.salesQuote.screen" },
    { anchor: "page.primary", text: "tips:sets.salesQuote.send" },
  ],
  "sales.invoice": [
    { anchor: "page.title", text: "tips:sets.salesInvoice.screen" },
    { anchor: "page.primary", text: "tips:sets.salesInvoice.send" },
  ],
  "sales.priceList": [
    { anchor: "page.title", text: "tips:sets.salesPriceList.page" },
  ],
  "service.jobs": [
    { anchor: "page.tab.jobs", text: "tips:sets.serviceJobs.tab" },
    { anchor: "page.primary", text: "tips:sets.serviceJobs.new" },
    { anchor: "page.search", text: "tips:sets.serviceJobs.search" },
  ],
  "service.dispatch": [
    { anchor: "page.tab.dispatch", text: "tips:sets.serviceDispatch.tab" },
    { anchor: "page.primary", text: "tips:sets.serviceDispatch.new" },
  ],
  "service.units": [
    { anchor: "page.tab.units", text: "tips:sets.serviceUnits.tab" },
    { anchor: "page.primary", text: "tips:sets.serviceUnits.new" },
  ],
  "service.returns": [
    { anchor: "page.tab.returns", text: "tips:sets.serviceReturns.tab" },
    { anchor: "page.primary", text: "tips:sets.serviceReturns.new" },
  ],
  "service.customers": [
    { anchor: "page.tab.customers", text: "tips:sets.serviceCustomers.tab" },
    { anchor: "page.primary", text: "tips:sets.serviceCustomers.new" },
  ],
  "service.invoices": [
    { anchor: "page.tab.invoices", text: "tips:sets.serviceInvoices.tab" },
    { anchor: "page.primary", text: "tips:sets.serviceInvoices.new" },
  ],
  "service.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.serviceSettings.tab" },
  ],
  "service.job": [
    { anchor: "page.tabs", text: "tips:sets.serviceJob.sections" },
  ],
  "service.unit": [
    { anchor: "page.tabs", text: "tips:sets.serviceUnit.sections" },
  ],
  "service.return": [
    { anchor: "page.title", text: "tips:sets.serviceReturn.page" },
  ],
  "service.floor": [
    { anchor: "page.title", text: "tips:sets.serviceFloor.list" },
  ],
  "service.floorJob": [
    { anchor: "page.title", text: "tips:sets.serviceFloorJob.page" },
  ],
  "service.contracts": [
    { anchor: "page.tab.contracts", text: "tips:sets.serviceContracts.tab" },
    { anchor: "page.primary", text: "tips:sets.serviceContracts.new" },
    { anchor: "page.search", text: "tips:sets.serviceContracts.search" },
  ],
  "service.plans": [
    { anchor: "page.tab.plans", text: "tips:sets.servicePlans.tab" },
    { anchor: "page.primary", text: "tips:sets.servicePlans.new" },
  ],
  "service.contract": [
    { anchor: "page.title", text: "tips:sets.serviceContract.renew" },
    { anchor: "page.tabs", text: "tips:sets.serviceContract.sections" },
  ],
  "people.people": [
    { anchor: "page.tab.people", text: "tips:sets.peoplePeople.tab" },
    { anchor: "page.primary", text: "tips:sets.peoplePeople.profile" },
    { anchor: "page.search", text: "tips:sets.peoplePeople.search" },
  ],
  "people.skills": [
    { anchor: "page.tab.skills", text: "tips:sets.peopleSkills.tab" },
    { anchor: "page.primary", text: "tips:sets.peopleSkills.new" },
  ],
  "people.absences": [
    { anchor: "page.tab.absences", text: "tips:sets.peopleAbsences.tab" },
    { anchor: "page.primary", text: "tips:sets.peopleAbsences.new" },
  ],
  "people.attendance": [
    { anchor: "page.tab.attendance", text: "tips:sets.peopleAttendance.tab" },
    { anchor: "page.primary", text: "tips:sets.peopleAttendance.clock" },
  ],
  "people.weeks": [
    { anchor: "page.tab.weeks", text: "tips:sets.peopleWeeks.tab" },
  ],
  "people.contractors": [
    { anchor: "page.tab.contractors", text: "tips:sets.peopleContractors.tab" },
    { anchor: "page.primary", text: "tips:sets.peopleContractors.new" },
    {
      anchor: "people.contractors.onSite",
      text: "tips:sets.peopleContractors.onSite",
    },
  ],
  "people.suggestions": [
    { anchor: "page.tab.suggestions", text: "tips:sets.peopleSuggestions.tab" },
    { anchor: "page.primary", text: "tips:sets.peopleSuggestions.new" },
    {
      anchor: "people.suggestions.scope",
      text: "tips:sets.peopleSuggestions.review",
    },
  ],
  "people.contractor": [
    { anchor: "page.title", text: "tips:sets.peopleContractor.page" },
  ],
  "training.my": [{ anchor: "page.tab.my", text: "tips:sets.trainingMy.tab" }],
  "training.courses": [
    { anchor: "page.tab.courses", text: "tips:sets.trainingCourses.tab" },
    { anchor: "page.primary", text: "tips:sets.trainingCourses.new" },
    { anchor: "page.search", text: "tips:sets.trainingCourses.search" },
  ],
  "training.course": [
    { anchor: "page.tabs", text: "tips:sets.trainingCourse.tabs" },
  ],
  "training.learn": [
    { anchor: "page.title", text: "tips:sets.trainingLearn.page" },
  ],
  "people.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.peopleSettings.tab" },
  ],
  "people.person": [
    { anchor: "page.tabs", text: "tips:sets.peoplePerson.sections" },
  ],
  "people.skill": [
    { anchor: "page.title", text: "tips:sets.peopleSkill.page" },
  ],
  "people.clock": [
    { anchor: "page.title", text: "tips:sets.peopleClock.clock" },
  ],
  "scheduling.timeline": [
    { anchor: "page.tab.timeline", text: "tips:sets.schedulingTimeline.tab" },
    { anchor: "page.primary", text: "tips:sets.schedulingTimeline.plan" },
  ],
  "scheduling.board": [
    { anchor: "page.tab.board", text: "tips:sets.schedulingBoard.tab" },
  ],
  "scheduling.staffing": [
    { anchor: "page.tab.staffing", text: "tips:sets.schedulingStaffing.tab" },
    { anchor: "page.primary", text: "tips:sets.schedulingStaffing.copy" },
  ],
  "scheduling.capacity": [
    { anchor: "page.tab.capacity", text: "tips:sets.schedulingCapacity.tab" },
  ],
  "scheduling.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.schedulingSettings.tab" },
  ],
  "planning.worklist": [
    { anchor: "page.tab.worklist", text: "tips:sets.planningWorklist.tab" },
    { anchor: "page.primary", text: "tips:sets.planningWorklist.run" },
  ],
  "planning.planned": [
    { anchor: "page.tab.planned", text: "tips:sets.planningPlanned.tab" },
  ],
  "planning.grids": [
    { anchor: "page.tab.grids", text: "tips:sets.planningGrids.tab" },
  ],
  "planning.forecast": [
    { anchor: "page.tab.forecast", text: "tips:sets.planningForecast.tab" },
    { anchor: "page.primary", text: "tips:sets.planningForecast.add" },
  ],
  "planning.outbound": [
    { anchor: "page.tab.outbound", text: "tips:sets.planningOutbound.tab" },
  ],
  "planning.runs": [
    { anchor: "page.tab.runs", text: "tips:sets.planningRuns.tab" },
  ],
  "planning.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.planningSettings.tab" },
  ],
  list: [
    { anchor: "page.tabs", text: "tips:sets.list.views" },
    { anchor: "board.filters", text: "tips:sets.list.filters" },
  ],
  calendar: [
    { anchor: "page.tab.view:calendar", text: "tips:sets.calendar.tab" },
    { anchor: "board.filters", text: "tips:sets.calendar.filters" },
  ],
  gantt: [
    { anchor: "page.tab.view:gantt", text: "tips:sets.gantt.tab" },
    { anchor: "board.filters", text: "tips:sets.gantt.filters" },
  ],
  spreadsheet: [
    { anchor: "page.tab.view:spreadsheet", text: "tips:sets.spreadsheet.tab" },
    { anchor: "board.filters", text: "tips:sets.spreadsheet.filters" },
  ],
  cycles: [
    { anchor: "page.tab.section:cycles", text: "tips:sets.cycles.tab" },
    { anchor: "page.primary", text: "tips:sets.cycles.new" },
  ],
  cycle: [
    { anchor: "page.title", text: "tips:sets.cycle.screen" },
    { anchor: "board.filters", text: "tips:sets.cycle.filters" },
  ],
  modules: [
    { anchor: "page.tab.section:modules", text: "tips:sets.modules.tab" },
    { anchor: "page.primary", text: "tips:sets.modules.new" },
  ],
  module: [
    { anchor: "page.title", text: "tips:sets.module.screen" },
    { anchor: "board.filters", text: "tips:sets.module.filters" },
  ],
  projectViews: [
    { anchor: "page.tab.section:views", text: "tips:sets.projectViews.tab" },
    { anchor: "page.primary", text: "tips:sets.projectViews.new" },
  ],
  projectView: [
    { anchor: "page.title", text: "tips:sets.projectView.screen" },
    { anchor: "board.filters", text: "tips:sets.projectView.filters" },
  ],
  intake: [
    { anchor: "page.tab.section:intake", text: "tips:sets.intake.tab" },
    { anchor: "page.primary", text: "tips:sets.intake.new" },
  ],
  updates: [
    { anchor: "page.tab.section:updates", text: "tips:sets.updates.tab" },
    { anchor: "page.primary", text: "tips:sets.updates.new" },
  ],
  projectAnalytics: [
    {
      anchor: "page.tab.section:analytics",
      text: "tips:sets.projectAnalytics.tab",
    },
  ],
  projectArchives: [
    { anchor: "page.title", text: "tips:sets.projectArchives.screen" },
  ],
  analytics: [
    { anchor: "page.title", text: "tips:sets.analytics.screen" },
    { anchor: "page.tabs", text: "tips:sets.analytics.tabs" },
  ],
  agents: [
    { anchor: "page.tab.agents", text: "tips:sets.agents.tab" },
    { anchor: "page.title", text: "tips:sets.agents.screen" },
  ],
  ask: [{ anchor: "page.title", text: "tips:sets.ask.screen" }],
  archives: [
    { anchor: "page.title", text: "tips:sets.archives.screen" },
    { anchor: "page.tabs", text: "tips:sets.archives.tabs" },
  ],
  drafts: [
    { anchor: "page.title", text: "tips:sets.drafts.screen" },
    { anchor: "page.primary", text: "tips:sets.drafts.new" },
  ],
  files: [
    { anchor: "page.title", text: "tips:sets.files.screen" },
    { anchor: "page.search", text: "tips:sets.files.search" },
  ],
  profile: [
    { anchor: "page.title", text: "tips:sets.profile.screen" },
    { anchor: "page.tabs", text: "tips:sets.profile.tabs" },
  ],
  search: [{ anchor: "page.title", text: "tips:sets.search.screen" }],
  stickies: [
    { anchor: "page.title", text: "tips:sets.stickies.screen" },
    { anchor: "page.primary", text: "tips:sets.stickies.new" },
  ],
  views: [
    { anchor: "page.title", text: "tips:sets.views.screen" },
    { anchor: "views.tabs", text: "tips:sets.views.tabs" },
    { anchor: "board.filters", text: "tips:sets.views.filters" },
  ],
  "quality.drawing": [
    { anchor: "page.title", text: "tips:sets.qualityDrawing.screen" },
    { anchor: "page.primary", text: "tips:sets.qualityDrawing.plan" },
  ],
  "quality.study": [
    { anchor: "page.title", text: "tips:sets.qualityStudy.screen" },
  ],
  invitations: [{ anchor: "page.title", text: "tips:sets.invitations.screen" }],
  "inventory.picking": [
    { anchor: "page.tab.picking", text: "tips:sets.inventoryPicking.tab" },
  ],
  "costing.billing": [
    { anchor: "page.tab.billing", text: "tips:sets.costingBilling.tab" },
  ],
  "configurator.families": [
    { anchor: "page.tab.families", text: "tips:sets.configurator.families" },
  ],
  "configurator.materials": [
    { anchor: "page.tab.materials", text: "tips:sets.configurator.materials" },
  ],
  "configurator.substances": [
    {
      anchor: "page.tab.substances",
      text: "tips:sets.configurator.substances",
    },
  ],
  "configurator.reviews": [
    { anchor: "page.tab.reviews", text: "tips:sets.configurator.reviews" },
  ],
  "settings.account.information": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.accountInformation",
    },
  ],
  "settings.account.preferences": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.accountPreferences",
    },
  ],
  "settings.account.notifications": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.accountNotifications",
    },
  ],
  "settings.account.security": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.accountSecurity",
    },
  ],
  "settings.account.developer": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.accountDeveloper",
    },
  ],
  "settings.account.slack": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.accountSlack",
    },
  ],
  "settings.general": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.general" },
  ],
  "settings.members": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.members" },
  ],
  "settings.labels": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.labels" },
  ],
  "settings.numbering": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.numbering" },
  ],
  "settings.roles": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.roles" },
  ],
  "settings.billing": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.billing" },
  ],
  "settings.exports": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.exports" },
  ],
  "settings.backups": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.backups" },
  ],
  "settings.trash": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.trash" },
  ],
  "settings.approvals": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.approvals" },
  ],
  "settings.ai": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.ai" },
  ],
  "settings.aiGovernance": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.aiGovernance",
    },
  ],
  "settings.aiSkills": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.aiSkills" },
  ],
  "settings.aiMemory": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.aiMemory" },
  ],
  "settings.agents": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.agents" },
  ],
  "settings.auditLog": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.auditLog" },
  ],
  "settings.webhooks": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.webhooks" },
  ],
  "settings.webhook": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.webhook" },
  ],
  "settings.sharedDevices": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.sharedDevices",
    },
  ],
  "settings.sites": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.sites" },
  ],
  "settings.units": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.units" },
  ],
  "settings.slack": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.slack" },
  ],
  "settings.module": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.module" },
  ],
  "settings.project": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.project" },
  ],
  "settings.project.general": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectGeneral",
    },
  ],
  "settings.project.features": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectFeatures",
    },
  ],
  "settings.project.workflow": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectWorkflow",
    },
  ],
  "settings.project.estimates": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectEstimates",
    },
  ],
  "settings.project.intake": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectIntake",
    },
  ],
  "settings.project.integrations": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectIntegrations",
    },
  ],
  "settings.project.visibility": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectVisibility",
    },
  ],
  "settings.project.inspections": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectInspections",
    },
  ],
  "settings.project.wallboards": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectWallboards",
    },
  ],
  "settings.project.trash": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.projectTrash",
    },
  ],
  "settings.instance.general": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceGeneral",
    },
  ],
  "settings.instance.health": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceHealth",
    },
  ],
  "settings.instance.authentication": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceAuthentication",
    },
  ],
  "settings.instance.email": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceEmail",
    },
  ],
  "settings.instance.integrations": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceIntegrations",
    },
  ],
  "settings.instance.ai": [
    { anchor: "settings.heading", text: "tips:sets.settingsPages.instanceAi" },
  ],
  "settings.instance.workspaces": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceWorkspaces",
    },
  ],
  "settings.instance.users": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceUsers",
    },
  ],
  "settings.instance.publicBoards": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instancePublicBoards",
    },
  ],
  "settings.instance.admins": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceAdmins",
    },
  ],
  "settings.instance.feedback": [
    {
      anchor: "settings.heading",
      text: "tips:sets.settingsPages.instanceFeedback",
    },
  ],
};
