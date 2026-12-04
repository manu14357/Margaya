import type { ProjectTemplate } from "../types";

// Research report "Manufacturing and warehouse templates": audits and
// findings. One project holds the audit program (audits as labelled tasks
// on a calendar) and the findings each audit raises. A finding cannot be
// closed until someone ticks "Fix verified": a rule sends it back to
// Verifying, because closing findings before the fix is checked is a common
// inspection finding in itself.
//
// The report's "Planned" status is "Scheduled" here: "planned" is a reserved
// column slug.

const P = "projectTemplates:content.audits-findings";
const OPEN = ["backlog", "unstarted", "started"] as const;

const template: ProjectTemplate = {
  id: "audits-findings",
  version: 1,
  categories: ["manufacturing", "warehouse-logistics", "operations"],
  icon: "ClipboardList",
  name: "projectTemplates:catalog.audits-findings.name",
  pitch: "projectTemplates:catalog.audits-findings.pitch",
  description: "projectTemplates:catalog.audits-findings.description",
  suggestedKey: "AUD",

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
      inspections: false,
    },
    lead: "creator",
  },

  columns: [
    {
      key: "scheduled",
      name: "projectTemplates:common.statuses.scheduled",
      group: "backlog",
    },
    { key: "preparing", name: `${P}.statuses.preparing`, group: "unstarted" },
    { key: "auditing", name: `${P}.statuses.auditing`, group: "started" },
    {
      key: "findings-open",
      name: `${P}.statuses.findingsOpen`,
      group: "started",
    },
    { key: "verifying", name: `${P}.statuses.verifying`, group: "started" },
    {
      key: "closed",
      name: "projectTemplates:common.statuses.closed",
      group: "completed",
    },
    {
      key: "cancelled",
      name: "projectTemplates:common.statuses.cancelled",
      group: "cancelled",
    },
  ],

  labels: [
    { key: "audit", name: `${P}.labels.audit`, color: "teal" },
    { key: "finding", name: `${P}.labels.finding`, color: "orange" },
    {
      key: "customer-audit",
      name: `${P}.labels.customerAudit`,
      color: "purple",
    },
    { key: "repeat", name: `${P}.labels.repeatFinding`, color: "red" },
  ],

  customFields: [
    {
      key: "standard",
      name: `${P}.fields.standard`,
      type: "dropdown",
      options: [
        { key: "iso-9001", label: `${P}.options.standard.iso9001` },
        { key: "iatf-16949", label: `${P}.options.standard.iatf16949` },
        { key: "iso-13485", label: `${P}.options.standard.iso13485` },
        { key: "as9100", label: `${P}.options.standard.as9100` },
        { key: "iso-14001", label: `${P}.options.standard.iso14001` },
        { key: "iso-45001", label: `${P}.options.standard.iso45001` },
        { key: "customs", label: `${P}.options.standard.customs` },
        { key: "gdp", label: `${P}.options.standard.gdp` },
        { key: "customer", label: `${P}.options.standard.customer` },
        { key: "other", label: "projectTemplates:common.options.other" },
      ],
    },
    {
      key: "audit-type",
      name: `${P}.fields.auditType`,
      type: "dropdown",
      options: [
        { key: "internal", label: `${P}.options.auditType.internal` },
        { key: "layered", label: `${P}.options.auditType.layered` },
        { key: "supplier", label: `${P}.options.auditType.supplier` },
        { key: "customer", label: `${P}.options.auditType.customer` },
        { key: "certification", label: `${P}.options.auditType.certification` },
        { key: "regulator", label: `${P}.options.auditType.regulator` },
      ],
    },
    {
      key: "grade",
      name: `${P}.fields.grade`,
      type: "dropdown",
      options: [
        { key: "major", label: `${P}.options.grade.major` },
        { key: "minor", label: `${P}.options.grade.minor` },
        { key: "observation", label: `${P}.options.grade.observation` },
        { key: "improvement", label: `${P}.options.grade.improvement` },
      ],
    },
    { key: "clause", name: `${P}.fields.clause`, type: "text" },
    {
      key: "fix-verified",
      name: `${P}.fields.fixVerified`,
      type: "boolean",
      defaultValue: "false",
    },
  ],

  views: [
    {
      name: `${P}.views.auditCalendar`,
      filters: { root: { key: "label", operator: "in", labels: ["audit"] } },
      display: { layout: "calendar", groupBy: null },
    },
    {
      name: `${P}.views.openFindings`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["finding"] },
            { key: "group", operator: "in", values: OPEN },
          ],
        },
      },
      display: {
        layout: "board",
        groupBy: "status",
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: { customFields: ["grade", "clause"] },
    },
    {
      name: `${P}.views.findingsByStandard`,
      filters: {
        root: { key: "label", operator: "in", labels: ["finding"] },
        archived: "include",
      },
      display: {
        layout: "spreadsheet",
        groupBy: { customField: "standard" },
        orderBy: { field: "createdAt", direction: "desc" },
      },
      displayProperties: {
        customFields: [
          "standard",
          "audit-type",
          "grade",
          "clause",
          "fix-verified",
        ],
      },
    },
    {
      name: `${P}.views.overdueFindings`,
      filters: {
        root: {
          op: "and",
          children: [
            { key: "label", operator: "in", labels: ["finding"] },
            { key: "group", operator: "in", values: OPEN },
            { key: "dueDate", operator: "in", values: ["past"] },
          ],
        },
      },
      display: {
        layout: "list",
        groupBy: "assignee",
        orderBy: { field: "dueDate", direction: "asc" },
      },
      displayProperties: { customFields: ["grade"] },
    },
  ],

  taskTemplates: [
    {
      name: `${P}.taskTemplates.audit.name`,
      titlePattern: `${P}.taskTemplates.audit.titlePattern`,
      description: `${P}.taskTemplates.audit.description`,
      column: "scheduled",
      priority: "medium",
      labels: ["audit"],
      subtasks: [
        `${P}.subtasks.scope`,
        `${P}.subtasks.checklist`,
        `${P}.subtasks.opening`,
        `${P}.subtasks.report`,
      ],
    },
    {
      name: `${P}.taskTemplates.finding.name`,
      titlePattern: `${P}.taskTemplates.finding.titlePattern`,
      description: `${P}.taskTemplates.finding.description`,
      column: "findings-open",
      priority: "high",
      labels: ["finding"],
      customFields: { "fix-verified": "false" },
      subtasks: [
        `${P}.subtasks.containment`,
        `${P}.subtasks.rootCause`,
        `${P}.subtasks.evidence`,
      ],
    },
  ],

  automationRules: [
    {
      name: `${P}.rules.major`,
      trigger: { type: "label_added", labels: ["finding"] },
      conditions: {
        op: "and",
        conditions: [
          {
            field: "custom_field",
            fieldKey: "grade",
            op: "equals",
            value: "major",
          },
        ],
      },
      actions: [
        { type: "set_priority", priority: "urgent" },
        { type: "set_due_date", offsetDays: 30 },
        { type: "create_subtask", title: `${P}.subtasks.correctiveAction` },
      ],
    },
    {
      name: `${P}.rules.verifying`,
      trigger: { type: "status_changed", to: ["verifying"] },
      conditions: {
        op: "and",
        conditions: [{ field: "labels", op: "contains", labels: ["finding"] }],
      },
      actions: [
        { type: "add_comment", template: `${P}.rules.verifyingComment` },
      ],
    },
    {
      // "not_equals true" also catches a finding whose field was never set.
      name: `${P}.rules.closeGuard`,
      trigger: { type: "status_changed", to: ["closed"] },
      conditions: {
        op: "and",
        conditions: [
          { field: "labels", op: "contains", labels: ["finding"] },
          {
            field: "custom_field",
            fieldKey: "fix-verified",
            op: "not_equals",
            value: "true",
          },
        ],
      },
      actions: [
        { type: "set_status", column: "verifying" },
        { type: "add_comment", template: `${P}.rules.closeGuardComment` },
      ],
    },
    {
      name: `${P}.rules.repeat`,
      trigger: { type: "label_added", labels: ["repeat"] },
      actions: [
        {
          type: "notify",
          roles: ["lead"],
          message: `${P}.rules.repeatMessage`,
        },
      ],
    },
    {
      name: `${P}.rules.late`,
      trigger: { type: "due_date_passed" },
      conditions: {
        op: "and",
        conditions: [
          { field: "status", op: "is_not", columns: ["closed", "cancelled"] },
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
      key: "program",
      title: `${P}.pages.program.title`,
      logo: { kind: "icon", value: "Calendar" },
      sections: [
        {
          heading: `${P}.pages.program.about`,
          starter: `${P}.pages.program.aboutStarter`,
        },
        {
          heading: `${P}.pages.program.howItWorks`,
          starter: `${P}.pages.program.howItWorksStarter`,
        },
        {
          heading: `${P}.pages.program.thisYear`,
          starter: `${P}.pages.program.thisYearStarter`,
        },
        {
          heading: `${P}.pages.program.grades`,
          starter: `${P}.pages.program.gradesStarter`,
        },
      ],
    },
    {
      key: "management-review",
      title: `${P}.pages.managementReview.title`,
      logo: { kind: "icon", value: "Users" },
      sections: [
        {
          heading: `${P}.pages.managementReview.inputs`,
          starter: `${P}.pages.managementReview.inputsStarter`,
        },
        { heading: "projectTemplates:common.pages.decisions", starter: "-" },
        { heading: `${P}.pages.managementReview.actions`, starter: "- [ ]" },
      ],
    },
  ],

  pageTemplates: [
    {
      name: `${P}.pages.checklist.title`,
      logo: { kind: "icon", value: "List" },
      sections: [
        {
          heading: "projectTemplates:common.pages.scope",
          starter: `${P}.pages.checklist.scopeStarter`,
        },
        { heading: `${P}.pages.checklist.questions`, starter: "- [ ]" },
        {
          heading: `${P}.pages.checklist.evidence`,
          starter: `${P}.pages.checklist.evidenceStarter`,
        },
      ],
    },
    {
      name: `${P}.pages.report.title`,
      logo: { kind: "icon", value: "FileText" },
      sections: [
        {
          heading: `${P}.pages.report.summary`,
          starter: `${P}.pages.report.summaryStarter`,
        },
        {
          heading: `${P}.pages.report.findings`,
          starter: `${P}.pages.report.findingsStarter`,
        },
        { heading: `${P}.pages.report.strengths`, starter: "-" },
        { heading: "projectTemplates:common.pages.nextSteps", starter: "-" },
      ],
    },
  ],

  recurringTasks: [
    {
      key: "layered-audit",
      title: `${P}.recurring.layeredAudit`,
      description: `${P}.recurring.layeredAuditDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["audit"],
      assignee: "creator",
      dueInDays: 14,
      customFields: { "audit-type": "layered", standard: "other" },
      recurrence: {
        frequency: "monthly",
        trigger: "schedule",
        skipNonWorkingDays: true,
      },
    },
    {
      key: "management-review",
      title: `${P}.recurring.managementReview`,
      description: `${P}.recurring.managementReviewDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["audit"],
      assignee: "creator",
      dueInDays: 90,
      customFields: { "audit-type": "internal" },
      recurrence: { frequency: "yearly", trigger: "schedule" },
    },
    {
      key: "certification",
      title: `${P}.recurring.certification`,
      description: `${P}.recurring.certificationDescription`,
      column: "scheduled",
      priority: "high",
      labels: ["audit"],
      dueInDays: 180,
      customFields: { "audit-type": "certification" },
      recurrence: { frequency: "yearly", trigger: "schedule" },
    },
    {
      key: "security-reassessment",
      title: `${P}.recurring.securityReassessment`,
      description: `${P}.recurring.securityReassessmentDescription`,
      column: "scheduled",
      priority: "medium",
      labels: ["audit"],
      dueInDays: 120,
      customFields: { "audit-type": "internal", standard: "customs" },
      recurrence: { frequency: "yearly", trigger: "schedule" },
    },
  ],

  sample: {
    tasks: [
      {
        key: "internal-audit",
        title: `${P}.samples.internalAudit`,
        column: "auditing",
        priority: "medium",
        labels: ["audit"],
        assignee: "creator",
        startInDays: -1,
        dueInDays: 1,
        customFields: { standard: "iso-9001", "audit-type": "internal" },
      },
      {
        key: "customer-audit",
        title: `${P}.samples.customerAudit`,
        column: "preparing",
        priority: "high",
        labels: ["audit", "customer-audit"],
        startInDays: 19,
        dueInDays: 20,
        customFields: { standard: "customer", "audit-type": "customer" },
      },
      {
        key: "supplier-audit",
        title: `${P}.samples.supplierAudit`,
        column: "scheduled",
        priority: "medium",
        labels: ["audit"],
        startInDays: 40,
        dueInDays: 41,
        customFields: { standard: "iso-9001", "audit-type": "supplier" },
      },
      {
        key: "calibration",
        title: `${P}.samples.calibration`,
        description: `${P}.samples.calibrationDescription`,
        column: "findings-open",
        priority: "urgent",
        labels: ["finding"],
        assignee: "creator",
        startInDays: -5,
        dueInDays: 25,
        customFields: {
          standard: "iso-9001",
          "audit-type": "internal",
          grade: "major",
          clause: `${P}.samples.calibrationClause`,
          "fix-verified": "false",
        },
        subtasks: [`${P}.subtasks.correctiveAction`],
      },
      {
        key: "training-records",
        title: `${P}.samples.trainingRecords`,
        column: "verifying",
        priority: "medium",
        labels: ["finding", "repeat"],
        startInDays: -30,
        dueInDays: -2,
        customFields: {
          standard: "iso-9001",
          "audit-type": "internal",
          grade: "minor",
          clause: `${P}.samples.trainingClause`,
          "fix-verified": "false",
        },
      },
      {
        key: "seal-log",
        title: `${P}.samples.sealLog`,
        column: "closed",
        priority: "low",
        labels: ["finding"],
        startInDays: -45,
        dueInDays: -15,
        customFields: {
          standard: "customs",
          "audit-type": "internal",
          grade: "observation",
          "fix-verified": "true",
        },
      },
    ],
  },
};

export default template;
