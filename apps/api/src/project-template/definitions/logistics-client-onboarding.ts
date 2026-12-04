import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": 3PL client
// onboarding. One project per new client, dated back from the go-live date
// the creator picks.

const P = "projectTemplates:content.logistics-client-onboarding";

const template: ProjectTemplate = {
  id: "logistics-client-onboarding",
  version: 1,
  categories: ["warehouse-logistics", "operations"],
  icon: "Container",
  name: "projectTemplates:catalog.logistics-client-onboarding.name",
  pitch: "projectTemplates:catalog.logistics-client-onboarding.pitch",
  description:
    "projectTemplates:catalog.logistics-client-onboarding.description",
  suggestedKey: "ONB",

  project: {
    description: `${P}.projectDescription`,
    features: {
      cycles: false,
      modules: true,
      views: true,
      pages: true,
      whiteboards: false,
      intake: true,
      estimates: false,
      timeTracking: false,
      ai: false,
      updates: true,
      inspections: false,
    },
    lead: "creator",
  },

  anchorDate: {
    label: `${P}.anchor.label`,
    hint: `${P}.anchor.hint`,
    defaultInDays: 70,
  },

  columns: [
    {
      key: "todo",
      name: "projectTemplates:common.statuses.todo",
      group: "unstarted",
    },
    {
      key: "in-progress",
      name: "projectTemplates:common.statuses.inProgress",
      group: "started",
    },
    {
      key: "waiting-client",
      name: `${P}.statuses.waitingOnClient`,
      group: "started",
    },
    {
      key: "done",
      name: "projectTemplates:common.statuses.done",
      group: "completed",
    },
    {
      key: "not-needed",
      name: `${P}.statuses.notNeeded`,
      group: "cancelled",
    },
  ],

  labels: [
    {
      key: "client-action",
      name: `${P}.labels.clientAction`,
      color: "purple",
    },
    { key: "blocker", name: `${P}.labels.blocker`, color: "red" },
    {
      key: "go-live-critical",
      name: `${P}.labels.goLiveCritical`,
      color: "orange",
    },
  ],

  customFields: [
    {
      key: "integration",
      name: `${P}.fields.integration`,
      type: "dropdown",
      options: [
        { key: "edi", label: `${P}.options.integration.edi` },
        { key: "api", label: `${P}.options.integration.api` },
        { key: "file", label: `${P}.options.integration.file` },
        { key: "portal", label: `${P}.options.integration.portal` },
        { key: "manual", label: `${P}.options.integration.manual` },
      ],
    },
    {
      key: "test-status",
      name: "projectTemplates:common.fields.testResult",
      type: "dropdown",
      options: [
        { key: "not-started", label: `${P}.options.testStatus.notStarted` },
        { key: "testing", label: `${P}.options.testStatus.testing` },
        { key: "certified", label: `${P}.options.testStatus.certified` },
        { key: "failed", label: `${P}.options.testStatus.failed` },
      ],
    },
    {
      key: "owner-side",
      name: `${P}.fields.ownerSide`,
      type: "dropdown",
      options: [
        { key: "us", label: `${P}.options.ownerSide.us` },
        { key: "client", label: `${P}.options.ownerSide.client` },
        { key: "carrier", label: `${P}.options.ownerSide.carrier` },
        { key: "integrator", label: `${P}.options.ownerSide.integrator` },
      ],
      defaultOption: "us",
    },
    {
      key: "trading-partner",
      name: `${P}.fields.tradingPartner`,
      type: "text",
    },
  ],

  modules: [
    {
      key: "kickoff",
      name: `${P}.modules.kickoff`,
      status: "in-progress",
    },
    { key: "procedures", name: `${P}.modules.procedures`, status: "planned" },
    { key: "systems", name: `${P}.modules.systems`, status: "planned" },
    { key: "labels", name: `${P}.modules.labels`, status: "planned" },
    { key: "inventory", name: `${P}.modules.inventory`, status: "planned" },
    {
      key: "go-live",
      name: `${P}.modules.goLive`,
      description: `${P}.modules.goLiveDescription`,
      status: "planned",
    },
  ],

  views: [
    {
      name: `${P}.views.launchPlan`,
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
      name: `${P}.views.waitingOnClient`,
      description: `${P}.views.waitingOnClientDescription`,
      filters: {
        root: {
          op: "or",
          children: [
            { key: "status", operator: "in", columns: ["waiting-client"] },
            {
              op: "and",
              children: [
                { key: "label", operator: "in", labels: ["client-action"] },
                {
                  key: "group",
                  operator: "in",
                  values: ["unstarted", "started"],
                },
              ],
            },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: "module",
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.testMatrix`,
      description: `${P}.views.testMatrixDescription`,
      filters: {
        root: {
          key: "customField",
          field: "integration",
          operator: "notIn",
          options: ["none"],
        },
      },
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "integration" },
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: {
        customFields: [
          "integration",
          "trading-partner",
          "test-status",
          "owner-side",
        ],
      },
    },
    {
      name: `${P}.views.goLiveChecklist`,
      description: `${P}.views.goLiveChecklistDescription`,
      filters: {
        root: { key: "label", operator: "in", labels: ["go-live-critical"] },
      },
      display: {
        layout: "list",
        groupBy: "status",
        orderBy: { field: "dueDate", direction: "asc" },
        showEmptyGroups: true,
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.integrationTest.name`,
      titlePattern: `${P}.taskTemplates.integrationTest.titlePattern`,
      description: `${P}.taskTemplates.integrationTest.description`,
      priority: "high",
      customFields: { "test-status": "not-started", "owner-side": "us" },
      subtasks: [
        `${P}.subtasks.agreeSpec`,
        `${P}.subtasks.sendTestMessages`,
        `${P}.subtasks.fixErrors`,
        `${P}.subtasks.partnerSignOff`,
      ],
    },
    {
      name: `${P}.taskTemplates.procedure.name`,
      titlePattern: `${P}.taskTemplates.procedure.titlePattern`,
      description: `${P}.taskTemplates.procedure.description`,
      priority: "medium",
      subtasks: [
        `${P}.subtasks.draftProcedure`,
        `${P}.subtasks.clientReview`,
        `${P}.subtasks.trainTeam`,
      ],
    },
    {
      name: `${P}.taskTemplates.newItem.name`,
      titlePattern: `${P}.taskTemplates.newItem.titlePattern`,
      description: `${P}.taskTemplates.newItem.description`,
      priority: "medium",
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.waitingOnClient`,
      trigger: { type: "status_changed", to: ["waiting-client"] },
      actions: [
        { type: "set_due_date", offsetDays: 3 },
        { type: "add_comment", template: `${P}.rules.waitingComment` },
      ],
    },
    {
      name: `${P}.rules.blocker`,
      trigger: { type: "label_added", labels: ["blocker"] },
      actions: [
        { type: "set_priority", priority: "urgent" },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.blockerMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.late`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          { field: "status", op: "is_not", columns: ["done", "not-needed"] },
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
    {
      name: `${P}.rules.hypercare`,
      trigger: { type: "moved_to_module", modules: ["go-live"] },
      actions: [
        { type: "create_subtask", title: `${P}.subtasks.hypercareContacts` },
      ],
    },
  ],

  intakeForm: {
    title: `${P}.form.title`,
    intro: `${P}.form.intro`,
    descriptionField: "required",
    emailField: "required",
    nameField: "optional",
    confirmationMessage: `${P}.form.confirmation`,
  },

  updateReminder: { enabled: true, weekday: 5 },

  pages: [
    {
      key: "runbook",
      title: `${P}.pages.runbook.title`,
      logo: { kind: "icon", value: "Rocket" },
      sections: [
        {
          heading: `${P}.pages.runbook.boundary`,
          starter: `${P}.pages.runbook.boundaryStarter`,
        },
        {
          heading: `${P}.pages.runbook.goNoGo`,
          starter: `${P}.pages.runbook.goNoGoStarter`,
        },
        { heading: `${P}.pages.runbook.goLiveDay`, starter: "1." },
        {
          heading: `${P}.pages.runbook.hypercare`,
          starter: `${P}.pages.runbook.hypercareStarter`,
        },
      ],
    },
    {
      key: "data-contract",
      title: `${P}.pages.dataContract.title`,
      logo: { kind: "icon", value: "Share2" },
      sections: [
        {
          heading: `${P}.pages.dataContract.flows`,
          starter: `${P}.pages.dataContract.flowsStarter`,
        },
        { heading: `${P}.pages.dataContract.partners`, starter: "-" },
        {
          heading: `${P}.pages.dataContract.testing`,
          starter: `${P}.pages.dataContract.testingStarter`,
        },
      ],
    },
    {
      key: "escalation",
      title: `${P}.pages.escalation.title`,
      logo: { kind: "icon", value: "Phone" },
      sections: [
        {
          heading: "projectTemplates:common.pages.whoToCall",
          starter: `${P}.pages.escalation.whoStarter`,
        },
        {
          heading: "projectTemplates:common.pages.whenToEscalate",
          starter: `${P}.pages.escalation.whenStarter`,
        },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pages.clientProcedure.title`,
      logo: { kind: "icon", value: "ScrollText" },
      sections: [
        { heading: "projectTemplates:common.pages.purpose", starter: "" },
        { heading: "projectTemplates:common.pages.steps", starter: "1." },
        {
          heading: `${P}.pages.clientProcedure.exceptions`,
          starter: `${P}.pages.clientProcedure.exceptionsStarter`,
        },
        {
          heading: `${P}.pages.clientProcedure.signedOff`,
          starter: `${P}.pages.clientProcedure.signedOffStarter`,
        },
      ],
    },
  ],

  // Real, repeating work: the daily check runs for the first two weeks
  // after go-live (about ten working days).
  recurringTasks: [
    {
      key: "hypercare-check",
      title: `${P}.recurring.hypercareCheck`,
      description: `${P}.recurring.hypercareCheckDescription`,
      column: "todo",
      priority: "high",
      labels: ["go-live-critical"],
      assignee: "creator",
      dueInDays: 1,
      recurrence: {
        frequency: "daily",
        trigger: "schedule",
        skipNonWorkingDays: true,
        endInDays: 14,
      },
    },
  ],

  // Days count from the go-live date (negative = before it).
  sample: {
    tasks: [
      {
        key: "kickoff",
        title: `${P}.samples.kickoff`,
        column: "done",
        priority: "medium",
        assignee: "creator",
        module: "kickoff",
        startInDays: -70,
        dueInDays: -68,
        customFields: { "owner-side": "us" },
      },
      {
        key: "questionnaire",
        title: `${P}.samples.questionnaire`,
        description: `${P}.samples.questionnaireDescription`,
        column: "done",
        priority: "high",
        labels: ["client-action"],
        module: "kickoff",
        startInDays: -67,
        dueInDays: -60,
        customFields: { "owner-side": "client" },
      },
      {
        key: "rate-card",
        title: `${P}.samples.rateCard`,
        column: "in-progress",
        priority: "high",
        module: "procedures",
        startInDays: -60,
        dueInDays: -45,
        customFields: { "owner-side": "us" },
      },
      {
        key: "sops",
        title: `${P}.samples.sops`,
        column: "in-progress",
        priority: "medium",
        assignee: "creator",
        module: "procedures",
        startInDays: -55,
        dueInDays: -35,
        customFields: { "owner-side": "us" },
        subtasks: [`${P}.samples.sopReceiving`, `${P}.samples.sopReturns`],
      },
      {
        key: "sop-sign-off",
        title: `${P}.samples.sopSignOff`,
        column: "waiting-client",
        priority: "high",
        labels: ["client-action", "go-live-critical"],
        module: "procedures",
        startInDays: -35,
        dueInDays: -28,
        customFields: { "owner-side": "client" },
        relations: [{ type: "blocks", to: "go-no-go" }],
      },
      {
        key: "data-contract",
        title: `${P}.samples.dataContract`,
        column: "done",
        priority: "high",
        module: "systems",
        startInDays: -62,
        dueInDays: -50,
        customFields: { "owner-side": "us" },
      },
      {
        key: "edi-orders",
        title: `${P}.samples.ediOrders`,
        column: "in-progress",
        priority: "high",
        labels: ["go-live-critical"],
        module: "systems",
        startInDays: -45,
        dueInDays: -21,
        customFields: {
          integration: "edi",
          "test-status": "testing",
          "owner-side": "integrator",
          "trading-partner": `${P}.samples.partnerStore`,
        },
        relations: [{ type: "blocks", to: "go-no-go" }],
      },
      {
        key: "edi-confirmations",
        title: `${P}.samples.ediConfirmations`,
        column: "todo",
        priority: "high",
        labels: ["go-live-critical"],
        module: "systems",
        startInDays: -40,
        dueInDays: -21,
        customFields: {
          integration: "edi",
          "test-status": "not-started",
          "owner-side": "integrator",
          "trading-partner": `${P}.samples.partnerStore`,
        },
        relations: [{ type: "blocks", to: "go-no-go" }],
      },
      {
        key: "inventory-feed",
        title: `${P}.samples.inventoryFeed`,
        column: "todo",
        priority: "medium",
        module: "systems",
        startInDays: -35,
        dueInDays: -21,
        customFields: {
          integration: "api",
          "test-status": "not-started",
          "owner-side": "client",
          "trading-partner": `${P}.samples.partnerShop`,
        },
      },
      {
        key: "carrier-accounts",
        title: `${P}.samples.carrierAccounts`,
        column: "todo",
        priority: "medium",
        module: "systems",
        startInDays: -30,
        dueInDays: -20,
        customFields: {
          integration: "api",
          "test-status": "not-started",
          "owner-side": "carrier",
        },
      },
      {
        key: "labels",
        title: `${P}.samples.labels`,
        description: `${P}.samples.labelsDescription`,
        column: "todo",
        priority: "high",
        labels: ["go-live-critical"],
        module: "labels",
        startInDays: -35,
        dueInDays: -14,
        customFields: { "owner-side": "us" },
        relations: [{ type: "blocks", to: "go-no-go" }],
      },
      {
        key: "item-master",
        title: `${P}.samples.itemMaster`,
        column: "waiting-client",
        priority: "high",
        labels: ["client-action", "blocker"],
        module: "inventory",
        startInDays: -30,
        dueInDays: -21,
        customFields: { integration: "file", "owner-side": "client" },
      },
      {
        key: "first-receipts",
        title: `${P}.samples.firstReceipts`,
        column: "todo",
        priority: "medium",
        module: "inventory",
        startInDays: -14,
        dueInDays: -10,
        customFields: { "owner-side": "us" },
      },
      {
        key: "test-orders",
        title: `${P}.samples.testOrders`,
        column: "todo",
        priority: "high",
        labels: ["go-live-critical"],
        module: "inventory",
        startInDays: -10,
        dueInDays: -5,
        customFields: { "owner-side": "us" },
        relations: [{ type: "blocks", to: "go-no-go" }],
      },
      {
        key: "training",
        title: `${P}.samples.training`,
        column: "todo",
        priority: "medium",
        module: "inventory",
        startInDays: -10,
        dueInDays: -3,
        customFields: { "owner-side": "us" },
      },
      {
        key: "go-no-go",
        title: `${P}.samples.goNoGo`,
        description: `${P}.samples.goNoGoDescription`,
        column: "todo",
        priority: "urgent",
        labels: ["go-live-critical"],
        assignee: "creator",
        module: "go-live",
        dueInDays: -2,
        isMilestone: true,
      },
      {
        key: "go-live",
        title: `${P}.samples.goLive`,
        column: "todo",
        priority: "urgent",
        labels: ["go-live-critical"],
        module: "go-live",
        dueInDays: 0,
        isMilestone: true,
        relations: [{ type: "finish_before", to: "review" }],
      },
      {
        key: "review",
        title: `${P}.samples.review`,
        column: "todo",
        priority: "medium",
        module: "go-live",
        startInDays: 28,
        dueInDays: 30,
      },
    ],
  },
};

export default template;
