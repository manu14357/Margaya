import { markdownToJson } from "@margaya/editor-schema";
import { BOARD_TEMPLATE_IDS } from "@margaya/whiteboard";
import { fieldFamily, OPS_BY_FAMILY } from "../automation-rule/field-compare";
import { actionTexts } from "../automation-rule/references";
import { scheduleIssues } from "../automation-rule/schedule";
import { createAutomationRuleBody } from "../automation-rule/schema";
import {
  NUMBER_OPS,
  unknownTemplateVariables,
} from "../automation-rule/vocabulary";
import { createColumnBody } from "../column/schema";
import {
  normalizeDateTime,
  normalizeUrl,
  readListInput,
} from "../custom-field/field-types";
import {
  FormulaError,
  formulaFromFieldKeys,
  parseFormulaDefinition,
} from "../custom-field/formula";
import {
  createCustomFieldBody,
  updateCustomFieldBody,
} from "../custom-field/schema";
import { createCycleBody } from "../cycle/schema";
import { createEstimateBody } from "../estimate/schema";
import { validateEstimateValues } from "../estimate/validate-points";
import { normalizeSections } from "../inspection/definition";
import {
  createChecklistBody,
  MAX_ITEMS,
  MAX_SECTIONS,
} from "../inspection/schema";
import {
  INSPECTION_FOLLOW_UP_MODES,
  INSPECTION_ITEM_KINDS,
} from "../inspection/types";
import {
  MAX_FORM_CONFIRMATION,
  MAX_FORM_CUSTOM_FIELDS,
  MAX_FORM_INTRO,
  MAX_FORM_TITLE,
} from "../intake-form/service";
import { createModuleBody } from "../module/schema";
import { MODULE_STATUSES } from "../module/types";
import { buildPageContent } from "../page/content";
import { PAGE_ICON_NAMES } from "../page/icons";
import { isSingleEmoji } from "../page/rules";
import { createPageBody } from "../page/schema";
import { PAGE_LIMITS } from "../page/types";
import { PROJECT_FEATURE_KEYS } from "../project/features";
import {
  VALID_PRIORITIES,
  VIRTUAL_STATUSES,
} from "../task/validate-task-fields";
import { setTaskRecurrenceBody } from "../task-recurrence/schema";
import { createTemplateBody } from "../task-template/schema";
import { isValidDateString } from "../utils/calendar-date";
import { createViewBody } from "../view/schema";
import {
  assertViewDisplay,
  assertViewDisplayProperties,
  assertViewFilters,
} from "../view/validate";
import { createWhiteboardBody } from "../whiteboard/schema";
import {
  buildInspectionChecklists,
  buildIntakeForm,
  buildPages,
  buildPageTemplates,
  buildRule,
  buildTaskTemplates,
  buildView,
  placeholderRefs,
  planRecurringTasks,
  planSampleData,
  recurrenceInput,
  ruleLabelKeys,
  sectionsMarkdown,
} from "./build";
import { resolveTemplate, textKeysOf } from "./resolve";
import { APP_LOCALES, type TextSource } from "./text";
import {
  CATEGORY_IDS,
  LABEL_COLORS,
  OPTIONAL_TEMPLATE_FEATURES,
  type ProjectTemplate,
  type TemplateCondition,
  type TemplateFilterNode,
  type TemplateGroupBy,
  type TemplateOrderField,
  type TemplateRecurrence,
} from "./types";

// The template checker: every rule a definition must pass before it ships,
// in every locale, through the real request schemas and validators. Used by
// scripts/check-template.ts and the unit test over every registered
// template.

export type TemplateIssue = {
  severity: "error" | "warning";
  /** The locale the issue was found in; absent for structural issues. */
  locale?: string;
  /** Where in the definition, e.g. "views[2].filters". */
  path: string;
  message: string;
};

const KEY_PATTERN = /^[a-z][a-z0-9-]*$/;
const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const PROJECT_KEY_PATTERN = /^[A-Z0-9]{2,5}$/;
const MAX_SAMPLE_TASKS = 25;
const MAX_SAMPLE_CYCLES = 2;
const MAX_TASK_TEMPLATES = 50;
const MAX_RULES = 100;
const MAX_LABEL_NAME = 50;
const MAX_RECURRING_TASKS = 10;
const MAX_RECURRING_SUBTASKS = 20;
const MAX_ANCHOR_DEFAULT_DAYS = 730;
const MAX_ANCHOR_LABEL = 60;
const MAX_ANCHOR_HINT = 200;
const MAX_END_IN_DAYS = 3650;
const DISCOURAGED_ORDER_FIELDS = new Set(["voteScore", "archivedAt"]);
const COMMON_PREFIX = "projectTemplates:common.";

function zodMessage(error: {
  issues: { path: PropertyKey[]; message: string }[];
}) {
  const issue = error.issues[0];
  if (!issue) return "invalid";
  const path = issue.path.map(String).join(".");
  return path ? `${path}: ${issue.message}` : issue.message;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated];
}

/** Every condition of a template filter tree, with its depth. */
function filterConditions(
  node: TemplateFilterNode | null | undefined,
  depth = 1,
): { condition: Exclude<TemplateFilterNode, { op: string }>; depth: number }[] {
  if (!node) return [];
  if ("op" in node) {
    return node.children.flatMap((child) => filterConditions(child, depth + 1));
  }
  return [{ condition: node, depth }];
}

function ruleConditions(
  rule: NonNullable<ProjectTemplate["automationRules"]>[number],
): TemplateCondition[] {
  return (rule.conditions?.conditions ?? []).flatMap((item) =>
    "conditions" in item ? [...item.conditions] : [item],
  );
}

/**
 * Checks a definition in every locale. `source` is the text the server
 * would use (i18n plus locale fragments). Returns errors and warnings;
 * a template ships only with no errors.
 */
export function validateTemplate(
  definition: ProjectTemplate,
  source: TextSource,
  { locales = APP_LOCALES }: { locales?: readonly string[] } = {},
): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  const error = (path: string, message: string, locale?: string) =>
    issues.push({
      severity: "error",
      path,
      message,
      ...(locale ? { locale } : {}),
    });
  const warn = (path: string, message: string) =>
    issues.push({ severity: "warning", path, message });

  checkStructure(definition, error, warn);
  const structuralErrors = issues.some((issue) => issue.severity === "error");

  const englishVariables = new Map<string, string>();
  for (const locale of locales) {
    let resolved: ReturnType<typeof resolveTemplate>;
    try {
      resolved = resolveTemplate(definition, locale, source, { strict: true });
    } catch (caught) {
      error("text", errorMessage(caught), locale);
      continue;
    }
    for (const key of resolved.missing) {
      error("text", `missing text for ${key}`, locale);
    }
    if (resolved.missing.length > 0) continue;
    // Structural errors make the per-locale checks noisy and unreliable.
    if (structuralErrors) continue;
    checkLocale(definition, resolved, locale, error);

    // Rule texts must keep the same {{variables}} as en-US.
    for (const key of textKeysOf(definition)) {
      const text = resolved.t(key);
      const variables = [...text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)]
        .map((match) => match[1])
        .sort()
        .join(",");
      if (locale === "en-US") englishVariables.set(key, variables);
      else if (
        englishVariables.has(key) &&
        englishVariables.get(key) !== variables
      ) {
        error(
          "text",
          `${key} uses {{${variables}}}, en-US uses {{${englishVariables.get(key)}}}`,
          locale,
        );
      }
    }
  }
  return issues;
}

type Report = (path: string, message: string, locale?: string) => void;

function checkStructure(
  definition: ProjectTemplate,
  error: Report,
  warn: (path: string, message: string) => void,
) {
  const id = definition.id;
  if (!ID_PATTERN.test(id)) error("id", `"${id}" is not kebab-case`);
  if (!Number.isInteger(definition.version) || definition.version < 1) {
    error("version", "must be a positive integer");
  }
  if (definition.categories.length === 0) error("categories", "at least one");
  for (const category of definition.categories) {
    if (!(CATEGORY_IDS as readonly string[]).includes(category)) {
      error("categories", `unknown category "${category}"`);
    }
  }
  if (duplicates(definition.categories).length > 0) {
    error("categories", "listed twice");
  }
  if (!PAGE_ICON_NAMES.has(definition.icon)) {
    error("icon", `"${definition.icon}" is not a project icon name`);
  }
  for (const part of ["name", "pitch", "description"] as const) {
    const expected = `projectTemplates:catalog.${id}.${part}`;
    if (definition[part] !== expected) error(part, `must be "${expected}"`);
  }
  if (!PROJECT_KEY_PATTERN.test(definition.suggestedKey)) {
    error("suggestedKey", "2-5 characters of A-Z and 0-9");
  }

  // Text keys: shared vocabulary or this template's own namespace.
  for (const key of textKeysOf(definition)) {
    if (key.startsWith("whiteboards:")) continue;
    const own =
      key.startsWith(`projectTemplates:catalog.${id}.`) ||
      key.startsWith(`projectTemplates:content.${id}.`) ||
      key.startsWith(COMMON_PREFIX);
    if (!own) {
      error(
        "text",
        `${key}: use projectTemplates:common.*, catalog.${id}.* or content.${id}.*`,
      );
    }
  }

  // Features: all ten stated.
  const features = definition.project.features as Record<string, unknown>;
  for (const feature of PROJECT_FEATURE_KEYS) {
    const optional = (OPTIONAL_TEMPLATE_FEATURES as readonly string[]).includes(
      feature,
    );
    if (optional && features[feature] === undefined) continue;
    if (typeof features[feature] !== "boolean") {
      error(
        "project.features",
        `state "${feature}" explicitly (true or false)`,
      );
    }
  }
  for (const key of Object.keys(features)) {
    if (!(PROJECT_FEATURE_KEYS as readonly string[]).includes(key)) {
      error("project.features", `unknown feature "${key}"`);
    }
  }
  const on = (feature: (typeof PROJECT_FEATURE_KEYS)[number]) =>
    features[feature] === true;
  const needs = (
    present: boolean,
    feature: (typeof PROJECT_FEATURE_KEYS)[number],
    what: string,
  ) => {
    if (present && !on(feature)) {
      error("project.features", `${what} needs "${feature}" on`);
    }
  };
  needs(Boolean(definition.views?.length), "views", "views");
  needs(Boolean(definition.estimate), "estimates", "an estimate system");
  needs(Boolean(definition.modules?.length), "modules", "modules");
  needs(Boolean(definition.intakeForm), "intake", "a request form");
  needs(Boolean(definition.updateReminder), "updates", "an update reminder");
  needs(Boolean(definition.pages?.length), "pages", "pages");
  needs(Boolean(definition.pageTemplates?.length), "pages", "page templates");
  needs(Boolean(definition.whiteboards?.length), "whiteboards", "whiteboards");
  needs(Boolean(definition.sample?.cycles?.length), "cycles", "sample cycles");
  needs(
    Boolean(definition.inspectionChecklists?.length),
    "inspections",
    "inspection checklists",
  );
  needs(
    Boolean(definition.scheduledAutomations?.cycleRollover?.enabled),
    "cycles",
    "cycle rollover",
  );

  // Template-local keys.
  const keysOf = (kind: string, keys: readonly string[]) => {
    for (const key of keys) {
      if (!KEY_PATTERN.test(key))
        error(kind, `key "${key}" must match [a-z][a-z0-9-]*`);
    }
    for (const key of duplicates(keys))
      error(kind, `key "${key}" is used twice`);
    return new Set(keys);
  };
  const columns = keysOf(
    "columns",
    definition.columns.map((c) => c.key),
  );
  const labels = keysOf(
    "labels",
    (definition.labels ?? []).map((l) => l.key),
  );
  const fields = keysOf(
    "customFields",
    (definition.customFields ?? []).map((f) => f.key),
  );
  const modules = keysOf(
    "modules",
    (definition.modules ?? []).map((m) => m.key),
  );
  const pages = keysOf(
    "pages",
    (definition.pages ?? []).map((p) => p.key),
  );
  const samples = keysOf(
    "sample.tasks",
    (definition.sample?.tasks ?? []).map((t) => t.key),
  );
  const columnGroup = new Map(definition.columns.map((c) => [c.key, c.group]));
  const fieldDef = new Map(
    (definition.customFields ?? []).map((field) => [field.key, field]),
  );
  const estimateValues = new Set(definition.estimate?.values ?? []);
  // How a field's values compare in rules; a formula by its result.
  const familyOf = (key: string) => {
    const field = fieldDef.get(key);
    if (!field) return null;
    if (field.type !== "formula") return fieldFamily(field.type);
    try {
      const { definition: parsed } = parseFormulaDefinition(
        { expression: formulaFromFieldKeys(field.expression, (k) => k) },
        (k) => {
          const input = fieldDef.get(k);
          return input ? { type: input.type } : undefined;
        },
      );
      return fieldFamily("formula", parsed.result);
    } catch {
      return null;
    }
  };
  const ref = (path: string, kind: string, set: Set<string>, key: string) => {
    if (!set.has(key)) error(path, `unknown ${kind} "${key}"`);
  };
  const priorities = VALID_PRIORITIES as readonly string[];
  const checkFieldValues = (
    path: string,
    values: Readonly<Record<string, string>> | undefined,
  ) => {
    for (const [fieldKey, value] of Object.entries(values ?? {})) {
      const field = fieldDef.get(fieldKey);
      if (!field) {
        error(path, `unknown custom field "${fieldKey}"`);
        continue;
      }
      const bad =
        (field.type === "dropdown" &&
          !field.options.some((o) => o.key === value)) ||
        (field.type === "multi_select" &&
          !(readListInput(value) ?? [""]).every((key) =>
            field.options.some((o) => o.key === key),
          )) ||
        field.type === "person" ||
        field.type === "formula" ||
        (field.type === "url" && !normalizeUrl(value)) ||
        (field.type === "datetime" && !normalizeDateTime(value)) ||
        (field.type === "boolean" && value !== "true" && value !== "false") ||
        (field.type === "number" &&
          (value.trim() === "" || !Number.isFinite(Number(value)))) ||
        (field.type === "date" && !isValidDateString(value)) ||
        (field.type === "text" && !value.startsWith("projectTemplates:"));
      if (bad)
        error(
          path,
          `invalid value "${value}" for ${field.type} field ${fieldKey}`,
        );
    }
  };
  const checkRecurrence = (path: string, rule: TemplateRecurrence) => {
    const parsed = setTaskRecurrenceBody.safeParse(recurrenceInput(rule));
    if (!parsed.success) error(path, zodMessage(parsed.error));
  };

  // Columns.
  const groups = definition.columns.map((column) => column.group);
  if (
    !groups.some((g) => g === "backlog" || g === "unstarted" || g === "started")
  ) {
    error(
      "columns",
      "needs at least one open column (backlog, unstarted or started)",
    );
  }
  if (!groups.includes("completed"))
    error("columns", "needs a completed column");
  definition.columns.forEach((column, index) => {
    const parsed = createColumnBody.safeParse({
      name: "check",
      group: column.group,
      ...(column.icon ? { icon: column.icon } : {}),
      ...(column.color ? { color: column.color } : {}),
    });
    if (!parsed.success) error(`columns[${index}]`, zodMessage(parsed.error));
    if (
      column.locksTasks &&
      column.group !== "completed" &&
      column.group !== "cancelled"
    ) {
      error(
        `columns[${index}]`,
        "only completed or cancelled columns can lock their tasks",
      );
    }
  });
  // Nothing a template writes or moves may need an approval record it
  // can't have, and nothing it writes may start locked.
  const approvalColumns = new Set(
    definition.columns
      .filter((column) => column.requiresApproval)
      .map((column) => column.key),
  );
  const lockingColumns = new Set(
    definition.columns
      .filter(
        (column) =>
          column.locksTasks &&
          (column.group === "completed" || column.group === "cancelled"),
      )
      .map((column) => column.key),
  );
  const entryKey = definition.columns.find(
    (column) =>
      column.group === "backlog" ||
      column.group === "unstarted" ||
      column.group === "started",
  )?.key;
  if (entryKey && approvalColumns.has(entryKey)) {
    error("columns", "the entry column can't require approval");
  }
  const notApproval = (path: string, key: string | undefined) => {
    if (key && approvalColumns.has(key)) {
      error(path, `"${key}" requires approval; nothing may be put there`);
    }
  };

  // Labels.
  if ((definition.labels?.length ?? 0) > 5) {
    warn("labels", "labels are workspace-wide; keep to 2-5");
  }
  (definition.labels ?? []).forEach((label, index) => {
    if (!(LABEL_COLORS as readonly string[]).includes(label.color)) {
      error(
        `labels[${index}]`,
        `colour "${label.color}" is not in the palette`,
      );
    }
  });

  // Custom fields.
  if ((definition.customFields?.length ?? 0) > 5) {
    warn("customFields", "keep to 0-5 custom fields");
  }
  const templateFields = definition.customFields ?? [];
  (definition.customFields ?? []).forEach((field, index) => {
    const path = `customFields[${index}]`;
    if (field.type === "multi_select") {
      if (field.options.length < 1 || field.options.length > 200) {
        error(path, "a multi-select needs 1-200 options");
      }
      const optionKeys = keysOf(
        `${path}.options`,
        field.options.map((o) => o.key),
      );
      for (const key of field.defaultOptions ?? []) {
        if (!optionKeys.has(key)) {
          error(path, `defaultOptions "${key}" is not an option key`);
        }
      }
      if (field.required && !field.defaultOptions?.length) {
        error(path, "a required field needs defaultOptions");
      }
    } else if (field.type === "person" || field.type === "datetime") {
      if (field.required)
        error(path, `a ${field.type} field can't be required`);
    } else if (field.type === "formula") {
      if (field.required) error(path, "a formula field can't be required");
      try {
        parseFormulaDefinition(
          {
            expression: formulaFromFieldKeys(field.expression, (key) => key),
          },
          (key) => {
            const input = templateFields.find((f) => f.key === key);
            return input ? { type: input.type } : undefined;
          },
        );
      } catch (caught) {
        error(
          path,
          caught instanceof FormulaError
            ? caught.message
            : "the formula names an unknown field key",
        );
      }
    } else if (field.type === "url") {
      if (field.required && field.defaultValue === undefined) {
        error(path, "a required field needs a defaultValue");
      }
      if (
        field.defaultValue !== undefined &&
        !normalizeUrl(field.defaultValue)
      ) {
        error(path, "defaultValue must be an http or https address");
      }
    } else if (field.type === "dropdown") {
      if (field.options.length < 1 || field.options.length > 200) {
        error(path, "a dropdown needs 1-200 options");
      }
      const optionKeys = keysOf(
        `${path}.options`,
        field.options.map((o) => o.key),
      );
      if (
        field.defaultOption !== undefined &&
        !optionKeys.has(field.defaultOption)
      ) {
        error(
          path,
          `defaultOption "${field.defaultOption}" is not an option key`,
        );
      }
      if (field.required && field.defaultOption === undefined) {
        error(path, "a required field needs a defaultOption");
      }
    } else {
      if (field.required && field.defaultValue === undefined) {
        error(path, "a required field needs a defaultValue");
      }
      const value = field.defaultValue;
      if (value !== undefined) {
        if (field.type === "number" && !Number.isFinite(Number(value))) {
          error(path, "defaultValue must be a number");
        }
        if (field.type === "date" && !isValidDateString(value)) {
          error(path, "defaultValue must be YYYY-MM-DD");
        }
        if (field.type === "boolean" && value !== "true" && value !== "false") {
          error(path, 'defaultValue must be "true" or "false"');
        }
      }
    }
  });

  // Estimate.
  if (definition.estimate) {
    const { type, values } = definition.estimate;
    values.forEach((value, index) => {
      const isKey = value.startsWith("projectTemplates:");
      if (type === "categories" && !isKey) {
        error(`estimate.values[${index}]`, "category values are TextKeys");
      }
      if (type !== "categories" && isKey) {
        error(
          `estimate.values[${index}]`,
          `${type} values are numbers as text, not translated`,
        );
      }
    });
    if (duplicates(values).length > 0)
      error("estimate.values", "duplicate values");
  }

  // Modules.
  (definition.modules ?? []).forEach((module, index) => {
    if (
      module.status &&
      !(MODULE_STATUSES as readonly string[]).includes(module.status)
    ) {
      error(`modules[${index}]`, `unknown status "${module.status}"`);
    }
  });

  // Task templates.
  const templates = definition.taskTemplates ?? [];
  if (templates.length > MAX_TASK_TEMPLATES) {
    error("taskTemplates", `at most ${MAX_TASK_TEMPLATES}`);
  }
  templates.forEach((template, index) => {
    const path = `taskTemplates[${index}]`;
    if (template.column) ref(path, "column", columns, template.column);
    notApproval(path, template.column);
    for (const label of template.labels ?? [])
      ref(path, "label", labels, label);
    if (
      template.estimateValue !== undefined &&
      !estimateValues.has(template.estimateValue)
    ) {
      error(
        path,
        `estimateValue "${template.estimateValue}" is not an estimate value`,
      );
    }
    if (template.priority && !priorities.includes(template.priority)) {
      error(path, `unknown priority "${template.priority}"`);
    }
    checkFieldValues(path, template.customFields);
    if (template.recurrence) {
      checkRecurrence(`${path}.recurrence`, template.recurrence);
    }
  });

  // Inspection checklists.
  const checklistDefs = definition.inspectionChecklists ?? [];
  const checklistKeys = keysOf(
    "inspectionChecklists",
    checklistDefs.map((checklist) => checklist.key),
  );
  checklistDefs.forEach((checklist, index) => {
    const path = `inspectionChecklists[${index}]`;
    if (
      checklist.passScore !== undefined &&
      (!Number.isInteger(checklist.passScore) ||
        checklist.passScore < 0 ||
        checklist.passScore > 100)
    ) {
      error(path, "passScore must be a whole number from 0 to 100");
    }
    if (
      checklist.followUpMode !== undefined &&
      !(INSPECTION_FOLLOW_UP_MODES as readonly string[]).includes(
        checklist.followUpMode,
      )
    ) {
      error(path, `unknown followUpMode "${checklist.followUpMode}"`);
    }
    if (
      checklist.followUpDueDays !== undefined &&
      (!Number.isInteger(checklist.followUpDueDays) ||
        checklist.followUpDueDays < 0 ||
        checklist.followUpDueDays > 365)
    ) {
      error(path, "followUpDueDays must be a whole number from 0 to 365");
    }
    if (
      checklist.sections.length < 1 ||
      checklist.sections.length > MAX_SECTIONS
    ) {
      error(path, `1-${MAX_SECTIONS} sections`);
    }
    // Section and item keys become the stored ids: one namespace.
    keysOf(
      `${path}.sections`,
      checklist.sections.flatMap((section) => [
        section.key,
        ...section.items.map((item) => item.key),
      ]),
    );
    const items = checklist.sections.flatMap((section) => section.items);
    if (items.length < 1 || items.length > MAX_ITEMS) {
      error(path, `1-${MAX_ITEMS} items`);
    }
    for (const item of items) {
      const at = `${path}.${item.key}`;
      if (!(INSPECTION_ITEM_KINDS as readonly string[]).includes(item.kind)) {
        error(at, `unknown kind "${item.kind}"`);
        continue;
      }
      const graded = item.kind === "pass_fail" || item.kind === "number";
      if (
        !graded &&
        (item.photoOnFail !== undefined ||
          item.critical !== undefined ||
          item.weight !== undefined)
      ) {
        error(at, "photoOnFail, critical and weight need a graded item");
      }
      if (
        item.kind !== "number" &&
        (item.min !== undefined ||
          item.max !== undefined ||
          item.unit !== undefined)
      ) {
        error(at, "min, max and unit need a number item");
      }
      if (
        item.min !== undefined &&
        item.max !== undefined &&
        item.min > item.max
      ) {
        error(at, "min is above max");
      }
      if (
        item.weight !== undefined &&
        (!Number.isInteger(item.weight) || item.weight < 0 || item.weight > 100)
      ) {
        error(at, "weight must be a whole number from 0 to 100");
      }
    }
  });
  if (checklistDefs.length > 0 && !recurringHasInspections(definition)) {
    warn(
      "inspectionChecklists",
      "no recurring task runs a checklist; people must start each run by hand",
    );
  }

  // Anchor date.
  const anchor = definition.anchorDate;
  if (
    anchor &&
    (!Number.isInteger(anchor.defaultInDays) ||
      anchor.defaultInDays < 0 ||
      anchor.defaultInDays > MAX_ANCHOR_DEFAULT_DAYS)
  ) {
    error(
      "anchorDate.defaultInDays",
      `a whole number from 0 to ${MAX_ANCHOR_DEFAULT_DAYS}`,
    );
  }

  // Recurring tasks.
  const recurringTasks = definition.recurringTasks ?? [];
  if (recurringTasks.length > MAX_RECURRING_TASKS) {
    error("recurringTasks", `at most ${MAX_RECURRING_TASKS}`);
  }
  keysOf(
    "recurringTasks",
    recurringTasks.map((task) => task.key),
  );
  recurringTasks.forEach((task, index) => {
    const path = `recurringTasks[${index}]`;
    if (task.column) {
      ref(path, "column", columns, task.column);
      const group = columnGroup.get(task.column);
      if (group === "completed" || group === "cancelled") {
        error(path, "a recurring task starts in an open column");
      }
      notApproval(path, task.column);
    }
    for (const key of task.inspections ?? []) {
      ref(path, "inspection checklist", checklistKeys, key);
    }
    if (duplicates(task.inspections ?? []).length > 0) {
      error(path, "a checklist is listed twice");
    }
    for (const label of task.labels ?? []) ref(path, "label", labels, label);
    if (task.priority && !priorities.includes(task.priority)) {
      error(path, `unknown priority "${task.priority}"`);
    }
    for (const offset of [task.startInDays, task.dueInDays]) {
      if (
        offset !== undefined &&
        (!Number.isInteger(offset) || Math.abs(offset) > 365)
      ) {
        error(path, "day offsets are whole numbers within 365");
      }
    }
    if (task.startInDays !== undefined && task.startInDays > task.dueInDays) {
      error(path, "starts after it is due");
    }
    checkFieldValues(path, task.customFields);
    if ((task.subtasks?.length ?? 0) > MAX_RECURRING_SUBTASKS) {
      error(path, `at most ${MAX_RECURRING_SUBTASKS} sub-tasks`);
    }
    checkRecurrence(`${path}.recurrence`, task.recurrence);
    const end = task.recurrence.endInDays;
    if (
      end !== undefined &&
      (!Number.isInteger(end) ||
        end < -365 ||
        end > MAX_END_IN_DAYS ||
        // Counted from the same date as the first due date, it must follow it.
        (task.countFrom !== "today" && end <= task.dueInDays))
    ) {
      error(
        `${path}.recurrence.endInDays`,
        `a whole number from -365 to ${MAX_END_IN_DAYS}, after the first due date`,
      );
    }
  });
  if (recurringTasks.length > 0 && !resolvedEntryOpen(definition)) {
    error("recurringTasks", "needs an open column to start in");
  }

  // Views.
  const checkGroupKey = (
    path: string,
    key: TemplateGroupBy | null | undefined,
  ) => {
    if (key && typeof key === "object")
      ref(path, "custom field", fields, key.customField);
  };
  const checkOrderField = (path: string, field: TemplateOrderField) => {
    if (typeof field === "object")
      ref(path, "custom field", fields, field.customField);
    else if (DISCOURAGED_ORDER_FIELDS.has(field)) {
      error(path, `ordering by "${field}" makes no sense in a new project`);
    }
  };
  (definition.views ?? []).forEach((view, index) => {
    const path = `views[${index}]`;
    for (const { condition } of filterConditions(view.filters?.root)) {
      const at = `${path}.filters`;
      switch (condition.key) {
        case "status":
          for (const key of condition.columns) ref(at, "column", columns, key);
          break;
        case "label":
          for (const key of condition.labels) ref(at, "label", labels, key);
          break;
        case "module":
          for (const key of condition.modules) ref(at, "module", modules, key);
          break;
        case "customField": {
          ref(at, "custom field", fields, condition.field);
          const field = fieldDef.get(condition.field);
          if (field?.type === "dropdown") {
            const keys = new Set(field.options.map((o) => o.key));
            for (const option of condition.options) {
              if (option !== "none" && !keys.has(option)) {
                error(
                  at,
                  `"${option}" is not an option key of ${condition.field}`,
                );
              }
            }
          }
          break;
        }
        default:
          if ("amount" in condition) {
            if (
              !Number.isInteger(condition.amount) ||
              condition.amount < 1 ||
              condition.amount > 365
            ) {
              error(at, "amount must be a whole number from 1 to 365");
            }
          }
      }
    }
    checkGroupKey(`${path}.display.groupBy`, view.display?.groupBy);
    checkGroupKey(`${path}.display.subGroupBy`, view.display?.subGroupBy);
    if (view.display?.orderBy) {
      checkOrderField(`${path}.display.orderBy`, view.display.orderBy.field);
    }
    for (const key of view.displayProperties?.customFields ?? []) {
      ref(`${path}.displayProperties`, "custom field", fields, key);
    }
  });

  // Automation rules.
  const rules = definition.automationRules ?? [];
  if (rules.length > MAX_RULES)
    error("automationRules", `at most ${MAX_RULES}`);
  rules.forEach((rule, index) => {
    const path = `automationRules[${index}]`;
    const trigger = rule.trigger;
    if (trigger.type === "status_changed") {
      for (const key of [...(trigger.from ?? []), ...(trigger.to ?? [])]) {
        ref(path, "column", columns, key);
      }
    }
    if (trigger.type === "moved_to_module") {
      for (const key of trigger.modules ?? [])
        ref(path, "module", modules, key);
      if (!on("modules")) error(path, 'moved_to_module needs "modules" on');
    }
    if (trigger.type === "custom_field_changed") {
      if (trigger.fieldKey) {
        ref(path, "custom field", fields, trigger.fieldKey);
        const field = fieldDef.get(trigger.fieldKey);
        if (
          trigger.to !== undefined &&
          (field?.type === "dropdown" || field?.type === "multi_select") &&
          !field.options.some((option) => option.key === trigger.to)
        ) {
          error(
            path,
            `"${trigger.to}" is not an option key of ${trigger.fieldKey}`,
          );
        }
        if (
          trigger.crosses &&
          field &&
          familyOf(trigger.fieldKey) !== "number"
        ) {
          error(path, "a threshold needs a number field");
        }
      } else if (trigger.crosses) {
        error(path, "a threshold needs fieldKey");
      }
    }
    if (trigger.type === "schedule") {
      for (const issue of scheduleIssues(
        { ...trigger, days: trigger.days ? [...trigger.days] : undefined },
        "trigger",
      )) {
        error(path, issue);
      }
      if (trigger.target === "project") {
        if (rule.conditions?.conditions.length) {
          error(path, "a schedule that runs once takes no conditions");
        }
        if (rule.actions.some((action) => action.type !== "create_task")) {
          error(path, "a schedule that runs once can only create tasks");
        }
      }
    }
    if (
      trigger.type === "not_started_within" &&
      (!Number.isInteger(trigger.minutes) ||
        trigger.minutes < 1 ||
        trigger.minutes > 10_080)
    ) {
      error(path, "minutes must be a whole number from 1 to 10080");
    }
    for (const key of ruleLabelKeys(rule)) ref(path, "label", labels, key);
    for (const condition of ruleConditions(rule)) {
      if (condition.field === "status") {
        for (const key of condition.columns) ref(path, "column", columns, key);
      }
      if (condition.field === "custom_field") {
        ref(path, "custom field", fields, condition.fieldKey);
        const field = fieldDef.get(condition.fieldKey);
        const ordered =
          condition.op === "between" ||
          (NUMBER_OPS as readonly string[]).includes(condition.op);
        const family = field ? familyOf(condition.fieldKey) : null;
        if (family && !OPS_BY_FAMILY[family].includes(condition.op)) {
          error(path, `${condition.op} doesn't fit a ${field?.type} field`);
        }
        if (
          condition.op === "contains_any" ||
          condition.op === "contains_all" ||
          condition.op === "contains_none"
        ) {
          if (field?.type !== "multi_select" || !condition.values?.length) {
            error(path, `${condition.op} needs multi-select option keys`);
          } else {
            for (const key of condition.values) {
              if (!field.options.some((option) => option.key === key)) {
                error(
                  path,
                  `"${key}" is not an option key of ${condition.fieldKey}`,
                );
              }
            }
          }
        }
        if (condition.op === "within_next" || condition.op === "within_last") {
          if (
            !Number.isInteger(condition.amount) ||
            (condition.amount ?? 0) < 1 ||
            (condition.amount ?? 0) > 3650 ||
            !condition.unit
          ) {
            error(
              path,
              `${condition.op} needs an amount from 1 to 3650 and a unit`,
            );
          } else if (condition.unit === "hours" && family !== "datetime") {
            error(path, "hours need a date-time field");
          }
        }
        if (
          ordered &&
          (!Number.isFinite(Number(condition.value ?? "x")) ||
            (condition.op === "between" &&
              !Number.isFinite(Number(condition.to ?? "x"))))
        ) {
          error(path, `${condition.op} needs numbers to compare with`);
        }
        if (condition.previous && trigger.type !== "custom_field_changed") {
          error(path, "previous needs the custom_field_changed trigger");
        }
        if (
          (condition.op === "equals" || condition.op === "not_equals") &&
          field?.type === "dropdown" &&
          !field.options.some((option) => option.key === condition.value)
        ) {
          error(
            path,
            `"${condition.value}" is not an option key of ${condition.fieldKey}`,
          );
        }
      }
      if (condition.field === "estimate" && !on("estimates")) {
        error(path, 'an estimate condition needs "estimates" on');
      }
    }
    for (const action of rule.actions) {
      if (action.type === "set_status") {
        ref(path, "column", columns, action.column);
        notApproval(path, action.column);
      }
      if (action.type === "move_to_module") {
        ref(path, "module", modules, action.module);
      }
      if (action.type === "notify" && action.roles.length === 0) {
        error(path, "notify needs at least one role");
      }
      if (
        action.type === "set_due_date" &&
        (!Number.isInteger(action.offsetDays) ||
          action.offsetDays < 0 ||
          action.offsetDays > 365)
      ) {
        error(path, "offsetDays must be a whole number from 0 to 365");
      }
      if (action.type === "create_task") {
        // Template columns are never triage, so any of them will do.
        if (action.column) ref(path, "column", columns, action.column);
        notApproval(path, action.column);
        if (
          action.dueInDays !== undefined &&
          (!Number.isInteger(action.dueInDays) ||
            action.dueInDays < 0 ||
            action.dueInDays > 365)
        ) {
          error(path, "dueInDays must be a whole number from 0 to 365");
        }
      }
    }
  });

  // Scheduled automations.
  const scheduled = definition.scheduledAutomations;
  for (const part of ["autoArchive", "autoClose"] as const) {
    const months = scheduled?.[part]?.months;
    if (
      months !== undefined &&
      (!Number.isInteger(months) || months < 1 || months > 12)
    ) {
      error(`scheduledAutomations.${part}`, "months must be 1-12");
    }
  }
  if (scheduled?.autoClose?.enabled) {
    const column = scheduled.autoClose.column;
    if (!column)
      error("scheduledAutomations.autoClose", "needs a cancelled column");
    else if (columnGroup.get(column) !== "cancelled") {
      error(
        "scheduledAutomations.autoClose",
        `"${column}" is not a cancelled column`,
      );
    }
    notApproval("scheduledAutomations.autoClose", column);
  }

  // Request form.
  const form = definition.intakeForm;
  if (form) {
    if ((form.customFields?.length ?? 0) > MAX_FORM_CUSTOM_FIELDS) {
      error("intakeForm.customFields", `at most ${MAX_FORM_CUSTOM_FIELDS}`);
    }
    for (const key of form.customFields ?? []) {
      ref("intakeForm.customFields", "custom field", fields, key);
    }
  }

  // Update reminder.
  const weekday = definition.updateReminder?.weekday;
  if (weekday !== undefined && (weekday < 0 || weekday > 6)) {
    error("updateReminder.weekday", "0 (Sunday) to 6 (Saturday)");
  }

  // Pages.
  const parentOf = new Map(
    (definition.pages ?? []).map((page) => [page.key, page.parent ?? null]),
  );
  const logoOk = (
    path: string,
    logo: { kind: string; value: string } | undefined,
  ) => {
    if (!logo) return;
    if (
      logo.kind === "emoji"
        ? !isSingleEmoji(logo.value)
        : !PAGE_ICON_NAMES.has(logo.value)
    ) {
      error(path, `invalid ${logo.kind} logo "${logo.value}"`);
    }
  };
  (definition.pages ?? []).forEach((page, index) => {
    const path = `pages[${index}]`;
    logoOk(path, page.logo);
    if (page.parent) ref(path, "page", pages, page.parent);
    let depth = 1;
    let current = page.parent ?? null;
    const seen = new Set([page.key]);
    while (current) {
      if (seen.has(current)) {
        error(path, "parent chain loops");
        break;
      }
      seen.add(current);
      depth += 1;
      current = parentOf.get(current) ?? null;
    }
    if (depth > PAGE_LIMITS.depth)
      error(path, `nested deeper than ${PAGE_LIMITS.depth}`);
    if (page.sections.length === 0) error(path, "needs at least one section");
  });
  (definition.pageTemplates ?? []).forEach((template, index) => {
    logoOk(`pageTemplates[${index}]`, template.logo);
  });

  // Whiteboards.
  (definition.whiteboards ?? []).forEach((board, index) => {
    const path = `whiteboards[${index}]`;
    if (!(BOARD_TEMPLATE_IDS as readonly string[]).includes(board.board)) {
      error(path, `unknown board layout "${board.board}"`);
    }
    if (board.icon !== undefined && !isSingleEmoji(board.icon)) {
      error(path, "icon must be one emoji");
    }
  });

  // Sample data.
  const sample = definition.sample;
  if (sample) {
    const total = sample.tasks.reduce(
      (sum, task) => sum + 1 + (task.subtasks?.length ?? 0),
      0,
    );
    if (total > MAX_SAMPLE_TASKS) {
      error(
        "sample.tasks",
        `${total} tasks; at most ${MAX_SAMPLE_TASKS} including sub-tasks`,
      );
    }
    const cycles = sample.cycles ?? [];
    if (cycles.length > MAX_SAMPLE_CYCLES)
      error("sample.cycles", `at most ${MAX_SAMPLE_CYCLES}`);
    const spans = cycles.map((cycle, index) => {
      if (
        !Number.isInteger(cycle.lengthDays) ||
        cycle.lengthDays < 1 ||
        cycle.lengthDays > 60
      ) {
        error(`sample.cycles[${index}]`, "lengthDays must be 1-60");
      }
      if (
        !Number.isInteger(cycle.startInDays) ||
        Math.abs(cycle.startInDays) > 365
      ) {
        error(
          `sample.cycles[${index}]`,
          "startInDays must be a whole number within 365",
        );
      }
      return [
        cycle.startInDays,
        cycle.startInDays + cycle.lengthDays - 1,
      ] as const;
    });
    spans.forEach(([start, end], index) => {
      spans.slice(index + 1).forEach(([otherStart, otherEnd]) => {
        if (start <= otherEnd && otherStart <= end) {
          error("sample.cycles", "cycles overlap");
        }
      });
    });
    const blocks = new Map<string, string[]>();
    let recurring = 0;
    sample.tasks.forEach((task, index) => {
      const path = `sample.tasks[${index}]`;
      ref(path, "column", columns, task.column);
      notApproval(path, task.column);
      if (lockingColumns.has(task.column)) {
        error(
          path,
          `"${task.column}" locks its tasks; examples must stay removable`,
        );
      }
      for (const label of task.labels ?? []) ref(path, "label", labels, label);
      if (task.priority && !priorities.includes(task.priority)) {
        error(path, `unknown priority "${task.priority}"`);
      }
      for (const offset of [task.startInDays, task.dueInDays]) {
        if (
          offset !== undefined &&
          (!Number.isInteger(offset) || Math.abs(offset) > 365)
        ) {
          error(path, "day offsets are whole numbers within 365");
        }
      }
      if (
        task.startInDays !== undefined &&
        task.dueInDays !== undefined &&
        task.startInDays > task.dueInDays
      ) {
        error(path, "starts after it is due");
      }
      if (task.isMilestone && task.dueInDays === undefined) {
        error(path, "a milestone needs dueInDays");
      }
      if (
        task.estimateValue !== undefined &&
        !estimateValues.has(task.estimateValue)
      ) {
        error(
          path,
          `estimateValue "${task.estimateValue}" is not an estimate value`,
        );
      }
      if (task.module !== undefined) {
        ref(path, "module", modules, task.module);
        if (!on("modules")) error(path, 'a module needs "modules" on');
      }
      if (
        task.cycle !== undefined &&
        !(
          Number.isInteger(task.cycle) &&
          task.cycle >= 0 &&
          task.cycle < cycles.length
        )
      ) {
        error(path, `cycle ${task.cycle} is not an index of sample.cycles`);
      }
      checkFieldValues(path, task.customFields);
      for (const relation of task.relations ?? []) {
        ref(path, "sample task", samples, relation.to);
        if (relation.to === task.key)
          error(path, "a task can't relate to itself");
        if (relation.type === "blocks") {
          blocks.set(task.key, [...(blocks.get(task.key) ?? []), relation.to]);
        }
      }
      if (task.recurrence) {
        recurring += 1;
        checkRecurrence(`${path}.recurrence`, task.recurrence);
      }
    });
    if (recurring > 3)
      warn("sample.tasks", "keep recurrence to a few sample tasks");
    // "blocks" must not loop.
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (key: string): boolean => {
      if (done.has(key)) return false;
      if (visiting.has(key)) return true;
      visiting.add(key);
      const loops = (blocks.get(key) ?? []).some(visit);
      visiting.delete(key);
      done.add(key);
      return loops;
    };
    for (const key of blocks.keys()) {
      if (visit(key)) {
        error("sample.tasks", "blocks relations form a loop");
        break;
      }
    }
  }
}

/** Whether a recurring task names at least one checklist. */
function recurringHasInspections(definition: ProjectTemplate): boolean {
  return (definition.recurringTasks ?? []).some(
    (task) => (task.inspections?.length ?? 0) > 0,
  );
}

/** Whether the template has an open column a task can start in. */
function resolvedEntryOpen(definition: ProjectTemplate): boolean {
  return definition.columns.some(
    (column) =>
      column.group === "backlog" ||
      column.group === "unstarted" ||
      column.group === "started",
  );
}

function checkLocale(
  definition: ProjectTemplate,
  resolved: ReturnType<typeof resolveTemplate>,
  locale: string,
  error: Report,
) {
  const fail = (path: string, message: string) => error(path, message, locale);
  const refs = placeholderRefs();
  const { t } = resolved;
  const caseless = (values: string[]) =>
    duplicates(values.map((value) => value.toLocaleLowerCase(locale)));

  for (const part of ["name", "pitch", "description"] as const) {
    if (!resolved[part].trim()) fail(part, "is empty");
  }

  // Columns: slugs non-empty, unique, not virtual statuses.
  resolved.columns.forEach((column, index) => {
    if (!column.slug)
      fail(`columns[${index}]`, `"${column.name}" has no letters or digits`);
    if ((VIRTUAL_STATUSES as readonly string[]).includes(column.slug)) {
      fail(
        `columns[${index}]`,
        `"${column.name}" slugs to reserved "${column.slug}"`,
      );
    }
  });
  for (const slug of duplicates(resolved.columns.map((c) => c.slug))) {
    fail("columns", `two columns slug to "${slug}"`);
  }

  // Labels.
  resolved.labels.forEach((label, index) => {
    if (!label.name) fail(`labels[${index}]`, "empty name");
    if (label.name.length > MAX_LABEL_NAME) {
      fail(
        `labels[${index}]`,
        `"${label.name}" is longer than ${MAX_LABEL_NAME}`,
      );
    }
  });
  for (const name of caseless(resolved.labels.map((l) => l.name))) {
    fail("labels", `two labels named "${name}"`);
  }

  // Custom fields.
  resolved.fields.forEach((field, index) => {
    const path = `customFields[${index}]`;
    const created = createCustomFieldBody.safeParse({
      projectId: "project",
      name: field.name,
      type: field.type,
      required: field.required,
      ...(field.defaultValue !== null
        ? { defaultValue: field.defaultValue }
        : {}),
      ...(field.options ? { options: field.options } : {}),
    });
    if (!created.success) fail(path, zodMessage(created.error));
    const caps = updateCustomFieldBody.safeParse({
      name: field.name,
      ...(field.options ? { options: field.options } : {}),
    });
    if (!caps.success) fail(path, zodMessage(caps.error));
    if (field.options) {
      if (field.options.some((option) => !option.trim()))
        fail(path, "an empty option");
      for (const option of duplicates(field.options)) {
        fail(path, `option "${option}" twice`);
      }
    }
    if (field.required && !field.defaultValue?.trim()) {
      fail(path, "a required field needs a non-empty default");
    }
  });
  for (const name of caseless(resolved.fields.map((f) => f.name))) {
    fail("customFields", `two fields named "${name}"`);
  }

  // Estimate.
  if (resolved.estimate) {
    const values = resolved.estimate.points.map((point) => point.rawText);
    const parsed = createEstimateBody.safeParse({
      name: resolved.estimate.name,
      type: resolved.estimate.type,
      values,
    });
    if (!parsed.success) fail("estimate", zodMessage(parsed.error));
    const checked = validateEstimateValues(resolved.estimate.type, values);
    if (!checked.ok) {
      for (const issue of checked.errors) {
        fail(
          "estimate.values",
          issue.index >= 0
            ? `"${values[issue.index]}": ${issue.code}`
            : issue.code,
        );
      }
    }
  }

  // Modules.
  (definition.modules ?? []).forEach((module, index) => {
    const parsed = createModuleBody.safeParse({
      name: t(module.name),
      ...(module.description ? { description: t(module.description) } : {}),
      ...(module.status ? { status: module.status } : {}),
    });
    if (!parsed.success) fail(`modules[${index}]`, zodMessage(parsed.error));
  });
  for (const name of caseless(
    (definition.modules ?? []).map((m) => t(m.name).trim()),
  )) {
    fail("modules", `two modules named "${name}"`);
  }

  // Task templates.
  const templates = buildTaskTemplates(resolved, refs);
  templates.forEach(({ position: _position, ...template }, index) => {
    const parsed = createTemplateBody.safeParse({
      projectId: "project",
      ...template,
    });
    if (!parsed.success)
      fail(`taskTemplates[${index}]`, zodMessage(parsed.error));
  });
  for (const name of caseless(templates.map((template) => template.name))) {
    fail("taskTemplates", `two task templates named "${name}"`);
  }

  // Views.
  const viewNames: string[] = [];
  (definition.views ?? []).forEach((view, index) => {
    const path = `views[${index}]`;
    const built = buildView(resolved, view, refs);
    viewNames.push(built.name);
    const parsed = createViewBody.safeParse({
      workspaceId: "workspace",
      projectId: "project",
      name: built.name,
      description: built.description,
      access: built.access,
      filters: { root: built.filters.root, archived: built.filters.archived },
      display: built.display,
      displayProperties: built.displayProperties,
    });
    if (!parsed.success) {
      fail(path, zodMessage(parsed.error));
      return;
    }
    try {
      assertViewFilters(built.filters, {
        scope: "project",
        workspaceId: "workspace",
        userId: refs.userId,
      });
      assertViewDisplay(built.display, "project");
      assertViewDisplayProperties(built.displayProperties, "project");
    } catch (caught) {
      fail(path, errorMessage(caught));
    }
  });
  for (const name of caseless(viewNames))
    fail("views", `two views named "${name}"`);

  // Automation rules.
  (definition.automationRules ?? []).forEach((rule, index) => {
    const path = `automationRules[${index}]`;
    const built = buildRule(resolved, rule, refs);
    if (!built) return;
    const parsed = createAutomationRuleBody.safeParse(built);
    if (!parsed.success) fail(path, zodMessage(parsed.error));
    for (const action of built.actions) {
      for (const text of actionTexts(action)) {
        const unknown = unknownTemplateVariables(text);
        if (unknown.length > 0) {
          fail(
            path,
            `unknown variable ${unknown.map((name) => `{{${name}}}`).join(", ")}`,
          );
        }
      }
    }
  });

  // Request form.
  const form = buildIntakeForm(resolved, refs);
  if (form) {
    if ((form.title ?? "").length > MAX_FORM_TITLE)
      fail("intakeForm.title", `longer than ${MAX_FORM_TITLE}`);
    if ((form.intro ?? "").length > MAX_FORM_INTRO)
      fail("intakeForm.intro", `longer than ${MAX_FORM_INTRO}`);
    if ((form.confirmationMessage ?? "").length > MAX_FORM_CONFIRMATION) {
      fail(
        "intakeForm.confirmationMessage",
        `longer than ${MAX_FORM_CONFIRMATION}`,
      );
    }
  }

  // Pages and page templates.
  buildPages(resolved).forEach((page, index) => {
    const path = `pages[${index}]`;
    const parsed = createPageBody.safeParse({
      title: page.title,
      content: page.markdown,
      ...(page.logoKind
        ? { logoKind: page.logoKind, logoValue: page.logoValue }
        : {}),
      isFullWidth: page.isFullWidth,
    });
    if (!parsed.success) fail(path, zodMessage(parsed.error));
    if (!page.title) fail(path, "empty title");
    if (Buffer.byteLength(page.markdown) > PAGE_LIMITS.markdownBytes) {
      fail(path, "markdown over 1 MiB");
    }
    try {
      buildPageContent(markdownToJson(page.markdown));
    } catch (caught) {
      fail(path, errorMessage(caught));
    }
  });
  const pageTemplates = buildPageTemplates(resolved);
  pageTemplates.forEach((template, index) => {
    const path = `pageTemplates[${index}]`;
    if (!template.name || template.name.length > PAGE_LIMITS.titleLength) {
      fail(path, `name must be 1-${PAGE_LIMITS.titleLength} characters`);
    }
  });
  for (const name of caseless(pageTemplates.map((template) => template.name))) {
    fail("pageTemplates", `two page templates named "${name}"`);
  }
  (definition.pageTemplates ?? []).forEach((template, index) => {
    if (!sectionsMarkdown(resolved, template.sections)) {
      fail(`pageTemplates[${index}]`, "empty content");
    }
  });

  // Whiteboards.
  (definition.whiteboards ?? []).forEach((board, index) => {
    const parsed = createWhiteboardBody.safeParse({
      projectId: "project",
      title: t(board.title),
      ...(board.icon ? { icon: board.icon } : {}),
    });
    if (!parsed.success)
      fail(`whiteboards[${index}]`, zodMessage(parsed.error));
  });

  // Inspection checklists: the real request schema and normalizer.
  const checklistNames: string[] = [];
  buildInspectionChecklists(resolved).forEach((checklist, index) => {
    const path = `inspectionChecklists[${index}]`;
    checklistNames.push(checklist.body.name);
    const parsed = createChecklistBody.safeParse(checklist.body);
    if (!parsed.success) {
      fail(path, zodMessage(parsed.error));
      return;
    }
    try {
      normalizeSections(parsed.data.sections);
    } catch (caught) {
      fail(path, errorMessage(caught));
    }
  });
  for (const name of caseless(checklistNames)) {
    fail("inspectionChecklists", `two checklists named "${name}"`);
  }

  // Anchor date.
  if (definition.anchorDate) {
    const label = t(definition.anchorDate.label).trim();
    if (!label || label.length > MAX_ANCHOR_LABEL) {
      fail("anchorDate.label", `must be 1-${MAX_ANCHOR_LABEL} characters`);
    }
    const hint = definition.anchorDate.hint
      ? t(definition.anchorDate.hint)
      : "";
    if (hint.length > MAX_ANCHOR_HINT) {
      fail("anchorDate.hint", `longer than ${MAX_ANCHOR_HINT}`);
    }
  }

  // Recurring tasks.
  for (const task of planRecurringTasks(resolved, "2026-01-15")) {
    for (const title of [task.title, ...task.subtasks]) {
      if (!title || title.length > 500) {
        fail(`recurringTasks.${task.key}`, "titles must be 1-500 characters");
      }
    }
  }

  // Sample data.
  const plan = planSampleData(resolved, "2026-01-15");
  plan.tasks.forEach((task) => {
    if (!task.title || task.title.length > 500) {
      fail(`sample.tasks.${task.key}`, "title must be 1-500 characters");
    }
  });
  plan.cycles.forEach((cycle, index) => {
    const parsed = createCycleBody.safeParse({
      name: cycle.name,
      startDate: cycle.startDate,
      endDate: cycle.endDate,
    });
    if (!parsed.success)
      fail(`sample.cycles[${index}]`, zodMessage(parsed.error));
  });
}
