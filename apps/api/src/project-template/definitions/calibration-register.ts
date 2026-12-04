import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates", second wave: a
// calibration register for small and mid-size plants. One task per gauge
// or instrument stays open while it is in service; its due date is the
// next calibration, set by its owner. "Next due" is a formula helper
// (last calibrated + interval) people can compare against, never a decided
// deadline. Out of tolerance opens an impact assessment.

const P = "projectTemplates:content.calibration-register";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "calibration-register",
  version: 1,
  categories: ["manufacturing"],
  icon: "Gauge",
  name: "projectTemplates:catalog.calibration-register.name",
  pitch: "projectTemplates:catalog.calibration-register.pitch",
  description: "projectTemplates:catalog.calibration-register.description",
  suggestedKey: "CAL",

  project: {
    description: `${P}.projectDescription`,
    features: {
      cycles: false,
      modules: false,
      views: true,
      pages: true,
      whiteboards: false,
      intake: false,
      estimates: false,
      timeTracking: false,
      ai: false,
      updates: false,
    },
    lead: "creator",
  },

  columns: [
    { key: "in-service", name: `${P}.statuses.inService`, group: "unstarted" },
    {
      key: "out",
      name: `${P}.statuses.outForCalibration`,
      group: "started",
    },
    {
      key: "quarantined",
      name: `${P}.statuses.quarantined`,
      group: "started",
    },
    { key: "retired", name: `${C}.statuses.retired`, group: "completed" },
  ],

  labels: [
    { key: "external", name: `${P}.labels.externalLab`, color: "purple" },
    { key: "customer", name: `${P}.labels.customerOwned`, color: "yellow" },
    { key: "impact", name: `${P}.labels.impactAssessment`, color: "red" },
    { key: "msa", name: `${P}.labels.measurementStudy`, color: "teal" },
  ],

  customFields: [
    { key: "gauge", name: `${P}.fields.gauge`, type: "text" },
    {
      key: "last-calibrated",
      name: `${P}.fields.lastCalibrated`,
      type: "date",
    },
    { key: "interval", name: `${P}.fields.interval`, type: "number" },
    {
      key: "next-due",
      name: `${P}.fields.nextDue`,
      type: "formula",
      expression: {
        type: "addDays",
        date: { type: "field", fieldKey: "last-calibrated" },
        days: { type: "field", fieldKey: "interval" },
        unit: "days",
      },
    },
    {
      key: "result",
      name: `${C}.fields.result`,
      type: "dropdown",
      options: [
        { key: "in-tolerance", label: `${P}.options.result.inTolerance` },
        {
          key: "out-of-tolerance",
          label: `${P}.options.result.outOfTolerance`,
        },
        { key: "adjusted", label: `${P}.options.result.adjusted` },
        { key: "retired", label: `${C}.statuses.retired` },
      ],
    },
  ],

  views: [
    {
      name: `${P}.views.register`,
      description: `${P}.views.registerDescription`,
      filters: {
        root: { key: "label", operator: "notIn", labels: ["impact"] },
      },
      display: {
        layout: "spreadsheet",
        groupBy: null,
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: {
        dueDate: true,
        customFields: [
          "gauge",
          "last-calibrated",
          "interval",
          "next-due",
          "result",
        ],
      },
    },
    {
      name: `${P}.views.dueSoon`,
      description: `${P}.views.dueSoonDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            {
              op: "or",
              children: [
                {
                  key: "dueDate",
                  operator: "withinNext",
                  amount: 60,
                  unit: "days",
                },
                { key: "dueDate", operator: "in", values: ["past"] },
              ],
            },
            { key: "group", operator: "in", values: OPEN },
            { key: "label", operator: "notIn", labels: ["impact"] },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: { customFields: ["gauge", "next-due"] },
    },
    {
      name: `${C}.views.calendar`,
      filters: {
        root: { key: "group", operator: "in", values: OPEN },
      },
      display: { layout: "calendar", groupBy: null },
    },
    {
      name: `${P}.views.outOfTolerance`,
      description: `${P}.views.outOfToleranceDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            {
              op: "or",
              children: [
                { key: "label", operator: "in", labels: ["impact"] },
                { key: "status", operator: "in", columns: ["quarantined"] },
              ],
            },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: { layout: "board", groupBy: "status" },
      displayProperties: { customFields: ["gauge", "result"] },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.gauge.name`,
      description: `${P}.taskTemplates.gauge.description`,
      column: "in-service",
      priority: "medium",
      customFields: { interval: "365" },
    },
    {
      name: `${P}.taskTemplates.impact.name`,
      titlePattern: `${P}.taskTemplates.impact.titlePattern`,
      description: `${P}.taskTemplates.impact.description`,
      priority: "high",
      labels: ["impact"],
      subtasks: [
        `${P}.subtasks.listProduct`,
        `${P}.subtasks.decideRecheck`,
        `${P}.subtasks.tellCustomers`,
        `${P}.subtasks.recordDecision`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.outOfTolerance`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "result",
        to: "out-of-tolerance",
      },
      actions: [
        { type: "set_status", column: "quarantined" },
        { type: "set_priority", priority: "urgent" },
        {
          type: "create_task",
          title: `${P}.rules.impactTitle`,
          description: `${P}.rules.impactDescription`,
          priority: "high",
          dueInDays: 7,
          labels: ["impact"],
          link: "related",
        },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.outOfToleranceMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.recorded`,
      trigger: { type: "custom_field_changed", fieldKey: "last-calibrated" },
      conditions: {
        op: "and",
        conditions: [
          {
            op: "or",
            conditions: [
              {
                field: "custom_field",
                fieldKey: "result",
                op: "equals",
                value: "in-tolerance",
              },
              {
                field: "custom_field",
                fieldKey: "result",
                op: "equals",
                value: "adjusted",
              },
            ],
          },
          { field: "labels", op: "not_contains", labels: ["impact"] },
        ],
      },
      actions: [
        { type: "set_status", column: "in-service" },
        { type: "add_comment", template: `${P}.rules.recordedComment` },
      ],
    },
    {
      name: `${P}.rules.retired`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "result",
        to: "retired",
      },
      actions: [{ type: "set_status", column: "retired" }],
    },
    {
      name: `${P}.rules.overdue`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          { field: "status", op: "is_not", columns: ["retired"] },
          { field: "labels", op: "not_contains", labels: ["impact"] },
          { field: "custom_field", fieldKey: "gauge", op: "not_empty" },
        ],
      },
      actions: [
        { type: "add_comment", template: `${P}.rules.overdueComment` },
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
      key: "about",
      title: `${P}.pages.about.title`,
      logo: { kind: "icon", value: "Gauge" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        {
          heading: `${P}.pages.about.howItWorks`,
          starter: `${P}.pages.about.howItWorksStarter`,
        },
        {
          heading: `${P}.pages.about.nextDue`,
          starter: `${P}.pages.about.nextDueStarter`,
        },
        {
          heading: `${P}.pages.about.whenToMove`,
          starter: `${P}.pages.about.whenToMoveStarter`,
        },
      ],
    },
    {
      key: "procedure",
      title: `${P}.pages.procedure.title`,
      logo: { kind: "icon", value: "ScrollText" },
      sections: [
        { heading: `${C}.pages.steps`, starter: "1." },
        {
          heading: `${P}.pages.procedure.records`,
          starter: `${P}.pages.procedure.recordsStarter`,
        },
      ],
    },
    {
      key: "out-of-tolerance",
      title: `${P}.pages.outOfTolerance.title`,
      logo: { kind: "icon", value: "ShieldAlert" },
      sections: [
        {
          heading: `${P}.pages.outOfTolerance.first`,
          starter: `${P}.pages.outOfTolerance.firstStarter`,
        },
        {
          heading: `${P}.pages.outOfTolerance.impact`,
          starter: `${P}.pages.outOfTolerance.impactStarter`,
        },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "monthly-review",
      title: `${P}.recurring.monthlyReview`,
      description: `${P}.recurring.monthlyReviewDescription`,
      column: "in-service",
      priority: "medium",
      assignee: "creator",
      dueInDays: 7,
      recurrence: { frequency: "monthly", skipNonWorkingDays: true },
    },
    {
      key: "interval-review",
      title: `${P}.recurring.intervalReview`,
      description: `${P}.recurring.intervalReviewDescription`,
      column: "in-service",
      priority: "medium",
      assignee: "creator",
      dueInDays: 60,
      recurrence: { frequency: "yearly", skipNonWorkingDays: true },
    },
  ],

  sample: {
    tasks: [
      {
        key: "micrometer",
        title: `${P}.samples.micrometer`,
        column: "in-service",
        priority: "medium",
        assignee: "creator",
        dueInDays: 21,
        customFields: {
          gauge: `${P}.samples.micrometerGauge`,
          interval: "365",
          result: "in-tolerance",
        },
      },
      {
        key: "torque",
        title: `${P}.samples.torque`,
        column: "out",
        priority: "medium",
        labels: ["external"],
        dueInDays: 5,
        customFields: {
          gauge: `${P}.samples.torqueGauge`,
          interval: "180",
        },
      },
      {
        key: "pressure",
        title: `${P}.samples.pressure`,
        description: `${P}.samples.pressureDescription`,
        column: "quarantined",
        priority: "urgent",
        dueInDays: 0,
        customFields: {
          gauge: `${P}.samples.pressureGauge`,
          interval: "365",
          result: "out-of-tolerance",
        },
        relations: [{ type: "related", to: "impact" }],
      },
      {
        key: "impact",
        title: `${P}.samples.impact`,
        column: "out",
        priority: "high",
        labels: ["impact"],
        assignee: "creator",
        dueInDays: 6,
      },
      {
        key: "cmm",
        title: `${P}.samples.cmm`,
        column: "in-service",
        priority: "medium",
        labels: ["external", "msa"],
        dueInDays: 45,
        customFields: {
          gauge: `${P}.samples.cmmGauge`,
          interval: "365",
          result: "adjusted",
        },
      },
      {
        key: "plug",
        title: `${P}.samples.plug`,
        column: "in-service",
        priority: "low",
        labels: ["customer"],
        dueInDays: 90,
        customFields: {
          gauge: `${P}.samples.plugGauge`,
          interval: "730",
          result: "in-tolerance",
        },
      },
      {
        key: "caliper",
        title: `${P}.samples.caliper`,
        column: "retired",
        priority: "low",
        customFields: {
          gauge: `${P}.samples.caliperGauge`,
          result: "retired",
        },
      },
    ],
  },
};

export default template;
