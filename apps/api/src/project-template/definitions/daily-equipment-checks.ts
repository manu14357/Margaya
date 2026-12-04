import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates", second wave:
// daily equipment and safety checks. The template installs pass/fail
// checklists (forklift pre-shift, rack walk, clean-inspect-lubricate, area
// safety walk) and repeating tasks that carry a fresh inspection on every
// occurrence. A failed item opens a follow-up task, which the rules turn into
// a repair that stays out of service until someone records who fixed it.
// The checklists follow the structure of public sample truck checklists; the
// employer still decides what its checks must cover.

const P = "projectTemplates:content.daily-equipment-checks";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "daily-equipment-checks",
  version: 1,
  categories: ["warehouse-logistics", "manufacturing", "facilities"],
  icon: "ClipboardCheck",
  name: "projectTemplates:catalog.daily-equipment-checks.name",
  pitch: "projectTemplates:catalog.daily-equipment-checks.pitch",
  description: "projectTemplates:catalog.daily-equipment-checks.description",
  suggestedKey: "CHK",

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
      inspections: true,
    },
    lead: "creator",
  },

  columns: [
    { key: "scheduled", name: `${C}.statuses.scheduled`, group: "unstarted" },
    { key: "in-progress", name: `${C}.statuses.inProgress`, group: "started" },
    {
      key: "out-of-service",
      name: `${P}.statuses.outOfService`,
      group: "started",
    },
    { key: "done", name: `${C}.statuses.done`, group: "completed" },
    { key: "not-needed", name: `${P}.statuses.notNeeded`, group: "cancelled" },
  ],

  labels: [
    { key: "check", name: `${P}.labels.check`, color: "teal" },
    { key: "failed", name: `${P}.labels.failed`, color: "orange" },
    { key: "safety", name: `${C}.labels.safety`, color: "red" },
  ],

  customFields: [
    { key: "asset", name: `${P}.fields.asset`, type: "text" },
    {
      key: "asset-type",
      name: `${P}.fields.assetType`,
      type: "dropdown",
      options: [
        { key: "truck", label: `${P}.options.truck` },
        { key: "pallet-jack", label: `${P}.options.palletJack` },
        { key: "racking", label: `${P}.options.racking` },
        { key: "machine", label: `${P}.options.machine` },
        { key: "dock", label: `${P}.options.dock` },
        { key: "building", label: `${P}.options.building` },
        { key: "other", label: `${C}.options.other` },
      ],
    },
    { key: "repaired-by", name: `${P}.fields.repairedBy`, type: "text" },
  ],

  inspectionChecklists: [
    {
      key: "forklift",
      name: `${P}.checklists.forklift.name`,
      description: `${P}.checklists.forklift.description`,
      passScore: 100,
      followUpMode: "auto",
      followUpDueDays: 0,
      sections: [
        {
          key: "motor-off",
          title: `${P}.checklists.forklift.motorOff`,
          items: [
            {
              key: "leaks",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.leaks`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "tyres",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.tyres`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "forks",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.forks`,
              help: `${P}.checklists.forklift.forksHelp`,
              required: true,
              photoOnFail: true,
              critical: true,
            },
            {
              key: "backrest",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.backrest`,
              required: true,
            },
            {
              key: "mast",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.mast`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "guards",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.guards`,
              required: true,
            },
            {
              key: "plates",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.plates`,
              required: true,
            },
            {
              key: "power",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.power`,
              help: `${P}.checklists.forklift.powerHelp`,
              required: true,
            },
            {
              key: "fluids",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.fluids`,
              required: true,
            },
            {
              key: "restraint",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.restraint`,
              required: true,
              critical: true,
            },
          ],
        },
        {
          key: "motor-on",
          title: `${P}.checklists.forklift.motorOn`,
          items: [
            {
              key: "brakes",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.brakes`,
              required: true,
              critical: true,
            },
            {
              key: "parking-brake",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.parkingBrake`,
              required: true,
              critical: true,
            },
            {
              key: "steering",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.steering`,
              required: true,
              critical: true,
            },
            {
              key: "drive",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.drive`,
              required: true,
            },
            {
              key: "hydraulics",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.hydraulics`,
              required: true,
            },
            {
              key: "attachments",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.attachments`,
              help: `${P}.checklists.forklift.attachmentsHelp`,
            },
            {
              key: "horn-lights",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.hornLights`,
              required: true,
            },
            {
              key: "noises",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.noises`,
              help: `${P}.checklists.forklift.noisesHelp`,
              required: true,
            },
            {
              key: "gauges",
              kind: "pass_fail",
              label: `${P}.checklists.forklift.gauges`,
              required: true,
            },
          ],
        },
        {
          key: "record",
          title: `${P}.checklists.forklift.record`,
          items: [
            {
              key: "hours",
              kind: "number",
              label: `${P}.checklists.forklift.hours`,
              unit: `${P}.checklists.forklift.hoursUnit`,
              weight: 0,
            },
            {
              key: "notes",
              kind: "text",
              label: `${P}.checklists.forklift.notes`,
            },
          ],
        },
      ],
    },
    {
      key: "racking",
      name: `${P}.checklists.racking.name`,
      description: `${P}.checklists.racking.description`,
      passScore: 100,
      followUpMode: "auto",
      followUpDueDays: 1,
      sections: [
        {
          key: "structure",
          title: `${P}.checklists.racking.structure`,
          items: [
            {
              key: "uprights",
              kind: "pass_fail",
              label: `${P}.checklists.racking.uprights`,
              required: true,
              photoOnFail: true,
              critical: true,
            },
            {
              key: "beams",
              kind: "pass_fail",
              label: `${P}.checklists.racking.beams`,
              required: true,
              photoOnFail: true,
              critical: true,
            },
            {
              key: "locks",
              kind: "pass_fail",
              label: `${P}.checklists.racking.locks`,
              required: true,
            },
            {
              key: "baseplates",
              kind: "pass_fail",
              label: `${P}.checklists.racking.baseplates`,
              required: true,
            },
          ],
        },
        {
          key: "loads",
          title: `${P}.checklists.racking.loads`,
          items: [
            {
              key: "load-signs",
              kind: "pass_fail",
              label: `${P}.checklists.racking.loadSigns`,
              required: true,
            },
            {
              key: "overloads",
              kind: "pass_fail",
              label: `${P}.checklists.racking.overloads`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "decking",
              kind: "pass_fail",
              label: `${P}.checklists.racking.decking`,
              required: true,
            },
            {
              key: "aisles",
              kind: "pass_fail",
              label: `${P}.checklists.racking.aisles`,
              required: true,
            },
          ],
        },
      ],
    },
    {
      key: "cil",
      name: `${P}.checklists.cil.name`,
      description: `${P}.checklists.cil.description`,
      passScore: 80,
      followUpMode: "manual",
      followUpDueDays: 2,
      sections: [
        {
          key: "clean",
          title: `${P}.checklists.cil.clean`,
          items: [
            {
              key: "clean-machine",
              kind: "pass_fail",
              label: `${P}.checklists.cil.cleanMachine`,
              required: true,
            },
            {
              key: "clean-sensors",
              kind: "pass_fail",
              label: `${P}.checklists.cil.cleanSensors`,
              required: true,
            },
          ],
        },
        {
          key: "inspect",
          title: `${P}.checklists.cil.inspect`,
          items: [
            {
              key: "inspect-leaks",
              kind: "pass_fail",
              label: `${P}.checklists.cil.inspectLeaks`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "inspect-wear",
              kind: "pass_fail",
              label: `${P}.checklists.cil.inspectWear`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "inspect-running",
              kind: "pass_fail",
              label: `${P}.checklists.cil.inspectRunning`,
              required: true,
            },
            {
              key: "inspect-guards",
              kind: "pass_fail",
              label: `${P}.checklists.cil.inspectGuards`,
              required: true,
              critical: true,
            },
          ],
        },
        {
          key: "lubricate",
          title: `${P}.checklists.cil.lubricate`,
          items: [
            {
              key: "lube-points",
              kind: "pass_fail",
              label: `${P}.checklists.cil.lubePoints`,
              help: `${P}.checklists.cil.lubePointsHelp`,
              required: true,
            },
            {
              key: "oil-levels",
              kind: "pass_fail",
              label: `${P}.checklists.cil.oilLevels`,
              required: true,
            },
          ],
        },
      ],
    },
    {
      key: "safety-walk",
      name: `${P}.checklists.safetyWalk.name`,
      description: `${P}.checklists.safetyWalk.description`,
      passScore: 100,
      followUpMode: "manual",
      followUpDueDays: 3,
      sections: [
        {
          key: "walk",
          items: [
            {
              key: "exits",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.exits`,
              required: true,
              critical: true,
            },
            {
              key: "fire",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.fire`,
              required: true,
            },
            {
              key: "walkways",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.walkways`,
              required: true,
            },
            {
              key: "dock",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.dock`,
              required: true,
            },
            {
              key: "housekeeping",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.housekeeping`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "lighting",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.lighting`,
              required: true,
            },
            {
              key: "ppe",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.ppe`,
              required: true,
            },
            {
              key: "charging",
              kind: "pass_fail",
              label: `${P}.checklists.safetyWalk.charging`,
              required: true,
            },
          ],
        },
      ],
    },
  ],

  views: [
    {
      name: `${P}.views.today`,
      description: `${P}.views.todayDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["check"] },
            { key: "dueDate", operator: "in", values: ["today", "past"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: { layout: "list", groupBy: null },
      displayProperties: { customFields: ["asset"] },
    },
    {
      name: `${P}.views.outOfService`,
      description: `${P}.views.outOfServiceDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["failed"] },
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
      name: `${P}.views.byAsset`,
      description: `${P}.views.byAssetDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: null,
        orderBy: { field: { customField: "asset" }, direction: "asc" },
      },
      displayProperties: {
        customFields: ["asset", "asset-type", "repaired-by"],
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.repair.name`,
      titlePattern: `${P}.taskTemplates.repair.titlePattern`,
      description: `${P}.taskTemplates.repair.description`,
      column: "out-of-service",
      priority: "high",
      labels: ["failed"],
      subtasks: [
        `${P}.subtasks.tagOut`,
        `${P}.subtasks.qualifiedRepair`,
        `${P}.subtasks.testAfterRepair`,
        `${P}.subtasks.recordRepair`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.failedCheck`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          { field: "priority", op: "is", values: ["high", "urgent"] },
          { field: "labels", op: "not_contains", labels: ["check"] },
        ],
      },
      actions: [
        { type: "add_label", label: "failed" },
        { type: "set_status", column: "out-of-service" },
        {
          type: "add_comment",
          template: `${P}.rules.failedCheckComment`,
        },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.failedCheckMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.critical`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          { field: "priority", op: "is", values: ["urgent"] },
          { field: "labels", op: "not_contains", labels: ["check"] },
        ],
      },
      actions: [
        { type: "add_label", label: "safety" },
        { type: "set_due_date", offsetDays: 0 },
      ],
    },
    {
      name: `${P}.rules.notPickedUp`,
      trigger: { type: "not_started_within", minutes: 240, until: "either" },
      conditions: {
        op: "and",
        conditions: [{ field: "labels", op: "contains", labels: ["failed"] }],
      },
      actions: [
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.notPickedUpMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.whoRepaired`,
      trigger: { type: "status_changed", to: ["done"] },
      conditions: {
        op: "and",
        conditions: [
          { field: "labels", op: "contains", labels: ["failed"] },
          { field: "custom_field", fieldKey: "repaired-by", op: "empty" },
        ],
      },
      actions: [
        { type: "set_status", column: "out-of-service" },
        { type: "add_comment", template: `${P}.rules.whoRepairedComment` },
      ],
    },
    {
      name: `${P}.rules.missed`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          { field: "labels", op: "contains", labels: ["check"] },
          { field: "status", op: "is_not", columns: ["done", "not-needed"] },
        ],
      },
      actions: [
        {
          type: "notify",
          roles: ["assignees", "lead"],
          message: `${P}.rules.missedMessage`,
        },
      ],
    },
  ],

  pages: [
    {
      key: "how",
      title: `${P}.pages.how.title`,
      logo: { kind: "icon", value: "ClipboardCheck" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        {
          heading: `${P}.pages.how.everyShift`,
          starter: `${P}.pages.how.everyShiftStarter`,
        },
        {
          heading: `${P}.pages.how.whenItFails`,
          starter: `${P}.pages.how.whenItFailsStarter`,
        },
        {
          heading: `${P}.pages.how.maintenance`,
          starter: `${P}.pages.how.maintenanceStarter`,
        },
        {
          heading: `${P}.pages.how.scan`,
          starter: `${P}.pages.how.scanStarter`,
        },
      ],
    },
    {
      key: "equipment",
      title: `${P}.pages.equipment.title`,
      logo: { kind: "icon", value: "Forklift" },
      isFullWidth: true,
      sections: [
        {
          heading: `${P}.pages.equipment.howToUse`,
          starter: `${P}.pages.equipment.howToUseStarter`,
        },
        {
          heading: `${P}.pages.equipment.list`,
          starter: `${P}.pages.equipment.listStarter`,
        },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "forklift",
      title: `${P}.recurring.forklift`,
      description: `${P}.recurring.forkliftDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["check", "safety"],
      dueInDays: 0,
      customFields: { "asset-type": "truck" },
      inspections: ["forklift"],
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "cil",
      title: `${P}.recurring.cil`,
      description: `${P}.recurring.cilDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["check"],
      dueInDays: 0,
      customFields: { "asset-type": "machine" },
      inspections: ["cil"],
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "racking",
      title: `${P}.recurring.racking`,
      description: `${P}.recurring.rackingDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["check", "safety"],
      dueInDays: 2,
      customFields: { "asset-type": "racking" },
      inspections: ["racking"],
      recurrence: {
        frequency: "weekly",
        weekdays: [1],
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "safety-walk",
      title: `${P}.recurring.safetyWalk`,
      description: `${P}.recurring.safetyWalkDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["check", "safety"],
      dueInDays: 4,
      customFields: { "asset-type": "building" },
      inspections: ["safety-walk"],
      recurrence: {
        frequency: "weekly",
        weekdays: [5],
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "expert-rack",
      title: `${P}.recurring.expertRack`,
      description: `${P}.recurring.expertRackDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["safety"],
      dueInDays: 60,
      customFields: { "asset-type": "racking" },
      recurrence: { frequency: "yearly", skipNonWorkingDays: true },
    },
  ],

  sample: {
    tasks: [
      {
        key: "leak",
        title: `${P}.samples.leak`,
        description: `${P}.samples.leakDescription`,
        column: "out-of-service",
        priority: "urgent",
        labels: ["failed", "safety"],
        assignee: "creator",
        dueInDays: 0,
        customFields: {
          asset: `${P}.samples.leakAsset`,
          "asset-type": "truck",
        },
      },
      {
        key: "upright",
        title: `${P}.samples.upright`,
        column: "in-progress",
        priority: "high",
        labels: ["failed"],
        dueInDays: 1,
        customFields: {
          asset: `${P}.samples.uprightAsset`,
          "asset-type": "racking",
        },
      },
      {
        key: "chock",
        title: `${P}.samples.chock`,
        column: "done",
        priority: "high",
        labels: ["failed"],
        startInDays: -2,
        dueInDays: -1,
        customFields: {
          asset: `${P}.samples.chockAsset`,
          "asset-type": "dock",
          "repaired-by": `${P}.samples.chockRepairedBy`,
        },
      },
      {
        key: "guard",
        title: `${P}.samples.guard`,
        column: "scheduled",
        priority: "high",
        labels: ["failed"],
        dueInDays: 2,
        customFields: {
          asset: `${P}.samples.guardAsset`,
          "asset-type": "machine",
        },
      },
    ],
  },
};

export default template;
