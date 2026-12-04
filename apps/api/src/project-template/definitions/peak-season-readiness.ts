import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates", second wave:
// peak season readiness. The creator picks the peak start date; every
// workstream counts back from it (forecast about 120 days out, labour,
// carriers and equipment about 60, the system freeze 45, the dry run 21),
// and the daily peak reviews start on the day itself.

const P = "projectTemplates:content.peak-season-readiness";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;
const CLOSED = ["done", "not-needed"];

const template: ProjectTemplate = {
  id: "peak-season-readiness",
  version: 1,
  categories: ["warehouse-logistics", "operations"],
  icon: "TrendingUp",
  name: "projectTemplates:catalog.peak-season-readiness.name",
  pitch: "projectTemplates:catalog.peak-season-readiness.pitch",
  description: "projectTemplates:catalog.peak-season-readiness.description",
  suggestedKey: "PEAK",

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
      updates: true,
    },
    lead: "creator",
  },

  anchorDate: {
    label: `${P}.anchor.label`,
    hint: `${P}.anchor.hint`,
    defaultInDays: 120,
  },

  columns: [
    {
      key: "not-started",
      name: `${C}.statuses.notStarted`,
      group: "unstarted",
    },
    { key: "in-progress", name: `${C}.statuses.inProgress`, group: "started" },
    { key: "blocked", name: `${C}.statuses.blocked`, group: "started" },
    { key: "done", name: `${C}.statuses.done`, group: "completed" },
    { key: "not-needed", name: `${P}.statuses.notNeeded`, group: "cancelled" },
  ],

  labels: [
    { key: "peak-critical", name: `${P}.labels.peakCritical`, color: "red" },
    { key: "agency", name: `${P}.labels.agency`, color: "yellow" },
    { key: "risk", name: `${C}.labels.risk`, color: "orange" },
  ],

  customFields: [
    {
      key: "readiness",
      name: `${P}.fields.readiness`,
      type: "dropdown",
      options: [
        { key: "green", label: `${P}.options.readiness.green` },
        { key: "amber", label: `${P}.options.readiness.amber` },
        { key: "red", label: `${P}.options.readiness.red` },
      ],
    },
    { key: "headcount", name: `${P}.fields.headcount`, type: "number" },
    { key: "cost", name: `${C}.fields.cost`, type: "number" },
  ],

  modules: [
    { key: "forecast", name: `${P}.modules.forecast` },
    { key: "labour", name: `${P}.modules.labour` },
    { key: "equipment", name: `${P}.modules.equipment` },
    { key: "systems", name: `${P}.modules.systems` },
    { key: "layout", name: `${P}.modules.layout` },
    { key: "carriers", name: `${P}.modules.carriers` },
    { key: "contingency", name: `${P}.modules.contingency` },
    { key: "peak", name: `${P}.modules.peak` },
    { key: "review", name: `${P}.modules.review` },
  ],

  views: [
    {
      name: `${P}.views.plan`,
      description: `${P}.views.planDescription`,
      display: {
        layout: "gantt",
        groupBy: "module",
        orderBy: { field: "startDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.byWorkstream`,
      description: `${P}.views.byWorkstreamDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: "module",
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: {
        customFields: ["readiness", "headcount", "cost"],
      },
    },
    {
      name: `${P}.views.redAmber`,
      description: `${P}.views.redAmberDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            {
              key: "customField",
              field: "readiness",
              operator: "in",
              options: ["red", "amber"],
            },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: { customField: "readiness" },
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.critical`,
      description: `${P}.views.criticalDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["peak-critical"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "board",
        groupBy: "status",
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.tempOnboarding.name`,
      titlePattern: `${P}.taskTemplates.tempOnboarding.titlePattern`,
      description: `${P}.taskTemplates.tempOnboarding.description`,
      priority: "high",
      labels: ["agency"],
      subtasks: [
        `${P}.subtasks.paperwork`,
        `${P}.subtasks.induction`,
        `${P}.subtasks.ppe`,
        `${P}.subtasks.siteTour`,
        `${P}.subtasks.truckTraining`,
        `${P}.subtasks.scanner`,
        `${P}.subtasks.buddy`,
        `${P}.subtasks.day3`,
        `${P}.subtasks.week1`,
      ],
    },
    {
      name: `${P}.taskTemplates.hiringWave.name`,
      titlePattern: `${P}.taskTemplates.hiringWave.titlePattern`,
      description: `${P}.taskTemplates.hiringWave.description`,
      priority: "high",
      labels: ["agency"],
      subtasks: [
        `${P}.subtasks.confirmNumbers`,
        `${P}.subtasks.bookInduction`,
        `${P}.subtasks.rosterBuddies`,
        `${P}.subtasks.checkFillRate`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.red`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "readiness",
        to: "red",
      },
      actions: [
        { type: "set_priority", priority: "high" },
        { type: "add_comment", template: `${P}.rules.redComment` },
        { type: "notify", roles: ["lead"], message: `${P}.rules.redMessage` },
      ],
    },
    {
      name: `${P}.rules.blocked`,
      trigger: { type: "status_changed", to: ["blocked"] },
      actions: [
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.blockedMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.critical`,
      trigger: { type: "label_added", labels: ["peak-critical"] },
      actions: [{ type: "set_priority", priority: "high" }],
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

  updateReminder: { enabled: true, weekday: 5 },

  pages: [
    {
      key: "plan",
      title: `${P}.pages.plan.title`,
      logo: { kind: "icon", value: "TrendingUp" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${P}.pages.plan.aboutStarter`,
        },
        {
          heading: `${P}.pages.plan.dates`,
          starter: `${P}.pages.plan.datesStarter`,
        },
        {
          heading: `${P}.pages.plan.forecast`,
          starter: `${P}.pages.plan.forecastStarter`,
        },
        { heading: `${C}.pages.roles`, starter: "-" },
      ],
    },
    {
      key: "readiness",
      title: `${P}.pages.readiness.title`,
      logo: { kind: "icon", value: "ClipboardCheck" },
      sections: [
        {
          heading: `${P}.pages.readiness.rag`,
          starter: `${P}.pages.readiness.ragStarter`,
        },
        {
          heading: `${P}.pages.readiness.criteria`,
          starter: `${P}.pages.readiness.criteriaStarter`,
        },
      ],
    },
    {
      key: "contingency",
      title: `${P}.pages.contingency.title`,
      logo: { kind: "icon", value: "ShieldAlert" },
      sections: [
        {
          heading: `${P}.pages.contingency.outage`,
          starter: `${P}.pages.contingency.outageStarter`,
        },
        {
          heading: `${P}.pages.contingency.absence`,
          starter: `${P}.pages.contingency.absenceStarter`,
        },
        {
          heading: `${P}.pages.contingency.weather`,
          starter: `${P}.pages.contingency.weatherStarter`,
        },
        { heading: `${C}.pages.whoToCall`, starter: "-" },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pageTemplates.review.name`,
      logo: { kind: "icon", value: "BookOpen" },
      sections: [
        {
          heading: `${P}.pageTemplates.review.numbers`,
          starter: `${P}.pageTemplates.review.numbersStarter`,
        },
        { heading: `${C}.pages.whatWentWell`, starter: "-" },
        { heading: `${C}.pages.whatToChangeNextTime`, starter: "-" },
        { heading: `${C}.pages.nextSteps`, starter: "- [ ]" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "readiness-review",
      title: `${P}.recurring.readinessReview`,
      description: `${P}.recurring.readinessReviewDescription`,
      column: "not-started",
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 4,
      recurrence: {
        frequency: "weekly",
        trigger: "schedule",
        skipNonWorkingDays: true,
        endInDays: 0,
      },
    },
    {
      key: "volume",
      title: `${P}.recurring.volume`,
      description: `${P}.recurring.volumeDescription`,
      column: "not-started",
      priority: "high",
      assignee: "creator",
      dueInDays: 0,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        endInDays: 42,
      },
    },
    {
      key: "fill-rate",
      title: `${P}.recurring.fillRate`,
      description: `${P}.recurring.fillRateDescription`,
      column: "not-started",
      priority: "high",
      dueInDays: 0,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        endInDays: 42,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "forecast",
        title: `${P}.samples.forecast`,
        description: `${P}.samples.forecastDescription`,
        column: "in-progress",
        priority: "high",
        labels: ["peak-critical"],
        assignee: "creator",
        module: "forecast",
        startInDays: -120,
        dueInDays: -110,
        customFields: { readiness: "amber" },
        relations: [{ type: "finish_before", to: "capacity" }],
      },
      {
        key: "capacity",
        title: `${P}.samples.capacity`,
        column: "not-started",
        priority: "high",
        module: "forecast",
        startInDays: -110,
        dueInDays: -100,
        relations: [{ type: "finish_before", to: "labour-plan" }],
      },
      {
        key: "labour-plan",
        title: `${P}.samples.labourPlan`,
        column: "not-started",
        priority: "high",
        labels: ["agency", "peak-critical"],
        module: "labour",
        startInDays: -100,
        dueInDays: -90,
        customFields: { headcount: "120" },
        relations: [
          { type: "finish_before", to: "hiring" },
          { type: "blocks", to: "sign-off" },
        ],
      },
      {
        key: "hiring",
        title: `${P}.samples.hiring`,
        column: "not-started",
        priority: "high",
        labels: ["agency"],
        module: "labour",
        startInDays: -60,
        dueInDays: -45,
        customFields: { headcount: "60" },
        relations: [{ type: "finish_before", to: "onboarding" }],
      },
      {
        key: "onboarding",
        title: `${P}.samples.onboarding`,
        column: "not-started",
        priority: "high",
        labels: ["agency"],
        module: "labour",
        startInDays: -45,
        dueInDays: -7,
      },
      {
        key: "carriers",
        title: `${P}.samples.carriers`,
        column: "not-started",
        priority: "high",
        labels: ["peak-critical"],
        module: "carriers",
        startInDays: -75,
        dueInDays: -60,
        relations: [{ type: "blocks", to: "sign-off" }],
      },
      {
        key: "equipment",
        title: `${P}.samples.equipment`,
        column: "not-started",
        priority: "high",
        labels: ["peak-critical"],
        module: "equipment",
        startInDays: -60,
        dueInDays: -40,
        relations: [{ type: "blocks", to: "sign-off" }],
      },
      {
        key: "rentals",
        title: `${P}.samples.rentals`,
        column: "not-started",
        priority: "medium",
        module: "equipment",
        startInDays: -60,
        dueInDays: -50,
        customFields: { cost: "18000" },
      },
      {
        key: "load-test",
        title: `${P}.samples.loadTest`,
        column: "not-started",
        priority: "high",
        module: "systems",
        startInDays: -55,
        dueInDays: -46,
        relations: [{ type: "finish_before", to: "freeze" }],
      },
      {
        key: "freeze",
        title: `${P}.samples.freeze`,
        description: `${P}.samples.freezeDescription`,
        column: "not-started",
        priority: "high",
        module: "systems",
        dueInDays: -45,
        isMilestone: true,
      },
      {
        key: "reslot",
        title: `${P}.samples.reslot`,
        column: "not-started",
        priority: "medium",
        module: "layout",
        startInDays: -45,
        dueInDays: -30,
      },
      {
        key: "overflow",
        title: `${P}.samples.overflow`,
        column: "not-started",
        priority: "medium",
        module: "layout",
        startInDays: -40,
        dueInDays: -28,
      },
      {
        key: "contingency",
        title: `${P}.samples.contingency`,
        column: "not-started",
        priority: "medium",
        labels: ["risk"],
        module: "contingency",
        startInDays: -40,
        dueInDays: -30,
      },
      {
        key: "dry-run",
        title: `${P}.samples.dryRun`,
        description: `${P}.samples.dryRunDescription`,
        column: "not-started",
        priority: "high",
        labels: ["peak-critical"],
        module: "contingency",
        dueInDays: -21,
        isMilestone: true,
        relations: [{ type: "blocks", to: "sign-off" }],
      },
      {
        key: "sign-off",
        title: `${P}.samples.signOff`,
        description: `${P}.samples.signOffDescription`,
        column: "not-started",
        priority: "high",
        labels: ["peak-critical"],
        assignee: "creator",
        module: "contingency",
        dueInDays: -7,
        isMilestone: true,
      },
      {
        key: "war-room",
        title: `${P}.samples.warRoom`,
        column: "not-started",
        priority: "high",
        module: "peak",
        dueInDays: 0,
        isMilestone: true,
      },
      {
        key: "post-peak",
        title: `${P}.samples.postPeak`,
        description: `${P}.samples.postPeakDescription`,
        column: "not-started",
        priority: "medium",
        assignee: "creator",
        module: "review",
        startInDays: 49,
        dueInDays: 56,
      },
    ],
  },
};

export default template;
