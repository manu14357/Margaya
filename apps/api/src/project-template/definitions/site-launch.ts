import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates", second wave: a
// new site or distribution centre launch, or a move to a new building,
// planned back from the go-live date the creator picks. Ramp-up to normal
// volume is part of the project, not after it. Stock, orders and the
// location master stay in the warehouse system.

const P = "projectTemplates:content.site-launch";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;
const CLOSED = ["done", "not-needed"];

const template: ProjectTemplate = {
  id: "site-launch",
  version: 1,
  categories: ["warehouse-logistics", "operations", "facilities"],
  icon: "Warehouse",
  name: "projectTemplates:catalog.site-launch.name",
  pitch: "projectTemplates:catalog.site-launch.pitch",
  description: "projectTemplates:catalog.site-launch.description",
  suggestedKey: "SITE",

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
    defaultInDays: 180,
  },

  columns: [
    { key: "todo", name: `${C}.statuses.todo`, group: "unstarted" },
    { key: "in-progress", name: `${C}.statuses.inProgress`, group: "started" },
    { key: "waiting", name: `${C}.statuses.waiting`, group: "started" },
    { key: "blocked", name: `${C}.statuses.blocked`, group: "started" },
    { key: "done", name: `${C}.statuses.done`, group: "completed" },
    { key: "not-needed", name: `${P}.statuses.notNeeded`, group: "cancelled" },
  ],

  labels: [
    { key: "vendor", name: `${P}.labels.vendor`, color: "purple" },
    { key: "move-weekend", name: `${P}.labels.moveWeekend`, color: "orange" },
    { key: "risk", name: `${C}.labels.risk`, color: "yellow" },
    { key: "decision", name: `${C}.labels.decision`, color: "teal" },
  ],

  customFields: [
    {
      key: "workstream",
      name: `${P}.fields.workstream`,
      type: "dropdown",
      options: [
        { key: "site", label: `${P}.options.workstream.site` },
        { key: "layout", label: `${P}.options.workstream.layout` },
        { key: "permits", label: `${P}.options.workstream.permits` },
        { key: "build-out", label: `${P}.options.workstream.buildOut` },
        { key: "systems", label: `${P}.options.workstream.systems` },
        { key: "people", label: `${P}.options.workstream.people` },
        { key: "inventory", label: `${P}.options.workstream.inventory` },
        { key: "customers", label: `${P}.options.workstream.customers` },
      ],
    },
    {
      key: "permit-status",
      name: `${P}.fields.permitStatus`,
      type: "dropdown",
      options: [
        { key: "not-started", label: `${P}.options.permit.notStarted` },
        { key: "submitted", label: `${C}.statuses.submitted` },
        { key: "approved", label: `${C}.statuses.approved` },
        { key: "rejected", label: `${P}.options.permit.rejected` },
      ],
    },
    {
      key: "go-live-critical",
      name: `${P}.fields.goLiveCritical`,
      type: "boolean",
      defaultValue: "false",
    },
    { key: "budget", name: `${P}.fields.budget`, type: "number" },
    { key: "vendor", name: `${P}.fields.vendor`, type: "text" },
  ],

  modules: [
    { key: "design", name: `${P}.modules.design`, status: "in-progress" },
    { key: "permits", name: `${P}.modules.permits`, status: "planned" },
    { key: "build-out", name: `${P}.modules.buildOut`, status: "planned" },
    { key: "systems", name: `${P}.modules.systems`, status: "planned" },
    { key: "people", name: `${P}.modules.people`, status: "planned" },
    { key: "inventory", name: `${P}.modules.inventory`, status: "planned" },
    {
      key: "move",
      name: `${P}.modules.move`,
      description: `${P}.modules.moveDescription`,
      status: "planned",
    },
    {
      key: "ramp-up",
      name: `${P}.modules.rampUp`,
      description: `${P}.modules.rampUpDescription`,
      status: "planned",
    },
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
      name: `${P}.views.byWorkstream`,
      filters: {
        root: { key: "group", operator: "in", values: OPEN },
      },
      display: { layout: "board", groupBy: { customField: "workstream" } },
      displayProperties: { customFields: ["go-live-critical"] },
    },
    {
      name: `${P}.views.permits`,
      description: `${P}.views.permitsDescription`,
      filters: {
        root: {
          key: "customField",
          field: "permit-status",
          operator: "notIn",
          options: ["none"],
        },
      },
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "permit-status" },
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: {
        dueDate: true,
        customFields: ["permit-status", "vendor"],
      },
    },
    {
      name: `${P}.views.goLiveCritical`,
      description: `${P}.views.goLiveCriticalDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            {
              key: "customField",
              field: "go-live-critical",
              operator: "in",
              options: ["true"],
            },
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
    {
      name: `${C}.views.risksAndDecisions`,
      filters: {
        root: {
          key: "label",
          operator: "in",
          labels: ["risk", "decision"],
        },
      },
      display: { layout: "list", groupBy: "status" },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.moveWeekend.name`,
      titlePattern: `${P}.taskTemplates.moveWeekend.titlePattern`,
      description: `${P}.taskTemplates.moveWeekend.description`,
      priority: "urgent",
      labels: ["move-weekend"],
      customFields: { "go-live-critical": "true", workstream: "inventory" },
      subtasks: [
        `${P}.subtasks.lastInbound`,
        `${P}.subtasks.lastOutbound`,
        `${P}.subtasks.finalCount`,
        `${P}.subtasks.labelPallets`,
        `${P}.subtasks.loadAndUnload`,
        `${P}.subtasks.recount`,
        `${P}.subtasks.systemsUp`,
        `${P}.subtasks.firstOrders`,
      ],
    },
    {
      name: `${P}.taskTemplates.dayOne.name`,
      titlePattern: `${P}.taskTemplates.dayOne.titlePattern`,
      description: `${P}.taskTemplates.dayOne.description`,
      priority: "high",
      customFields: { "go-live-critical": "true" },
      subtasks: [
        `${P}.subtasks.signage`,
        `${P}.subtasks.exitsAndFirstAid`,
        `${P}.subtasks.trucksInspected`,
        `${P}.subtasks.printersAndScanners`,
        `${P}.subtasks.wifi`,
        `${P}.subtasks.contactsPosted`,
      ],
    },
    {
      name: `${P}.taskTemplates.permit.name`,
      titlePattern: `${P}.taskTemplates.permit.titlePattern`,
      description: `${P}.taskTemplates.permit.description`,
      priority: "high",
      customFields: { workstream: "permits", "permit-status": "not-started" },
      subtasks: [
        `${P}.subtasks.drawings`,
        `${P}.subtasks.submit`,
        `${P}.subtasks.inspection`,
        `${P}.subtasks.certificateFiled`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.permitRejected`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "permit-status",
        to: "rejected",
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "add_comment", template: `${P}.rules.permitRejectedComment` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.permitRejectedMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.critical`,
      trigger: {
        type: "custom_field_changed",
        fieldKey: "go-live-critical",
        to: "true",
      },
      conditions: {
        op: "and",
        conditions: [
          { field: "priority", op: "is_not", values: ["urgent", "high"] },
        ],
      },
      actions: [{ type: "set_priority", priority: "high" }],
    },
    {
      name: `${P}.rules.risk`,
      trigger: { type: "label_added", labels: ["risk"] },
      actions: [{ type: "create_subtask", title: `${P}.rules.riskSubtask` }],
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
      logo: { kind: "icon", value: "Warehouse" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${P}.pages.charter.aboutStarter`,
        },
        { heading: `${C}.pages.goal`, starter: "-" },
        { heading: `${C}.pages.scope`, starter: "-" },
        { heading: `${C}.pages.roles`, starter: "-" },
        {
          heading: `${P}.pages.charter.success`,
          starter: `${P}.pages.charter.successStarter`,
        },
      ],
    },
    {
      key: "communication",
      title: `${P}.pages.communication.title`,
      logo: { kind: "icon", value: "MessageSquare" },
      sections: [
        {
          heading: `${P}.pages.communication.who`,
          starter: `${P}.pages.communication.whoStarter`,
        },
        { heading: `${P}.pages.communication.when`, starter: "-" },
      ],
    },
    {
      key: "contingency",
      title: `${P}.pages.contingency.title`,
      logo: { kind: "icon", value: "Shield" },
      sections: [
        {
          heading: `${P}.pages.contingency.whatIf`,
          starter: `${P}.pages.contingency.whatIfStarter`,
        },
        { heading: `${C}.pages.whoToCall`, starter: "-" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "steering",
      title: `${P}.recurring.steering`,
      description: `${P}.recurring.steeringDescription`,
      column: "todo",
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 7,
      recurrence: { frequency: "weekly", endInDays: 0 },
    },
    {
      key: "ramp-up",
      title: `${P}.recurring.rampUp`,
      description: `${P}.recurring.rampUpDescription`,
      column: "todo",
      priority: "high",
      assignee: "creator",
      dueInDays: 1,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        skipNonWorkingDays: true,
        endInDays: 28,
      },
    },
  ],

  // Days count from the go-live date (negative = before it).
  sample: {
    tasks: [
      {
        key: "site-visit",
        title: `${P}.samples.siteVisit`,
        column: "done",
        priority: "medium",
        assignee: "creator",
        module: "design",
        startInDays: -175,
        dueInDays: -165,
        customFields: { workstream: "site" },
      },
      {
        key: "layout",
        title: `${P}.samples.layout`,
        column: "in-progress",
        priority: "high",
        module: "design",
        startInDays: -165,
        dueInDays: -135,
        customFields: { workstream: "layout", "go-live-critical": "true" },
      },
      {
        key: "occupancy",
        title: `${P}.samples.occupancy`,
        column: "waiting",
        priority: "high",
        module: "permits",
        startInDays: -150,
        dueInDays: -90,
        customFields: {
          workstream: "permits",
          "permit-status": "submitted",
          "go-live-critical": "true",
        },
      },
      {
        key: "sprinkler",
        title: `${P}.samples.sprinkler`,
        column: "todo",
        priority: "high",
        module: "permits",
        startInDays: -120,
        dueInDays: -60,
        customFields: {
          workstream: "permits",
          "permit-status": "not-started",
          "go-live-critical": "true",
        },
      },
      {
        key: "racking",
        title: `${P}.samples.racking`,
        column: "todo",
        priority: "high",
        labels: ["vendor"],
        module: "build-out",
        startInDays: -90,
        dueInDays: -45,
        customFields: {
          workstream: "build-out",
          budget: "180000",
          vendor: `${P}.samples.rackingVendor`,
          "go-live-critical": "true",
        },
      },
      {
        key: "docks",
        title: `${P}.samples.docks`,
        column: "todo",
        priority: "medium",
        labels: ["vendor"],
        module: "build-out",
        startInDays: -80,
        dueInDays: -50,
        customFields: { workstream: "build-out", budget: "45000" },
      },
      {
        key: "network",
        title: `${P}.samples.network`,
        column: "todo",
        priority: "high",
        module: "systems",
        startInDays: -70,
        dueInDays: -50,
        customFields: { workstream: "systems", "go-live-critical": "true" },
      },
      {
        key: "wms-setup",
        title: `${P}.samples.wmsSetup`,
        description: `${P}.samples.wmsSetupDescription`,
        column: "todo",
        priority: "high",
        module: "systems",
        startInDays: -60,
        dueInDays: -20,
        customFields: { workstream: "systems", "go-live-critical": "true" },
      },
      {
        key: "hiring",
        title: `${P}.samples.hiring`,
        column: "in-progress",
        priority: "medium",
        module: "people",
        startInDays: -100,
        dueInDays: -30,
        customFields: { workstream: "people" },
      },
      {
        key: "training",
        title: `${P}.samples.training`,
        column: "todo",
        priority: "medium",
        module: "people",
        startInDays: -21,
        dueInDays: -7,
        customFields: { workstream: "people" },
      },
      {
        key: "transfer-plan",
        title: `${P}.samples.transferPlan`,
        column: "todo",
        priority: "high",
        module: "inventory",
        startInDays: -45,
        dueInDays: -30,
        customFields: { workstream: "inventory" },
      },
      {
        key: "notice",
        title: `${P}.samples.notice`,
        column: "todo",
        priority: "medium",
        module: "inventory",
        dueInDays: -30,
        customFields: { workstream: "customers" },
      },
      {
        key: "risk",
        title: `${P}.samples.risk`,
        column: "todo",
        priority: "medium",
        labels: ["risk"],
        module: "permits",
        dueInDays: -60,
      },
      {
        key: "go-no-go",
        title: `${P}.samples.goNoGo`,
        column: "todo",
        priority: "urgent",
        labels: ["decision"],
        assignee: "creator",
        module: "move",
        dueInDays: -3,
        isMilestone: true,
        relations: [{ type: "finish_before", to: "move-weekend" }],
      },
      {
        key: "move-weekend",
        title: `${P}.samples.moveWeekend`,
        column: "todo",
        priority: "urgent",
        labels: ["move-weekend"],
        module: "move",
        startInDays: -2,
        dueInDays: -1,
        customFields: { workstream: "inventory", "go-live-critical": "true" },
        relations: [{ type: "finish_before", to: "go-live" }],
      },
      {
        key: "go-live",
        title: `${P}.samples.goLive`,
        column: "todo",
        priority: "urgent",
        module: "move",
        dueInDays: 0,
        isMilestone: true,
      },
      {
        key: "ramp-review",
        title: `${P}.samples.rampReview`,
        column: "todo",
        priority: "medium",
        module: "ramp-up",
        dueInDays: 30,
      },
      {
        key: "lessons",
        title: `${P}.samples.lessons`,
        column: "todo",
        priority: "low",
        module: "ramp-up",
        dueInDays: 45,
      },
    ],
  },
};

export default template;
