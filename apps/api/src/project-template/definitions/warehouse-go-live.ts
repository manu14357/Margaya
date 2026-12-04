import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": warehouse system
// go-live (WMS/TMS implementation, cutover and hypercare). Test cases,
// defects, cutover steps, risks and decisions share one project, told apart
// by labels. The system itself is configured elsewhere.

const P = "projectTemplates:content.warehouse-go-live";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "warehouse-go-live",
  version: 1,
  categories: ["warehouse-logistics", "it"],
  icon: "Warehouse",
  name: "projectTemplates:catalog.warehouse-go-live.name",
  pitch: "projectTemplates:catalog.warehouse-go-live.pitch",
  description: "projectTemplates:catalog.warehouse-go-live.description",
  suggestedKey: "LIVE",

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
      inspections: false,
    },
    lead: "creator",
  },

  anchorDate: {
    label: `${P}.anchor.label`,
    hint: `${P}.anchor.hint`,
    defaultInDays: 112,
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
      key: "blocked",
      name: "projectTemplates:common.statuses.blocked",
      group: "started",
    },
    { key: "retest", name: `${P}.statuses.retest`, group: "started" },
    {
      key: "done",
      name: "projectTemplates:common.statuses.done",
      group: "completed",
    },
    {
      key: "wont-do",
      name: "projectTemplates:common.statuses.wontDo",
      group: "cancelled",
    },
  ],

  labels: [
    { key: "test-case", name: `${P}.labels.testCase`, color: "teal" },
    { key: "defect", name: `${P}.labels.defect`, color: "red" },
    { key: "cutover-step", name: `${P}.labels.cutoverStep`, color: "orange" },
    {
      key: "risk",
      name: "projectTemplates:common.labels.risk",
      color: "yellow",
    },
    {
      key: "decision",
      name: "projectTemplates:common.labels.decision",
      color: "purple",
    },
  ],

  customFields: [
    {
      key: "process-area",
      name: `${P}.fields.processArea`,
      type: "dropdown",
      options: [
        { key: "receiving", label: `${P}.options.processArea.receiving` },
        { key: "putaway", label: `${P}.options.processArea.putaway` },
        {
          key: "replenishment",
          label: `${P}.options.processArea.replenishment`,
        },
        { key: "picking", label: `${P}.options.processArea.picking` },
        { key: "packing", label: `${P}.options.processArea.packing` },
        { key: "shipping", label: `${P}.options.processArea.shipping` },
        { key: "returns", label: `${P}.options.processArea.returns` },
        { key: "counting", label: `${P}.options.processArea.counting` },
        {
          key: "integrations",
          label: `${P}.options.processArea.integrations`,
        },
        { key: "printers", label: `${P}.options.processArea.printers` },
      ],
    },
    {
      key: "test-result",
      name: "projectTemplates:common.fields.testResult",
      type: "dropdown",
      options: [
        { key: "not-run", label: `${P}.options.testResult.notRun` },
        { key: "pass", label: `${P}.options.testResult.pass` },
        { key: "fail", label: `${P}.options.testResult.fail` },
        { key: "blocked", label: `${P}.options.testResult.blocked` },
      ],
    },
    {
      key: "severity",
      name: "projectTemplates:common.fields.severity",
      type: "dropdown",
      options: [
        { key: "s1", label: `${P}.options.severity.s1` },
        { key: "s2", label: `${P}.options.severity.s2` },
        { key: "s3", label: `${P}.options.severity.s3` },
        { key: "s4", label: `${P}.options.severity.s4` },
      ],
    },
    { key: "step", name: `${P}.fields.stepNumber`, type: "number" },
    {
      key: "rollback-point",
      name: `${P}.fields.rollbackPoint`,
      type: "boolean",
      defaultValue: "false",
    },
  ],

  modules: [
    { key: "design", name: `${P}.modules.design`, status: "in-progress" },
    { key: "build", name: `${P}.modules.build`, status: "planned" },
    { key: "testing", name: `${P}.modules.testing`, status: "planned" },
    { key: "conversion", name: `${P}.modules.conversion`, status: "planned" },
    { key: "training", name: `${P}.modules.training`, status: "planned" },
    {
      key: "cutover",
      name: `${P}.modules.cutover`,
      description: `${P}.modules.cutoverDescription`,
      status: "planned",
    },
    {
      key: "hypercare",
      name: `${P}.modules.hypercare`,
      description: `${P}.modules.hypercareDescription`,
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
      name: `${P}.views.testExecution`,
      description: `${P}.views.testExecutionDescription`,
      filters: {
        root: { key: "label", operator: "in", labels: ["test-case"] },
      },
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "process-area" },
        orderBy: { field: "number", direction: "asc" },
      },
      displayProperties: {
        customFields: ["process-area", "test-result"],
      },
    },
    {
      name: `${P}.views.defects`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["defect"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "board",
        groupBy: { customField: "severity" },
        orderBy: { field: "createdAt", direction: "asc" },
        showEmptyGroups: true,
      },
      displayProperties: { customFields: ["process-area"] },
    },
    {
      name: `${P}.views.cutoverRunbook`,
      description: `${P}.views.cutoverRunbookDescription`,
      filters: {
        root: { key: "label", operator: "in", labels: ["cutover-step"] },
      },
      display: {
        layout: "spreadsheet",
        groupBy: null,
        orderBy: { field: { customField: "step" }, direction: "asc" },
      },
      displayProperties: {
        startDate: true,
        dueDate: true,
        customFields: ["step", "rollback-point"],
      },
    },
    {
      name: `${P}.views.hypercare`,
      filters: {
        root: { key: "module", operator: "in", modules: ["hypercare"] },
      },
      display: { layout: "board", groupBy: "status" },
      displayProperties: { customFields: ["process-area", "severity"] },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.testCase.name`,
      titlePattern: `${P}.taskTemplates.testCase.titlePattern`,
      description: `${P}.taskTemplates.testCase.description`,
      labels: ["test-case"],
      priority: "medium",
      customFields: { "test-result": "not-run" },
    },
    {
      name: `${P}.taskTemplates.defect.name`,
      titlePattern: `${P}.taskTemplates.defect.titlePattern`,
      description: `${P}.taskTemplates.defect.description`,
      labels: ["defect"],
      priority: "high",
    },
    {
      name: `${P}.taskTemplates.cutoverStep.name`,
      titlePattern: `${P}.taskTemplates.cutoverStep.titlePattern`,
      description: `${P}.taskTemplates.cutoverStep.description`,
      labels: ["cutover-step"],
      priority: "high",
      customFields: { "rollback-point": "false" },
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.s1`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "severity",
            op: "equals",
            value: "s1",
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "set_due_date", offsetDays: 1 },
        { type: "notify", roles: ["lead"], message: `${P}.rules.s1Message` },
      ],
    },
    {
      name: `${P}.rules.s2`,
      trigger: { type: "task_created" },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "severity",
            op: "equals",
            value: "s2",
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "high" },
        { type: "set_due_date", offsetDays: 3 },
      ],
    },
    {
      name: `${P}.rules.failedTest`,
      trigger: { type: "status_changed", to: ["done"] },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "test-result",
            op: "equals",
            value: "fail",
          },
        ],
      },
      actions: [
        { type: "set_status", column: "retest" },
        { type: "add_comment", template: `${P}.rules.failedTestComment` },
      ],
    },
    {
      name: `${P}.rules.defect`,
      trigger: { type: "label_added", labels: ["defect"] },
      actions: [
        { type: "create_subtask", title: `${P}.subtasks.stepsToReproduce` },
      ],
    },
    {
      name: `${P}.rules.late`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          { field: "status", op: "is_not", columns: ["done", "wont-do"] },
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

  pages: [
    {
      key: "go-no-go",
      title: `${P}.pages.goNoGo.title`,
      logo: { kind: "icon", value: "Flag" },
      sections: [
        {
          heading: `${P}.pages.goNoGo.boundary`,
          starter: `${P}.pages.goNoGo.boundaryStarter`,
        },
        { heading: `${P}.pages.goNoGo.criteria`, starter: "- [ ]" },
        {
          heading: `${P}.pages.goNoGo.whoDecides`,
          starter: `${P}.pages.goNoGo.whoDecidesStarter`,
        },
      ],
    },
    {
      key: "rollback",
      title: `${P}.pages.rollback.title`,
      logo: { kind: "icon", value: "Shield" },
      sections: [
        {
          heading: `${P}.pages.rollback.triggers`,
          starter: `${P}.pages.rollback.triggersStarter`,
        },
        {
          heading: `${P}.pages.rollback.owner`,
          starter: `${P}.pages.rollback.ownerStarter`,
        },
        { heading: `${P}.pages.rollback.steps`, starter: "1." },
      ],
    },
    {
      key: "cutover",
      title: `${P}.pages.cutover.title`,
      logo: { kind: "icon", value: "List" },
      sections: [
        {
          heading: `${P}.pages.cutover.freeze`,
          starter: `${P}.pages.cutover.freezeStarter`,
        },
        {
          heading: `${P}.pages.cutover.itSteps`,
          starter: `${P}.pages.cutover.itStepsStarter`,
        },
        {
          heading: `${P}.pages.cutover.opsSteps`,
          starter: `${P}.pages.cutover.opsStepsStarter`,
        },
        {
          heading: `${P}.pages.cutover.communication`,
          starter: `${P}.pages.cutover.communicationStarter`,
        },
      ],
    },
    {
      key: "training",
      title: `${P}.pages.training.title`,
      logo: { kind: "icon", value: "Users" },
      sections: [
        {
          heading: `${P}.pages.training.byRole`,
          starter: `${P}.pages.training.byRoleStarter`,
        },
        {
          heading: `${P}.pages.training.superUsers`,
          starter: `${P}.pages.training.superUsersStarter`,
        },
      ],
    },
  ],

  recurringTasks: [
    {
      // Completion-triggered: if the go-live date is close, at most one
      // meeting starts out late instead of a backlog of copies.
      key: "steering",
      title: `${P}.recurring.steering`,
      description: `${P}.recurring.steeringDescription`,
      column: "todo",
      priority: "medium",
      assignee: "creator",
      dueInDays: -105,
      recurrence: { frequency: "weekly", endInDays: 28 },
    },
    {
      key: "stand-up",
      title: `${P}.recurring.standUp`,
      description: `${P}.recurring.standUpDescription`,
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
        key: "workshops",
        title: `${P}.samples.workshops`,
        column: "done",
        priority: "high",
        assignee: "creator",
        module: "design",
        startInDays: -110,
        dueInDays: -95,
      },
      {
        key: "process-maps",
        title: `${P}.samples.processMaps`,
        column: "in-progress",
        priority: "high",
        module: "design",
        startInDays: -100,
        dueInDays: -85,
      },
      {
        key: "erp-interface",
        title: `${P}.samples.erpInterface`,
        column: "in-progress",
        priority: "high",
        module: "build",
        startInDays: -85,
        dueInDays: -50,
        customFields: { "process-area": "integrations" },
      },
      {
        key: "printers",
        title: `${P}.samples.printers`,
        column: "todo",
        priority: "medium",
        module: "build",
        startInDays: -60,
        dueInDays: -40,
        customFields: { "process-area": "printers" },
      },
      {
        key: "test-receiving",
        title: `${P}.samples.testReceiving`,
        column: "done",
        priority: "medium",
        labels: ["test-case"],
        module: "testing",
        startInDays: -48,
        dueInDays: -45,
        customFields: { "process-area": "receiving", "test-result": "pass" },
      },
      {
        key: "test-picking",
        title: `${P}.samples.testPicking`,
        column: "retest",
        priority: "high",
        labels: ["test-case"],
        module: "testing",
        startInDays: -45,
        dueInDays: -40,
        customFields: { "process-area": "picking", "test-result": "fail" },
      },
      {
        key: "test-shipping",
        title: `${P}.samples.testShipping`,
        column: "todo",
        priority: "medium",
        labels: ["test-case"],
        module: "testing",
        startInDays: -40,
        dueInDays: -35,
        customFields: { "process-area": "shipping", "test-result": "not-run" },
      },
      {
        key: "defect",
        title: `${P}.samples.defect`,
        description: `${P}.samples.defectDescription`,
        column: "in-progress",
        priority: "high",
        labels: ["defect"],
        assignee: "creator",
        module: "testing",
        startInDays: -42,
        dueInDays: -38,
        customFields: { "process-area": "picking", severity: "s2" },
        relations: [{ type: "blocks", to: "go-no-go" }],
      },
      {
        key: "mock-conversion",
        title: `${P}.samples.mockConversion`,
        description: `${P}.samples.mockConversionDescription`,
        column: "todo",
        priority: "high",
        module: "conversion",
        startInDays: -35,
        dueInDays: -28,
        customFields: { "process-area": "counting" },
      },
      {
        key: "super-users",
        title: `${P}.samples.superUsers`,
        column: "todo",
        priority: "medium",
        module: "training",
        startInDays: -30,
        dueInDays: -21,
      },
      {
        key: "floor-training",
        title: `${P}.samples.floorTraining`,
        column: "todo",
        priority: "medium",
        module: "training",
        startInDays: -14,
        dueInDays: -3,
      },
      {
        key: "risk",
        title: `${P}.samples.risk`,
        column: "todo",
        priority: "medium",
        labels: ["risk"],
        module: "build",
        dueInDays: -30,
        customFields: { "process-area": "picking" },
      },
      {
        key: "decision",
        title: `${P}.samples.decision`,
        description: `${P}.samples.decisionDescription`,
        column: "done",
        priority: "medium",
        labels: ["decision"],
        module: "design",
        dueInDays: -90,
      },
      {
        key: "freeze",
        title: `${P}.samples.freeze`,
        column: "todo",
        priority: "high",
        labels: ["cutover-step"],
        module: "cutover",
        startInDays: -7,
        dueInDays: -7,
        customFields: { step: "1", "rollback-point": "false" },
      },
      {
        key: "go-no-go",
        title: `${P}.samples.goNoGo`,
        description: `${P}.samples.goNoGoDescription`,
        column: "todo",
        priority: "urgent",
        labels: ["decision"],
        assignee: "creator",
        module: "cutover",
        dueInDays: -2,
        isMilestone: true,
        relations: [{ type: "finish_before", to: "final-count" }],
      },
      {
        key: "final-count",
        title: `${P}.samples.finalCount`,
        column: "todo",
        priority: "high",
        labels: ["cutover-step"],
        module: "cutover",
        startInDays: -1,
        dueInDays: -1,
        customFields: {
          step: "2",
          "rollback-point": "true",
          "process-area": "counting",
        },
      },
      {
        key: "reconcile",
        title: `${P}.samples.reconcile`,
        column: "todo",
        priority: "high",
        labels: ["cutover-step"],
        module: "cutover",
        startInDays: -1,
        dueInDays: 0,
        customFields: { step: "3", "rollback-point": "true" },
      },
      {
        key: "go-live",
        title: `${P}.samples.goLive`,
        column: "todo",
        priority: "urgent",
        module: "cutover",
        dueInDays: 0,
        isMilestone: true,
      },
    ],
  },
};

export default template;
