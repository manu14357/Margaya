import type { ProjectTemplate, TextKey } from "../types";

// Research report "Manufacturing and warehouse templates", second wave:
// a cycle count programme and its variance investigations. Count waves
// repeat by ABC class; a Variance % beyond the tolerance opens an
// investigation through a number threshold rule. Counts and adjustments are
// posted in the warehouse system; this project holds the schedule and the
// investigations, never the stock balances.

const P = "projectTemplates:content.cycle-counts";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;
const CLOSED = ["reconciled", "cancelled"];
const WAVE: TextKey[] = [
  `${P}.subtasks.freeze`,
  `${P}.subtasks.blindCount`,
  `${P}.subtasks.recordCounts`,
  `${P}.subtasks.recount`,
];

const template: ProjectTemplate = {
  id: "cycle-counts",
  version: 1,
  categories: ["warehouse-logistics", "operations"],
  icon: "Boxes",
  name: "projectTemplates:catalog.cycle-counts.name",
  pitch: "projectTemplates:catalog.cycle-counts.pitch",
  description: "projectTemplates:catalog.cycle-counts.description",
  suggestedKey: "CYC",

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
    { key: "scheduled", name: `${C}.statuses.scheduled`, group: "unstarted" },
    { key: "counting", name: `${P}.statuses.counting`, group: "started" },
    { key: "recount", name: `${P}.statuses.recount`, group: "started" },
    {
      key: "investigating",
      name: `${P}.statuses.investigating`,
      group: "started",
    },
    { key: "reconciled", name: `${P}.statuses.reconciled`, group: "completed" },
    { key: "cancelled", name: `${C}.statuses.cancelled`, group: "cancelled" },
  ],

  labels: [
    { key: "investigation", name: `${P}.labels.investigation`, color: "teal" },
    { key: "adjustment", name: `${P}.labels.adjustment`, color: "orange" },
    { key: "repeat", name: `${C}.labels.repeat`, color: "purple" },
  ],

  customFields: [
    {
      key: "class",
      name: `${P}.fields.countClass`,
      type: "dropdown",
      options: [
        { key: "a", label: `${P}.options.class.a` },
        { key: "b", label: `${P}.options.class.b` },
        { key: "c", label: `${P}.options.class.c` },
        { key: "location", label: `${P}.options.class.location` },
        { key: "exception", label: `${P}.options.class.exception` },
      ],
    },
    { key: "zone", name: `${P}.fields.zone`, type: "text" },
    { key: "expected", name: `${P}.fields.expected`, type: "number" },
    { key: "counted", name: `${P}.fields.counted`, type: "number" },
    { key: "variance", name: `${P}.fields.variance`, type: "number" },
  ],

  views: [
    {
      name: `${P}.views.schedule`,
      description: `${P}.views.scheduleDescription`,
      filters: {
        root: {
          key: "label",
          operator: "notIn",
          labels: ["investigation"],
        },
      },
      display: { layout: "calendar", groupBy: null },
    },
    {
      name: `${P}.views.investigations`,
      description: `${P}.views.investigationsDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["investigation"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "board",
        groupBy: "status",
        orderBy: { field: "priority" },
      },
    },
    {
      name: `${P}.views.variances`,
      description: `${P}.views.variancesDescription`,
      filters: {
        root: {
          key: "customField",
          field: "variance",
          operator: "notIn",
          options: ["none"],
        },
      },
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "class" },
        orderBy: { field: "updatedAt", direction: "desc" },
      },
      displayProperties: {
        customFields: ["class", "zone", "expected", "counted", "variance"],
      },
    },
    {
      name: `${C}.views.myWork`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "assignee", operator: "in", values: ["me"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: "status",
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.wave.name`,
      titlePattern: `${P}.taskTemplates.wave.titlePattern`,
      description: `${P}.taskTemplates.wave.description`,
      priority: "medium",
      subtasks: WAVE,
    },
    {
      name: `${P}.taskTemplates.investigation.name`,
      titlePattern: `${P}.taskTemplates.investigation.titlePattern`,
      description: `${P}.taskTemplates.investigation.description`,
      column: "investigating",
      priority: "high",
      labels: ["investigation"],
      subtasks: [
        `${P}.subtasks.checkReceipts`,
        `${P}.subtasks.checkPicks`,
        `${P}.subtasks.checkUnits`,
        `${P}.subtasks.checkDamage`,
        `${P}.subtasks.rootCause`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.over`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "variance",
        crosses: { op: "gt", value: 2 },
      },
      actions: [
        { type: "set_priority", priority: "high" },
        {
          type: "create_task",
          title: `${P}.rules.investigateTitle`,
          description: `${P}.rules.investigateDescription`,
          column: "investigating",
          priority: "high",
          dueInDays: 3,
          labels: ["investigation"],
          link: "related",
        },
      ],
    },
    {
      name: `${P}.rules.under`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "variance",
        crosses: { op: "lt", value: -2 },
      },
      actions: [
        { type: "set_priority", priority: "high" },
        {
          type: "create_task",
          title: `${P}.rules.investigateTitle`,
          description: `${P}.rules.investigateDescription`,
          column: "investigating",
          priority: "high",
          dueInDays: 3,
          labels: ["investigation"],
          link: "related",
        },
      ],
    },
    {
      name: `${P}.rules.large`,
      trigger: { type: "custom_field_changed", fieldKey: "variance" },
      conditions: {
        op: "or",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "variance",
            op: "gte",
            value: "10",
          },
          {
            field: "custom_field",
            fieldKey: "variance",
            op: "lte",
            value: "-10",
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.largeMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.recount`,
      trigger: { type: "status_changed", to: ["recount"] },
      actions: [{ type: "add_comment", template: `${P}.rules.recountComment` }],
    },
    {
      name: `${P}.rules.closeInvestigation`,
      trigger: { type: "status_changed", to: ["reconciled"] },
      conditions: {
        op: "and",
        conditions: [
          { field: "labels", op: "contains", labels: ["investigation"] },
        ],
      },
      actions: [
        {
          type: "create_subtask",
          title: `${P}.rules.confirmPosted`,
        },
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

  pages: [
    {
      key: "procedure",
      title: `${P}.pages.procedure.title`,
      logo: { kind: "icon", value: "ClipboardList" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${P}.pages.procedure.aboutStarter`,
        },
        { heading: `${C}.pages.steps`, starter: `${P}.pages.procedure.steps` },
        {
          heading: `${P}.pages.procedure.variance`,
          starter: `${P}.pages.procedure.varianceStarter`,
        },
      ],
    },
    {
      key: "tolerances",
      title: `${P}.pages.tolerances.title`,
      logo: { kind: "icon", value: "Table" },
      sections: [
        {
          heading: `${P}.pages.tolerances.howOften`,
          starter: `${P}.pages.tolerances.howOftenStarter`,
        },
        {
          heading: `${P}.pages.tolerances.table`,
          starter: `${P}.pages.tolerances.tableStarter`,
        },
      ],
    },
    {
      key: "system",
      title: `${P}.pages.system.title`,
      logo: { kind: "icon", value: "Database" },
      sections: [
        {
          heading: `${P}.pages.system.stays`,
          starter: `${P}.pages.system.staysStarter`,
        },
        {
          heading: `${P}.pages.system.here`,
          starter: `${P}.pages.system.hereStarter`,
        },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "a-wave",
      title: `${P}.recurring.aWave`,
      description: `${P}.recurring.waveDescription`,
      column: "scheduled",
      priority: "medium",
      dueInDays: 2,
      customFields: { class: "a" },
      subtasks: WAVE,
      recurrence: {
        frequency: "weekly",
        trigger: "schedule",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "b-wave",
      title: `${P}.recurring.bWave`,
      description: `${P}.recurring.waveDescription`,
      column: "scheduled",
      priority: "medium",
      dueInDays: 7,
      customFields: { class: "b" },
      subtasks: WAVE,
      recurrence: {
        frequency: "monthly",
        trigger: "schedule",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "c-wave",
      title: `${P}.recurring.cWave`,
      description: `${P}.recurring.waveDescription`,
      column: "scheduled",
      priority: "medium",
      dueInDays: 21,
      customFields: { class: "c" },
      subtasks: WAVE,
      recurrence: {
        frequency: "monthly",
        interval: 3,
        trigger: "schedule",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "review",
      title: `${P}.recurring.review`,
      description: `${P}.recurring.reviewDescription`,
      column: "scheduled",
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
      key: "accuracy",
      title: `${P}.recurring.accuracy`,
      description: `${P}.recurring.accuracyDescription`,
      column: "scheduled",
      priority: "medium",
      assignee: "creator",
      dueInDays: 28,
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
        key: "aisle-12",
        title: `${P}.samples.aisle12`,
        column: "counting",
        priority: "medium",
        assignee: "creator",
        dueInDays: 0,
        customFields: {
          class: "a",
          zone: `${P}.samples.aisle12Zone`,
          expected: "480",
        },
      },
      {
        key: "bulk",
        title: `${P}.samples.bulk`,
        description: `${P}.samples.bulkDescription`,
        column: "recount",
        priority: "high",
        dueInDays: 1,
        customFields: {
          class: "b",
          zone: `${P}.samples.bulkZone`,
          expected: "1200",
          counted: "1164",
          variance: "-3",
        },
        relations: [{ type: "related", to: "bulk-investigation" }],
      },
      {
        key: "bulk-investigation",
        title: `${P}.samples.bulkInvestigation`,
        column: "investigating",
        priority: "high",
        labels: ["investigation"],
        dueInDays: 3,
        customFields: { zone: `${P}.samples.bulkZone` },
      },
      {
        key: "negative",
        title: `${P}.samples.negative`,
        column: "scheduled",
        priority: "medium",
        dueInDays: 2,
        customFields: {
          class: "exception",
          zone: `${P}.samples.negativeZone`,
        },
      },
      {
        key: "mezzanine",
        title: `${P}.samples.mezzanine`,
        column: "scheduled",
        priority: "low",
        dueInDays: 20,
        customFields: {
          class: "c",
          zone: `${P}.samples.mezzanineZone`,
        },
      },
      {
        key: "fast-movers",
        title: `${P}.samples.fastMovers`,
        column: "reconciled",
        priority: "medium",
        startInDays: -7,
        dueInDays: -6,
        customFields: {
          class: "a",
          zone: `${P}.samples.fastMoversZone`,
          expected: "960",
          counted: "958",
          variance: "-0.2",
        },
      },
      {
        key: "uom",
        title: `${P}.samples.uom`,
        description: `${P}.samples.uomDescription`,
        column: "reconciled",
        priority: "high",
        labels: ["investigation", "adjustment"],
        startInDays: -6,
        dueInDays: -4,
        customFields: { zone: `${P}.samples.fastMoversZone` },
      },
    ],
  },
};

export default template;
