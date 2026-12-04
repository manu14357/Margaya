import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates", second wave:
// returns and RMA cases (B2B returns, high-value or disputed returns,
// vendor returns). Unit-level receipts and stock stay in the warehouse
// system. A credit needs an approval record before the case can enter
// "Credit approved" (column setting), and closed cases are read-only.

const P = "projectTemplates:content.returns-rma";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "returns-rma",
  version: 1,
  categories: ["warehouse-logistics", "customer-service"],
  icon: "PackageOpen",
  name: "projectTemplates:catalog.returns-rma.name",
  pitch: "projectTemplates:catalog.returns-rma.pitch",
  description: "projectTemplates:catalog.returns-rma.description",
  suggestedKey: "RMA",

  project: {
    description: `${P}.projectDescription`,
    features: {
      cycles: false,
      modules: false,
      views: true,
      pages: true,
      whiteboards: false,
      intake: true,
      estimates: false,
      timeTracking: false,
      ai: false,
      updates: false,
    },
    lead: "creator",
  },

  columns: [
    { key: "requested", name: `${P}.statuses.requested`, group: "unstarted" },
    { key: "issued", name: `${P}.statuses.issued`, group: "unstarted" },
    { key: "in-transit", name: `${P}.statuses.inTransit`, group: "started" },
    { key: "received", name: `${P}.statuses.received`, group: "started" },
    { key: "inspected", name: `${P}.statuses.inspected`, group: "started" },
    {
      key: "disposition",
      name: `${P}.statuses.dispositionDecided`,
      group: "started",
    },
    {
      key: "credit",
      name: `${P}.statuses.creditApproved`,
      group: "started",
      requiresApproval: true,
    },
    {
      key: "closed",
      name: `${C}.statuses.closed`,
      group: "completed",
      locksTasks: true,
    },
    { key: "rejected", name: `${C}.statuses.declined`, group: "cancelled" },
    {
      key: "not-received",
      name: `${P}.statuses.notReceived`,
      group: "cancelled",
    },
  ],

  labels: [
    { key: "our-error", name: `${P}.labels.ourError`, color: "red" },
    { key: "carrier", name: `${P}.labels.carrierDamage`, color: "orange" },
    { key: "vendor", name: `${P}.labels.vendorReturn`, color: "purple" },
    { key: "high-value", name: `${P}.labels.highValue`, color: "yellow" },
  ],

  customFields: [
    {
      key: "reason",
      name: `${P}.fields.reason`,
      type: "dropdown",
      options: [
        { key: "damaged", label: `${P}.options.reason.damaged` },
        { key: "defective", label: `${P}.options.reason.defective` },
        { key: "wrong-item", label: `${P}.options.reason.wrongItem` },
        { key: "not-needed", label: `${P}.options.reason.notNeeded` },
        { key: "warranty", label: `${P}.options.reason.warranty` },
        { key: "recall", label: `${P}.options.reason.recall` },
        { key: "other", label: `${C}.options.other` },
      ],
    },
    {
      key: "grade",
      name: `${P}.fields.grade`,
      type: "dropdown",
      options: [
        { key: "a", label: `${P}.options.grade.a` },
        { key: "b", label: `${P}.options.grade.b` },
        { key: "c", label: `${P}.options.grade.c` },
        { key: "d", label: `${P}.options.grade.d` },
      ],
    },
    {
      key: "disposition",
      name: `${P}.fields.disposition`,
      type: "dropdown",
      defaultOption: "pending",
      options: [
        { key: "pending", label: `${P}.options.disposition.pending` },
        { key: "restock", label: `${P}.options.disposition.restock` },
        { key: "open-box", label: `${P}.options.disposition.openBox` },
        { key: "refurbish", label: `${P}.options.disposition.refurbish` },
        { key: "rtv", label: `${P}.options.disposition.returnToVendor` },
        { key: "liquidate", label: `${P}.options.disposition.liquidate` },
        { key: "recycle", label: `${P}.options.disposition.recycle` },
        { key: "scrap", label: `${P}.options.disposition.scrap` },
      ],
    },
    { key: "credit", name: `${P}.fields.creditAmount`, type: "number" },
    { key: "references", name: `${P}.fields.references`, type: "text" },
  ],

  views: [
    {
      name: `${P}.views.board`,
      filters: {
        root: { key: "group", operator: "in", values: OPEN },
      },
      display: { layout: "board", groupBy: "status" },
      displayProperties: { customFields: ["reason", "credit"] },
    },
    {
      name: `${P}.views.waitingToArrive`,
      description: `${P}.views.waitingToArriveDescription`,
      filters: {
        root: {
          key: "status",
          operator: "in",
          columns: ["issued", "in-transit"],
        },
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: { dueDate: true, customFields: ["references"] },
    },
    {
      name: `${P}.views.byReason`,
      description: `${P}.views.byReasonDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "reason" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: ["reason", "grade", "disposition", "credit"],
      },
    },
    {
      name: `${P}.views.creditsToApprove`,
      description: `${P}.views.creditsToApproveDescription`,
      filters: {
        root: { key: "status", operator: "in", columns: ["disposition"] },
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: { customField: "credit" }, direction: "desc" },
      },
      displayProperties: { customFields: ["disposition", "credit"] },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.returnCase.name`,
      titlePattern: `${P}.taskTemplates.returnCase.titlePattern`,
      description: `${P}.taskTemplates.returnCase.description`,
      priority: "medium",
      subtasks: [
        `${P}.subtasks.checkOrder`,
        `${P}.subtasks.issueRma`,
        `${P}.subtasks.receiveAndCount`,
        `${P}.subtasks.inspectAndGrade`,
        `${P}.subtasks.decideDisposition`,
        `${P}.subtasks.requestCreditApproval`,
      ],
    },
    {
      name: `${P}.taskTemplates.vendorReturn.name`,
      titlePattern: `${P}.taskTemplates.vendorReturn.titlePattern`,
      description: `${P}.taskTemplates.vendorReturn.description`,
      priority: "medium",
      labels: ["vendor"],
      customFields: { disposition: "rtv" },
      subtasks: [
        `${P}.subtasks.askVendorRa`,
        `${P}.subtasks.pickAndStage`,
        `${P}.subtasks.ship`,
        `${P}.subtasks.creditReceived`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.fromForm`,
      trigger: { type: "task_created", fromIntake: true },
      actions: [
        { type: "set_due_date", offsetDays: 2 },
        { type: "create_subtask", title: `${P}.subtasks.checkOrder` },
      ],
    },
    {
      name: `${P}.rules.issued`,
      trigger: { type: "status_changed", to: ["issued"] },
      actions: [
        { type: "set_due_date", offsetDays: 30 },
        { type: "add_comment", template: `${P}.rules.issuedComment` },
      ],
    },
    {
      name: `${P}.rules.defective`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "reason",
        to: "defective",
      },
      actions: [
        { type: "create_subtask", title: `${P}.rules.defectiveSubtask` },
      ],
    },
    {
      name: `${P}.rules.wrongItem`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "reason",
        to: "wrong-item",
      },
      actions: [
        { type: "add_label", label: "our-error" },
        {
          type: "create_task",
          title: `${P}.rules.misShipTitle`,
          description: `${P}.rules.misShipDescription`,
          column: "requested",
          priority: "high",
          dueInDays: 5,
          labels: ["our-error"],
          link: "related",
        },
      ],
    },
    {
      name: `${P}.rules.creditApproval`,
      trigger: { type: "status_changed", to: ["disposition"] },
      actions: [
        {
          type: "create_subtask",
          title: `${P}.subtasks.requestCreditApproval`,
        },
        { type: "add_comment", template: `${P}.rules.creditApprovalComment` },
      ],
    },
    {
      name: `${P}.rules.highValue`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "credit",
        crosses: { op: "gte", value: 1000 },
      },
      actions: [{ type: "add_label", label: "high-value" }],
    },
    {
      name: `${P}.rules.expired`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [{ field: "status", op: "is", columns: ["issued"] }],
      },
      actions: [
        { type: "add_comment", template: `${P}.rules.expiredComment` },
        {
          type: "notify",
          roles: ["assignees"],
          message: `${P}.rules.expiredMessage`,
        },
      ],
    },
  ],

  intakeForm: {
    title: `${P}.form.title`,
    intro: `${P}.form.intro`,
    descriptionField: "required",
    emailField: "required",
    nameField: "required",
    customFields: ["reason", "references"],
    confirmationMessage: `${P}.form.confirmation`,
  },

  pages: [
    {
      key: "procedure",
      title: `${P}.pages.procedure.title`,
      logo: { kind: "icon", value: "PackageOpen" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${P}.pages.procedure.aboutStarter`,
        },
        {
          heading: `${P}.pages.procedure.flow`,
          starter: `${P}.pages.procedure.flowStarter`,
        },
        {
          heading: `${P}.pages.procedure.credit`,
          starter: `${P}.pages.procedure.creditStarter`,
        },
        {
          heading: `${P}.pages.procedure.photos`,
          starter: `${P}.pages.procedure.photosStarter`,
        },
      ],
    },
    {
      key: "grading",
      title: `${P}.pages.grading.title`,
      logo: { kind: "icon", value: "ClipboardCheck" },
      sections: [
        {
          heading: `${P}.pages.grading.grades`,
          starter: `${P}.pages.grading.gradesStarter`,
        },
        {
          heading: `${P}.pages.grading.photos`,
          starter: `${P}.pages.grading.photosStarter`,
        },
      ],
    },
    {
      key: "disposition",
      title: `${P}.pages.disposition.title`,
      logo: { kind: "icon", value: "Table" },
      sections: [
        {
          heading: `${P}.pages.disposition.matrix`,
          starter: `${P}.pages.disposition.matrixStarter`,
        },
        { heading: `${C}.pages.whoApproves`, starter: "-" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "weekly-review",
      title: `${P}.recurring.weeklyReview`,
      description: `${P}.recurring.weeklyReviewDescription`,
      column: "requested",
      priority: "medium",
      assignee: "creator",
      dueInDays: 4,
      recurrence: { frequency: "weekly", skipNonWorkingDays: true },
    },
    {
      key: "monthly-report",
      title: `${P}.recurring.monthlyReport`,
      description: `${P}.recurring.monthlyReportDescription`,
      column: "requested",
      priority: "low",
      assignee: "creator",
      dueInDays: 10,
      recurrence: { frequency: "monthly", skipNonWorkingDays: true },
    },
  ],

  sample: {
    tasks: [
      {
        key: "cracked",
        title: `${P}.samples.cracked`,
        column: "requested",
        priority: "medium",
        dueInDays: 2,
        customFields: {
          reason: "damaged",
          references: `${P}.samples.crackedRefs`,
        },
      },
      {
        key: "pumps",
        title: `${P}.samples.pumps`,
        column: "issued",
        priority: "medium",
        assignee: "creator",
        dueInDays: 21,
        customFields: {
          reason: "defective",
          references: `${P}.samples.pumpsRefs`,
          credit: "2400",
        },
      },
      {
        key: "wrong-colour",
        title: `${P}.samples.wrongColour`,
        column: "in-transit",
        priority: "high",
        labels: ["our-error"],
        dueInDays: 10,
        customFields: {
          reason: "wrong-item",
          references: `${P}.samples.wrongColourRefs`,
        },
        relations: [{ type: "related", to: "mis-ship" }],
      },
      {
        key: "mis-ship",
        title: `${P}.samples.misShip`,
        column: "received",
        priority: "high",
        labels: ["our-error"],
        dueInDays: 3,
      },
      {
        key: "chairs",
        title: `${P}.samples.chairs`,
        column: "inspected",
        priority: "medium",
        labels: ["carrier"],
        dueInDays: 4,
        customFields: {
          reason: "damaged",
          grade: "c",
          references: `${P}.samples.chairsRefs`,
        },
      },
      {
        key: "monitors",
        title: `${P}.samples.monitors`,
        description: `${P}.samples.monitorsDescription`,
        column: "disposition",
        priority: "high",
        labels: ["high-value"],
        assignee: "creator",
        dueInDays: 2,
        customFields: {
          reason: "not-needed",
          grade: "a",
          disposition: "restock",
          credit: "3150",
          references: `${P}.samples.monitorsRefs`,
        },
      },
      {
        key: "vendor",
        title: `${P}.samples.vendor`,
        column: "received",
        priority: "low",
        labels: ["vendor"],
        dueInDays: 14,
        customFields: { reason: "recall", disposition: "rtv" },
      },
      {
        key: "never-sent",
        title: `${P}.samples.neverSent`,
        column: "not-received",
        priority: "low",
        customFields: { reason: "not-needed" },
      },
    ],
  },
};

export default template;
