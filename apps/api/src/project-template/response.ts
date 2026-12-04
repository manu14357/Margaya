import { CUSTOM_FIELD_TYPES } from "../custom-field/field-types";
import { INSPECTION_FOLLOW_UP_MODES } from "../inspection/types";
import { z } from "../openapi";

// Response schemas of the template routes and the `template` part of the
// created project.

export const appliedTemplateSchema = z
  .object({
    id: z.string(),
    version: z.number().int(),
    locale: z.string().openapi({
      description: "The locale the template's text was written in.",
    }),
    sampleTaskCount: z.number().int(),
    recurringTaskCount: z.number().int().openapi({
      description: "Repeating tasks the template installed.",
    }),
    anchorDate: z.string().nullable().openapi({
      format: "date",
      description:
        "The date example and repeating task dates counted from, for a template that asks for one; otherwise null.",
    }),
    skipped: z
      .array(
        z.object({
          kind: z.enum([
            "label",
            "pageTemplate",
            "automationRule",
            "recurringTask",
          ]),
          key: z.string(),
          reason: z.enum(["permission", "limit", "deleting"]),
        }),
      )
      .openapi({
        description:
          "Parts not created: labels without label:create (and rules that name them), labels being deleted, page templates beyond the workspace limit, repeating tasks without task:create.",
      }),
  })
  .openapi("AppliedProjectTemplate");

const countsSchema = z.object({
  statuses: z.number().int(),
  labels: z.number().int(),
  customFields: z.number().int(),
  views: z.number().int(),
  automationRules: z.number().int(),
  taskTemplates: z.number().int(),
  pages: z.number().int(),
  whiteboards: z.number().int(),
  modules: z.number().int(),
  sampleTasks: z.number().int(),
  recurringTasks: z.number().int(),
});

const repeatSchema = z
  .object({
    frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
    interval: z.number().int(),
    weekdays: z.array(z.number().int()).nullable(),
    monthDay: z.number().int().nullable(),
    monthWeek: z.number().int().nullable(),
    monthWeekday: z.number().int().nullable(),
    skipNonWorkingDays: z.boolean(),
    trigger: z.enum(["completion", "schedule"]),
  })
  .openapi("ProjectTemplateRepeat");

export const projectTemplateSummarySchema = z
  .object({
    id: z.string(),
    version: z.number().int(),
    categories: z.array(z.string()).openapi({
      description: "Category ids; the first is the primary one.",
    }),
    featured: z.boolean(),
    icon: z.string().openapi({ description: "A project icon name." }),
    name: z.string(),
    pitch: z.string(),
    description: z.string(),
    suggestedKey: z.string(),
    suggestedVisibility: z.enum(["open", "restricted"]),
    counts: countsSchema,
    hasSampleData: z.boolean(),
  })
  .openapi("ProjectTemplateSummary");

export const projectTemplateCategorySchema = z
  .object({
    id: z.string(),
    icon: z.string(),
    name: z.string(),
    description: z.string(),
  })
  .openapi("ProjectTemplateCategory");

export const projectTemplateCatalogSchema = z
  .object({
    revision: z.string().openapi({
      description: "Changes whenever a template does; also the ETag's base.",
    }),
    locale: z.string(),
    categories: z.array(projectTemplateCategorySchema),
    templates: z.array(projectTemplateSummarySchema),
  })
  .openapi("ProjectTemplateCatalog");

export const projectTemplatePreviewSchema = projectTemplateSummarySchema
  .extend({
    projectDescription: z.string().nullable(),
    features: z.record(z.string(), z.boolean()).openapi({
      description: "Feature switches the project starts with.",
    }),
    statuses: z.array(
      z.object({
        name: z.string(),
        group: z.enum([
          "backlog",
          "unstarted",
          "started",
          "completed",
          "cancelled",
          "triage",
        ]),
        requiresApproval: z.boolean().openapi({
          description: "Tasks enter only with an approved approval record.",
        }),
        locksTasks: z.boolean().openapi({
          description: "Tasks in this closed column are read-only.",
        }),
      }),
    ),
    labels: z.array(z.object({ name: z.string(), color: z.string() })),
    customFields: z.array(
      z.object({
        name: z.string(),
        type: z.enum(CUSTOM_FIELD_TYPES),
        required: z.boolean(),
        options: z.array(z.string()).nullable(),
      }),
    ),
    estimate: z
      .object({
        name: z.string(),
        type: z.enum(["points", "categories", "time"]),
        values: z.array(z.string()),
      })
      .nullable(),
    modules: z.array(z.string()),
    taskTemplates: z.array(z.string()),
    repeatingTaskTemplates: z.array(z.string()).openapi({
      description: "Task templates whose tasks repeat when used.",
    }),
    views: z.array(z.object({ name: z.string(), layout: z.string() })),
    automations: z.array(
      z.object({
        name: z.string(),
        trigger: z.string(),
        actions: z.array(z.string()),
      }),
    ),
    scheduledAutomations: z.object({
      autoArchive: z.boolean(),
      autoClose: z.boolean(),
      cycleRollover: z.boolean(),
      flowAlerts: z.boolean(),
    }),
    intakeForm: z.boolean().openapi({
      description: "Whether a request form is set up (always created off).",
    }),
    anchorDate: z
      .object({
        label: z.string(),
        hint: z.string().nullable(),
        defaultInDays: z.number().int(),
      })
      .nullable()
      .openapi({
        description:
          "A date the template asks for at creation (e.g. a launch date); example and repeating task dates count from it. Null when it has none.",
      }),
    recurringTasks: z
      .array(
        z.object({
          title: z.string(),
          status: z.string(),
          dueInDays: z.number().int().openapi({
            description:
              "The first instance's due date, in days from the anchor date (else today).",
          }),
          repeat: repeatSchema,
        }),
      )
      .openapi({
        description:
          "Repeating tasks the project starts with (unless left out), whether or not example tasks are added.",
      }),
    inspectionChecklists: z
      .array(
        z.object({
          name: z.string(),
          itemCount: z.number().int(),
          followUpMode: z.enum(INSPECTION_FOLLOW_UP_MODES),
          runsOn: z.array(z.string()).openapi({
            description:
              "Titles of the repeating tasks whose every occurrence gets a fresh run of it.",
          }),
        }),
      )
      .openapi({
        description:
          "Inspection checklists the project starts with (inspections on).",
      }),
    pages: z.array(z.string()),
    whiteboards: z.array(z.string()),
    sampleTasks: z.array(
      z.object({
        title: z.string(),
        status: z.string(),
        priority: z.string(),
        labels: z.array(z.string()),
      }),
    ),
  })
  .openapi("ProjectTemplatePreview");

export const workspaceStarterSchema = z
  .object({
    id: z.string(),
    version: z.number().int(),
    icon: z.string(),
    name: z.string(),
    description: z.string(),
    projects: z.array(
      z.object({
        templateId: z.string(),
        key: z.string(),
        name: z.string(),
        icon: z.string(),
        visibility: z.enum(["open", "restricted"]),
      }),
    ),
  })
  .openapi("WorkspaceStarter");

export const workspaceStarterListSchema = z
  .object({ starters: z.array(workspaceStarterSchema) })
  .openapi("WorkspaceStarterList");

export const removedSampleDataSchema = z
  .object({
    removedTaskCount: z.number().int(),
    trashBatchId: z.string().nullable().openapi({
      description:
        "The trash batch holding the removed tasks; restoring it brings them back. Null when nothing was left to remove.",
    }),
  })
  .openapi("RemovedSampleData");
