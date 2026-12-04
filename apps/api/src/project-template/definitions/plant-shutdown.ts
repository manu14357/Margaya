import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates", second wave:
// plant shutdown, turnaround, capital project and commissioning. Planned
// back from the shutdown start the creator picks, with a binding scope
// freeze and late additions that need approval. The board plans permitted
// work; it is never the permit or the isolation record.

const P = "projectTemplates:content.plant-shutdown";
const C = "projectTemplates:common";
const OPEN = ["backlog", "unstarted", "started"] as const;
const CLOSED = ["done", "deferred"];

const template: ProjectTemplate = {
  id: "plant-shutdown",
  version: 1,
  categories: ["manufacturing", "operations"],
  icon: "Power",
  name: "projectTemplates:catalog.plant-shutdown.name",
  pitch: "projectTemplates:catalog.plant-shutdown.pitch",
  description: "projectTemplates:catalog.plant-shutdown.description",
  suggestedKey: "TAR",

  project: {
    description: `${P}.projectDescription`,
    features: {
      cycles: false,
      modules: true,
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

  anchorDate: {
    label: `${P}.anchor.label`,
    hint: `${P}.anchor.hint`,
    defaultInDays: 240,
  },

  columns: [
    { key: "proposed", name: `${C}.statuses.proposed`, group: "backlog" },
    { key: "approved", name: `${C}.statuses.approved`, group: "unstarted" },
    { key: "in-progress", name: `${C}.statuses.inProgress`, group: "started" },
    {
      key: "waiting",
      name: `${P}.statuses.waitingOnMaterial`,
      group: "started",
    },
    { key: "done", name: `${C}.statuses.done`, group: "completed" },
    { key: "deferred", name: `${P}.statuses.deferred`, group: "cancelled" },
  ],

  labels: [
    { key: "late-addition", name: `${P}.labels.lateAddition`, color: "orange" },
    { key: "critical-path", name: `${P}.labels.criticalPath`, color: "red" },
    { key: "long-lead", name: `${P}.labels.longLead`, color: "yellow" },
    { key: "punch", name: `${P}.labels.punchItem`, color: "teal" },
  ],

  customFields: [
    {
      key: "work-type",
      name: `${P}.fields.workType`,
      type: "dropdown",
      options: [
        { key: "inspection", label: `${P}.options.workType.inspection` },
        { key: "repair", label: `${P}.options.workType.repair` },
        { key: "replacement", label: `${P}.options.workType.replacement` },
        { key: "tie-in", label: `${P}.options.workType.tieIn` },
        { key: "statutory", label: `${P}.options.workType.statutory` },
        { key: "cleaning", label: `${P}.options.workType.cleaning` },
        { key: "commissioning", label: `${P}.options.workType.commissioning` },
        { key: "other", label: `${C}.options.other` },
      ],
    },
    {
      key: "discipline",
      name: `${P}.fields.discipline`,
      type: "dropdown",
      options: [
        { key: "mechanical", label: `${P}.options.discipline.mechanical` },
        { key: "electrical", label: `${P}.options.discipline.electrical` },
        { key: "controls", label: `${P}.options.discipline.controls` },
        { key: "civil", label: `${P}.options.discipline.civil` },
        { key: "process", label: `${P}.options.discipline.process` },
        { key: "safety", label: `${C}.labels.safety` },
      ],
    },
    { key: "equipment", name: `${P}.fields.equipment`, type: "text" },
    { key: "hours", name: `${P}.fields.estimatedHours`, type: "number" },
    {
      key: "permit-needed",
      name: `${P}.fields.permitNeeded`,
      type: "boolean",
      defaultValue: "false",
    },
  ],

  modules: [
    {
      key: "scope",
      name: `${P}.modules.scope`,
      description: `${P}.modules.scopeDescription`,
      status: "in-progress",
    },
    { key: "procurement", name: `${P}.modules.procurement`, status: "planned" },
    {
      key: "mobilisation",
      name: `${P}.modules.mobilisation`,
      status: "planned",
    },
    {
      key: "pre-shutdown",
      name: `${P}.modules.preShutdown`,
      status: "planned",
    },
    { key: "execution", name: `${P}.modules.execution`, status: "planned" },
    {
      key: "startup",
      name: `${P}.modules.startup`,
      description: `${P}.modules.startupDescription`,
      status: "planned",
    },
    { key: "review", name: `${P}.modules.review`, status: "planned" },
  ],

  views: [
    {
      name: `${P}.views.plan`,
      filters: {
        root: { key: "group", operator: "notIn", values: ["cancelled"] },
      },
      display: {
        layout: "gantt",
        groupBy: "module",
        orderBy: { field: "startDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.workPackages`,
      description: `${P}.views.workPackagesDescription`,
      filters: {
        root: { key: "label", operator: "notIn", labels: ["punch"] },
      },
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "discipline" },
        orderBy: { field: { customField: "equipment" }, direction: "asc" },
      },
      displayProperties: {
        customFields: [
          "work-type",
          "discipline",
          "equipment",
          "hours",
          "permit-needed",
        ],
      },
    },
    {
      name: `${P}.views.lateAdditions`,
      description: `${P}.views.lateAdditionsDescription`,
      filters: {
        root: { key: "label", operator: "in", labels: ["late-addition"] },
      },
      display: {
        layout: "list",
        groupBy: "status",
        orderBy: { field: "createdAt", direction: "desc" },
      },
    },
    {
      name: `${P}.views.punchList`,
      description: `${P}.views.punchListDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["punch"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: { layout: "board", groupBy: "priority" },
      displayProperties: { customFields: ["discipline", "equipment"] },
    },
    {
      name: `${P}.views.criticalPath`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["critical-path"] },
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
      name: `${P}.taskTemplates.workPackage.name`,
      titlePattern: `${P}.taskTemplates.workPackage.titlePattern`,
      description: `${P}.taskTemplates.workPackage.description`,
      column: "proposed",
      priority: "medium",
      subtasks: [
        `${P}.subtasks.scopeAndMethod`,
        `${P}.subtasks.materials`,
        `${P}.subtasks.permitsAndIsolations`,
        `${P}.subtasks.hoursAndCrew`,
        `${P}.subtasks.approvedForScope`,
      ],
    },
    {
      name: `${P}.taskTemplates.punchItem.name`,
      titlePattern: `${P}.taskTemplates.punchItem.titlePattern`,
      description: `${P}.taskTemplates.punchItem.description`,
      column: "approved",
      priority: "high",
      labels: ["punch"],
    },
    {
      name: `${P}.taskTemplates.acceptanceTest.name`,
      titlePattern: `${P}.taskTemplates.acceptanceTest.titlePattern`,
      description: `${P}.taskTemplates.acceptanceTest.description`,
      column: "approved",
      priority: "high",
      customFields: { "work-type": "commissioning" },
      subtasks: [
        `${P}.subtasks.protocol`,
        `${P}.subtasks.dryRun`,
        `${P}.subtasks.materialRun`,
        `${P}.subtasks.recordResults`,
        `${P}.subtasks.punchItemsLogged`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.lateAddition`,
      trigger: { type: "label_added", labels: ["late-addition"] },
      actions: [
        { type: "create_subtask", title: `${P}.rules.lateAdditionSubtask` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.lateAdditionMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.longLead`,
      trigger: { type: "label_added", labels: ["long-lead"] },
      actions: [
        { type: "create_subtask", title: `${P}.rules.longLeadSubtask` },
      ],
    },
    {
      name: `${P}.rules.criticalPath`,
      trigger: { type: "label_added", labels: ["critical-path"] },
      actions: [
        { type: "set_priority", priority: "high" },
        { type: "add_comment", template: `${P}.rules.criticalPathComment` },
      ],
    },
    {
      name: `${P}.rules.permitHandBack`,
      trigger: { type: "status_changed", to: ["done"] },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "permit-needed",
            op: "equals",
            value: "true",
          },
        ],
      },
      actions: [
        { type: "create_subtask", title: `${P}.rules.permitHandBackSubtask` },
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
      key: "charter",
      title: `${P}.pages.charter.title`,
      logo: { kind: "icon", value: "Factory" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${P}.pages.charter.aboutStarter`,
        },
        { heading: `${C}.pages.goal`, starter: "-" },
        {
          heading: `${P}.pages.charter.dates`,
          starter: `${P}.pages.charter.datesStarter`,
        },
        { heading: `${C}.pages.roles`, starter: "-" },
        { heading: `${C}.pages.budget`, starter: "" },
      ],
    },
    {
      key: "scope-freeze",
      title: `${P}.pages.scopeFreeze.title`,
      logo: { kind: "icon", value: "Flag" },
      sections: [
        {
          heading: `${P}.pages.scopeFreeze.why`,
          starter: `${P}.pages.scopeFreeze.whyStarter`,
        },
        {
          heading: `${P}.pages.scopeFreeze.lateAdditions`,
          starter: `${P}.pages.scopeFreeze.lateAdditionsStarter`,
        },
        { heading: `${C}.pages.whoApproves`, starter: "-" },
      ],
    },
    {
      key: "permits",
      title: `${P}.pages.permits.title`,
      logo: { kind: "icon", value: "ShieldAlert" },
      sections: [
        {
          heading: `${P}.pages.permits.notAPermit`,
          starter: `${P}.pages.permits.notAPermitStarter`,
        },
        {
          heading: `${P}.pages.permits.planning`,
          starter: `${P}.pages.permits.planningStarter`,
        },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pageTemplates.dailyReport.name`,
      logo: { kind: "icon", value: "FileText" },
      sections: [
        { heading: `${P}.pageTemplates.dailyReport.safety`, starter: "-" },
        { heading: `${P}.pageTemplates.dailyReport.progress`, starter: "-" },
        { heading: `${P}.pageTemplates.dailyReport.issues`, starter: "-" },
        { heading: `${P}.pageTemplates.dailyReport.tomorrow`, starter: "-" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "planning-meeting",
      title: `${P}.recurring.planningMeeting`,
      description: `${P}.recurring.planningMeetingDescription`,
      column: "approved",
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 7,
      recurrence: { frequency: "weekly", endInDays: -1 },
    },
    {
      key: "daily-progress",
      title: `${P}.recurring.dailyProgress`,
      description: `${P}.recurring.dailyProgressDescription`,
      column: "approved",
      priority: "high",
      assignee: "creator",
      dueInDays: 1,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        endInDays: 21,
      },
    },
  ],

  // Days count from the shutdown start (negative = before it).
  sample: {
    tasks: [
      {
        key: "requests",
        title: `${P}.samples.requests`,
        column: "done",
        priority: "medium",
        assignee: "creator",
        module: "scope",
        startInDays: -230,
        dueInDays: -200,
      },
      {
        key: "pump-seals",
        title: `${P}.samples.pumpSeals`,
        description: `${P}.samples.pumpSealsDescription`,
        column: "approved",
        priority: "high",
        labels: ["critical-path"],
        module: "execution",
        startInDays: 1,
        dueInDays: 4,
        customFields: {
          "work-type": "replacement",
          discipline: "mechanical",
          equipment: `${P}.samples.pumpSealsEquipment`,
          hours: "36",
          "permit-needed": "true",
        },
      },
      {
        key: "exchanger",
        title: `${P}.samples.exchanger`,
        column: "approved",
        priority: "medium",
        module: "execution",
        startInDays: 2,
        dueInDays: 6,
        customFields: {
          "work-type": "statutory",
          discipline: "mechanical",
          equipment: `${P}.samples.exchangerEquipment`,
          hours: "48",
          "permit-needed": "true",
        },
      },
      {
        key: "scope-freeze",
        title: `${P}.samples.scopeFreeze`,
        description: `${P}.samples.scopeFreezeDescription`,
        column: "approved",
        priority: "urgent",
        assignee: "creator",
        module: "scope",
        dueInDays: -120,
        isMilestone: true,
        relations: [{ type: "finish_before", to: "valves" }],
      },
      {
        key: "valves",
        title: `${P}.samples.valves`,
        column: "waiting",
        priority: "high",
        labels: ["long-lead"],
        module: "procurement",
        startInDays: -115,
        dueInDays: -21,
        customFields: { discipline: "process" },
      },
      {
        key: "contractors",
        title: `${P}.samples.contractors`,
        column: "approved",
        priority: "medium",
        module: "mobilisation",
        startInDays: -90,
        dueInDays: -45,
      },
      {
        key: "induction",
        title: `${P}.samples.induction`,
        column: "approved",
        priority: "high",
        module: "mobilisation",
        startInDays: -14,
        dueInDays: -2,
        customFields: { discipline: "safety" },
      },
      {
        key: "staging",
        title: `${P}.samples.staging`,
        column: "proposed",
        priority: "medium",
        module: "pre-shutdown",
        startInDays: -28,
        dueInDays: -1,
        relations: [{ type: "finish_before", to: "start" }],
      },
      {
        key: "late-grating",
        title: `${P}.samples.lateGrating`,
        description: `${P}.samples.lateGratingDescription`,
        column: "proposed",
        priority: "medium",
        labels: ["late-addition"],
        module: "scope",
        dueInDays: -10,
        customFields: {
          "work-type": "repair",
          discipline: "civil",
          hours: "6",
        },
      },
      {
        key: "start",
        title: `${P}.samples.start`,
        column: "approved",
        priority: "urgent",
        module: "execution",
        dueInDays: 0,
        isMilestone: true,
        relations: [{ type: "finish_before", to: "startup" }],
      },
      {
        key: "guard",
        title: `${P}.samples.guard`,
        description: `${P}.samples.guardDescription`,
        column: "approved",
        priority: "high",
        labels: ["punch"],
        module: "startup",
        dueInDays: 12,
        customFields: {
          discipline: "safety",
          equipment: `${P}.samples.guardEquipment`,
        },
      },
      {
        key: "startup",
        title: `${P}.samples.startup`,
        column: "approved",
        priority: "urgent",
        assignee: "creator",
        module: "startup",
        dueInDays: 14,
        isMilestone: true,
      },
      {
        key: "review",
        title: `${P}.samples.review`,
        column: "proposed",
        priority: "medium",
        module: "review",
        startInDays: 21,
        dueInDays: 28,
      },
    ],
  },
};

export default template;
