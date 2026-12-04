import type { ProjectTemplate, TextKey } from "../types";

// Research report "Manufacturing and warehouse templates", second wave:
// tiered daily accountability meetings and shift handover. Issues raised at
// a Tier 1 board move up a tier when nobody picks them up within a shift
// (minute-level escalation), daily meetings repeat on working days, and a
// schedule rule opens the shift handover task at a fixed time. A wallboard
// and the AI handover agent can't be created by a template; the first page
// says where to set them up.

const P = "projectTemplates:content.tier-meetings";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;
const CLOSED = ["done", "not-needed"];
const AGENDA: TextKey[] = [
  `${P}.subtasks.safety`,
  `${P}.subtasks.quality`,
  `${P}.subtasks.delivery`,
  `${P}.subtasks.cost`,
  `${P}.subtasks.people`,
  `${P}.subtasks.actions`,
];

const template: ProjectTemplate = {
  id: "tier-meetings",
  version: 1,
  categories: ["manufacturing", "warehouse-logistics", "operations"],
  icon: "Presentation",
  name: "projectTemplates:catalog.tier-meetings.name",
  pitch: "projectTemplates:catalog.tier-meetings.pitch",
  description: "projectTemplates:catalog.tier-meetings.description",
  suggestedKey: "TIER",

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
    { key: "raised", name: `${P}.statuses.raised`, group: "unstarted" },
    { key: "scheduled", name: `${C}.statuses.scheduled`, group: "unstarted" },
    { key: "in-progress", name: `${C}.statuses.inProgress`, group: "started" },
    {
      key: "waiting-for-help",
      name: `${P}.statuses.waitingForHelp`,
      group: "started",
    },
    { key: "done", name: `${C}.statuses.done`, group: "completed" },
    { key: "not-needed", name: `${P}.statuses.notNeeded`, group: "cancelled" },
  ],

  labels: [
    { key: "tier-1", name: `${P}.labels.tier1`, color: "teal" },
    { key: "tier-2", name: `${P}.labels.tier2`, color: "yellow" },
    { key: "tier-3", name: `${P}.labels.tier3`, color: "orange" },
    { key: "safety", name: `${C}.labels.safety`, color: "red" },
    { key: "repeat", name: `${C}.labels.repeat`, color: "purple" },
  ],

  customFields: [
    {
      key: "category",
      name: `${P}.fields.category`,
      type: "dropdown",
      options: [
        { key: "safety", label: `${P}.options.category.safety` },
        { key: "quality", label: `${P}.options.category.quality` },
        { key: "delivery", label: `${P}.options.category.delivery` },
        { key: "cost", label: `${P}.options.category.cost` },
        { key: "people", label: `${P}.options.category.people` },
      ],
    },
    { key: "area", name: `${P}.fields.lineOrArea`, type: "text" },
    {
      key: "help-from",
      name: `${P}.fields.helpFrom`,
      type: "dropdown",
      options: [
        { key: "maintenance", label: `${P}.options.help.maintenance` },
        { key: "quality", label: `${P}.options.help.quality` },
        { key: "engineering", label: `${P}.options.help.engineering` },
        { key: "planning", label: `${P}.options.help.planning` },
        { key: "warehouse", label: `${P}.options.help.warehouse` },
        { key: "people", label: `${C}.options.people` },
        { key: "other", label: `${C}.options.other` },
      ],
    },
    {
      key: "countermeasure",
      name: `${P}.fields.countermeasure`,
      type: "text",
    },
  ],

  views: [
    {
      name: `${P}.views.tierBoard`,
      description: `${P}.views.tierBoardDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "group", operator: "in", values: OPEN },
            { key: "status", operator: "notIn", columns: ["scheduled"] },
          ],
        },
      },
      display: {
        layout: "board",
        groupBy: "label",
        orderBy: { field: "priority" },
      },
    },
    {
      name: `${P}.views.escalated`,
      description: `${P}.views.escalatedDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["tier-2", "tier-3"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: "label",
        orderBy: { field: "createdAt", direction: "asc" },
      },
    },
    {
      name: `${P}.views.bySqdcp`,
      description: `${P}.views.bySqdcpDescription`,
      filters: {
        root: { key: "status", operator: "notIn", columns: ["scheduled"] },
      },
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "category" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: ["category", "area", "help-from", "countermeasure"],
      },
    },
    {
      name: `${P}.views.meetings`,
      description: `${P}.views.meetingsDescription`,
      filters: {
        root: { key: "status", operator: "in", columns: ["scheduled"] },
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: "dueDate", direction: "asc" },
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
      name: `${P}.taskTemplates.issue.name`,
      titlePattern: `${P}.taskTemplates.issue.titlePattern`,
      description: `${P}.taskTemplates.issue.description`,
      labels: ["tier-1"],
      priority: "medium",
    },
    {
      name: `${P}.taskTemplates.handover.name`,
      titlePattern: `${P}.taskTemplates.handover.titlePattern`,
      description: `${P}.taskTemplates.handover.description`,
      column: "scheduled",
      priority: "medium",
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.dueTomorrow`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          { field: "due_date", op: "not_set" },
          {
            field: "labels",
            op: "contains",
            labels: ["tier-1", "tier-2", "tier-3"],
          },
        ],
      },
      actions: [{ type: "set_due_date", offsetDays: 1 }],
    },
    {
      name: `${P}.rules.toTier2`,
      trigger: { type: "not_started_within", minutes: 480 },
      conditions: {
        op: "and",
        conditions: [{ field: "labels", op: "contains", labels: ["tier-1"] }],
      },
      actions: [
        { type: "remove_label", label: "tier-1" },
        { type: "add_label", label: "tier-2" },
        { type: "add_comment", template: `${P}.rules.toTier2Comment` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.toTier2Message`,
        },
      ],
    },
    {
      name: `${P}.rules.toTier3`,
      trigger: { type: "not_started_within", minutes: 1440 },
      conditions: {
        op: "and",
        conditions: [{ field: "labels", op: "contains", labels: ["tier-2"] }],
      },
      actions: [
        { type: "remove_label", label: "tier-2" },
        { type: "add_label", label: "tier-3" },
        { type: "add_comment", template: `${P}.rules.toTier3Comment` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.toTier3Message`,
        },
      ],
    },
    {
      name: `${P}.rules.urgentNotPickedUp`,
      trigger: { type: "not_started_within", minutes: 60, until: "either" },
      conditions: {
        op: "and",
        conditions: [{ field: "priority", op: "is", values: ["urgent"] }],
      },
      actions: [
        {
          type: "notify",
          roles: ["lead", "assignees"],
          message: `${P}.rules.urgentNotPickedUpMessage`,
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
      name: `${P}.rules.handover`,
      trigger: {
        type: "schedule",
        repeat: "weekdays",
        time: "14:00",
        target: "project",
      },
      actions: [
        {
          type: "create_task",
          title: `${P}.rules.handoverTitle`,
          description: `${P}.rules.handoverDescription`,
          column: "scheduled",
          priority: "medium",
          dueInDays: 0,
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
      key: "how-we-meet",
      title: `${P}.pages.howWeMeet.title`,
      logo: { kind: "icon", value: "Presentation" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        {
          heading: `${P}.pages.howWeMeet.tiers`,
          starter: `${P}.pages.howWeMeet.tiersStarter`,
        },
        {
          heading: `${P}.pages.howWeMeet.escalation`,
          starter: `${P}.pages.howWeMeet.escalationStarter`,
        },
        {
          heading: `${P}.pages.howWeMeet.screens`,
          starter: `${P}.pages.howWeMeet.screensStarter`,
        },
      ],
    },
    {
      key: "measures",
      title: `${P}.pages.measures.title`,
      logo: { kind: "icon", value: "Target" },
      isFullWidth: true,
      sections: [
        {
          heading: `${P}.pages.measures.howToUse`,
          starter: `${P}.pages.measures.howToUseStarter`,
        },
        {
          heading: `${P}.pages.measures.list`,
          starter: `${P}.pages.measures.listStarter`,
        },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pageTemplates.handover.name`,
      logo: { kind: "icon", value: "ClipboardList" },
      sections: [
        {
          heading: `${P}.pageTemplates.handover.output`,
          starter: "-",
        },
        {
          heading: `${P}.pageTemplates.handover.safety`,
          starter: "-",
        },
        {
          heading: `${P}.pageTemplates.handover.quality`,
          starter: "-",
        },
        {
          heading: `${P}.pageTemplates.handover.equipment`,
          starter: "-",
        },
        {
          heading: `${P}.pageTemplates.handover.openIssues`,
          starter: "- [ ]",
        },
        {
          heading: `${P}.pageTemplates.handover.staffing`,
          starter: "-",
        },
        {
          heading: `${P}.pageTemplates.handover.notes`,
          starter: "",
        },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "tier-1",
      title: `${P}.recurring.tier1`,
      description: `${P}.recurring.tier1Description`,
      column: "scheduled",
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 1,
      subtasks: AGENDA,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "tier-2",
      title: `${P}.recurring.tier2`,
      description: `${P}.recurring.tier2Description`,
      column: "scheduled",
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 1,
      subtasks: AGENDA,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "tier-3",
      title: `${P}.recurring.tier3`,
      description: `${P}.recurring.tier3Description`,
      column: "scheduled",
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 1,
      subtasks: AGENDA,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        skipNonWorkingDays: true,
        resetSubtasks: true,
      },
    },
    {
      key: "weekly-review",
      title: `${P}.recurring.weeklyReview`,
      description: `${P}.recurring.weeklyReviewDescription`,
      column: "scheduled",
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 4,
      recurrence: {
        frequency: "weekly",
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "guard",
        title: `${P}.samples.guard`,
        description: `${P}.samples.guardDescription`,
        column: "in-progress",
        priority: "urgent",
        labels: ["tier-1", "safety"],
        assignee: "creator",
        dueInDays: 0,
        customFields: {
          category: "safety",
          area: `${P}.samples.guardArea`,
          "help-from": "maintenance",
          countermeasure: `${P}.samples.guardCountermeasure`,
        },
      },
      {
        key: "labels",
        title: `${P}.samples.labels`,
        column: "raised",
        priority: "high",
        labels: ["tier-1"],
        dueInDays: 1,
        customFields: {
          category: "quality",
          area: `${P}.samples.labelsArea`,
        },
      },
      {
        key: "short-shipped",
        title: `${P}.samples.shortShipped`,
        description: `${P}.samples.shortShippedDescription`,
        column: "waiting-for-help",
        priority: "high",
        labels: ["tier-2"],
        dueInDays: 1,
        customFields: {
          category: "delivery",
          area: `${P}.samples.shortShippedArea`,
          "help-from": "planning",
        },
      },
      {
        key: "scrap",
        title: `${P}.samples.scrap`,
        column: "raised",
        priority: "medium",
        labels: ["tier-3", "repeat"],
        dueInDays: 3,
        customFields: {
          category: "cost",
          area: `${P}.samples.scrapArea`,
          "help-from": "engineering",
        },
      },
      {
        key: "cover",
        title: `${P}.samples.cover`,
        column: "in-progress",
        priority: "medium",
        labels: ["tier-2"],
        dueInDays: 2,
        customFields: {
          category: "people",
          area: `${P}.samples.coverArea`,
          "help-from": "people",
        },
      },
      {
        key: "scanner",
        title: `${P}.samples.scanner`,
        column: "done",
        priority: "medium",
        labels: ["tier-1"],
        startInDays: -2,
        dueInDays: -1,
        customFields: {
          category: "delivery",
          area: `${P}.samples.scannerArea`,
          "help-from": "other",
          countermeasure: `${P}.samples.scannerCountermeasure`,
        },
      },
    ],
  },
};

export default template;
