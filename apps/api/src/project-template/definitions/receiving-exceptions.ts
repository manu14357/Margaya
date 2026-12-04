import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": receiving
// exceptions and freight claims (OS&D).
//
// Claim windows come from the carrier or supplier agreement and differ by
// country and mode, so the template never computes one: people set the claim
// deadline as the task's due date and the usual due-date reminders and the
// overdue rule do the rest.

const P = "projectTemplates:content.receiving-exceptions";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "receiving-exceptions",
  version: 1,
  categories: ["warehouse-logistics", "operations"],
  icon: "Truck",
  name: "projectTemplates:catalog.receiving-exceptions.name",
  pitch: "projectTemplates:catalog.receiving-exceptions.pitch",
  description: "projectTemplates:catalog.receiving-exceptions.description",
  suggestedKey: "OSD",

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
      inspections: false,
    },
    lead: "creator",
  },

  columns: [
    { key: "logged", name: `${P}.statuses.logged`, group: "unstarted" },
    { key: "checking", name: `${P}.statuses.checking`, group: "started" },
    { key: "notified", name: `${P}.statuses.notified`, group: "started" },
    { key: "waiting", name: `${P}.statuses.waiting`, group: "started" },
    { key: "claim-filed", name: `${P}.statuses.claimFiled`, group: "started" },
    {
      key: "resolved",
      name: "projectTemplates:common.statuses.resolved",
      group: "completed",
    },
    {
      key: "not-claimable",
      name: `${P}.statuses.notClaimable`,
      group: "cancelled",
    },
  ],

  labels: [
    { key: "concealed", name: `${P}.labels.concealedDamage`, color: "orange" },
    { key: "carrier-fault", name: `${P}.labels.carrierFault`, color: "yellow" },
    {
      key: "supplier-fault",
      name: `${P}.labels.supplierFault`,
      color: "purple",
    },
    { key: "chargeback", name: `${P}.labels.chargeback`, color: "teal" },
  ],

  customFields: [
    {
      key: "exception-type",
      name: `${P}.fields.exceptionType`,
      type: "dropdown",
      options: [
        { key: "overage", label: `${P}.options.exceptionType.overage` },
        { key: "shortage", label: `${P}.options.exceptionType.shortage` },
        { key: "damage", label: `${P}.options.exceptionType.damage` },
        { key: "wrong-item", label: `${P}.options.exceptionType.wrongItem` },
        { key: "no-asn", label: `${P}.options.exceptionType.noAsn` },
        { key: "label", label: `${P}.options.exceptionType.label` },
        {
          key: "temperature",
          label: `${P}.options.exceptionType.temperature`,
        },
      ],
    },
    { key: "references", name: `${P}.fields.references`, type: "text" },
    { key: "carrier", name: `${P}.fields.carrier`, type: "text" },
    { key: "value", name: `${P}.fields.valueAtRisk`, type: "number" },
    {
      key: "disposition",
      name: `${P}.fields.disposition`,
      type: "dropdown",
      options: [
        { key: "pending", label: `${P}.options.disposition.pending` },
        { key: "accept", label: `${P}.options.disposition.accept` },
        { key: "return", label: `${P}.options.disposition.return` },
        { key: "scrap", label: `${P}.options.disposition.scrap` },
        { key: "rework", label: `${P}.options.disposition.rework` },
        { key: "hold", label: `${P}.options.disposition.hold` },
      ],
      defaultOption: "pending",
    },
  ],

  views: [
    {
      name: `${P}.views.board`,
      filters: {
        root: { key: "group", operator: "notIn", values: ["cancelled"] },
      },
      display: { layout: "board", groupBy: "status" },
      displayProperties: { customFields: ["exception-type", "carrier"] },
    },
    {
      name: `${P}.views.claimDeadlines`,
      description: `${P}.views.claimDeadlinesDescription`,
      filters: { root: { key: "group", operator: "in", values: OPEN } },
      display: { layout: "calendar", groupBy: null },
    },
    {
      name: `${P}.views.byType`,
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "exception-type" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: [
          "exception-type",
          "references",
          "carrier",
          "value",
          "disposition",
        ],
      },
    },
    {
      name: `${P}.views.quarantine`,
      description: `${P}.views.quarantineDescription`,
      filters: {
        root: {
          key: "customField",
          field: "disposition",
          operator: "in",
          options: ["pending", "hold"],
        },
      },
      display: {
        layout: "list",
        groupBy: { customField: "disposition" },
        orderBy: { field: "createdAt", direction: "asc" },
      },
      displayProperties: { customFields: ["references", "value"] },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.exception.name`,
      titlePattern: `${P}.taskTemplates.exception.titlePattern`,
      description: `${P}.taskTemplates.exception.description`,
      priority: "high",
      subtasks: [
        `${P}.subtasks.noteReceipt`,
        `${P}.subtasks.photograph`,
        `${P}.subtasks.hold`,
        `${P}.subtasks.recount`,
      ],
    },
    {
      name: `${P}.taskTemplates.claim.name`,
      titlePattern: `${P}.taskTemplates.claim.titlePattern`,
      description: `${P}.taskTemplates.claim.description`,
      column: "notified",
      priority: "high",
      labels: ["carrier-fault"],
      subtasks: [
        `${P}.subtasks.gatherPapers`,
        `${P}.subtasks.writeClaim`,
        `${P}.subtasks.recordRecovery`,
      ],
    },
  ],

  automationRules: [
    {
      // From the form only: a rule on every new task would also run on the
      // sub-tasks people add by hand. The task template covers manual cases.
      name: `${P}.rules.fromDock`,
      trigger: { type: "task_created", fromIntake: true },
      actions: [
        { type: "create_subtask", title: `${P}.subtasks.noteReceipt` },
        { type: "create_subtask", title: `${P}.subtasks.photograph` },
        { type: "create_subtask", title: `${P}.subtasks.hold` },
        { type: "create_subtask", title: `${P}.subtasks.recount` },
        { type: "add_comment", template: `${P}.rules.setDeadlineComment` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.fromDockMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.concealed`,
      trigger: { type: "label_added", labels: ["concealed"] },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "add_comment", template: `${P}.rules.concealedComment` },
      ],
    },
    {
      name: `${P}.rules.claimFiled`,
      trigger: { type: "status_changed", to: ["claim-filed"] },
      actions: [
        { type: "set_due_date", offsetDays: 30 },
        { type: "add_comment", template: `${P}.rules.claimFiledComment` },
      ],
    },
    {
      name: `${P}.rules.late`,
      trigger: { type: "due_date_passed" },
      // Closed cases keep their due date; nobody needs to hear about those.
      conditions: {
        op: "and",
        conditions: [
          {
            field: "status",
            op: "is_not",
            columns: ["resolved", "not-claimable"],
          },
        ],
      },
      actions: [
        {
          type: "notify",
          roles: ["assignees", "lead"],
          message: `${P}.rules.lateMessage`,
        },
      ],
    },
  ],

  intakeForm: {
    title: `${P}.form.title`,
    intro: `${P}.form.intro`,
    descriptionField: "required",
    emailField: "optional",
    nameField: "optional",
    customFields: ["exception-type", "references", "carrier"],
    confirmationMessage: `${P}.form.confirmation`,
  },

  pages: [
    {
      key: "procedure",
      title: `${P}.pages.procedure.title`,
      logo: { kind: "icon", value: "List" },
      sections: [
        {
          heading: `${P}.pages.procedure.boundary`,
          starter: `${P}.pages.procedure.boundaryStarter`,
        },
        { heading: `${P}.pages.procedure.atTheDock`, starter: "1." },
        {
          heading: `${P}.pages.procedure.deadlines`,
          starter: `${P}.pages.procedure.deadlinesStarter`,
        },
        {
          heading: "projectTemplates:common.pages.whoToCall",
          starter: "-",
        },
      ],
    },
    {
      key: "claim-checklist",
      title: `${P}.pages.claimChecklist.title`,
      logo: { kind: "icon", value: "FileText" },
      sections: [
        {
          heading: `${P}.pages.claimChecklist.valid`,
          starter: `${P}.pages.claimChecklist.validStarter`,
        },
        { heading: `${P}.pages.claimChecklist.attach`, starter: "- [ ]" },
        {
          heading: `${P}.pages.claimChecklist.afterFiling`,
          starter: `${P}.pages.claimChecklist.afterFilingStarter`,
        },
      ],
    },
    {
      key: "photo-standard",
      title: `${P}.pages.photoStandard.title`,
      logo: { kind: "icon", value: "Image" },
      sections: [
        {
          heading: `${P}.pages.photoStandard.shots`,
          starter: `${P}.pages.photoStandard.shotsStarter`,
        },
        {
          heading: `${P}.pages.photoStandard.tips`,
          starter: `${P}.pages.photoStandard.tipsStarter`,
        },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pages.claimLetter.title`,
      logo: { kind: "icon", value: "FileText" },
      sections: [
        {
          heading: `${P}.pages.claimLetter.shipment`,
          starter: `${P}.pages.claimLetter.shipmentStarter`,
        },
        {
          heading: `${P}.pages.claimLetter.whatHappened`,
          starter: "",
        },
        {
          heading: `${P}.pages.claimLetter.liability`,
          starter: `${P}.pages.claimLetter.liabilityStarter`,
        },
        {
          heading: `${P}.pages.claimLetter.amount`,
          starter: `${P}.pages.claimLetter.amountStarter`,
        },
        { heading: `${P}.pages.claimLetter.attachments`, starter: "-" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "weekly-review",
      title: `${P}.recurring.weeklyReview`,
      description: `${P}.recurring.weeklyReviewDescription`,
      column: "logged",
      priority: "medium",
      assignee: "creator",
      dueInDays: 4,
      recurrence: {
        frequency: "weekly",
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "scorecard",
      title: `${P}.recurring.scorecard`,
      description: `${P}.recurring.scorecardDescription`,
      column: "logged",
      priority: "low",
      assignee: "creator",
      dueInDays: 7,
      recurrence: {
        frequency: "monthly",
        monthWeek: 1,
        monthWeekday: 1,
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "crushed",
        title: `${P}.samples.crushed`,
        description: `${P}.samples.crushedDescription`,
        column: "notified",
        priority: "high",
        labels: ["carrier-fault"],
        assignee: "creator",
        startInDays: -2,
        dueInDays: 5,
        customFields: {
          "exception-type": "damage",
          references: `${P}.samples.crushedReferences`,
          carrier: `${P}.samples.carrierA`,
          value: "1840",
          disposition: "hold",
        },
      },
      {
        key: "short",
        title: `${P}.samples.short`,
        column: "checking",
        priority: "medium",
        startInDays: 0,
        dueInDays: 3,
        customFields: {
          "exception-type": "shortage",
          references: `${P}.samples.shortReferences`,
          carrier: `${P}.samples.carrierB`,
          value: "420",
          disposition: "pending",
        },
        subtasks: [`${P}.subtasks.recount`],
      },
      {
        key: "concealed",
        title: `${P}.samples.concealed`,
        description: `${P}.samples.concealedDescription`,
        column: "logged",
        priority: "urgent",
        labels: ["concealed"],
        dueInDays: 1,
        customFields: {
          "exception-type": "damage",
          references: `${P}.samples.concealedReferences`,
          carrier: `${P}.samples.carrierA`,
          value: "960",
          disposition: "hold",
        },
      },
      {
        key: "claim",
        title: `${P}.samples.claim`,
        column: "claim-filed",
        priority: "medium",
        labels: ["carrier-fault"],
        assignee: "creator",
        startInDays: -12,
        dueInDays: 18,
        customFields: {
          "exception-type": "damage",
          references: `${P}.samples.claimReferences`,
          carrier: `${P}.samples.carrierB`,
          value: "3150",
          disposition: "scrap",
        },
      },
      {
        key: "overage",
        title: `${P}.samples.overage`,
        column: "waiting",
        priority: "low",
        labels: ["supplier-fault"],
        startInDays: -4,
        dueInDays: 6,
        customFields: {
          "exception-type": "overage",
          references: `${P}.samples.overageReferences`,
          disposition: "hold",
        },
      },
      {
        key: "labels",
        title: `${P}.samples.labels`,
        column: "resolved",
        priority: "low",
        labels: ["supplier-fault", "chargeback"],
        startInDays: -9,
        dueInDays: -6,
        customFields: {
          "exception-type": "label",
          references: `${P}.samples.labelsReferences`,
          value: "150",
          disposition: "accept",
        },
      },
    ],
  },
};

export default template;
