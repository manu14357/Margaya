import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": corrective
// actions (8D). The statuses group the eight disciplines into the stages a
// team actually moves through; the 8D task template carries all of them.
// Closing without a confirmed effective fix sends the case back to root
// cause, so a corrective action is not closed before it is done.

const P = "projectTemplates:content.corrective-actions";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "corrective-actions",
  version: 1,
  categories: ["manufacturing", "operations"],
  icon: "ClipboardCheck",
  name: "projectTemplates:catalog.corrective-actions.name",
  pitch: "projectTemplates:catalog.corrective-actions.pitch",
  description: "projectTemplates:catalog.corrective-actions.description",
  suggestedKey: "CAPA",

  project: {
    description: `${P}.projectDescription`,
    features: {
      cycles: false,
      modules: false,
      views: true,
      pages: true,
      whiteboards: true,
      intake: false,
      estimates: false,
      timeTracking: false,
      ai: false,
      updates: false,
      inspections: false,
    },
    lead: "creator",
  },

  columns: [
    { key: "raised", name: `${P}.statuses.raised`, group: "unstarted" },
    {
      key: "containment",
      name: `${P}.statuses.containment`,
      group: "started",
    },
    { key: "root-cause", name: `${P}.statuses.rootCause`, group: "started" },
    {
      key: "corrective-action",
      name: `${P}.statuses.correctiveAction`,
      group: "started",
    },
    {
      key: "prevent-recurrence",
      name: `${P}.statuses.preventRecurrence`,
      group: "started",
    },
    {
      key: "effectiveness",
      name: `${P}.statuses.effectivenessCheck`,
      group: "started",
    },
    { key: "closed", name: `${C}.statuses.closed`, group: "completed" },
    { key: "not-needed", name: `${P}.statuses.notNeeded`, group: "cancelled" },
  ],

  labels: [
    { key: "customer-8d", name: `${P}.labels.customer8d`, color: "orange" },
    { key: "supplier", name: `${C}.fields.supplier`, color: "teal" },
    { key: "repeat", name: `${C}.labels.repeat`, color: "purple" },
    { key: "safety", name: `${C}.labels.safety`, color: "red" },
  ],

  customFields: [
    {
      key: "source",
      name: `${C}.fields.source`,
      type: "dropdown",
      options: [
        { key: "nonconformance", label: `${P}.options.source.nonconformance` },
        { key: "complaint", label: `${P}.options.source.complaint` },
        { key: "internal-audit", label: `${P}.options.source.internalAudit` },
        { key: "external-audit", label: `${P}.options.source.externalAudit` },
        { key: "supplier", label: `${C}.fields.supplier` },
        { key: "trend", label: `${P}.options.source.trend` },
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
      key: "cause-category",
      name: `${P}.fields.causeCategory`,
      type: "dropdown",
      options: [
        { key: "people", label: `${P}.options.cause.people` },
        { key: "machine", label: `${P}.options.cause.machine` },
        { key: "method", label: `${P}.options.cause.method` },
        { key: "material", label: `${P}.options.cause.material` },
        { key: "measurement", label: `${P}.options.cause.measurement` },
        { key: "environment", label: `${P}.options.cause.environment` },
      ],
    },
    {
      key: "effectiveness",
      name: `${P}.fields.effectiveness`,
      type: "dropdown",
      required: true,
      options: [
        { key: "not-checked", label: `${P}.options.effectiveness.notChecked` },
        { key: "effective", label: `${P}.options.effectiveness.effective` },
        {
          key: "not-effective",
          label: `${P}.options.effectiveness.notEffective`,
        },
      ],
      defaultOption: "not-checked",
    },
    { key: "reference", name: `${P}.fields.reference`, type: "text" },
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
      name: `${C}.views.overdue`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "group", operator: "in", values: OPEN },
            { key: "dueDate", operator: "in", values: ["past"] },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.bySource`,
      description: `${P}.views.bySourceDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "source" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: ["source", "severity", "cause-category", "reference"],
      },
    },
    {
      name: `${P}.views.effectivenessChecks`,
      description: `${P}.views.effectivenessChecksDescription`,
      filters: {
        root: { key: "status", operator: "in", columns: ["effectiveness"] },
      },
      display: { layout: "calendar", groupBy: null },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.eightD.name`,
      titlePattern: `${P}.taskTemplates.eightD.titlePattern`,
      description: `${P}.taskTemplates.eightD.description`,
      priority: "high",
      subtasks: [
        `${P}.subtasks.d0`,
        `${P}.subtasks.d1`,
        `${P}.subtasks.d2`,
        `${P}.subtasks.d3`,
        `${P}.subtasks.d4`,
        `${P}.subtasks.d5`,
        `${P}.subtasks.d6`,
        `${P}.subtasks.d7`,
        `${P}.subtasks.d8`,
      ],
    },
    {
      name: `${P}.taskTemplates.quick.name`,
      description: `${P}.taskTemplates.quick.description`,
      priority: "medium",
      subtasks: [
        `${P}.subtasks.contain`,
        `${P}.subtasks.findCause`,
        `${P}.subtasks.fix`,
        `${P}.subtasks.checkItWorked`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.customer8d`,
      trigger: { type: "label_added", labels: ["customer-8d"] },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "set_due_date", offsetDays: 1 },
        { type: "create_subtask", title: `${P}.rules.confirmContainment` },
        {
          type: "notify",
          roles: ["assignees"],
          message: `${P}.rules.customer8dMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.preventRecurrence`,
      trigger: { type: "status_changed", to: ["prevent-recurrence"] },
      actions: [
        { type: "create_subtask", title: `${P}.rules.updatePfmea` },
        { type: "create_subtask", title: `${P}.rules.updateControlPlan` },
        { type: "create_subtask", title: `${P}.rules.updateInstruction` },
        { type: "create_subtask", title: `${P}.rules.checkSimilar` },
      ],
    },
    {
      name: `${P}.rules.effectivenessCheck`,
      trigger: { type: "status_changed", to: ["effectiveness"] },
      actions: [
        { type: "set_due_date", offsetDays: 30 },
        { type: "add_comment", template: `${P}.rules.effectivenessComment` },
      ],
    },
    {
      name: `${P}.rules.noCloseWithoutCheck`,
      trigger: { type: "status_changed", to: ["closed"] },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "effectiveness",
            op: "not_equals",
            value: "effective",
          },
        ],
      },
      actions: [
        { type: "set_status", column: "root-cause" },
        { type: "add_comment", template: `${P}.rules.reopenedComment` },
      ],
    },
    {
      name: `${P}.rules.overdue`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          { field: "status", op: "is_not", columns: ["closed", "not-needed"] },
        ],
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

  pages: [
    {
      key: "how-we-run",
      title: `${P}.pages.howWeRun.title`,
      logo: { kind: "icon", value: "ClipboardCheck" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        {
          heading: `${P}.pages.howWeRun.whenToOpen`,
          starter: `${P}.pages.howWeRun.whenToOpenStarter`,
        },
        {
          heading: `${P}.pages.howWeRun.stages`,
          starter: `${P}.pages.howWeRun.stagesStarter`,
        },
        {
          heading: `${P}.pages.howWeRun.closing`,
          starter: `${P}.pages.howWeRun.closingStarter`,
        },
        { heading: `${C}.pages.roles`, starter: "-" },
      ],
    },
    {
      key: "root-cause-tools",
      title: `${P}.pages.tools.title`,
      logo: { kind: "icon", value: "Search" },
      sections: [
        {
          heading: `${P}.pages.tools.fiveWhys`,
          starter: `${P}.pages.tools.fiveWhysStarter`,
        },
        {
          heading: `${P}.pages.tools.isIsNot`,
          starter: `${P}.pages.tools.isIsNotStarter`,
        },
        {
          heading: `${P}.pages.tools.causeMap`,
          starter: `${P}.pages.tools.causeMapStarter`,
        },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pageTemplates.report.name`,
      logo: { kind: "icon", value: "FileText" },
      sections: [
        { heading: `${P}.subtasks.d0`, starter: "" },
        { heading: `${P}.subtasks.d1`, starter: "-" },
        {
          heading: `${P}.subtasks.d2`,
          starter: `${P}.pageTemplates.report.problemStarter`,
        },
        { heading: `${P}.subtasks.d3`, starter: "- [ ]" },
        { heading: `${P}.subtasks.d4`, starter: "1." },
        { heading: `${P}.subtasks.d5`, starter: "" },
        { heading: `${P}.subtasks.d6`, starter: "- [ ]" },
        { heading: `${P}.subtasks.d7`, starter: "- [ ]" },
        { heading: `${P}.subtasks.d8`, starter: "" },
      ],
    },
  ],

  whiteboards: [
    { title: `${P}.boards.causeMap`, icon: "🐟", board: "fishbone" },
  ],

  recurringTasks: [
    {
      key: "monthly-review",
      title: `${P}.recurring.monthlyReview`,
      description: `${P}.recurring.monthlyReviewDescription`,
      priority: "medium",
      assignee: "creator",
      dueInDays: 7,
      recurrence: { frequency: "monthly", skipNonWorkingDays: true },
    },
    {
      key: "trend-review",
      title: `${P}.recurring.trendReview`,
      description: `${P}.recurring.trendReviewDescription`,
      priority: "medium",
      assignee: "creator",
      dueInDays: 28,
      recurrence: {
        frequency: "monthly",
        interval: 3,
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "harness",
        title: `${P}.samples.harness`,
        description: `${P}.samples.harnessDescription`,
        column: "containment",
        priority: "urgent",
        labels: ["customer-8d"],
        assignee: "creator",
        startInDays: -1,
        dueInDays: 1,
        customFields: {
          source: "complaint",
          severity: "major",
          reference: `${P}.samples.harnessReference`,
        },
      },
      {
        key: "burrs",
        title: `${P}.samples.burrs`,
        column: "root-cause",
        priority: "high",
        startInDays: -6,
        dueInDays: 8,
        customFields: {
          source: "nonconformance",
          severity: "minor",
          "cause-category": "machine",
          reference: `${P}.samples.burrsReference`,
        },
      },
      {
        key: "coating",
        title: `${P}.samples.coating`,
        column: "corrective-action",
        priority: "high",
        labels: ["supplier"],
        dueInDays: 14,
        customFields: {
          source: "supplier",
          severity: "major",
          "cause-category": "material",
        },
      },
      {
        key: "misprints",
        title: `${P}.samples.misprints`,
        description: `${P}.samples.misprintsDescription`,
        column: "prevent-recurrence",
        priority: "medium",
        labels: ["repeat"],
        dueInDays: 10,
        customFields: {
          source: "trend",
          severity: "minor",
          "cause-category": "method",
        },
      },
      {
        key: "torque",
        title: `${P}.samples.torque`,
        column: "effectiveness",
        priority: "medium",
        labels: ["safety"],
        dueInDays: 21,
        customFields: {
          source: "internal-audit",
          severity: "major",
          "cause-category": "measurement",
        },
      },
      {
        key: "scratches",
        title: `${P}.samples.scratches`,
        column: "closed",
        priority: "low",
        startInDays: -40,
        dueInDays: -5,
        customFields: {
          source: "complaint",
          severity: "minor",
          "cause-category": "method",
          effectiveness: "effective",
        },
      },
    ],
  },
};

export default template;
