// The page tours: one short tour per page or module tab (ids from
// tip-pages.ts plus the open tab). A step whose control is not on the screen
// (no right to it, an app off, a phone layout) is left out, and a tour with
// no step left does not start.

export type TipStep = {
  /** A data-tip value on the page ("page.primary", "board.addTask" …). */
  anchor: string;
  /** Static i18n key; <b>…</b> marks the control's name. */
  text: string;
};

export const TIP_SETS: Record<string, readonly TipStep[]> = {
  home: [
    { anchor: "shell.rail", text: "tips:sets.home.rail" },
    { anchor: "shell.search", text: "tips:sets.home.search" },
    { anchor: "home.widgets", text: "tips:sets.home.widgets" },
  ],
  myWork: [{ anchor: "page.tabs", text: "tips:sets.myWork.tabs" }],
  inbox: [{ anchor: "page.tabs", text: "tips:sets.inbox.tabs" }],
  projects: [{ anchor: "page.primary", text: "tips:sets.projects.new" }],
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
    { anchor: "task.title", text: "tips:sets.task.title" },
    { anchor: "task.properties", text: "tips:sets.task.properties" },
    { anchor: "task.activity", text: "tips:sets.task.activity" },
  ],
  pages: [{ anchor: "page.primary", text: "tips:sets.pages.new" }],
  page: [{ anchor: "page.editor", text: "tips:sets.page.editor" }],
  whiteboards: [{ anchor: "page.primary", text: "tips:sets.whiteboards.new" }],
  whiteboard: [
    { anchor: "whiteboard.toolbar", text: "tips:sets.whiteboard.toolbar" },
  ],
  settings: [
    { anchor: "settings.search", text: "tips:sets.settings.search" },
    { anchor: "settings.nav", text: "tips:sets.settings.nav" },
  ],
  inspections: [{ anchor: "page.primary", text: "tips:sets.inspections.new" }],
  inspection: [{ anchor: "page.title", text: "tips:sets.inspection.page" }],
  apps: [{ anchor: "page.apps", text: "tips:sets.projectApps.frame" }],
  "settings.groups": [
    { anchor: "groups.add", text: "tips:sets.settingsGroups.add" },
    { anchor: "groups.list", text: "tips:sets.settingsGroups.assign" },
  ],
  "settings.getStarted": [
    { anchor: "hub.progress", text: "tips:sets.settingsGetStarted.progress" },
  ],
  "settings.extensions": [
    { anchor: "extensions.add", text: "tips:sets.settingsExtensions.add" },
    { anchor: "extensions.how", text: "tips:sets.settingsExtensions.token" },
  ],
  "settings.automation": [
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
    { anchor: "security.idleLock", text: "tips:sets.settingsSignIn.idleLock" },
    { anchor: "security.domains", text: "tips:sets.settingsSignIn.domains" },
  ],
  // Printing and electronic signatures.
  "settings.printing": [
    { anchor: "printing.tabs", text: "tips:sets.settingsPrinting.tabs" },
    {
      anchor: "printing.document",
      text: "tips:sets.settingsPrinting.document",
    },
  ],
  "settings.labelDesigner": [
    { anchor: "designer.toolbar", text: "tips:sets.labelDesigner.toolbar" },
    { anchor: "designer.canvas", text: "tips:sets.labelDesigner.canvas" },
    { anchor: "designer.preview", text: "tips:sets.labelDesigner.preview" },
  ],
  "settings.signatures": [
    { anchor: "signatures.kinds", text: "tips:sets.settingsSignatures.kinds" },
    { anchor: "signatures.image", text: "tips:sets.settingsSignatures.image" },
  ],
  "settings.oauthApps": [
    { anchor: "oauthApps.list", text: "tips:sets.settingsOAuthApps.register" },
    {
      anchor: "oauthApps.endpoints",
      text: "tips:sets.settingsOAuthApps.endpoints",
    },
  ],
  assets: [
    { anchor: "page.primary", text: "tips:sets.assets.new" },
    { anchor: "page.search", text: "tips:sets.assets.search" },
  ],
  "assets.asset": [
    { anchor: "page.tabs", text: "tips:sets.assetsAsset.sections" },
  ],
  "items.items": [
    { anchor: "page.intro", text: "tips:sets.itemsItems.intro" },
    { anchor: "page.primary", text: "tips:sets.itemsItems.new" },
    { anchor: "page.search", text: "tips:sets.itemsItems.search" },
  ],
  "items.categories": [
    { anchor: "page.primary", text: "tips:sets.itemsCategories.new" },
  ],
  "items.changes": [
    { anchor: "page.tab.changes", text: "tips:sets.itemsChanges.tab" },
  ],
  "items.files": [
    { anchor: "page.tab.files", text: "tips:sets.itemsFiles.tab" },
  ],
  "items.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.itemsSettings.tab" },
  ],
  "items.item": [
    { anchor: "page.tabs", text: "tips:sets.itemsItem.sections" },
    { anchor: "page.primary", text: "tips:sets.itemsItem.release" },
    { anchor: "page.tab.engineering", text: "tips:sets.itemsItem.engineering" },
  ],
  // Configurator and engineering.
  configurator: [
    { anchor: "page.tab.families", text: "tips:sets.configurator.families" },
    { anchor: "page.tab.materials", text: "tips:sets.configurator.materials" },
    { anchor: "page.tab.reviews", text: "tips:sets.configurator.reviews" },
  ],
  "inventory.stock": [
    { anchor: "page.intro", text: "tips:sets.inventoryStock.intro" },
    { anchor: "page.primary", text: "tips:sets.inventoryStock.receive" },
    { anchor: "page.search", text: "tips:sets.inventoryStock.search" },
  ],
  "inventory.documents": [
    { anchor: "page.primary", text: "tips:sets.inventoryDocuments.new" },
  ],
  "inventory.movements": [
    { anchor: "page.tab.movements", text: "tips:sets.inventoryMovements.tab" },
  ],
  "inventory.counts": [
    { anchor: "page.primary", text: "tips:sets.inventoryCounts.new" },
  ],
  "inventory.locations": [
    { anchor: "page.primary", text: "tips:sets.inventoryLocations.new" },
  ],
  "inventory.kanban": [
    { anchor: "page.primary", text: "tips:sets.inventoryKanban.new" },
  ],
  "inventory.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.inventorySettings.tab" },
  ],
  // Handling units.
  "inventory.units": [
    { anchor: "page.primary", text: "tips:sets.inventoryUnits.new" },
    { anchor: "page.search", text: "tips:sets.inventoryUnits.views" },
  ],
  "inventory.unit": [
    { anchor: "page.primary", text: "tips:sets.inventoryUnit.pack" },
    { anchor: "page.more", text: "tips:sets.inventoryUnit.more" },
  ],
  "inventory.count": [
    { anchor: "page.title", text: "tips:sets.inventoryCount.page" },
  ],
  "inventory.document": [
    { anchor: "page.primary", text: "tips:sets.inventoryDocument.post" },
  ],
  "inventory.bin": [
    { anchor: "page.title", text: "tips:sets.inventoryBin.page" },
  ],
  "inventory.scan": [
    { anchor: "page.title", text: "tips:sets.inventoryScan.scanner" },
  ],
  "lots.lots": [
    { anchor: "page.intro", text: "tips:sets.lotsLots.intro" },
    { anchor: "page.search", text: "tips:sets.lotsLots.search" },
    { anchor: "page.primary", text: "tips:sets.lotsLots.recall" },
  ],
  "lots.recalls": [
    { anchor: "page.primary", text: "tips:sets.lotsRecalls.recall" },
  ],
  "lots.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.lotsSettings.tab" },
  ],
  "lots.lot": [{ anchor: "page.tabs", text: "tips:sets.lotsLot.sections" }],
  "lots.recall": [{ anchor: "page.title", text: "tips:sets.lotsRecall.page" }],
  readDocument: [{ anchor: "page.title", text: "tips:sets.readDocument.page" }],
  "maintenance.orders": [
    { anchor: "page.intro", text: "tips:sets.maintenanceOrders.intro" },
    { anchor: "page.primary", text: "tips:sets.maintenanceOrders.new" },
    { anchor: "page.search", text: "tips:sets.maintenanceOrders.search" },
  ],
  "maintenance.plans": [
    { anchor: "page.primary", text: "tips:sets.maintenancePlans.new" },
  ],
  "maintenance.workCenters": [
    { anchor: "page.primary", text: "tips:sets.maintenanceWorkCenters.new" },
  ],
  "maintenance.machines": [
    { anchor: "page.primary", text: "tips:sets.maintenanceMachines.new" },
  ],
  "maintenance.processes": [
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
    { anchor: "page.primary", text: "tips:sets.maintenancePlan.edit" },
  ],
  "maintenance.request": [
    { anchor: "page.title", text: "tips:sets.maintenanceRequest.form" },
  ],
  "maintenance.scoreboard": [
    { anchor: "page.title", text: "tips:sets.maintenanceScoreboard.page" },
  ],
  "maintenance.workCenter": [
    { anchor: "page.primary", text: "tips:sets.maintenanceWorkCenter.new" },
    { anchor: "page.tabs", text: "tips:sets.maintenanceWorkCenter.sections" },
  ],
  "production.orders": [
    { anchor: "page.intro", text: "tips:sets.productionOrders.intro" },
    { anchor: "page.primary", text: "tips:sets.productionOrders.new" },
    { anchor: "page.more", text: "tips:sets.productionOrders.more" },
  ],
  "production.queue": [
    { anchor: "page.tab.queue", text: "tips:sets.productionQueue.tab" },
    { anchor: "page.primary", text: "tips:sets.productionQueue.floor" },
  ],
  "production.instructions": [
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
    { anchor: "page.intro", text: "tips:sets.purchasingOrders.intro" },
    { anchor: "page.primary", text: "tips:sets.purchasingOrders.new" },
    { anchor: "page.search", text: "tips:sets.purchasingOrders.search" },
  ],
  "purchasing.requests": [
    { anchor: "page.primary", text: "tips:sets.purchasingRequests.new" },
  ],
  // Supplier returns.
  "purchasing.returns": [
    { anchor: "page.tab.returns", text: "tips:sets.purchasingReturns.tab" },
  ],
  "purchasing.return": [
    { anchor: "page.primary", text: "tips:sets.purchasingReturn.ship" },
  ],
  "purchasing.suppliers": [
    { anchor: "page.primary", text: "tips:sets.purchasingSuppliers.new" },
  ],
  "purchasing.quotes": [
    { anchor: "page.primary", text: "tips:sets.purchasingQuotes.new" },
  ],
  "purchasing.dashboard": [
    { anchor: "page.tab.dashboard", text: "tips:sets.purchasingDashboard.tab" },
  ],
  "purchasing.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.purchasingSettings.tab" },
  ],
  "purchasing.order": [
    { anchor: "page.primary", text: "tips:sets.purchasingOrder.send" },
  ],
  "purchasing.quote": [
    { anchor: "page.title", text: "tips:sets.purchasingQuote.page" },
  ],
  "purchasing.rfq": [
    { anchor: "page.tabs", text: "tips:sets.purchasingRfq.sections" },
  ],
  // Supplier bills and the price variance.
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
    { anchor: "page.intro", text: "tips:sets.qualityIssues.intro" },
    { anchor: "page.primary", text: "tips:sets.qualityIssues.new" },
  ],
  "quality.actions": [
    { anchor: "page.tab.actions", text: "tips:sets.qualityActions.tab" },
  ],
  "quality.gauges": [
    { anchor: "page.primary", text: "tips:sets.qualityGauges.new" },
  ],
  "quality.dashboard": [
    { anchor: "page.tab.dashboard", text: "tips:sets.qualityDashboard.tab" },
  ],
  "quality.settings": [
    { anchor: "page.tab.settings", text: "tips:sets.qualitySettings.tab" },
  ],
  "quality.issue": [
    { anchor: "page.tabs", text: "tips:sets.qualityIssue.sections" },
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
    {
      anchor: "quality.documents.new",
      text: "tips:sets.qualityDocuments.new",
    },
  ],
  "quality.document": [
    {
      anchor: "quality.document.revision",
      text: "tips:sets.qualityDocument.revision",
    },
  ],
  "quality.risks": [
    { anchor: "page.tab.risks", text: "tips:sets.qualityRisks.tab" },
  ],
  "quality.risk": [
    { anchor: "quality.risk.actions", text: "tips:sets.qualityRisk.actions" },
  ],
  "quality.fmea": [
    { anchor: "quality.fmea.rows", text: "tips:sets.qualityFmea.rows" },
  ],
  "quality.suppliers": [
    { anchor: "page.tab.suppliers", text: "tips:sets.qualitySuppliers.tab" },
  ],
  "quality.scar": [
    { anchor: "quality.scar.request", text: "tips:sets.qualityScar.request" },
    { anchor: "page.primary", text: "tips:sets.qualityScar.link" },
    { anchor: "quality.scar.decide", text: "tips:sets.qualityScar.decide" },
  ],
  "quality.spc": [{ anchor: "page.tab.spc", text: "tips:sets.qualitySpc.tab" }],
  "costing.projects": [
    { anchor: "page.intro", text: "tips:sets.costingProjects.intro" },
    { anchor: "page.tab.projects", text: "tips:sets.costingProjects.tab" },
  ],
  "costing.expenses": [
    { anchor: "page.primary", text: "tips:sets.costingExpenses.new" },
  ],
  "costing.rates": [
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
    { anchor: "page.intro", text: "tips:sets.salesOrders.intro" },
    { anchor: "page.primary", text: "tips:sets.salesOrders.new" },
    { anchor: "page.search", text: "tips:sets.salesOrders.search" },
  ],
  "sales.quotes": [
    { anchor: "page.primary", text: "tips:sets.salesQuotes.new" },
  ],
  "sales.invoices": [
    { anchor: "page.primary", text: "tips:sets.salesInvoices.new" },
  ],
  "sales.customers": [
    { anchor: "page.primary", text: "tips:sets.salesCustomers.new" },
  ],
  "sales.pipeline": [
    { anchor: "page.primary", text: "tips:sets.salesPipeline.new" },
  ],
  "sales.prices": [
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
    { anchor: "page.primary", text: "tips:sets.salesOrder.confirm" },
  ],
  "sales.quote": [
    { anchor: "page.primary", text: "tips:sets.salesQuote.send" },
  ],
  "sales.invoice": [
    { anchor: "page.primary", text: "tips:sets.salesInvoice.send" },
  ],
  "sales.priceList": [
    { anchor: "page.title", text: "tips:sets.salesPriceList.page" },
  ],
  "service.jobs": [
    { anchor: "page.intro", text: "tips:sets.serviceJobs.intro" },
    { anchor: "page.primary", text: "tips:sets.serviceJobs.new" },
    { anchor: "page.search", text: "tips:sets.serviceJobs.search" },
  ],
  "service.dispatch": [
    { anchor: "page.primary", text: "tips:sets.serviceDispatch.new" },
  ],
  "service.units": [
    { anchor: "page.primary", text: "tips:sets.serviceUnits.new" },
  ],
  "service.returns": [
    { anchor: "page.primary", text: "tips:sets.serviceReturns.new" },
  ],
  "service.customers": [
    { anchor: "page.primary", text: "tips:sets.serviceCustomers.new" },
  ],
  "service.invoices": [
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
    { anchor: "page.primary", text: "tips:sets.serviceContracts.new" },
    { anchor: "page.search", text: "tips:sets.serviceContracts.search" },
  ],
  "service.plans": [
    { anchor: "page.primary", text: "tips:sets.servicePlans.new" },
  ],
  "service.contract": [
    { anchor: "page.title", text: "tips:sets.serviceContract.renew" },
    { anchor: "page.tabs", text: "tips:sets.serviceContract.sections" },
  ],
  "people.people": [
    { anchor: "page.intro", text: "tips:sets.peoplePeople.intro" },
    { anchor: "page.primary", text: "tips:sets.peoplePeople.profile" },
    { anchor: "page.search", text: "tips:sets.peoplePeople.search" },
  ],
  "people.skills": [
    { anchor: "page.primary", text: "tips:sets.peopleSkills.new" },
  ],
  "people.absences": [
    { anchor: "page.primary", text: "tips:sets.peopleAbsences.new" },
  ],
  "people.attendance": [
    { anchor: "page.primary", text: "tips:sets.peopleAttendance.clock" },
  ],
  "people.weeks": [
    { anchor: "page.tab.weeks", text: "tips:sets.peopleWeeks.tab" },
  ],
  "people.contractors": [
    { anchor: "page.primary", text: "tips:sets.peopleContractors.new" },
    {
      anchor: "people.contractors.onSite",
      text: "tips:sets.peopleContractors.onSite",
    },
  ],
  "people.suggestions": [
    { anchor: "page.primary", text: "tips:sets.peopleSuggestions.new" },
    {
      anchor: "people.suggestions.scope",
      text: "tips:sets.peopleSuggestions.review",
    },
  ],
  "people.contractor": [
    { anchor: "page.title", text: "tips:sets.peopleContractor.page" },
  ],
  // The Training app.
  "training.my": [{ anchor: "page.tab.my", text: "tips:sets.trainingMy.tab" }],
  "training.courses": [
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
    { anchor: "page.intro", text: "tips:sets.schedulingTimeline.intro" },
    { anchor: "page.tab.timeline", text: "tips:sets.schedulingTimeline.tab" },
    { anchor: "page.primary", text: "tips:sets.schedulingTimeline.plan" },
  ],
  "scheduling.board": [
    { anchor: "page.tab.board", text: "tips:sets.schedulingBoard.tab" },
  ],
  "scheduling.staffing": [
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
};
