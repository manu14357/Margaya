import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": maintenance
// requests and planned maintenance, for small and mid-size sites without a
// maintenance system. The planned rounds are real repeating tasks the
// template installs, so they run from day one; time tracking is on so
// technicians can log wrench time. Its pages say when to move to a
// maintenance system and that this board never authorises work.

const P = "projectTemplates:content.maintenance";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;
const DONE = ["done", "wont-fix"];

const template: ProjectTemplate = {
  id: "maintenance",
  version: 1,
  categories: ["manufacturing", "warehouse-logistics", "facilities"],
  icon: "Wrench",
  name: "projectTemplates:catalog.maintenance.name",
  pitch: "projectTemplates:catalog.maintenance.pitch",
  description: "projectTemplates:catalog.maintenance.description",
  suggestedKey: "MNT",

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
      timeTracking: true,
      ai: false,
      updates: false,
      inspections: false,
    },
    lead: "creator",
  },

  columns: [
    { key: "requested", name: `${C}.statuses.requested`, group: "unstarted" },
    { key: "scheduled", name: `${C}.statuses.scheduled`, group: "unstarted" },
    { key: "in-progress", name: `${C}.statuses.inProgress`, group: "started" },
    {
      key: "waiting",
      name: `${P}.statuses.waitingOnParts`,
      group: "started",
    },
    { key: "done", name: `${C}.statuses.done`, group: "completed" },
    { key: "wont-fix", name: `${P}.statuses.wontFix`, group: "cancelled" },
  ],

  labels: [
    { key: "breakdown", name: `${P}.labels.breakdown`, color: "orange" },
    { key: "planned", name: `${P}.labels.planned`, color: "green" },
    { key: "safety", name: `${C}.labels.safety`, color: "red" },
    { key: "contractor", name: `${P}.labels.contractor`, color: "yellow" },
  ],

  customFields: [
    { key: "asset", name: `${P}.fields.assetOrArea`, type: "text" },
    {
      key: "problem-type",
      name: `${P}.fields.problemType`,
      type: "dropdown",
      options: [
        { key: "mechanical", label: `${P}.options.problem.mechanical` },
        { key: "electrical", label: `${P}.options.problem.electrical` },
        { key: "fluid", label: `${P}.options.problem.fluidPower` },
        { key: "controls", label: `${P}.options.problem.controls` },
        { key: "battery", label: `${P}.options.problem.battery` },
        { key: "door", label: `${P}.options.problem.door` },
        { key: "building", label: `${P}.options.problem.building` },
        { key: "other", label: `${C}.options.other` },
      ],
    },
    {
      key: "production-stopped",
      name: `${P}.fields.productionStopped`,
      type: "boolean",
      defaultValue: "false",
    },
    {
      key: "downtime",
      name: `${P}.fields.downtimeMinutes`,
      type: "number",
    },
    { key: "parts-used", name: `${P}.fields.partsUsed`, type: "text" },
  ],

  views: [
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
        orderBy: { field: "priority" },
      },
    },
    {
      name: `${P}.views.lineDown`,
      description: `${P}.views.lineDownDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "priority", operator: "in", values: ["urgent"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: { layout: "board", groupBy: "status" },
    },
    {
      name: `${P}.views.planned`,
      description: `${P}.views.plannedDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["planned"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: { layout: "calendar", groupBy: null },
    },
    {
      name: `${P}.views.assetHistory`,
      description: `${P}.views.assetHistoryDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: null,
        orderBy: { field: { customField: "asset" }, direction: "asc" },
      },
      displayProperties: {
        customFields: ["asset", "problem-type", "downtime", "parts-used"],
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.breakdown.name`,
      titlePattern: `${P}.taskTemplates.breakdown.titlePattern`,
      description: `${P}.taskTemplates.breakdown.description`,
      priority: "high",
      labels: ["breakdown"],
      subtasks: [
        `${P}.subtasks.makeSafe`,
        `${P}.subtasks.diagnose`,
        `${P}.subtasks.repair`,
        `${P}.subtasks.testAndHandBack`,
        `${P}.subtasks.recordPartsAndDowntime`,
      ],
    },
    {
      name: `${P}.taskTemplates.plannedJob.name`,
      titlePattern: `${P}.taskTemplates.plannedJob.titlePattern`,
      description: `${P}.taskTemplates.plannedJob.description`,
      column: "scheduled",
      priority: "medium",
      labels: ["planned"],
      subtasks: [
        `${P}.subtasks.isolate`,
        `${P}.subtasks.doTheJob`,
        `${P}.subtasks.recordFindings`,
      ],
      recurrence: {
        frequency: "monthly",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      name: `${P}.taskTemplates.truckDefect.name`,
      titlePattern: `${P}.taskTemplates.truckDefect.titlePattern`,
      description: `${P}.taskTemplates.truckDefect.description`,
      priority: "high",
      labels: ["safety"],
      customFields: { "problem-type": "mechanical" },
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.productionStopped`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "production-stopped",
            op: "equals",
            value: "true",
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "add_label", label: "breakdown" },
        { type: "set_due_date", offsetDays: 0 },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.productionStoppedMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.safety`,
      trigger: { type: "label_added", labels: ["safety"] },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "set_due_date", offsetDays: 0 },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.safetyMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.high`,
      trigger: { type: "priority_changed", to: ["high"] },
      actions: [{ type: "set_due_date", offsetDays: 2 }],
    },
    {
      name: `${P}.rules.fiveWhys`,
      trigger: { type: "status_changed", to: ["done"] },
      conditions: {
        op: "and",
        conditions: [
          { field: "labels", op: "contains", labels: ["breakdown"] },
        ],
      },
      actions: [{ type: "create_subtask", title: `${P}.rules.writeFiveWhys` }],
    },
    {
      name: `${P}.rules.overdue`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [{ field: "status", op: "is_not", columns: DONE }],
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
    customFields: ["asset", "problem-type", "production-stopped"],
    confirmationMessage: `${P}.form.confirmation`,
  },

  pages: [
    {
      key: "priorities",
      title: `${P}.pages.priorities.title`,
      logo: { kind: "icon", value: "Wrench" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        {
          heading: `${P}.pages.priorities.targets`,
          starter: `${P}.pages.priorities.targetsStarter`,
        },
        {
          heading: `${P}.pages.priorities.reporting`,
          starter: `${P}.pages.priorities.reportingStarter`,
        },
        {
          heading: `${P}.pages.priorities.whenToMove`,
          starter: `${P}.pages.priorities.whenToMoveStarter`,
        },
      ],
    },
    {
      key: "register",
      title: `${P}.pages.register.title`,
      logo: { kind: "icon", value: "Calendar" },
      isFullWidth: true,
      sections: [
        {
          heading: `${P}.pages.register.howToUse`,
          starter: `${P}.pages.register.howToUseStarter`,
        },
        {
          heading: `${P}.pages.register.list`,
          starter: `${P}.pages.register.listStarter`,
        },
      ],
    },
    {
      key: "lockout",
      title: `${P}.pages.lockout.title`,
      logo: { kind: "icon", value: "ShieldAlert" },
      sections: [
        {
          heading: `${P}.pages.lockout.notAPermit`,
          starter: `${P}.pages.lockout.notAPermitStarter`,
        },
        {
          heading: `${P}.pages.lockout.beforeWork`,
          starter: `${P}.pages.lockout.beforeWorkStarter`,
        },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "cil-round",
      title: `${P}.recurring.cilRound`,
      description: `${P}.recurring.cilRoundDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["planned"],
      dueInDays: 1,
      subtasks: [
        `${P}.subtasks.clean`,
        `${P}.subtasks.inspect`,
        `${P}.subtasks.lubricate`,
        `${P}.subtasks.reportProblems`,
      ],
      recurrence: {
        frequency: "weekly",
        weekdays: [1, 2, 3, 4, 5],
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "compressor",
      title: `${P}.recurring.compressor`,
      description: `${P}.recurring.compressorDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["planned"],
      dueInDays: 4,
      customFields: {
        asset: `${P}.recurring.compressorAsset`,
        "problem-type": "fluid",
      },
      recurrence: {
        frequency: "weekly",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "chargers",
      title: `${P}.recurring.chargers`,
      description: `${P}.recurring.chargersDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["planned"],
      dueInDays: 10,
      customFields: {
        asset: `${P}.recurring.chargersAsset`,
        "problem-type": "battery",
      },
      recurrence: {
        frequency: "monthly",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "dock-levellers",
      title: `${P}.recurring.dockLevellers`,
      description: `${P}.recurring.dockLevellersDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["planned", "contractor"],
      dueInDays: 30,
      customFields: {
        asset: `${P}.recurring.dockLevellersAsset`,
        "problem-type": "door",
      },
      recurrence: {
        frequency: "monthly",
        interval: 3,
        skipNonWorkingDays: true,
      },
    },
    {
      key: "racking",
      title: `${P}.recurring.racking`,
      description: `${P}.recurring.rackingDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["planned", "safety"],
      dueInDays: 60,
      customFields: {
        asset: `${P}.recurring.rackingAsset`,
        "problem-type": "building",
      },
      recurrence: {
        frequency: "yearly",
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "press",
        title: `${P}.samples.press`,
        description: `${P}.samples.pressDescription`,
        column: "in-progress",
        priority: "urgent",
        labels: ["breakdown"],
        assignee: "creator",
        startInDays: 0,
        dueInDays: 0,
        customFields: {
          asset: `${P}.samples.pressAsset`,
          "problem-type": "fluid",
          "production-stopped": "true",
          downtime: "45",
        },
      },
      {
        key: "forklift",
        title: `${P}.samples.forklift`,
        column: "waiting",
        priority: "high",
        labels: ["safety"],
        dueInDays: 2,
        customFields: {
          asset: `${P}.samples.forkliftAsset`,
          "problem-type": "mechanical",
        },
      },
      {
        key: "door",
        title: `${P}.samples.door`,
        column: "scheduled",
        priority: "medium",
        labels: ["contractor"],
        dueInDays: 6,
        customFields: {
          asset: `${P}.samples.doorAsset`,
          "problem-type": "door",
        },
      },
      {
        key: "lights",
        title: `${P}.samples.lights`,
        column: "requested",
        priority: "low",
        dueInDays: 14,
        customFields: {
          asset: `${P}.samples.lightsAsset`,
          "problem-type": "building",
        },
      },
      {
        key: "conveyor",
        title: `${P}.samples.conveyor`,
        column: "done",
        priority: "high",
        labels: ["breakdown"],
        startInDays: -3,
        dueInDays: -3,
        customFields: {
          asset: `${P}.samples.conveyorAsset`,
          "problem-type": "electrical",
          "production-stopped": "true",
          downtime: "120",
          "parts-used": `${P}.samples.conveyorParts`,
        },
      },
    ],
  },
};

export default template;
