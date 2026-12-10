import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": nonconformance and
// material review. The daily-volume quality queue: inspectors and operators
// report through the public form without a project seat, and use-as-is or
// repair decisions always get a sub-task asking for the engineering approval
// to be written down.

const P = "projectTemplates:content.nonconformance";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "nonconformance",
  // 2: the closed column locks its NCRs (reopen needs locked_task:reopen).
  version: 2,
  categories: ["manufacturing", "warehouse-logistics"],
  icon: "PackageX",
  name: "projectTemplates:catalog.nonconformance.name",
  pitch: "projectTemplates:catalog.nonconformance.pitch",
  description: "projectTemplates:catalog.nonconformance.description",
  suggestedKey: "NCR",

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
    { key: "reported", name: `${P}.statuses.reported`, group: "unstarted" },
    { key: "contained", name: `${P}.statuses.contained`, group: "started" },
    {
      key: "material-review",
      name: `${P}.statuses.materialReview`,
      group: "started",
    },
    {
      key: "disposition",
      name: `${P}.statuses.disposition`,
      group: "started",
    },
    {
      key: "closed",
      name: `${C}.statuses.closed`,
      group: "completed",
      locksTasks: true,
    },
    { key: "void", name: `${P}.statuses.void`, group: "cancelled" },
  ],

  labels: [
    { key: "incoming", name: `${P}.labels.incoming`, color: "teal" },
    {
      key: "customer-return",
      name: `${P}.labels.customerReturn`,
      color: "orange",
    },
    { key: "repeat", name: `${C}.labels.repeat`, color: "purple" },
    { key: "safety", name: `${C}.labels.safety`, color: "red" },
  ],

  customFields: [
    { key: "part-lot", name: `${P}.fields.partAndLot`, type: "text" },
    {
      key: "defect-type",
      name: `${P}.fields.defectType`,
      type: "dropdown",
      options: [
        { key: "dimensional", label: `${P}.options.defect.dimensional` },
        { key: "cosmetic", label: `${P}.options.defect.cosmetic` },
        { key: "material", label: `${P}.options.defect.material` },
        { key: "functional", label: `${P}.options.defect.functional` },
        { key: "documentation", label: `${P}.options.defect.documentation` },
        { key: "packaging", label: `${P}.options.defect.packaging` },
      ],
    },
    {
      key: "severity",
      name: `${C}.fields.severity`,
      type: "dropdown",
      options: [
        { key: "critical", label: `${C}.options.critical` },
        { key: "major", label: `${C}.options.major` },
        { key: "minor", label: `${C}.options.minor` },
      ],
    },
    {
      key: "disposition",
      name: `${P}.fields.disposition`,
      type: "dropdown",
      options: [
        { key: "not-decided", label: `${P}.options.disposition.notDecided` },
        { key: "use-as-is", label: `${P}.options.disposition.useAsIs` },
        { key: "rework", label: `${P}.options.disposition.rework` },
        { key: "repair", label: `${P}.options.disposition.repair` },
        { key: "return", label: `${P}.options.disposition.returnToSupplier` },
        { key: "scrap", label: `${P}.options.disposition.scrap` },
        { key: "regrade", label: `${P}.options.disposition.regrade` },
      ],
      defaultOption: "not-decided",
    },
    {
      key: "quantity-held",
      name: `${P}.fields.quantityHeld`,
      type: "number",
    },
  ],

  views: [
    {
      name: `${P}.views.board`,
      filters: {
        root: { key: "group", operator: "notIn", values: ["cancelled"] },
      },
      display: { layout: "board", groupBy: "status" },
    },
    {
      name: `${P}.views.materialReview`,
      description: `${P}.views.materialReviewDescription`,
      filters: {
        root: { key: "status", operator: "in", columns: ["material-review"] },
      },
      display: {
        layout: "list",
        groupBy: { customField: "severity" },
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.defectsByType`,
      description: `${P}.views.defectsByTypeDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "defect-type" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: ["part-lot", "defect-type", "severity", "disposition"],
      },
    },
    {
      name: `${P}.views.heldStock`,
      description: `${P}.views.heldStockDescription`,
      filters: { root: { key: "group", operator: "in", values: OPEN } },
      display: {
        layout: "spreadsheet",
        groupBy: null,
        orderBy: { field: "createdAt", direction: "asc" },
      },
      displayProperties: {
        customFields: ["part-lot", "quantity-held", "disposition"],
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.report.name`,
      titlePattern: `${P}.taskTemplates.report.titlePattern`,
      description: `${P}.taskTemplates.report.description`,
      priority: "medium",
    },
    {
      name: `${P}.taskTemplates.incoming.name`,
      titlePattern: `${P}.taskTemplates.incoming.titlePattern`,
      description: `${P}.taskTemplates.incoming.description`,
      priority: "medium",
      labels: ["incoming"],
      customFields: { "defect-type": "material" },
      subtasks: [
        `${P}.subtasks.holdLot`,
        `${P}.subtasks.tellPurchasing`,
        `${P}.subtasks.askSupplier`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.critical`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "severity",
            op: "equals",
            value: "critical",
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "set_due_date", offsetDays: 1 },
        { type: "create_subtask", title: `${P}.rules.quarantine` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.criticalMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.engineeringApproval`,
      trigger: { type: "status_changed", to: ["disposition"] },
      conditions: {
        op: "or",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "disposition",
            op: "equals",
            value: "use-as-is",
          },
          {
            field: "custom_field",
            fieldKey: "disposition",
            op: "equals",
            value: "repair",
          },
        ],
      },
      actions: [
        { type: "create_subtask", title: `${P}.rules.recordApproval` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.approvalMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.supplierReturn`,
      trigger: { type: "status_changed", to: ["disposition"] },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "disposition",
            op: "equals",
            value: "return",
          },
        ],
      },
      actions: [
        { type: "create_subtask", title: `${P}.rules.supplierRequest` },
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
      name: `${P}.rules.overdue`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          { field: "status", op: "is_not", columns: ["closed", "void"] },
        ],
      },
      actions: [
        {
          type: "notify",
          roles: ["assignees"],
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
    customFields: ["part-lot", "defect-type", "quantity-held"],
    confirmationMessage: `${P}.form.confirmation`,
  },

  pages: [
    {
      key: "how-to-report",
      title: `${P}.pages.howToReport.title`,
      logo: { kind: "icon", value: "PackageX" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        {
          heading: `${P}.pages.howToReport.tagIt`,
          starter: `${P}.pages.howToReport.tagItStarter`,
        },
        {
          heading: `${P}.pages.howToReport.reportIt`,
          starter: `${P}.pages.howToReport.reportItStarter`,
        },
        {
          heading: `${C}.pages.whatHappensNext`,
          starter: `${P}.pages.howToReport.nextStarter`,
        },
      ],
    },
    {
      key: "dispositions",
      title: `${P}.pages.dispositions.title`,
      logo: { kind: "icon", value: "Shield" },
      sections: [
        {
          heading: `${P}.pages.dispositions.matrix`,
          starter: `${P}.pages.dispositions.matrixStarter`,
        },
        {
          heading: `${P}.pages.dispositions.recording`,
          starter: `${P}.pages.dispositions.recordingStarter`,
        },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "weekly-review",
      title: `${P}.recurring.weeklyReview`,
      description: `${P}.recurring.weeklyReviewDescription`,
      priority: "medium",
      assignee: "creator",
      dueInDays: 2,
      recurrence: {
        frequency: "weekly",
        weekdays: [2],
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "bore",
        title: `${P}.samples.bore`,
        description: `${P}.samples.boreDescription`,
        column: "material-review",
        priority: "high",
        assignee: "creator",
        startInDays: -2,
        dueInDays: 1,
        customFields: {
          "part-lot": `${P}.samples.borePart`,
          "defect-type": "dimensional",
          severity: "major",
          "quantity-held": "140",
        },
      },
      {
        key: "resin",
        title: `${P}.samples.resin`,
        column: "contained",
        priority: "medium",
        labels: ["incoming"],
        dueInDays: 3,
        customFields: {
          "part-lot": `${P}.samples.resinPart`,
          "defect-type": "material",
          severity: "major",
          "quantity-held": "12",
        },
      },
      {
        key: "paint",
        title: `${P}.samples.paint`,
        column: "disposition",
        priority: "low",
        dueInDays: 4,
        customFields: {
          "part-lot": `${P}.samples.paintPart`,
          "defect-type": "cosmetic",
          severity: "minor",
          disposition: "rework",
          "quantity-held": "36",
        },
      },
      {
        key: "return",
        title: `${P}.samples.return`,
        column: "reported",
        priority: "medium",
        labels: ["customer-return"],
        dueInDays: 5,
        customFields: {
          "part-lot": `${P}.samples.returnPart`,
          "defect-type": "functional",
          severity: "major",
          "quantity-held": "4",
        },
      },
      {
        key: "cert",
        title: `${P}.samples.cert`,
        // Not "closed": that column locks its tasks, and examples must stay
        // removable.
        column: "disposition",
        priority: "low",
        startInDays: -3,
        dueInDays: 2,
        customFields: {
          "part-lot": `${P}.samples.certPart`,
          "defect-type": "documentation",
          severity: "minor",
          disposition: "use-as-is",
          "quantity-held": "0",
        },
      },
    ],
  },
};

export default template;
