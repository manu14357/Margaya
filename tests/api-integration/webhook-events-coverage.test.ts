import { eq } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import db, { schema } from "../../apps/api/src/database";
import {
  calibrationRecordTable,
  gaugeTable,
  inspectionChecklistTable,
  inspectionChecklistVersionTable,
  inspectionRunTable,
  qualityIssueLineTable,
  qualityIssueTable,
  registerItemTable,
  taskRegisterItemTable,
  workspaceAppTable,
} from "../../apps/api/src/database/schema";
import { publishEvent } from "../../apps/api/src/events";
import type { InspectionSection } from "../../apps/api/src/inspection/types";
import {
  WEBHOOK_SOURCE_EVENTS,
  webhookSourceFor,
} from "../../apps/api/src/webhook/catalog";
import {
  startWebhookDispatcher,
  stopWebhookDispatcher,
} from "../../apps/api/src/webhook/dispatch/dispatcher";
import { settleWebhookEnqueues } from "../../apps/api/src/webhook/dispatch/enqueue";
import { resetTestDatabase } from "./helpers/database";
import {
  deliveryRows,
  type Receiver,
  startReceiver,
  webhookScene,
} from "./helpers/webhooks";

let receiver: Receiver;

beforeAll(async () => {
  receiver = await startReceiver();
});

afterAll(async () => {
  await receiver.close();
  startWebhookDispatcher();
});

beforeEach(async () => {
  stopWebhookDispatcher();
  process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS = "true";
  await resetTestDatabase();
});

afterEach(() => {
  delete process.env.MARGAYA_ALLOW_PRIVATE_WEBHOOK_DESTINATIONS;
});

type Body = {
  event: string;
  project: { id: string } | null;
  actor: { id: string; name: string } | null;
  data: Record<string, unknown>;
  changes: Record<string, unknown> | null;
};

async function scene() {
  const s = await webhookScene();
  const webhook = await s.createWebhook(s.ada, { url: receiver.url() });
  const projectId = s.web.project.id;
  const task = await s.createTask();
  const other = await s.createTask({ number: 2, title: "Other" });
  const cycle = await s.insertCycle();
  const module = await s.insertModule();
  const { estimate, points } = await s.insertEstimate();
  const [page] = await db
    .insert(schema.pageTable)
    .values({ workspaceId: s.workspaceId, projectId, title: "Doc" })
    .returning();
  const [view] = await db
    .insert(schema.savedViewTable)
    .values({ workspaceId: s.workspaceId, projectId, name: "Board" })
    .returning();
  const [comment] = await db
    .insert(schema.activityTable)
    .values({
      taskId: task.id,
      type: "comment",
      userId: s.mia.id,
      content: "Looks good",
    })
    .returning();
  const [entry] = await db
    .insert(schema.timeEntryTable)
    .values({
      taskId: task.id,
      userId: s.mia.id,
      startTime: new Date(),
      duration: 60,
    })
    .returning();
  if (!page || !view || !comment || !entry) throw new Error("fixtures");
  const quality = await qualityFixtures(s, projectId, task.id);

  const user = s.mia.id;
  const onProject = { projectId, workspaceId: s.workspaceId, userId: user };
  const onTask = { taskId: task.id, projectId, userId: user };
  const onPage = {
    pageId: page.id,
    projectId,
    workspaceId: s.workspaceId,
    userId: user,
  };
  const onView = {
    viewId: view.id,
    projectId,
    workspaceId: s.workspaceId,
    userId: user,
    access: "workspace",
  };
  const label = { label: { name: "bug", color: "#ff0000" } };
  const relation = {
    id: "rel-1",
    sourceTaskId: task.id,
    targetTaskId: other.id,
    relationType: "blocks",
    taskId: task.id,
    projectId,
    userId: user,
    origin: "user",
    sourceTaskKey: "WEB-1",
    targetTaskKey: "WEB-2",
  };
  const link = {
    ...onTask,
    linkId: "link-1",
    url: "https://example.com",
    title: "Spec",
  };
  const attachment = {
    ...onTask,
    attachmentId: "att-1",
    filename: "a.png",
    size: 10,
    mimeType: "image/png",
  };
  const intake = {
    intakeItemId: "intake-1",
    taskId: task.id,
    projectId,
    workspaceId: s.workspaceId,
    userId: user,
  };
  const { run, issue, gone, gauge } = quality;
  // Shapes as inspection/runs.ts, quality/issues.ts, quality/gauges.ts and
  // quality/jobs.ts publish them.
  const onRun = {
    projectId,
    taskId: task.id,
    runId: run.id,
    userId: user,
    checklistName: "Bore check",
  };
  const onIssue = {
    workspaceId: s.workspaceId,
    projectId,
    taskId: issue.taskId,
    issueId: issue.id,
    number: issue.number,
    userId: user,
  };
  const calibration = {
    workspaceId: s.workspaceId,
    registerItemId: gauge.registerItemId,
    gaugeNumber: gauge.number,
    recordId: quality.record.id,
    result: "fail",
    taskId: quality.calibrationTask.id,
    userId: user,
  };

  const onChange = {
    workspaceId: s.workspaceId,
    changeRequestId: "change-1",
    number: "CR-0001",
    projectId,
    taskId: task.id,
    userId: user,
  };
  const onOrder = {
    workspaceId: s.workspaceId,
    projectId,
    taskId: task.id,
    userId: user,
    workOrder: { id: "order-1", number: "WO-00001", status: "in_progress" },
  };
  const onInvoice = {
    workspaceId: s.workspaceId,
    userId: user,
    record: {
      type: "sales_invoice",
      id: "invoice-1",
      number: "INV-00001",
      status: "sent",
    },
    customer: { id: "customer-1", number: "CU-00001", name: "Northwind" },
  };
  const onServiceJob = {
    workspaceId: s.workspaceId,
    projectId,
    taskId: task.id,
    userId: user,
    record: {
      type: "service_job",
      id: "job-1",
      number: "SJ-00001",
      status: "in_progress",
    },
    customer: { id: "customer-1", number: "CU-00001", name: "Northwind" },
  };
  const onQuote = {
    workspaceId: s.workspaceId,
    userId: user,
    record: {
      type: "sales_quote",
      id: "quote-1",
      number: "QT-00001",
      status: "sent",
    },
    customer: { id: "customer-1", number: "CU-00001", name: "Northwind" },
  };
  // Shapes as customer/customers.ts, sales-order/action.ts,
  // service-unit/service.ts, service-return/core.ts and schedule/lateness.ts
  // publish them.
  const buyer = { id: "customer-1", number: "CU-00001", name: "Northwind" };
  const onCustomer = {
    workspaceId: s.workspaceId,
    userId: user,
    customer: { ...buyer, status: "active" },
  };
  const onSalesOrder = {
    workspaceId: s.workspaceId,
    userId: user,
    record: {
      type: "sales_order",
      id: "sales-order-1",
      number: "SO-00001",
      status: "open",
    },
    customer: buyer,
  };
  const onUnit = {
    workspaceId: s.workspaceId,
    userId: user,
    record: {
      type: "service_unit",
      id: "unit-1",
      number: "SN-1001",
      status: "in_service",
    },
    customer: buyer,
  };
  const onReturn = {
    workspaceId: s.workspaceId,
    userId: user,
    record: {
      type: "service_return",
      id: "return-1",
      number: "RMA-00001",
      status: "received",
    },
    customer: buyer,
  };
  const onLateness = {
    ...onOrder,
    userId: null,
    schedule: {
      dueDate: "2026-12-10",
      projectedEnd: "2026-12-12T16:00:00.000Z",
    },
  };
  const atOperation = {
    ...onOrder,
    operation: { id: "op-1", name: "Weld", workCenterId: null },
  };
  const onInstruction = {
    workspaceId: s.workspaceId,
    instructionId: "instruction-1",
    number: "WI-00001",
    versionId: "version-2",
    version: 2,
    userId: user,
  };
  const onLot = {
    workspaceId: s.workspaceId,
    lotId: "lot-1",
    number: "B-00001",
    itemId: "item-1",
    userId: user,
  };
  const onRecall = {
    workspaceId: s.workspaceId,
    recallId: "recall-1",
    number: "RC-00001",
    title: "Brittle steel",
    status: "open",
    lots: 3,
    userId: user,
  };
  const onHours = {
    workspaceId: s.workspaceId,
    entryId: "attendance-1",
    personId: user,
    clockIn: "2026-12-01T06:00:00.000Z",
    clockOut: "2026-12-01T14:00:00.000Z",
    voided: false,
    userId: user,
  };
  const onAbsence = {
    workspaceId: s.workspaceId,
    absenceId: "absence-1",
    personId: user,
    startsOn: "2026-12-01",
    endsOn: "2026-12-03",
    userId: user,
  };
  const onHeldSkill = {
    workspaceId: s.workspaceId,
    memberSkillId: "held-1",
    personId: user,
    skillId: "skill-1",
    skillName: "TIG welding",
    level: 2,
    expiresOn: "2027-12-01",
    userId: user,
  };
  const onWeek = {
    workspaceId: s.workspaceId,
    weekId: "week-1",
    personId: user,
    weekStart: "2026-11-30",
    minutes: 2400,
    status: "submitted",
    userId: user,
  };
  const onPurchaseOrder = {
    workspaceId: s.workspaceId,
    purchaseOrderId: "po-1",
    number: "PO-00001",
    projectId: null,
    userId: user,
  };
  const onSupplier = {
    workspaceId: s.workspaceId,
    supplierId: "sup-1",
    number: "SU-00001",
    userId: user,
  };
  const onItem = {
    workspaceId: s.workspaceId,
    itemId: "item-1",
    number: "IT-00001",
    revision: "A",
    userId: user,
  };
  const onStockDocument = {
    workspaceId: s.workspaceId,
    documentId: "doc-1",
    number: "SD-00001",
    kind: "receipt",
    status: "posted",
    siteId: "site-1",
    toSiteId: null,
    itemIds: ["item-1"],
    userId: user,
  };
  const onCount = {
    workspaceId: s.workspaceId,
    countId: "count-1",
    number: "SC-00001",
    siteId: "site-1",
    userId: user,
  };
  const onRecord = {
    workspaceId: s.workspaceId,
    recordType: "purchase_order",
    recordId: "po-1",
    userId: user,
  };
  const onMaintenance = {
    workspaceId: s.workspaceId,
    orderId: "mo-1",
    taskId: task.id,
    projectId,
    userId: user,
  };
  const payloads: Record<string, Record<string, unknown>> = {
    "project.features_updated": {
      projectId,
      workspaceId: s.workspaceId,
      userId: user,
      enabled: ["intake"],
      disabled: [],
    },
    "project.automations_updated": {
      projectId,
      workspaceId: s.workspaceId,
      userId: user,
      changed: ["autoArchive"],
    },
    "project.archived": { projectId, workspaceId: s.workspaceId, userId: user },
    "project.unarchived": {
      projectId,
      workspaceId: s.workspaceId,
      userId: user,
    },
    "project.restored": {
      projectId,
      workspaceId: s.workspaceId,
      userId: user,
      taskCount: 1,
    },
    "publication.published": onProject,
    "publication.unpublished": onProject,
    "publication.updated": { ...onProject, changes: ["allowComments"] },
    "publication.link_rotated": onProject,
    "task.vote_changed": { ...onTask, value: 1, up: 2, down: 0 },
    "task.approval_requested": {
      ...onTask,
      requestId: "req-1",
      approverIds: [],
      requiredCount: 1,
      ordered: false,
      reason: "Sign-off before shipping",
    },
    "task.approval_decided": {
      ...onTask,
      requestId: "req-1",
      decision: "approved",
      comment: "Looks good",
      status: "approved",
    },
    "task.approval_resolved": {
      ...onTask,
      requestId: "req-1",
      outcome: "approved",
    },
    "task.approval_cancelled": { ...onTask, requestId: "req-1" },
    "task.reopened": {
      ...onTask,
      reason: "Torque out of range",
      fromColumnName: "Done",
      toColumnName: "Doing",
    },
    "column.created": {
      projectId,
      columnId: s.web.columns.todo.id,
      userId: user,
    },
    "column.updated": {
      projectId,
      columnId: s.web.columns.todo.id,
      userId: user,
      changed: ["name"],
    },
    "column.deleted": { projectId, columnId: "gone", userId: user },
    "task.created": { ...onTask, userId: "", currentUserId: user },
    "task.updated": onTask,
    "task.deleted": { ...onTask, title: "Fix login", status: "to-do" },
    "task.restored": { ...onTask, title: "Fix login", status: "to-do" },
    "task.purged": { ...onTask, title: "Fix login", status: "to-do" },
    "task.moved": {
      taskId: task.id,
      userId: user,
      fromProjectId: s.api.project.id,
      toProjectId: projectId,
      oldStatus: "to-do",
      newStatus: "to-do",
    },
    "task.status_changed": { ...onTask, oldStatus: "to-do", newStatus: "done" },
    "task.priority_changed": {
      ...onTask,
      oldPriority: "low",
      newPriority: "high",
    },
    "task.title_changed": { ...onTask, oldTitle: "a", newTitle: "b" },
    "task.description_changed": {
      ...onTask,
      oldDescription: null,
      newDescription: "x",
    },
    "task.due_date_changed": {
      ...onTask,
      oldDueDate: null,
      newDueDate: new Date("2026-10-10T00:00:00Z"),
    },
    "task.start_date_changed": {
      ...onTask,
      oldStartDate: null,
      newStartDate: new Date("2026-10-01T00:00:00Z"),
    },
    "task.parent_changed": {
      ...onTask,
      oldParent: null,
      newParent: { id: other.id, key: "WEB-2", title: "Other" },
    },
    "task.assignee_changed": {
      ...onTask,
      newAssigneeId: s.vic.id,
      newAssignee: "Vic",
    },
    "task.unassigned": {
      ...onTask,
      oldAssigneeId: s.vic.id,
      oldAssignee: "Vic",
    },
    "task.label_assigned": { ...onTask, ...label },
    "task.label_created": { ...onTask, ...label },
    "task.label_unassigned": { ...onTask, ...label },
    "task.label_deleted": { ...onTask, ...label },
    "task.estimate_changed": {
      ...onTask,
      oldPointId: null,
      newPointId: points[0]?.id,
      newValue: "1",
      newType: "points",
    },
    "task.cycle_changed": {
      ...onTask,
      oldCycleId: null,
      oldCycleName: null,
      newCycleId: cycle.id,
      newCycleName: cycle.name,
    },
    "task.archived": onTask,
    "task.unarchived": onTask,
    "task.copied": {
      ...onTask,
      sourceTaskId: other.id,
      sourceTaskKey: "WEB-2",
      sourceTaskTitle: "Other",
    },
    "task-relation.created": relation,
    "task-relation.deleted": relation,
    "task.link_created": link,
    "task.link_updated": {
      ...link,
      oldUrl: "https://old.example.com",
      oldTitle: null,
    },
    "task.link_deleted": link,
    "task.attachment_added": attachment,
    "task.attachment_removed": attachment,
    "task.automation_applied": {
      projectId,
      workspaceId: s.workspaceId,
      rule: "auto_close",
      taskIds: [task.id],
      count: 1,
    },
    "comment.created": { ...onTask, id: comment.id },
    "comment.updated": { ...onTask, id: comment.id },
    "comment.deleted": { ...onTask, id: comment.id },
    "reaction.added": { ...onTask, commentId: comment.id, emoji: "👍" },
    "reaction.removed": { ...onTask, commentId: null, emoji: "👍" },
    "time-entry.created": {
      timeEntryId: entry.id,
      taskId: task.id,
      userId: user,
    },
    "cycle.created": { cycleId: cycle.id, projectId, userId: user },
    "cycle.updated": {
      cycleId: cycle.id,
      projectId,
      userId: user,
      changes: ["name"],
    },
    "cycle.archived": { cycleId: cycle.id, projectId, userId: user },
    "cycle.unarchived": { cycleId: cycle.id, projectId, userId: user },
    "cycle.deleted": { cycleId: "gone", projectId, userId: user, name: "Old" },
    "cycle.tasks_changed": {
      projectId,
      userId: user,
      cycleIds: [cycle.id],
      taskIds: [task.id],
    },
    "module.created": { moduleId: module.id, projectId, userId: user },
    "module.updated": {
      moduleId: module.id,
      projectId,
      userId: user,
      changes: ["status"],
    },
    "module.archived": { moduleId: module.id, projectId, userId: user },
    "module.unarchived": { moduleId: module.id, projectId, userId: user },
    "module.deleted": {
      moduleId: "gone",
      projectId,
      userId: user,
      name: "Old",
    },
    "module.tasks_changed": {
      moduleId: module.id,
      projectId,
      userId: user,
      added: [task.id],
      removed: [],
    },
    "module.links_changed": {
      moduleId: module.id,
      projectId,
      userId: user,
      action: "created",
      linkId: "ml-1",
    },
    "page.created": onPage,
    "page.updated": { ...onPage, changed: ["title"] },
    "page.content_updated": { ...onPage, contentVersion: 1 },
    "page.locked": onPage,
    "page.unlocked": onPage,
    "page.access_changed": {
      ...onPage,
      access: "public",
      affectedPageIds: [page.id],
    },
    "page.archived": { ...onPage, affectedPageIds: [page.id] },
    "page.unarchived": { ...onPage, affectedPageIds: [page.id] },
    "page.moved": {
      ...onPage,
      fromProjectId: s.api.project.id,
      toProjectId: projectId,
      pageIds: [page.id],
    },
    "page.version_restored": { ...onPage, versionId: "v1" },
    "page.deleted": { ...onPage, access: "public", title: "Doc" },
    "page.restored": { ...onPage, access: "public", title: "Doc" },
    "page.purged": { ...onPage, access: "public", title: "Doc" },
    "view.created": onView,
    "view.updated": { ...onView, changes: ["name"] },
    "view.deleted": onView,
    "intake.item_created": intake,
    "intake.item_updated": {
      ...intake,
      action: "accepted",
      previousStatus: "pending",
      status: "accepted",
    },
    "intake.item_deleted": intake,
    "estimate.created": { projectId, estimateId: estimate.id, userId: user },
    "estimate.updated": { projectId, estimateId: estimate.id, userId: user },
    "estimate.deleted": { projectId, estimateId: "gone", userId: user },
    "estimate.activated": { projectId, estimateId: estimate.id, userId: user },
    "estimate.tasks_remapped": {
      projectId,
      estimateId: estimate.id,
      userId: user,
      changedTaskCount: 3,
    },
    "inspection.completed": {
      ...onRun,
      outcome: "fail",
      score: 0,
      failedCount: 1,
    },
    "inspection.amended": {
      ...onRun,
      itemId: "bore",
      itemLabel: "Bore diameter",
      reason: "Re-measured with the master gauge",
    },
    "inspection.failed": {
      ...onRun,
      workspaceId: s.workspaceId,
      checklistId: run.checklistId,
      score: 0,
      failedCount: 1,
      criticalFailed: true,
      amended: false,
    },
    "quality.issue_created": {
      ...onIssue,
      severity: "major",
      source: "internal",
      inspectionRunId: run.id,
    },
    "quality.issue_updated": { ...onIssue, changed: ["severity", "quantity"] },
    "quality.issue_closed": onIssue,
    "quality.issue_reopened": onIssue,
    "quality.issue_deleted": {
      workspaceId: s.workspaceId,
      projectId,
      taskId: gone.taskId,
      issueId: gone.id,
      number: gone.number,
      userId: user,
    },
    "quality.disposition_set": {
      ...onIssue,
      lineId: quality.line.id,
      disposition: "rework",
      previousDisposition: "pending",
    },
    "quality.calibration_recorded": calibration,
    "quality.gauge_failed": calibration,
    "quality.gauge_due": {
      workspaceId: s.workspaceId,
      registerItemId: gauge.registerItemId,
      gaugeNumber: gauge.number,
      dueAt: "2026-12-01T00:00:00.000Z",
      overdue: true,
      taskId: quality.calibrationTask.id,
    },
    "change_request.created": onChange,
    "change_request.stage_changed": {
      ...onChange,
      from: "draft",
      to: "in_review",
      action: "submit",
    },
    "change_request.released": { ...onChange, itemCount: 2 },
    "change_request.deleted": onChange,
    "customer.created": onCustomer,
    "customer.updated": {
      ...onCustomer,
      customer: { ...buyer, status: "on_hold" },
      changed: ["status"],
      changes: { status: { old: "active", new: "on_hold" } },
    },
    "customer.deleted": onCustomer,
    "sales_opportunity.outcome_changed": {
      workspaceId: s.workspaceId,
      projectId,
      taskId: task.id,
      userId: user,
      from: "open",
      to: "won",
      customerId: "customer-1",
    },
    "sales_order.created": {
      ...onSalesOrder,
      record: { ...onSalesOrder.record, status: "draft" },
    },
    "sales_order.confirmed": {
      ...onSalesOrder,
      changes: { status: { old: "in_approval", new: "open" } },
    },
    "sales_order.status_changed": {
      ...onSalesOrder,
      record: { ...onSalesOrder.record, status: "shipped" },
      changes: { status: { old: "open", new: "shipped" } },
    },
    "sales_order.late": { ...onSalesOrder, userId: null },
    "service_unit.created": onUnit,
    "service_unit.changed": {
      ...onUnit,
      changes: { customer: { old: "Contoso", new: "Northwind" } },
    },
    "service_return.received": onReturn,
    "service_return.status_changed": {
      ...onReturn,
      record: { ...onReturn.record, status: "closed" },
      changes: { status: { old: "received", new: "closed" } },
    },
    "work_order.late": onLateness,
    "work_order.back_on_time": {
      ...onLateness,
      schedule: { ...onLateness.schedule, projectedEnd: null },
    },
    "sales_quote.sent": onQuote,
    "sales_quote.answered": onQuote,
    "sales_quote.expired": onQuote,
    "sales_invoice.sent": onInvoice,
    "sales_invoice.paid": onInvoice,
    "sales_invoice.voided": onInvoice,
    "service_job.created": onServiceJob,
    "service_job.status_changed": {
      ...onServiceJob,
      changes: { status: { old: "open", new: "in_progress" } },
    },
    "service_job.estimate_answered": {
      ...onServiceJob,
      changes: { estimate: { old: "sent", new: "approved" } },
    },
    "work_order.created": onOrder,
    "work_order.released": onOrder,
    "work_order.status_changed": {
      ...onOrder,
      changes: { status: { old: "released", new: "in_progress" } },
    },
    "work_order.completed": onOrder,
    "work_order.closed": onOrder,
    "work_order.cancelled": onOrder,
    "work_order.operation_started": atOperation,
    "work_order.operation_paused": atOperation,
    "work_order.operation_finished": atOperation,
    "work_order.operation_reported": {
      ...atOperation,
      report: { kind: "scrap", quantity: "2", reason: "Burnt" },
    },
    "work_instruction.published": onInstruction,
    "work_instruction.run_finished": {
      ...onInstruction,
      runId: "run-1",
      projectId,
      taskId: task.id,
      operationId: "op-1",
      failedChecks: 1,
      overridden: false,
    },
    "attendance.clocked_in": { ...onHours, clockOut: null },
    "attendance.clocked_out": onHours,
    "attendance.corrected": { ...onHours, change: "changed" },
    "time_week.submitted": onWeek,
    "time_week.withdrawn": { ...onWeek, status: null },
    "time_week.approved": { ...onWeek, status: "approved" },
    "time_week.returned": { ...onWeek, status: "returned" },
    "time_week.reopened": { ...onWeek, status: "returned" },
    "time_week.corrected": {
      ...onWeek,
      status: "approved",
      timeEntryId: "entry-1",
    },
    "person.updated": {
      workspaceId: s.workspaceId,
      personId: user,
      userId: user,
    },
    "member_absence.created": onAbsence,
    "member_absence.updated": onAbsence,
    "member_absence.deleted": onAbsence,
    "member_skill.granted": onHeldSkill,
    "member_skill.updated": onHeldSkill,
    "member_skill.removed": onHeldSkill,
    "member_skill.expiring": { ...onHeldSkill, userId: undefined },
    "lot.created": onLot,
    "lot.status_changed": {
      ...onLot,
      previousStatus: "available",
      status: "on_hold",
    },
    "lot.expiring": { ...onLot, expiresOn: "2026-12-31" },
    "lot.recall_opened": onRecall,
    "lot.recall_closed": { ...onRecall, status: "closed" },
    "machine.state_changed": {
      workspaceId: s.workspaceId,
      workCenterId: "wc-1",
      previousState: "running",
      state: "down",
      since: "2026-12-04T08:30:00.000Z",
      userId: null,
    },
    // Manufacturing records (P3-9, E-10). A money field put in on purpose
    // must never come out.
    "purchase_order.created": {
      ...onPurchaseOrder,
      supplierId: "sup-1",
      total: "1250.00",
    },
    "purchase_order.status_changed": {
      ...onPurchaseOrder,
      from: "draft",
      to: "released",
    },
    "purchase_order.sent": { ...onPurchaseOrder, revision: 1 },
    "purchase_order.confirmed": {
      ...onPurchaseOrder,
      revision: 1,
      userId: null,
    },
    "purchase_order.deleted": onPurchaseOrder,
    "supplier.created": onSupplier,
    "supplier.updated": { ...onSupplier, changed: ["name"] },
    "supplier.status_changed": {
      ...onSupplier,
      from: "active",
      to: "pending",
      action: "submit",
    },
    "supplier.deleted": onSupplier,
    "item.created": { ...onItem, kind: "part" },
    "item.updated": { ...onItem, changed: ["name"], standardCost: "9.5" },
    "item.deleted": onItem,
    "item.revision_created": { ...onItem, fromItemId: "item-0" },
    "item.status_changed": { ...onItem, from: "draft", to: "released" },
    "item_method.activated": {
      workspaceId: s.workspaceId,
      itemId: "item-1",
      methodId: "method-1",
      version: 2,
      archivedMethodId: "method-0",
      userId: user,
    },
    "item_method.updated": {
      workspaceId: s.workspaceId,
      itemId: "item-1",
      methodId: "method-1",
      userId: user,
    },
    "inventory.document_posted": onStockDocument,
    "inventory.document_voided": { ...onStockDocument, status: "voided" },
    "inventory.document_corrected": onStockDocument,
    "inventory.transfer_shipped": {
      ...onStockDocument,
      kind: "transfer",
      toSiteId: "site-2",
    },
    "inventory.count_posted": { ...onCount, lines: 4, changed: 1 },
    "inventory.count_cancelled": onCount,
    "record.task_linked": { ...onRecord, taskId: task.id, projectId },
    "record.task_unlinked": { ...onRecord, taskId: task.id, projectId },
    "record.file_added": { ...onRecord, fileId: "file-1", kind: "drawing" },
    "record.file_removed": { ...onRecord, fileId: "file-1" },
    "record.comment_added": { ...onRecord, commentId: "rc-1" },
    "record.comment_updated": { ...onRecord, commentId: "rc-1" },
    "record.comment_deleted": { ...onRecord, commentId: "rc-1" },
    "maintenance.order_created": {
      ...onMaintenance,
      source: "manual",
      impact: "down",
      fromFloor: true,
    },
    "maintenance.order_updated": { ...onMaintenance, changed: ["dueDate"] },
    "maintenance.order_status_changed": {
      ...onMaintenance,
      from: "open",
      to: "completed",
    },
    "maintenance.order_completed": onMaintenance,
    "maintenance.order_deleted": { ...onMaintenance, number: "MO-0001" },
    "maintenance.work_center_down": {
      workspaceId: s.workspaceId,
      workCenterId: "wc-1",
      userId: user,
    },
    "maintenance.work_center_up": {
      workspaceId: s.workspaceId,
      workCenterId: "wc-1",
      userId: null,
    },
    ...billAndServicePayloads({
      workspaceId: s.workspaceId,
      userId: user,
      onOrder,
      onServiceJob,
      customer: buyer,
    }),
    ...qualityDeskPayloads({
      workspaceId: s.workspaceId,
      userId: user,
      projectId,
    }),
  };
  return { s, webhook, projectId, payloads, task, page, quality };
}

/** Planted in fields that must never leave: amounts, notes, texts. */
const PRIVATE = "private-7431";

/**
 * Supplier bills and returns, handling units, outside processing, service
 * contracts and signatures. Shapes as finance/bills/service.ts,
 * supplier-return/service.ts, handling-unit/service.ts,
 * outside-work/service.ts, service-contract/contracts.ts and
 * service-job/signature.ts publish them.
 */
function billAndServicePayloads(on: {
  workspaceId: string;
  userId: string;
  onOrder: Record<string, unknown>;
  onServiceJob: Record<string, unknown>;
  customer: Record<string, unknown>;
}): Record<string, Record<string, unknown>> {
  const { workspaceId, userId } = on;
  const onBill = {
    workspaceId,
    userId,
    billId: "bill-1",
    number: "BILL-00001",
    supplierId: "sup-1",
    status: "draft",
    total: PRIVATE,
    overrideReason: PRIVATE,
  };
  const onSupplierReturn = {
    workspaceId,
    userId,
    returnId: "return-1",
    number: "SR-00001",
    supplierId: "sup-1",
    purchaseOrderId: "po-1",
    status: "shipped",
    reason: PRIVATE,
  };
  const onHandlingUnit = {
    workspaceId,
    userId,
    unitId: "unit-1",
    number: "00012345670000000018",
    siteId: "site-1",
    status: "open",
    shipmentDocumentId: null,
    note: PRIVATE,
  };
  const onContract = {
    workspaceId,
    userId,
    record: {
      type: "service_contract",
      id: "contract-1",
      number: "SC-00001",
      status: "active",
      rate: PRIVATE,
    },
    customer: on.customer,
  };
  const outside = {
    id: "outside-1",
    supplier: "Plating Ltd",
    quantity: "10",
    receivedQuantity: "0",
    purchaseOrderNumber: "PO-00001",
  };
  const atOutside = {
    ...on.onOrder,
    operation: { id: "op-2", name: "Plate", workCenterId: null },
    outside,
    unitPrice: PRIVATE,
  };
  return {
    "supplier_bill.created": onBill,
    "supplier_bill.updated": onBill,
    "supplier_bill.matched": { ...onBill, matchResult: "exception" },
    "supplier_bill.approved": {
      ...onBill,
      status: "approved",
      from: "matched",
      overridden: true,
    },
    "supplier_bill.paid": { ...onBill, status: "paid", paid: true },
    "supplier_bill.voided": { ...onBill, status: "voided", from: "approved" },
    "supplier_return.created": { ...onSupplierReturn, status: "draft" },
    "supplier_return.shipped": onSupplierReturn,
    "supplier_return.unshipped": { ...onSupplierReturn, status: "draft" },
    "supplier_return.cancelled": { ...onSupplierReturn, status: "cancelled" },
    "supplier_return.reopened": { ...onSupplierReturn, status: "draft" },
    "handling_unit.created": onHandlingUnit,
    "handling_unit.closed": { ...onHandlingUnit, status: "closed" },
    "handling_unit.reopened": onHandlingUnit,
    "handling_unit.moved": { ...onHandlingUnit, siteId: "site-2" },
    "handling_unit.shipment_changed": {
      ...onHandlingUnit,
      shipmentDocumentId: "shipment-1",
    },
    "handling_unit.deleted": { ...onHandlingUnit, status: "deleted" },
    "work_order.outside_ordered": atOutside,
    "work_order.outside_received": {
      ...atOutside,
      outside: { ...outside, receivedQuantity: "4" },
    },
    "service_contract.created": onContract,
    "service_contract.changed": onContract,
    "service_job.signed": { ...on.onServiceJob, signedName: PRIVATE },
  };
}

/**
 * Inspection lots, supplier corrective actions, controlled documents, risks
 * and FMEAs. Shapes as inspection-plan/types.ts, supplier-quality/types.ts,
 * controlled-document/types.ts and risk/types.ts name them.
 */
function qualityDeskPayloads(on: {
  workspaceId: string;
  userId: string;
  projectId: string;
}): Record<string, Record<string, unknown>> {
  const { workspaceId, userId, projectId } = on;
  const onInspectionLot = {
    workspaceId,
    userId,
    lotId: "inspection-lot-1",
    number: "IL-00001",
    planId: "plan-1",
    status: "open",
    source: "receipt",
    itemId: "item-1",
    supplierId: "sup-1",
    workOrderId: null,
    operationId: null,
    documentId: "receipt-1",
    note: PRIVATE,
  };
  const onScar = {
    workspaceId,
    userId,
    scarId: "scar-1",
    number: "SCAR-00001",
    issueId: "issue-1",
    issueNumber: "NCR-0001",
    supplierId: "sup-1",
    status: "sent",
    projectId,
    request: PRIVATE,
  };
  const onDocument = {
    workspaceId,
    userId,
    documentId: "document-1",
    number: "DOC-00001",
    revisionId: "revision-2",
    revision: 2,
    status: "in_review",
    title: PRIVATE,
  };
  const onRisk = {
    workspaceId,
    userId,
    riskId: "risk-1",
    number: "RISK-00001",
    status: "open",
    score: 12,
    projectId,
    title: PRIVATE,
  };
  const onFmea = {
    workspaceId,
    userId,
    fmeaId: "fmea-1",
    number: "FMEA-00001",
    title: PRIVATE,
  };
  return {
    "quality.inspection_lot_opened": onInspectionLot,
    "quality.inspection_lot_decided": {
      ...onInspectionLot,
      status: "rejected",
      result: "rejected",
    },
    "quality.inspection_lot_reviewed": {
      ...onInspectionLot,
      status: "accepted",
      result: "accepted",
      review: "approved",
    },
    "quality.inspection_lot_cancelled": {
      ...onInspectionLot,
      status: "cancelled",
    },
    "quality.scar_created": { ...onScar, status: "draft" },
    "quality.scar_sent": onScar,
    // The supplier answers through the link, so nobody is named.
    "quality.scar_responded": { ...onScar, status: "responded", userId: null },
    "quality.scar_accepted": { ...onScar, status: "accepted" },
    "quality.scar_rejected": { ...onScar, status: "rejected" },
    "quality.scar_closed": { ...onScar, status: "closed" },
    "quality.scar_deleted": onScar,
    "quality.document_created": onDocument,
    "quality.document_updated": { ...onDocument, changed: ["title"] },
    "quality.document_deleted": onDocument,
    "quality.document_revision_submitted": onDocument,
    "quality.document_revision_sent_back": { ...onDocument, status: "draft" },
    "quality.document_revision_approved": { ...onDocument, status: "approved" },
    // The daily job puts a planned revision in force.
    "quality.document_revision_effective": {
      ...onDocument,
      status: "effective",
      userId: null,
    },
    "quality.document_retired": { ...onDocument, status: "retired" },
    "quality.risk_created": onRisk,
    "quality.risk_updated": { ...onRisk, changed: ["likelihood"] },
    "quality.risk_deleted": onRisk,
    "quality.risk_review_due": { ...onRisk, userId: null },
    "quality.fmea_created": onFmea,
    "quality.fmea_updated": { ...onFmea, changed: ["rows"] },
    "quality.fmea_deleted": onFmea,
  };
}

/**
 * Real Quality rows on the "web" project: a failed inspection of `taskId`,
 * an NCR raised from it with one affected line, an NCR already deleted, and
 * a gauge on a register item with a failed calibration record.
 */
async function qualityFixtures(
  s: Awaited<ReturnType<typeof webhookScene>>,
  projectId: string,
  taskId: string,
) {
  const workspaceId = s.workspaceId;
  const user = s.mia.id;
  await db.insert(workspaceAppTable).values({
    workspaceId,
    appKey: "quality",
    enabled: true,
    enabledAt: new Date(),
    enabledBy: s.ada.id,
  });
  const sections: InspectionSection[] = [
    {
      id: "dims",
      title: "Dimensions",
      items: [
        {
          id: "bore",
          kind: "pass_fail",
          label: "Bore diameter",
          help: null,
          required: true,
          photoOnFail: false,
          critical: true,
          weight: 1,
          min: null,
          max: null,
          unit: null,
        },
      ],
    },
  ];
  const [checklist] = await db
    .insert(inspectionChecklistTable)
    .values({ workspaceId, projectId, name: "Bore check", createdBy: user })
    .returning();
  if (!checklist) throw new Error("checklist");
  const [version] = await db
    .insert(inspectionChecklistVersionTable)
    .values({ checklistId: checklist.id, version: 1, sections })
    .returning();
  if (!version) throw new Error("checklist version");
  const [run] = await db
    .insert(inspectionRunTable)
    .values({
      workspaceId,
      projectId,
      taskId,
      checklistId: checklist.id,
      versionId: version.id,
      status: "completed",
      performedBy: user,
      startedAt: new Date(),
      completedAt: new Date(),
      score: 0,
      outcome: "fail",
      criticalFailed: true,
      failedCount: 1,
      createdBy: user,
    })
    .returning();
  if (!run) throw new Error("inspection run");

  const ncrTask = await s.createTask({
    number: 3,
    title: "Bore out of tolerance",
  });
  const goneTask = await s.createTask({ number: 4, title: "Scratched cover" });
  const [issue, gone] = await db
    .insert(qualityIssueTable)
    .values([
      {
        workspaceId,
        projectId,
        taskId: ncrTask.id,
        number: "NCR-0001",
        severity: "major",
        createdBy: user,
      },
      {
        workspaceId,
        projectId,
        taskId: goneTask.id,
        number: "NCR-0002",
        createdBy: user,
      },
    ])
    .returning();
  if (!issue || !gone) throw new Error("quality issues");
  const [line] = await db
    .insert(qualityIssueLineTable)
    .values({
      issueId: issue.id,
      workspaceId,
      description: "Bore diameter",
      disposition: "rework",
      decidedBy: user,
      decidedAt: new Date(),
      createdBy: user,
    })
    .returning();
  if (!line) throw new Error("quality issue line");
  // quality.issue_deleted is published after the row is gone.
  await db.delete(qualityIssueTable).where(eq(qualityIssueTable.id, gone.id));

  const [item] = await db
    .insert(registerItemTable)
    .values({ workspaceId, kind: "asset", name: "Bore gauge", code: "BG-1" })
    .returning();
  if (!item) throw new Error("register item");
  const calibratedAt = new Date();
  const [gauge] = await db
    .insert(gaugeTable)
    .values({
      registerItemId: item.id,
      workspaceId,
      number: "GA-0001",
      lastCalibratedAt: calibratedAt,
      lastResult: "fail",
      nextCalibrationDue: calibratedAt,
      createdBy: user,
    })
    .returning();
  if (!gauge) throw new Error("gauge");
  const calibrationTask = await s.createTask({
    number: 5,
    title: "Calibrate bore gauge",
  });
  await db.insert(taskRegisterItemTable).values({
    taskId: calibrationTask.id,
    registerItemId: item.id,
    createdBy: user,
  });
  const [record] = await db
    .insert(calibrationRecordTable)
    .values({
      workspaceId,
      registerItemId: item.id,
      calibratedAt,
      result: "fail",
      taskId: calibrationTask.id,
      createdBy: user,
    })
    .returning();
  if (!record) throw new Error("calibration record");
  return { run, issue, gone, line, gauge, record, calibrationTask };
}

/** Publishes one internal event and returns the delivery it produced. */
async function deliver(
  webhookId: string,
  internal: string,
  payload: Record<string, unknown>,
) {
  const before = (await deliveryRows(webhookId)).length;
  await publishEvent(internal, payload);
  await settleWebhookEnqueues();
  const rows = await deliveryRows(webhookId);
  expect(rows.length, `${internal} queued nothing`).toBe(before + 1);
  const row = rows.at(-1);
  if (!row) throw new Error("missing");
  return { row, body: JSON.parse(row.body) as Body };
}

describe("every mapped internal event", () => {
  it("becomes its public event with the right entity, project and changes", async () => {
    const { s, webhook, projectId, payloads, task, quality } = await scene();
    // project.purged is covered through the trash routes (trash-projects).
    const viaRoutes = [
      "project.created",
      "project.updated",
      "project.deleted",
      "project.purged",
    ];
    const missing = WEBHOOK_SOURCE_EVENTS.filter(
      (name) => !(name in payloads) && !viaRoutes.includes(name),
    );
    expect(missing, "add a fixture for each newly mapped event").toEqual([]);

    const results = new Map<string, Body>();
    for (const [internal, payload] of Object.entries(payloads)) {
      const source = webhookSourceFor(internal);
      const { row, body } = await deliver(webhook.id, internal, payload);
      expect(row.event, internal).toBe(source?.event);
      expect(row.entityType, internal).toBe(source?.entity);
      // These belong to the workspace, not to a project.
      const shared = [
        "gauge",
        "lot",
        "lot_recall",
        "work_instruction",
        "machine",
        "attendance",
        "time_week",
        "person",
        "member_absence",
        "member_skill",
        "customer",
        "sales_quote",
        "sales_order",
        "sales_invoice",
        "service_unit",
        "service_return",
        "purchase_order",
        "supplier",
        "item",
        "item_method",
        "stock_document",
        "stock_count",
        "record",
        "work_center",
        "supplier_bill",
        "supplier_return",
        "handling_unit",
        "service_contract",
        "inspection_lot",
        "supplier_car",
        "controlled_document",
        "fmea",
      ];
      expect(body.project?.id ?? null, internal).toBe(
        shared.includes(source?.entity ?? "") ? null : projectId,
      );
      expect(body.workspace, internal).toMatchObject({ id: s.workspaceId });
      results.set(internal, body);
    }

    expect(results.get("task.moved")?.changes).toEqual({
      project: { old: s.api.project.id, new: projectId },
      status: { old: "to-do", new: "to-do" },
    });
    expect(results.get("task.approval_decided")?.changes).toMatchObject({
      approval: { requestId: "req-1", decision: "approved" },
    });
    expect(results.get("task.reopened")?.changes).toMatchObject({
      reopen: { reason: "Torque out of range", from: "Done", to: "Doing" },
    });
    expect(results.get("task.label_created")?.changes).toEqual({
      label: { name: "bug", color: "#ff0000" },
    });
    expect(results.get("task.estimate_changed")?.changes).toMatchObject({
      estimate: { old: null, new: { value: "1", type: "points" } },
    });
    expect(results.get("task-relation.created")?.changes).toEqual({
      relation: {
        type: "blocks",
        sourceTaskId: expect.any(String),
        targetTaskId: expect.any(String),
        sourceKey: "WEB-1",
        targetKey: "WEB-2",
      },
    });
    expect(results.get("task.link_updated")?.changes).toMatchObject({
      link: { old: { url: "https://old.example.com", title: null } },
    });
    expect(results.get("module.tasks_changed")?.changes).toMatchObject({
      tasks: { removed: [] },
    });
    expect(results.get("intake.item_updated")?.changes).toEqual({
      action: "accepted",
      status: { old: "pending", new: "accepted" },
    });
    expect(results.get("estimate.tasks_remapped")?.changes).toEqual({
      changedTaskCount: 3,
    });
    expect(results.get("cycle.tasks_changed")?.data).toMatchObject({
      cycleIds: [expect.any(String)],
      cycles: [{ name: "Sprint" }],
    });
    expect(results.get("cycle.deleted")?.data).toEqual({
      id: "gone",
      projectId,
      name: "Old",
    });
    expect(results.get("publication.updated")?.changes).toEqual({
      allowComments: null,
    });
    expect(results.get("task.vote_changed")?.changes).toEqual({
      vote: { value: 1, up: 2, down: 0 },
    });
    expect(results.get("comment.created")?.data).toMatchObject({
      visibility: "internal",
      origin: "app",
      content: "Looks good",
      taskKey: "WEB-1",
      author: { id: s.mia.id, name: "Mia" },
    });
    expect(results.get("reaction.added")?.data).toMatchObject({
      emoji: "👍",
      user: { id: s.mia.id, name: "Mia" },
    });
    expect(results.get("estimate.created")?.data).toMatchObject({
      type: "points",
      points: [{ value: "1" }, { value: "2" }, { value: "3" }],
    });
    expect(results.get("project.features_updated")?.data).toMatchObject({
      id: projectId,
      features: { cycles: true, timeTracking: true },
    });
    expect(results.get("inspection.completed")?.data).toEqual({
      id: quality.run.id,
      projectId,
      taskId: task.id,
      checklistName: "Bore check",
      outcome: "fail",
      score: 0,
      failedCount: 1,
    });
    // The amendment reason stays in the run's own history.
    expect(results.get("inspection.amended")?.data).toMatchObject({
      id: quality.run.id,
      itemId: "bore",
      itemLabel: "Bore diameter",
    });
    expect(results.get("inspection.amended")?.data).not.toHaveProperty(
      "reason",
    );
    expect(results.get("inspection.failed")?.data).toMatchObject({
      id: quality.run.id,
      checklistId: quality.run.checklistId,
      criticalFailed: true,
      failedCount: 1,
      amended: false,
    });
    // An NCR's project is its task's current one.
    expect(results.get("quality.issue_created")).toMatchObject({
      actor: { id: s.mia.id },
      data: {
        id: quality.issue.id,
        number: "NCR-0001",
        projectId,
        taskId: quality.issue.taskId,
        severity: "major",
        source: "internal",
        inspectionRunId: quality.run.id,
      },
    });
    expect(results.get("quality.issue_updated")?.changes).toEqual({
      severity: null,
      quantity: null,
    });
    expect(results.get("quality.disposition_set")).toMatchObject({
      data: { id: quality.issue.id, lineId: quality.line.id },
      changes: { disposition: { old: "pending", new: "rework" } },
    });
    // The deleted NCR's row is gone: its data comes from the event.
    expect(results.get("quality.issue_deleted")?.data).toEqual({
      id: quality.gone.id,
      number: "NCR-0002",
      projectId,
      taskId: quality.gone.taskId,
    });
    expect(results.get("quality.gauge_failed")?.data).toEqual({
      id: quality.gauge.registerItemId,
      number: "GA-0001",
      result: "fail",
      calibrationRecordId: quality.record.id,
      taskId: quality.calibrationTask.id,
    });
    // The daily job has no actor.
    expect(results.get("quality.gauge_due")).toMatchObject({
      actor: null,
      data: {
        number: "GA-0001",
        dueAt: "2026-12-01T00:00:00.000Z",
        overdue: true,
      },
    });
    expect(results.get("change_request.stage_changed")).toMatchObject({
      actor: { id: s.mia.id },
      data: {
        id: "change-1",
        number: "CR-0001",
        projectId,
        taskId: task.id,
      },
      changes: { stage: { old: "draft", new: "in_review" } },
    });
    expect(results.get("sales_invoice.sent")?.data).toEqual({
      id: "invoice-1",
      number: "INV-00001",
      status: "sent",
      customer: { id: "customer-1", number: "CU-00001", name: "Northwind" },
    });
    // Customers, orders, units and returns carry ids, numbers and statuses:
    // never a price, a total, a note or a contact.
    expect(results.get("customer.updated")?.data).toEqual({
      id: "customer-1",
      number: "CU-00001",
      name: "Northwind",
      status: "on_hold",
      changed: ["status"],
      changes: { status: { old: "active", new: "on_hold" } },
    });
    expect(results.get("sales_opportunity.outcome_changed")?.data).toEqual({
      taskId: task.id,
      projectId,
      customerId: "customer-1",
      from: "open",
      to: "won",
    });
    // The daily job has no actor.
    expect(results.get("sales_order.late")?.actor).toBeNull();
    expect(results.get("sales_order.late")?.data).toEqual({
      id: "sales-order-1",
      number: "SO-00001",
      status: "open",
      customer: { id: "customer-1", number: "CU-00001", name: "Northwind" },
    });
    // The previous customer's name stays inside.
    expect(results.get("service_unit.changed")?.data).toEqual({
      id: "unit-1",
      number: "SN-1001",
      status: "in_service",
      customer: { id: "customer-1", number: "CU-00001", name: "Northwind" },
    });
    expect(results.get("service_return.status_changed")?.data).toEqual({
      id: "return-1",
      number: "RMA-00001",
      status: "closed",
      customer: { id: "customer-1", number: "CU-00001", name: "Northwind" },
    });
    const order = { id: "order-1", number: "WO-00001", status: "in_progress" };
    // The plan's job has no actor; it says the due date and the projected end.
    expect(results.get("work_order.late")?.actor).toBeNull();
    expect(results.get("work_order.late")?.data).toEqual({
      ...order,
      projectId,
      taskId: task.id,
      schedule: {
        dueDate: "2026-12-10",
        projectedEnd: "2026-12-12T16:00:00.000Z",
      },
    });
    expect(results.get("work_order.completed")?.data).toEqual({
      ...order,
      projectId,
      taskId: task.id,
    });
    expect(results.get("work_order.status_changed")?.data).toMatchObject({
      ...order,
      changes: { status: { old: "released", new: "in_progress" } },
    });
    expect(results.get("work_order.operation_reported")?.data).toMatchObject({
      ...order,
      operation: { id: "op-1", name: "Weld" },
      report: { kind: "scrap", quantity: "2", reason: "Burnt" },
    });
    expect(results.get("work_instruction.run_finished")?.data).toMatchObject({
      id: "run-1",
      instructionNumber: "WI-00001",
      version: 2,
      failedChecks: 1,
      overridden: false,
    });
    expect(results.get("lot.status_changed")).toMatchObject({
      data: { id: "lot-1", number: "B-00001", itemId: "item-1" },
      changes: { status: { old: "available", new: "on_hold" } },
    });
    // The daily job has no actor, and a recall's title stays inside.
    expect(results.get("lot.expiring")).toMatchObject({
      actor: null,
      data: { expiresOn: "2026-12-31" },
    });
    // A machine has no actor, and its note stays inside.
    expect(results.get("machine.state_changed")).toMatchObject({
      actor: null,
      data: { id: "wc-1", state: "down" },
      changes: { state: { old: "running", new: "down" } },
    });
    // Manufacturing records carry ids, numbers and statuses, never money.
    expect(results.get("purchase_order.created")).toMatchObject({
      event: "purchase_order.created",
      data: { id: "po-1", number: "PO-00001", supplierId: "sup-1" },
    });
    expect(results.get("purchase_order.status_changed")?.data).toMatchObject({
      from: "draft",
      to: "released",
    });
    expect(results.get("item.updated")?.data).toMatchObject({
      id: "item-1",
      changed: ["name"],
    });
    expect(results.get("purchase_order.confirmed")?.actor).toBeNull();
    expect(results.get("maintenance.order_created")?.data).toMatchObject({
      id: "mo-1",
      impact: "down",
    });
    for (const name of [
      "purchase_order.created",
      "item.updated",
      "inventory.document_posted",
    ]) {
      const text = JSON.stringify(results.get(name));
      expect(text, name).not.toMatch(/total|cost|price|1250|9\.5/i);
    }

    expect(results.get("supplier_bill.approved")?.data).toMatchObject({
      id: "bill-1",
      number: "BILL-00001",
      status: "approved",
      from: "matched",
      overridden: true,
    });
    expect(results.get("work_order.outside_received")?.data).toMatchObject({
      operation: { id: "op-2" },
      outside: { supplier: "Plating Ltd", receivedQuantity: "4" },
    });
    expect(results.get("quality.inspection_lot_reviewed")?.data).toMatchObject({
      id: "inspection-lot-1",
      result: "accepted",
      review: "approved",
    });
    expect(results.get("quality.risk_updated")?.changes).toEqual({
      likelihood: null,
    });
    expect(results.get("quality.risk_review_due")?.actor).toBeNull();
    expect(results.get("quality.scar_responded")?.actor).toBeNull();
    // Amounts, rates, notes and texts planted in the events stay inside.
    for (const [name, body] of results) {
      expect(JSON.stringify(body), name).not.toContain(PRIVATE);
    }

    expect(results.get("lot.recall_opened")?.data).toEqual({
      id: "recall-1",
      number: "RC-00001",
      status: "open",
      lots: 3,
    });
    // Moderation's per-task hints name no comment and are not delivered.
    const hints = (await deliveryRows(webhook.id)).length;
    await publishEvent("comment.updated", {
      taskId: payloads["comment.created"]?.taskId,
      projectId,
      userId: s.mia.id,
      changes: ["visibility"],
      visibility: "internal",
      origin: "app",
    });
    await settleWebhookEnqueues();
    expect((await deliveryRows(webhook.id)).length).toBe(hints);

    // The relation removed with its task is left to task.deleted.
    const before = (await deliveryRows(webhook.id)).length;
    await publishEvent("task-relation.deleted", {
      ...payloads["task-relation.deleted"],
      origin: "task_deleted",
    });
    await settleWebhookEnqueues();
    expect((await deliveryRows(webhook.id)).length).toBe(before);
  });

  it("publishes project events from the real project routes", async () => {
    const { s, webhook } = await scene();
    const created = await s.ok<{ id: string }>(s.ada, "POST", "/project", {
      name: "Mobile",
      workspaceId: s.workspaceId,
      icon: "Layout",
      slug: "mob",
    });
    await settleWebhookEnqueues();
    await s.ok(s.ada, "PUT", `/project/${created.id}`, {
      name: "Mobile app",
      icon: "Layout",
      slug: "mob",
      description: "",
      isPublic: false,
    });
    await settleWebhookEnqueues();
    await s.ok(s.ada, "DELETE", `/project/${created.id}`);
    await settleWebhookEnqueues();

    const bodies = (await deliveryRows(webhook.id))
      .map((row) => JSON.parse(row.body) as Body)
      .filter((body) => body.event.startsWith("project."));
    expect(bodies.map((body) => body.event)).toEqual([
      "project.created",
      "project.updated",
      "project.deleted",
    ]);
    expect(bodies[0]).toMatchObject({
      actor: { id: s.ada.id, name: "Ada" },
      data: { id: created.id, name: "Mobile", slug: "mob" },
    });
    expect(bodies[1]?.changes).toEqual({ name: null });
    expect(bodies[2]).toMatchObject({
      project: { id: created.id, name: "Mobile app", slug: "mob" },
      data: { id: created.id, name: "Mobile app", slug: "mob" },
    });
    expect(bodies[0]?.data).not.toHaveProperty("templateId");
  });

  it("names the template a project was created from", async () => {
    const { s, webhook } = await scene();
    const created = await s.ok<{
      id: string;
      template: { id: string; version: number };
    }>(s.ada, "POST", "/project", {
      name: "Board",
      workspaceId: s.workspaceId,
      icon: "Layout",
      slug: "brd",
      template: { id: "kanban" },
    });
    await settleWebhookEnqueues();

    const body = (await deliveryRows(webhook.id))
      .map((row) => JSON.parse(row.body) as Body)
      .find((candidate) => candidate.event === "project.created");
    expect(body?.data).toMatchObject({
      id: created.id,
      slug: "brd",
      templateId: "kanban",
      templateVersion: created.template.version,
    });
  });
});
