import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": engineering
// changes (request, order, notice). Sources order the steps differently, so
// the statuses use plain words. Effectivity (when and from which serial or
// lot the change cuts in) is a field; the task's due date is the cut-in date.
// The step that sorts new requests is called "Classifying" so it never clashes
// with the intake triage column.

const P = "projectTemplates:content.engineering-change";
const C = "projectTemplates:common";

const template: ProjectTemplate = {
  id: "engineering-change",
  version: 1,
  categories: ["manufacturing", "product-management"],
  icon: "GitCompare",
  name: "projectTemplates:catalog.engineering-change.name",
  pitch: "projectTemplates:catalog.engineering-change.pitch",
  description: "projectTemplates:catalog.engineering-change.description",
  suggestedKey: "ECO",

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
      inspections: false,
    },
    lead: "creator",
  },

  columns: [
    { key: "deferred", name: `${P}.statuses.deferred`, group: "backlog" },
    { key: "requested", name: `${C}.statuses.requested`, group: "unstarted" },
    {
      key: "classifying",
      name: `${P}.statuses.classifying`,
      group: "started",
    },
    {
      key: "impact-review",
      name: `${P}.statuses.impactReview`,
      group: "started",
    },
    {
      key: "change-board",
      name: `${P}.statuses.changeBoard`,
      group: "started",
    },
    {
      key: "implementing",
      name: `${P}.statuses.implementing`,
      group: "started",
    },
    { key: "released", name: `${P}.statuses.released`, group: "started" },
    { key: "effective", name: `${P}.statuses.effective`, group: "completed" },
    { key: "rejected", name: `${P}.statuses.rejected`, group: "cancelled" },
  ],

  labels: [
    { key: "emergency", name: `${C}.options.emergency`, color: "red" },
    {
      key: "deviation",
      name: `${P}.labels.temporaryDeviation`,
      color: "yellow",
    },
    {
      key: "customer-approval",
      name: `${C}.labels.customerApproval`,
      color: "teal",
    },
    { key: "safety", name: `${C}.labels.safety`, color: "red" },
  ],

  customFields: [
    {
      key: "reason",
      name: `${P}.fields.reason`,
      type: "dropdown",
      options: [
        { key: "cost", label: `${C}.fields.cost` },
        { key: "quality", label: `${P}.options.reason.quality` },
        { key: "customer", label: `${P}.options.reason.customer` },
        { key: "regulatory", label: `${P}.options.reason.regulatory` },
        { key: "obsolescence", label: `${P}.options.reason.obsolescence` },
        { key: "safety", label: `${C}.labels.safety` },
        { key: "improvement", label: `${P}.options.reason.improvement` },
      ],
    },
    {
      key: "change-class",
      name: `${P}.fields.changeClass`,
      type: "dropdown",
      options: [
        { key: "minor", label: `${C}.options.minor` },
        { key: "major", label: `${C}.options.major` },
        {
          key: "customer-notifiable",
          label: `${P}.options.changeClass.customerNotifiable`,
        },
      ],
      defaultOption: "minor",
    },
    {
      key: "effectivity",
      name: `${P}.fields.effectivity`,
      type: "dropdown",
      options: [
        { key: "date", label: `${P}.options.effectivity.onDate` },
        { key: "serial", label: `${P}.options.effectivity.fromSerial` },
        { key: "lot", label: `${P}.options.effectivity.fromLot` },
        { key: "use-up", label: `${P}.options.effectivity.useUpOldStock` },
        { key: "immediately", label: `${P}.options.effectivity.immediately` },
      ],
    },
    {
      key: "old-stock",
      name: `${P}.fields.oldStock`,
      type: "dropdown",
      options: [
        { key: "use-up", label: `${P}.options.oldStock.useUp` },
        { key: "rework", label: `${P}.options.oldStock.rework` },
        { key: "scrap", label: `${P}.options.oldStock.scrap` },
        { key: "return", label: `${P}.options.oldStock.returnToSupplier` },
      ],
    },
    {
      key: "affected-items",
      name: `${P}.fields.affectedItems`,
      type: "text",
    },
  ],

  views: [
    {
      name: `${P}.views.board`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "group", operator: "notIn", values: ["cancelled"] },
            { key: "status", operator: "notIn", columns: ["deferred"] },
          ],
        },
      },
      display: { layout: "board", groupBy: "status" },
    },
    {
      name: `${P}.views.waitingForBoard`,
      description: `${P}.views.waitingForBoardDescription`,
      filters: {
        root: { key: "status", operator: "in", columns: ["change-board"] },
      },
      display: {
        layout: "list",
        groupBy: { customField: "change-class" },
        orderBy: { field: "createdAt", direction: "asc" },
      },
    },
    {
      name: `${P}.views.cutInCalendar`,
      description: `${P}.views.cutInCalendarDescription`,
      filters: {
        root: {
          key: "status",
          operator: "in",
          columns: ["implementing", "released"],
        },
      },
      display: { layout: "calendar", groupBy: null },
    },
    {
      name: `${P}.views.changeLog`,
      description: `${P}.views.changeLogDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: null,
        orderBy: { field: "number", direction: "desc" },
      },
      displayProperties: {
        customFields: [
          "reason",
          "change-class",
          "effectivity",
          "old-stock",
          "affected-items",
        ],
      },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.request.name`,
      titlePattern: `${P}.taskTemplates.request.titlePattern`,
      description: `${P}.taskTemplates.request.description`,
      column: "requested",
    },
    {
      name: `${P}.taskTemplates.deviation.name`,
      titlePattern: `${P}.taskTemplates.deviation.titlePattern`,
      description: `${P}.taskTemplates.deviation.description`,
      column: "classifying",
      priority: "high",
      labels: ["deviation"],
      customFields: { effectivity: "lot" },
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.classify`,
      trigger: { type: "task_created", fromIntake: true },
      actions: [{ type: "create_subtask", title: `${P}.rules.classifyTask` }],
    },
    {
      name: `${P}.rules.boardDecision`,
      trigger: { type: "status_changed", to: ["change-board"] },
      conditions: {
        op: "or",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "change-class",
            op: "equals",
            value: "major",
          },
          {
            field: "custom_field",
            fieldKey: "change-class",
            op: "equals",
            value: "customer-notifiable",
          },
        ],
      },
      actions: [
        { type: "create_subtask", title: `${P}.rules.recordDecision` },
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.boardMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.implementation`,
      trigger: { type: "status_changed", to: ["implementing"] },
      actions: [
        { type: "create_subtask", title: `${P}.rules.updateDrawing` },
        { type: "create_subtask", title: `${P}.rules.updateBom` },
        { type: "create_subtask", title: `${P}.rules.updateRouting` },
        { type: "create_subtask", title: `${P}.rules.updateInstruction` },
        { type: "create_subtask", title: `${P}.rules.updateControlPlan` },
        { type: "create_subtask", title: `${P}.rules.tellSuppliers` },
        { type: "create_subtask", title: `${P}.rules.markOldStock` },
        { type: "create_subtask", title: `${P}.rules.trainOperators` },
      ],
    },
    {
      name: `${P}.rules.customerApproval`,
      trigger: { type: "label_added", labels: ["customer-approval"] },
      actions: [{ type: "create_subtask", title: `${P}.rules.attachApproval` }],
    },
    {
      name: `${P}.rules.released`,
      trigger: { type: "status_changed", to: ["released"] },
      actions: [
        { type: "add_comment", template: `${P}.rules.noticeComment` },
        {
          type: "notify",
          roles: ["assignees", "lead"],
          message: `${P}.rules.noticeMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.emergency`,
      trigger: { type: "label_added", labels: ["emergency"] },
      actions: [{ type: "set_priority", priority: "urgent" }],
    },
  ],

  intakeForm: {
    title: `${P}.form.title`,
    intro: `${P}.form.intro`,
    descriptionField: "required",
    emailField: "required",
    nameField: "required",
    customFields: ["reason", "affected-items"],
    confirmationMessage: `${P}.form.confirmation`,
  },

  pages: [
    {
      key: "classification",
      title: `${P}.pages.classification.title`,
      logo: { kind: "icon", value: "GitCompare" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        {
          heading: `${P}.pages.classification.minor`,
          starter: `${P}.pages.classification.minorStarter`,
        },
        {
          heading: `${P}.pages.classification.major`,
          starter: `${P}.pages.classification.majorStarter`,
        },
        {
          heading: `${P}.pages.classification.customer`,
          starter: `${P}.pages.classification.customerStarter`,
        },
        {
          heading: `${P}.pages.classification.effectivity`,
          starter: `${P}.pages.classification.effectivityStarter`,
        },
      ],
    },
    {
      key: "charter",
      title: `${P}.pages.charter.title`,
      logo: { kind: "icon", value: "Users" },
      sections: [
        { heading: `${C}.pages.purpose`, starter: "" },
        {
          heading: `${P}.pages.charter.members`,
          starter: `${P}.pages.charter.membersStarter`,
        },
        {
          heading: `${P}.pages.charter.matrix`,
          starter: `${P}.pages.charter.matrixStarter`,
        },
        {
          heading: `${P}.pages.charter.meeting`,
          starter: `${P}.pages.charter.meetingStarter`,
        },
      ],
    },
    {
      key: "distribution",
      title: `${P}.pages.distribution.title`,
      logo: { kind: "icon", value: "Share2" },
      sections: [
        {
          heading: `${P}.pages.distribution.who`,
          starter: `${P}.pages.distribution.whoStarter`,
        },
      ],
    },
  ],

  whiteboards: [
    { title: `${P}.boards.process`, icon: "🔀", board: "flowchart" },
  ],

  recurringTasks: [
    {
      key: "board-meeting",
      title: `${P}.recurring.boardMeeting`,
      description: `${P}.recurring.boardMeetingDescription`,
      priority: "medium",
      assignee: "creator",
      dueInDays: 3,
      recurrence: {
        frequency: "weekly",
        weekdays: [4],
        skipNonWorkingDays: true,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "bracket",
        title: `${P}.samples.bracket`,
        description: `${P}.samples.bracketDescription`,
        column: "change-board",
        priority: "high",
        assignee: "creator",
        dueInDays: 21,
        customFields: {
          reason: "quality",
          "change-class": "major",
          effectivity: "serial",
          "old-stock": "rework",
          "affected-items": `${P}.samples.bracketItems`,
        },
      },
      {
        key: "fastener",
        title: `${P}.samples.fastener`,
        column: "implementing",
        priority: "medium",
        dueInDays: 30,
        customFields: {
          reason: "obsolescence",
          "change-class": "minor",
          effectivity: "use-up",
          "old-stock": "use-up",
          "affected-items": `${P}.samples.fastenerItems`,
        },
      },
      {
        key: "label",
        title: `${P}.samples.label`,
        column: "classifying",
        priority: "medium",
        labels: ["customer-approval"],
        dueInDays: 14,
        customFields: {
          reason: "customer",
          "change-class": "customer-notifiable",
          effectivity: "date",
        },
      },
      {
        key: "guard",
        title: `${P}.samples.guard`,
        column: "released",
        priority: "urgent",
        labels: ["emergency", "safety"],
        startInDays: -3,
        dueInDays: 0,
        customFields: {
          reason: "safety",
          "change-class": "major",
          effectivity: "immediately",
          "old-stock": "rework",
        },
      },
      {
        key: "packaging",
        title: `${P}.samples.packaging`,
        column: "deferred",
        priority: "low",
        customFields: { reason: "cost", "change-class": "minor" },
      },
    ],
  },
};

export default template;
