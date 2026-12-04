import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": product launch
// (stage-gate, advanced quality planning, production part approval, first
// article). The phases overlap, so modules carry the phase and each
// deliverable carries its own status. The creator picks the launch date;
// the example plan's gates and deliverables count back from it.

const P = "projectTemplates:content.product-launch";
const C = "projectTemplates:common";
const OPEN = ["unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "product-launch",
  version: 1,
  categories: ["manufacturing", "product-management"],
  icon: "Rocket",
  name: "projectTemplates:catalog.product-launch.name",
  pitch: "projectTemplates:catalog.product-launch.pitch",
  description: "projectTemplates:catalog.product-launch.description",
  suggestedKey: "NPI",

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
      inspections: false,
    },
    lead: "creator",
  },

  anchorDate: {
    label: `${P}.anchor.label`,
    hint: `${P}.anchor.hint`,
    defaultInDays: 270,
  },

  modules: [
    {
      key: "preparation",
      name: `${P}.modules.preparation`,
      status: "in-progress",
    },
    { key: "plan", name: `${P}.modules.plan`, status: "planned" },
    { key: "design", name: `${P}.modules.design`, status: "planned" },
    { key: "process", name: `${P}.modules.process`, status: "planned" },
    { key: "validation", name: `${P}.modules.validation`, status: "planned" },
    { key: "launch", name: `${P}.modules.launch`, status: "planned" },
  ],

  columns: [
    {
      key: "not-started",
      name: `${C}.statuses.notStarted`,
      group: "unstarted",
    },
    { key: "in-progress", name: `${C}.statuses.inProgress`, group: "started" },
    {
      key: "customer-review",
      name: `${P}.statuses.customerReview`,
      group: "started",
    },
    { key: "approved", name: `${C}.statuses.approved`, group: "completed" },
    {
      key: "not-applicable",
      name: `${P}.statuses.notApplicable`,
      group: "cancelled",
    },
  ],

  labels: [
    { key: "gate", name: `${P}.labels.gate`, color: "purple" },
    {
      key: "customer-approval",
      name: `${C}.labels.customerApproval`,
      color: "teal",
    },
    {
      key: "safety-characteristic",
      name: `${P}.labels.safetyCharacteristic`,
      color: "red",
    },
  ],

  customFields: [
    {
      key: "deliverable",
      name: `${P}.fields.deliverable`,
      type: "dropdown",
      options: [
        { key: "dfmea", label: `${P}.options.deliverable.dfmea` },
        {
          key: "design-verification",
          label: `${P}.options.deliverable.designVerification`,
        },
        {
          key: "special-characteristics",
          label: `${P}.options.deliverable.specialCharacteristics`,
        },
        { key: "process-flow", label: `${P}.options.deliverable.processFlow` },
        { key: "pfmea", label: `${P}.options.deliverable.pfmea` },
        { key: "control-plan", label: `${P}.options.deliverable.controlPlan` },
        { key: "msa", label: `${P}.options.deliverable.msa` },
        { key: "capability", label: `${P}.options.deliverable.capability` },
        { key: "packaging", label: `${P}.options.deliverable.packaging` },
        { key: "ppap", label: `${P}.options.deliverable.ppap` },
        {
          key: "first-article",
          label: `${P}.options.deliverable.firstArticle`,
        },
        { key: "run-at-rate", label: `${P}.options.deliverable.runAtRate` },
        { key: "other", label: `${C}.options.other` },
      ],
    },
    { key: "part-revision", name: `${P}.fields.partRevision`, type: "text" },
    {
      key: "gate-decision",
      name: `${P}.fields.gateDecision`,
      type: "dropdown",
      options: [
        { key: "pending", label: `${P}.options.gate.pending` },
        { key: "go", label: `${P}.options.gate.go` },
        { key: "go-with-conditions", label: `${P}.options.gate.goConditions` },
        { key: "recycle", label: `${P}.options.gate.recycle` },
        { key: "stop", label: `${P}.options.gate.stop` },
      ],
      defaultOption: "pending",
    },
    {
      key: "ppap-level",
      name: `${P}.fields.ppapLevel`,
      type: "dropdown",
      options: [
        { key: "level-1", label: `${P}.options.level.one` },
        { key: "level-2", label: `${P}.options.level.two` },
        { key: "level-3", label: `${P}.options.level.three` },
        { key: "level-4", label: `${P}.options.level.four` },
        { key: "level-5", label: `${P}.options.level.five` },
      ],
    },
    { key: "evidence", name: `${P}.fields.evidence`, type: "text" },
  ],

  views: [
    {
      name: `${P}.views.timeline`,
      description: `${P}.views.timelineDescription`,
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
      name: `${P}.views.byPhase`,
      description: `${P}.views.byPhaseDescription`,
      display: {
        layout: "spreadsheet",
        groupBy: "module",
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: {
        customFields: ["deliverable", "part-revision", "evidence"],
      },
    },
    {
      name: `${P}.views.inCustomerReview`,
      filters: {
        root: { key: "status", operator: "in", columns: ["customer-review"] },
      },
      display: {
        layout: "list",
        groupBy: null,
        orderBy: { field: "dueDate", direction: "asc" },
      },
    },
    {
      name: `${P}.views.gateCalendar`,
      description: `${P}.views.gateCalendarDescription`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["gate"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: { layout: "calendar", groupBy: null },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.ppap.name`,
      titlePattern: `${P}.taskTemplates.ppap.titlePattern`,
      description: `${P}.taskTemplates.ppap.description`,
      customFields: { deliverable: "ppap", "ppap-level": "level-3" },
      subtasks: [
        `${P}.ppap.designRecords`,
        `${P}.ppap.changeDocuments`,
        `${P}.ppap.customerApproval`,
        `${P}.ppap.dfmea`,
        `${P}.ppap.processFlow`,
        `${P}.ppap.pfmea`,
        `${P}.ppap.controlPlan`,
        `${P}.ppap.msa`,
        `${P}.ppap.dimensional`,
        `${P}.ppap.materialTests`,
        `${P}.ppap.initialStudies`,
        `${P}.ppap.labDocs`,
        `${P}.ppap.appearance`,
        `${P}.ppap.sampleParts`,
        `${P}.ppap.masterSample`,
        `${P}.ppap.checkingAids`,
        `${P}.ppap.customerRequirements`,
        `${P}.ppap.warrant`,
      ],
    },
    {
      name: `${P}.taskTemplates.firstArticle.name`,
      titlePattern: `${P}.taskTemplates.firstArticle.titlePattern`,
      description: `${P}.taskTemplates.firstArticle.description`,
      customFields: { deliverable: "first-article" },
      subtasks: [
        `${P}.firstArticle.balloon`,
        `${P}.firstArticle.partAccountability`,
        `${P}.firstArticle.productAccountability`,
        `${P}.firstArticle.characteristics`,
        `${P}.firstArticle.certificates`,
        `${P}.firstArticle.functionalTests`,
        `${P}.firstArticle.dispositions`,
      ],
    },
    {
      name: `${P}.taskTemplates.gateReview.name`,
      titlePattern: `${P}.taskTemplates.gateReview.titlePattern`,
      description: `${P}.taskTemplates.gateReview.description`,
      labels: ["gate"],
      priority: "high",
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.customerReview`,
      trigger: { type: "status_changed", to: ["customer-review"] },
      actions: [
        { type: "set_due_date", offsetDays: 10 },
        { type: "add_comment", template: `${P}.rules.customerReviewComment` },
      ],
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
            columns: ["approved", "not-applicable"],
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
    {
      name: `${P}.rules.conditions`,
      trigger: { type: "status_changed", to: ["approved"] },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "gate-decision",
            op: "equals",
            value: "go-with-conditions",
          },
        ],
      },
      actions: [
        { type: "create_subtask", title: `${P}.rules.trackConditions` },
      ],
    },
    {
      name: `${P}.rules.gateMinutes`,
      trigger: { type: "label_added", labels: ["gate"] },
      actions: [{ type: "create_subtask", title: `${P}.rules.writeMinutes` }],
    },
  ],

  updateReminder: { enabled: true, weekday: 5 },

  pages: [
    {
      key: "charter",
      title: `${P}.pages.charter.title`,
      logo: { kind: "icon", value: "Rocket" },
      sections: [
        {
          heading: `${C}.pages.aboutThisProject`,
          starter: `${C}.pages.coordinationDisclaimer`,
        },
        { heading: `${C}.pages.goal`, starter: "" },
        { heading: `${C}.pages.scope`, starter: "-" },
        {
          heading: `${P}.pages.charter.customer`,
          starter: `${P}.pages.charter.customerStarter`,
        },
        { heading: `${C}.pages.roles`, starter: "-" },
        {
          heading: `${C}.pages.timeline`,
          starter: `${P}.pages.charter.timelineStarter`,
        },
      ],
    },
    {
      key: "gate-criteria",
      title: `${P}.pages.gates.title`,
      logo: { kind: "icon", value: "Flag" },
      sections: [
        {
          heading: `${P}.pages.gates.g0`,
          starter: `${P}.pages.gates.g0Starter`,
        },
        {
          heading: `${P}.pages.gates.g1`,
          starter: `${P}.pages.gates.g1Starter`,
        },
        {
          heading: `${P}.pages.gates.g2`,
          starter: `${P}.pages.gates.g2Starter`,
        },
        {
          heading: `${P}.pages.gates.g3`,
          starter: `${P}.pages.gates.g3Starter`,
        },
        {
          heading: `${P}.pages.gates.g4`,
          starter: `${P}.pages.gates.g4Starter`,
        },
        {
          heading: `${P}.pages.gates.g5`,
          starter: `${P}.pages.gates.g5Starter`,
        },
      ],
    },
    {
      key: "lessons",
      title: `${P}.pages.lessons.title`,
      logo: { kind: "icon", value: "Lightbulb" },
      sections: [
        { heading: `${C}.pages.whatWentWell`, starter: "-" },
        { heading: `${C}.pages.whatToChangeNextTime`, starter: "-" },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pageTemplates.minutes.name`,
      logo: { kind: "icon", value: "Flag" },
      sections: [
        {
          heading: `${P}.pageTemplates.minutes.attendees`,
          starter: "-",
        },
        {
          heading: `${P}.pageTemplates.minutes.criteria`,
          starter: "- [ ]",
        },
        {
          heading: `${P}.pageTemplates.minutes.decision`,
          starter: `${P}.pageTemplates.minutes.decisionStarter`,
        },
        { heading: `${P}.pageTemplates.minutes.conditions`, starter: "1." },
        { heading: `${C}.pages.nextSteps`, starter: "- [ ]" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "team-meeting",
      title: `${P}.recurring.teamMeeting`,
      description: `${P}.recurring.teamMeetingDescription`,
      priority: "medium",
      assignee: "creator",
      countFrom: "today",
      dueInDays: 2,
      recurrence: {
        frequency: "weekly",
        skipNonWorkingDays: true,
        // Through the launch and its first month.
        endInDays: 30,
      },
    },
  ],

  sample: {
    tasks: [
      {
        key: "g0",
        title: `${P}.samples.g0`,
        column: "not-started",
        priority: "high",
        labels: ["gate"],
        dueInDays: -255,
        isMilestone: true,
        module: "preparation",
        relations: [{ type: "finish_before", to: "g1" }],
      },
      {
        key: "charter",
        title: `${P}.samples.charter`,
        column: "in-progress",
        priority: "medium",
        assignee: "creator",
        startInDays: -270,
        dueInDays: -258,
        module: "preparation",
        customFields: { deliverable: "other" },
      },
      {
        key: "g1",
        title: `${P}.samples.g1`,
        column: "not-started",
        priority: "high",
        labels: ["gate"],
        dueInDays: -210,
        isMilestone: true,
        module: "plan",
        relations: [{ type: "finish_before", to: "g2" }],
      },
      {
        key: "dfmea",
        title: `${P}.samples.dfmea`,
        column: "not-started",
        priority: "medium",
        startInDays: -230,
        dueInDays: -170,
        module: "design",
        customFields: {
          deliverable: "dfmea",
          "part-revision": `${P}.samples.housingRevision`,
        },
        relations: [{ type: "finish_before", to: "g2" }],
      },
      {
        key: "special",
        title: `${P}.samples.special`,
        column: "not-started",
        priority: "medium",
        labels: ["safety-characteristic"],
        dueInDays: -180,
        module: "design",
        customFields: { deliverable: "special-characteristics" },
      },
      {
        key: "g2",
        title: `${P}.samples.g2`,
        column: "not-started",
        priority: "high",
        labels: ["gate"],
        dueInDays: -150,
        isMilestone: true,
        module: "design",
        relations: [{ type: "finish_before", to: "g3" }],
      },
      {
        key: "pfmea",
        title: `${P}.samples.pfmea`,
        column: "not-started",
        priority: "medium",
        startInDays: -160,
        dueInDays: -110,
        module: "process",
        customFields: { deliverable: "pfmea" },
        relations: [{ type: "finish_before", to: "g3" }],
      },
      {
        key: "control-plan",
        title: `${P}.samples.controlPlan`,
        column: "not-started",
        priority: "medium",
        startInDays: -120,
        dueInDays: -95,
        module: "process",
        customFields: { deliverable: "control-plan" },
      },
      {
        key: "g3",
        title: `${P}.samples.g3`,
        column: "not-started",
        priority: "high",
        labels: ["gate"],
        dueInDays: -90,
        isMilestone: true,
        module: "process",
        relations: [{ type: "finish_before", to: "g4" }],
      },
      {
        key: "msa",
        title: `${P}.samples.msa`,
        column: "not-started",
        priority: "medium",
        startInDays: -85,
        dueInDays: -65,
        module: "validation",
        customFields: { deliverable: "msa" },
      },
      {
        key: "first-article",
        title: `${P}.samples.firstArticle`,
        column: "not-started",
        priority: "medium",
        startInDays: -60,
        dueInDays: -45,
        module: "validation",
        customFields: { deliverable: "first-article" },
      },
      {
        key: "ppap",
        title: `${P}.samples.ppap`,
        column: "not-started",
        priority: "high",
        labels: ["customer-approval"],
        startInDays: -40,
        dueInDays: -20,
        module: "validation",
        customFields: { deliverable: "ppap", "ppap-level": "level-3" },
        relations: [{ type: "finish_before", to: "g4" }],
      },
      {
        key: "run-at-rate",
        title: `${P}.samples.runAtRate`,
        column: "not-started",
        priority: "medium",
        startInDays: -25,
        dueInDays: -15,
        module: "validation",
        customFields: { deliverable: "run-at-rate" },
      },
      {
        key: "g4",
        title: `${P}.samples.g4`,
        column: "not-started",
        priority: "high",
        labels: ["gate"],
        dueInDays: -5,
        isMilestone: true,
        module: "validation",
        relations: [{ type: "finish_before", to: "g5" }],
      },
      {
        key: "g5",
        title: `${P}.samples.g5`,
        column: "not-started",
        priority: "medium",
        labels: ["gate"],
        dueInDays: 60,
        isMilestone: true,
        module: "launch",
      },
    ],
  },
};

export default template;
