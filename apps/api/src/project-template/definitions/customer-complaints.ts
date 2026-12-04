import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates", second wave:
// customer complaints and supplier corrective action requests. It pairs
// with the corrective actions (8D) template: a supplier-caused complaint
// opens a supplier request task (in this project, as templates must; the
// first page says how to point the rule at the corrective actions project),
// and a repeat complaint asks for an 8D there. Response dates come from the
// customer or the contract, so the due date is set by hand, never computed.

const P = "projectTemplates:content.customer-complaints";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;
const CLOSED = ["closed", "not-valid"];

const template: ProjectTemplate = {
  id: "customer-complaints",
  version: 1,
  categories: ["manufacturing", "customer-service"],
  icon: "MessageSquareWarning",
  name: "projectTemplates:catalog.customer-complaints.name",
  pitch: "projectTemplates:catalog.customer-complaints.pitch",
  description: "projectTemplates:catalog.customer-complaints.description",
  suggestedKey: "CMP",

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
    { key: "received", name: `${P}.statuses.received`, group: "unstarted" },
    {
      key: "acknowledged",
      name: `${P}.statuses.acknowledged`,
      group: "started",
    },
    {
      key: "investigating",
      name: `${P}.statuses.investigating`,
      group: "started",
    },
    { key: "containment", name: `${P}.statuses.containment`, group: "started" },
    {
      key: "response-sent",
      name: `${P}.statuses.responseSent`,
      group: "started",
    },
    { key: "closed", name: `${C}.statuses.closed`, group: "completed" },
    { key: "not-valid", name: `${P}.statuses.notValid`, group: "cancelled" },
  ],

  labels: [
    {
      key: "supplier-cause",
      name: `${P}.labels.supplierCause`,
      color: "yellow",
    },
    { key: "customer-8d", name: `${P}.labels.customer8d`, color: "purple" },
    { key: "safety", name: `${C}.labels.safety`, color: "red" },
    { key: "repeat", name: `${C}.labels.repeat`, color: "orange" },
  ],

  customFields: [
    { key: "customer", name: `${P}.fields.customer`, type: "text" },
    { key: "part-lot", name: `${P}.fields.partAndLot`, type: "text" },
    {
      key: "type",
      name: `${P}.fields.complaintType`,
      type: "dropdown",
      options: [
        { key: "defect", label: `${P}.options.type.defect` },
        { key: "wrong-item", label: `${P}.options.type.wrongItem` },
        { key: "damage", label: `${P}.options.type.damage` },
        { key: "late", label: `${P}.options.type.late` },
        { key: "labelling", label: `${P}.options.type.labelling` },
        { key: "documents", label: `${P}.options.type.documents` },
        { key: "other", label: `${C}.options.other` },
      ],
    },
    {
      key: "reference",
      name: `${P}.fields.customerReference`,
      type: "text",
    },
    { key: "charge-back", name: `${P}.fields.chargeBack`, type: "number" },
  ],

  views: [
    {
      name: `${P}.views.board`,
      description: `${P}.views.boardDescription`,
      filters: {
        root: { key: "group", operator: "in", values: OPEN },
      },
      display: {
        layout: "board",
        groupBy: "status",
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.responseDates`,
      description: `${P}.views.responseDatesDescription`,
      filters: {
        root: { key: "group", operator: "in", values: OPEN },
      },
      display: { layout: "calendar", groupBy: null },
    },
    {
      name: `${P}.views.byType`,
      description: `${P}.views.byTypeDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "type" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: [
          "customer",
          "part-lot",
          "type",
          "reference",
          "charge-back",
        ],
      },
    },
    {
      name: `${P}.views.supplier`,
      description: `${P}.views.supplierDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["supplier-cause"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.complaint.name`,
      titlePattern: `${P}.taskTemplates.complaint.titlePattern`,
      description: `${P}.taskTemplates.complaint.description`,
      priority: "high",
      subtasks: [
        `${P}.subtasks.acknowledge`,
        `${P}.subtasks.contain`,
        `${P}.subtasks.investigate`,
        `${P}.subtasks.respond`,
      ],
    },
    {
      name: `${P}.taskTemplates.scar.name`,
      titlePattern: `${P}.taskTemplates.scar.titlePattern`,
      description: `${P}.taskTemplates.scar.description`,
      priority: "high",
      labels: ["supplier-cause"],
      subtasks: [
        `${P}.subtasks.scarIssued`,
        `${P}.subtasks.scarAcknowledged`,
        `${P}.subtasks.scarContainment`,
        `${P}.subtasks.scarPlan`,
        `${P}.subtasks.scarVerified`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.received`,
      trigger: { type: "task_created", fromIntake: true },
      conditions: {
        op: "and",
        conditions: [{ field: "due_date", op: "not_set" }],
      },
      actions: [
        { type: "create_subtask", title: `${P}.rules.acknowledgeSubtask` },
        { type: "set_due_date", offsetDays: 1 },
      ],
    },
    {
      name: `${P}.rules.acknowledged`,
      trigger: { type: "status_changed", to: ["acknowledged"] },
      actions: [
        { type: "add_comment", template: `${P}.rules.acknowledgedComment` },
      ],
    },
    {
      name: `${P}.rules.safety`,
      trigger: { type: "label_added", labels: ["safety"] },
      actions: [
        { type: "set_priority", priority: "urgent" },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.safetyMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.customer8d`,
      trigger: { type: "label_added", labels: ["customer-8d"] },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "create_subtask", title: `${P}.rules.containWithinADay` },
      ],
    },
    {
      name: `${P}.rules.supplier`,
      trigger: { type: "label_added", labels: ["supplier-cause"] },
      actions: [
        {
          type: "create_task",
          title: `${P}.rules.scarTitle`,
          description: `${P}.rules.scarDescription`,
          priority: "high",
          dueInDays: 14,
          link: "related",
        },
      ],
    },
    {
      name: `${P}.rules.repeat`,
      trigger: { type: "label_added", labels: ["repeat"] },
      actions: [
        { type: "add_comment", template: `${P}.rules.repeatComment` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.repeatMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.responseSent`,
      trigger: { type: "status_changed", to: ["response-sent"] },
      actions: [
        { type: "set_due_date", offsetDays: 14 },
        { type: "add_comment", template: `${P}.rules.responseSentComment` },
      ],
    },
    {
      name: `${P}.rules.overdue`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [{ field: "status", op: "is_not", columns: CLOSED }],
      },
      actions: [
        {
          type: "notify",
          roles: ["assignees", "lead"],
          message: `${P}.rules.overdueMessage`,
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
    customFields: ["customer", "part-lot", "type", "reference"],
    confirmationMessage: `${P}.form.confirmation`,
  },

  pages: [
    {
      key: "handling",
      title: `${P}.pages.handling.title`,
      logo: { kind: "icon", value: "MessageSquareWarning" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        { heading: `${C}.pages.steps`, starter: `${P}.pages.handling.steps` },
        {
          heading: `${P}.pages.handling.dates`,
          starter: `${P}.pages.handling.datesStarter`,
        },
        {
          heading: `${P}.pages.handling.linking`,
          starter: `${P}.pages.handling.linkingStarter`,
        },
      ],
    },
    {
      key: "scar",
      title: `${P}.pages.scar.title`,
      logo: { kind: "icon", value: "Truck" },
      sections: [
        {
          heading: `${P}.pages.scar.when`,
          starter: `${P}.pages.scar.whenStarter`,
        },
        { heading: `${C}.pages.steps`, starter: `${P}.pages.scar.steps` },
        {
          heading: `${P}.pages.scar.guests`,
          starter: `${P}.pages.scar.guestsStarter`,
        },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pageTemplates.response.name`,
      logo: { kind: "icon", value: "FileText" },
      sections: [
        {
          heading: `${P}.pageTemplates.response.complaint`,
          starter: `${P}.pageTemplates.response.complaintStarter`,
        },
        { heading: `${P}.pageTemplates.response.containment`, starter: "-" },
        { heading: `${P}.pageTemplates.response.rootCause`, starter: "-" },
        { heading: `${P}.pageTemplates.response.actions`, starter: "-" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "weekly-review",
      title: `${P}.recurring.weeklyReview`,
      description: `${P}.recurring.weeklyReviewDescription`,
      column: "received",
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
      key: "trend-review",
      title: `${P}.recurring.trendReview`,
      description: `${P}.recurring.trendReviewDescription`,
      column: "received",
      priority: "medium",
      assignee: "creator",
      dueInDays: 25,
      recurrence: {
        frequency: "monthly",
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "burrs",
        title: `${P}.samples.burrs`,
        description: `${P}.samples.burrsDescription`,
        column: "investigating",
        priority: "high",
        labels: ["customer-8d"],
        assignee: "creator",
        dueInDays: 5,
        customFields: {
          customer: `${P}.samples.burrsCustomer`,
          "part-lot": `${P}.samples.burrsPart`,
          type: "defect",
          reference: `${P}.samples.burrsReference`,
        },
      },
      {
        key: "wrong-colour",
        title: `${P}.samples.wrongColour`,
        column: "received",
        priority: "medium",
        dueInDays: 1,
        customFields: {
          customer: `${P}.samples.wrongColourCustomer`,
          type: "wrong-item",
        },
      },
      {
        key: "crushed",
        title: `${P}.samples.crushed`,
        column: "containment",
        priority: "high",
        dueInDays: 3,
        customFields: {
          customer: `${P}.samples.crushedCustomer`,
          type: "damage",
          "charge-back": "1250",
        },
      },
      {
        key: "coating",
        title: `${P}.samples.coating`,
        description: `${P}.samples.coatingDescription`,
        column: "investigating",
        priority: "high",
        labels: ["supplier-cause", "repeat"],
        dueInDays: 7,
        customFields: {
          customer: `${P}.samples.burrsCustomer`,
          "part-lot": `${P}.samples.coatingPart`,
          type: "defect",
        },
        relations: [{ type: "related", to: "coating-scar" }],
      },
      {
        key: "coating-scar",
        title: `${P}.samples.coatingScar`,
        column: "acknowledged",
        priority: "high",
        dueInDays: 14,
      },
      {
        key: "certificate",
        title: `${P}.samples.certificate`,
        column: "response-sent",
        priority: "low",
        dueInDays: 10,
        customFields: {
          customer: `${P}.samples.wrongColourCustomer`,
          type: "documents",
        },
      },
      {
        key: "late",
        title: `${P}.samples.late`,
        column: "closed",
        priority: "medium",
        startInDays: -12,
        dueInDays: -5,
        customFields: {
          customer: `${P}.samples.crushedCustomer`,
          type: "late",
        },
      },
    ],
  },
};

export default template;
