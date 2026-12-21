import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": safety incidents
// and near misses. Reporting is blame-free and may be anonymous. Injury
// details are health data and a project has no field-level privacy, so the
// project starts restricted, the public form asks only where it happened,
// and no view shows the Recordable field. Margaya never decides
// recordability or files reports; a rule only reminds people to check.
// Version 2: incident, near miss and safety inspection task templates, and a
// short site safety checklist the weekly safety walk runs.

const P = "projectTemplates:content.safety-incidents";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "safety-incidents",
  version: 2,
  categories: ["manufacturing", "warehouse-logistics", "facilities"],
  icon: "HardHat",
  name: "projectTemplates:catalog.safety-incidents.name",
  pitch: "projectTemplates:catalog.safety-incidents.pitch",
  description: "projectTemplates:catalog.safety-incidents.description",
  suggestedKey: "EHS",
  suggestedVisibility: "restricted",

  project: {
    description: `${P}.projectDescription`,
    features: {
      cycles: false,
      modules: false,
      views: true,
      pages: true,
      whiteboards: true,
      intake: true,
      estimates: false,
      timeTracking: false,
      ai: false,
      updates: false,
      inspections: true,
    },
    lead: "creator",
  },

  columns: [
    { key: "reported", name: `${P}.statuses.reported`, group: "unstarted" },
    {
      key: "acknowledged",
      name: `${P}.statuses.acknowledged`,
      group: "unstarted",
    },
    {
      key: "investigating",
      name: `${P}.statuses.investigating`,
      group: "started",
    },
    { key: "actions", name: `${P}.statuses.actions`, group: "started" },
    { key: "verifying", name: `${P}.statuses.verifying`, group: "started" },
    {
      key: "closed",
      name: "projectTemplates:common.statuses.closed",
      group: "completed",
    },
    {
      key: "not-incident",
      name: `${P}.statuses.notAnIncident`,
      group: "cancelled",
    },
  ],

  labels: [
    { key: "near-miss", name: `${P}.labels.nearMiss`, color: "yellow" },
    { key: "serious", name: `${P}.labels.seriousPotential`, color: "red" },
    { key: "contractor", name: `${P}.labels.contractor`, color: "gray" },
    { key: "inspection", name: `${P}.labels.inspection`, color: "teal" },
    {
      key: "regulator",
      name: `${P}.labels.reportToRegulator`,
      color: "orange",
    },
  ],

  customFields: [
    {
      key: "event-type",
      name: `${P}.fields.eventType`,
      type: "dropdown",
      options: [
        { key: "near-miss", label: `${P}.options.eventType.nearMiss` },
        {
          key: "unsafe-condition",
          label: `${P}.options.eventType.unsafeCondition`,
        },
        { key: "unsafe-act", label: `${P}.options.eventType.unsafeAct` },
        { key: "first-aid", label: `${P}.options.eventType.firstAid` },
        { key: "medical", label: `${P}.options.eventType.medical` },
        { key: "lost-time", label: `${P}.options.eventType.lostTime` },
        { key: "property", label: `${P}.options.eventType.property` },
        { key: "vehicle", label: `${P}.options.eventType.vehicle` },
        { key: "spill", label: `${P}.options.eventType.spill` },
        { key: "fire", label: `${P}.options.eventType.fire` },
      ],
    },
    {
      key: "potential-severity",
      name: `${P}.fields.potentialSeverity`,
      type: "dropdown",
      options: [
        { key: "low", label: "projectTemplates:common.options.low" },
        { key: "medium", label: "projectTemplates:common.options.medium" },
        { key: "high", label: "projectTemplates:common.options.high" },
        { key: "serious", label: `${P}.options.potentialSeverity.serious` },
      ],
    },
    { key: "area", name: `${P}.fields.area`, type: "text" },
    {
      key: "recordable",
      name: `${P}.fields.recordable`,
      type: "boolean",
      defaultValue: "false",
    },
    {
      key: "root-cause",
      name: `${P}.fields.rootCause`,
      type: "dropdown",
      options: [
        { key: "equipment", label: `${P}.options.rootCause.equipment` },
        { key: "procedure", label: `${P}.options.rootCause.procedure` },
        { key: "training", label: `${P}.options.rootCause.training` },
        { key: "environment", label: `${P}.options.rootCause.environment` },
        { key: "behavior", label: `${P}.options.rootCause.behavior` },
        { key: "design", label: `${P}.options.rootCause.design` },
      ],
    },
  ],

  views: [
    {
      name: `${P}.views.openInvestigations`,
      filters: { root: { key: "group", operator: "in", values: OPEN } },
      display: {
        layout: "board",
        groupBy: "status",
        orderBy: { field: "priority", direction: "desc" },
      },
      displayProperties: { customFields: ["event-type", "area"] },
    },
    {
      name: `${P}.views.actionsThisWeek`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "group", operator: "in", values: OPEN },
            {
              op: "or",
              children: [
                { key: "dueDate", operator: "in", values: ["thisWeek"] },
                { key: "dueDate", operator: "in", values: ["past"] },
              ],
            },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: "assignee",
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.nearMissesThisMonth`,
      description: `${P}.views.nearMissesDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            {
              op: "or",
              children: [
                { key: "label", operator: "in", labels: ["near-miss"] },
                {
                  key: "customField",
                  field: "event-type",
                  operator: "in",
                  options: ["near-miss"],
                },
              ],
            },
            { key: "createdAt", operator: "in", values: ["thisMonth"] },
          ],
        },
        archived: "include",
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: { customFields: ["area"] },
    },
    {
      // Recordable is left out on purpose: keep injury classification out
      // of shared views.
      name: `${P}.views.byArea`,
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "area" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: ["event-type", "potential-severity", "root-cause"],
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.incident.name`,
      titlePattern: `${P}.taskTemplates.incident.titlePattern`,
      description: `${P}.taskTemplates.incident.description`,
      column: "reported",
      priority: "high",
      customFields: { "event-type": "first-aid" },
    },
    {
      name: `${P}.taskTemplates.nearMiss.name`,
      titlePattern: `${P}.taskTemplates.nearMiss.titlePattern`,
      description: `${P}.taskTemplates.nearMiss.description`,
      column: "reported",
      priority: "medium",
      labels: ["near-miss"],
      customFields: { "event-type": "near-miss" },
    },
    {
      name: `${P}.taskTemplates.inspection.name`,
      titlePattern: `${P}.taskTemplates.inspection.titlePattern`,
      description: `${P}.taskTemplates.inspection.description`,
      column: "acknowledged",
      priority: "medium",
      labels: ["inspection"],
      subtasks: [
        `${P}.subtasks.inspectWalk`,
        `${P}.subtasks.inspectRecord`,
        `${P}.subtasks.inspectFollowUp`,
      ],
    },
    {
      name: `${P}.taskTemplates.investigation.name`,
      titlePattern: `${P}.taskTemplates.investigation.titlePattern`,
      description: `${P}.taskTemplates.investigation.description`,
      column: "investigating",
      priority: "high",
      subtasks: [
        `${P}.subtasks.facts`,
        `${P}.subtasks.talk`,
        `${P}.subtasks.causes`,
        `${P}.subtasks.actions`,
        `${P}.subtasks.verify`,
      ],
    },
    {
      name: `${P}.taskTemplates.action.name`,
      titlePattern: `${P}.taskTemplates.action.titlePattern`,
      description: `${P}.taskTemplates.action.description`,
      column: "actions",
      priority: "medium",
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.fromForm`,
      trigger: { type: "task_created", fromIntake: true },
      actions: [
        { type: "set_due_date", offsetDays: 1 },
        { type: "add_comment", template: `${P}.rules.fromFormComment` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.fromFormMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.serious`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "potential-severity",
            op: "equals",
            value: "serious",
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "add_label", label: "serious" },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.seriousMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.regulator`,
      trigger: { type: "label_added", labels: ["regulator"] },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "set_due_date", offsetDays: 1 },
        { type: "create_subtask", title: `${P}.subtasks.checkDeadline` },
        { type: "add_comment", template: `${P}.rules.regulatorComment` },
      ],
    },
    {
      name: `${P}.rules.verifying`,
      trigger: { type: "status_changed", to: ["verifying"] },
      actions: [{ type: "create_subtask", title: `${P}.subtasks.shareLesson` }],
    },
    {
      name: `${P}.rules.late`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "status",
            op: "is_not",
            columns: ["closed", "not-incident"],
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

  // Anonymous reports are allowed, and the form never asks about injuries.
  intakeForm: {
    title: `${P}.form.title`,
    intro: `${P}.form.intro`,
    descriptionField: "required",
    emailField: "optional",
    nameField: "optional",
    customFields: ["area"],
    confirmationMessage: `${P}.form.confirmation`,
  },

  pages: [
    {
      key: "how-to-report",
      title: `${P}.pages.howToReport.title`,
      logo: { kind: "icon", value: "Shield" },
      sections: [
        {
          heading: `${P}.pages.howToReport.about`,
          starter: `${P}.pages.howToReport.aboutStarter`,
        },
        {
          heading: `${P}.pages.howToReport.how`,
          starter: `${P}.pages.howToReport.howStarter`,
        },
        {
          heading: `${P}.pages.howToReport.noBlame`,
          starter: `${P}.pages.howToReport.noBlameStarter`,
        },
        {
          heading: `${P}.pages.howToReport.privacy`,
          starter: `${P}.pages.howToReport.privacyStarter`,
        },
      ],
    },
    {
      key: "serious",
      title: `${P}.pages.serious.title`,
      logo: { kind: "icon", value: "Flag" },
      sections: [
        {
          heading: `${P}.pages.serious.whatCounts`,
          starter: `${P}.pages.serious.whatCountsStarter`,
        },
        {
          heading: `${P}.pages.serious.authorities`,
          starter: `${P}.pages.serious.authoritiesStarter`,
        },
        { heading: "projectTemplates:common.pages.whoToCall", starter: "-" },
      ],
    },
    {
      key: "investigation",
      title: `${P}.pages.investigation.title`,
      logo: { kind: "icon", value: "Search" },
      sections: [
        {
          heading: `${P}.pages.investigation.facts`,
          starter: `${P}.pages.investigation.factsStarter`,
        },
        {
          heading: `${P}.pages.investigation.causes`,
          starter: `${P}.pages.investigation.causesStarter`,
        },
        {
          heading: `${P}.pages.investigation.actions`,
          starter: `${P}.pages.investigation.actionsStarter`,
        },
      ],
    },
    {
      key: "toolbox-talks",
      title: `${P}.pages.toolboxTalks.title`,
      logo: { kind: "icon", value: "MessageSquare" },
      sections: [
        { heading: `${P}.pages.toolboxTalks.upcoming`, starter: "-" },
        {
          heading: `${P}.pages.toolboxTalks.lessons`,
          starter: `${P}.pages.toolboxTalks.lessonsStarter`,
        },
      ],
    },
  ],

  whiteboards: [
    {
      title: `${P}.boards.causeAnalysis`,
      icon: "🐟",
      board: "fishbone",
    },
  ],

  // A short check of the conditions most incidents start from. A failed
  // item opens a follow-up task by itself.
  inspectionChecklists: [
    {
      key: "site-safety",
      name: `${P}.checklists.siteSafety.name`,
      description: `${P}.checklists.siteSafety.description`,
      passScore: 100,
      followUpMode: "auto",
      followUpDueDays: 2,
      sections: [
        {
          key: "ways",
          title: `${P}.checklists.siteSafety.ways`,
          items: [
            {
              key: "exits",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.exits`,
              required: true,
              photoOnFail: true,
              critical: true,
            },
            {
              key: "walkways",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.walkways`,
              required: true,
              photoOnFail: true,
            },
            {
              key: "lighting",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.lighting`,
              required: true,
            },
          ],
        },
        {
          key: "emergency",
          title: `${P}.checklists.siteSafety.emergency`,
          items: [
            {
              key: "extinguishers",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.extinguishers`,
              required: true,
              photoOnFail: true,
              critical: true,
            },
            {
              key: "first-aid",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.firstAid`,
              required: true,
            },
          ],
        },
        {
          key: "work",
          title: `${P}.checklists.siteSafety.work`,
          items: [
            {
              key: "guards",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.guards`,
              required: true,
              photoOnFail: true,
              critical: true,
            },
            {
              key: "ppe",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.ppe`,
              required: true,
            },
            {
              key: "chemicals",
              kind: "pass_fail",
              label: `${P}.checklists.siteSafety.chemicals`,
              required: true,
              photoOnFail: true,
            },
          ],
        },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "safety-walk",
      title: `${P}.recurring.safetyWalk`,
      description: `${P}.recurring.safetyWalkDescription`,
      column: "acknowledged",
      priority: "medium",
      assignee: "creator",
      dueInDays: 2,
      subtasks: [
        `${P}.recurring.walkAisles`,
        `${P}.recurring.walkExits`,
        `${P}.recurring.walkDocks`,
        `${P}.recurring.walkRacks`,
      ],
      labels: ["inspection"],
      inspections: ["site-safety"],
      recurrence: {
        frequency: "weekly",
        trigger: "schedule",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "toolbox-talk",
      title: `${P}.recurring.toolboxTalk`,
      description: `${P}.recurring.toolboxTalkDescription`,
      column: "acknowledged",
      priority: "low",
      assignee: "creator",
      dueInDays: 1,
      recurrence: {
        frequency: "weekly",
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "monthly-review",
      title: `${P}.recurring.monthlyReview`,
      description: `${P}.recurring.monthlyReviewDescription`,
      column: "acknowledged",
      priority: "medium",
      assignee: "creator",
      dueInDays: 10,
      recurrence: {
        frequency: "monthly",
        monthWeek: 1,
        monthWeekday: 2,
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "dock-near-miss",
        title: `${P}.samples.dockNearMiss`,
        description: `${P}.samples.dockNearMissDescription`,
        column: "investigating",
        priority: "high",
        labels: ["near-miss"],
        assignee: "creator",
        startInDays: -2,
        dueInDays: 3,
        customFields: {
          "event-type": "vehicle",
          "potential-severity": "high",
          area: `${P}.samples.areaDock`,
        },
      },
      {
        key: "trailer-creep",
        title: `${P}.samples.trailerCreep`,
        column: "verifying",
        priority: "urgent",
        labels: ["serious"],
        startInDays: -12,
        dueInDays: 2,
        customFields: {
          "event-type": "near-miss",
          "potential-severity": "serious",
          area: `${P}.samples.areaDock`,
          "root-cause": "equipment",
        },
        subtasks: [`${P}.subtasks.shareLesson`],
      },
      {
        key: "fire-exit",
        title: `${P}.samples.fireExit`,
        column: "actions",
        priority: "high",
        startInDays: -3,
        dueInDays: 1,
        customFields: {
          "event-type": "unsafe-condition",
          "potential-severity": "high",
          area: `${P}.samples.areaPacking`,
          "root-cause": "procedure",
        },
      },
      {
        key: "contractor",
        title: `${P}.samples.contractor`,
        column: "acknowledged",
        priority: "medium",
        labels: ["contractor"],
        dueInDays: 2,
        customFields: {
          "event-type": "unsafe-act",
          "potential-severity": "medium",
          area: `${P}.samples.areaRoof`,
        },
      },
      {
        key: "spill",
        title: `${P}.samples.spill`,
        column: "closed",
        priority: "medium",
        startInDays: -9,
        dueInDays: -6,
        customFields: {
          "event-type": "spill",
          "potential-severity": "medium",
          area: `${P}.samples.areaCharging`,
          "root-cause": "equipment",
        },
      },
      {
        key: "hazard",
        title: `${P}.samples.hazard`,
        column: "reported",
        priority: "medium",
        labels: ["near-miss"],
        dueInDays: 1,
        customFields: {
          "event-type": "near-miss",
          "potential-severity": "low",
          area: `${P}.samples.areaAisle`,
        },
      },
    ],
  },
};

export default template;
