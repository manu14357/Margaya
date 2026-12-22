import { APP_KEYS } from "@margaya/apps";
import { z } from "../openapi";
import { ALLOW_LIST_PROVIDERS } from "./allow-list";

// Request schemas of the AI routes (ai/index.ts).

const workspaceId = z.string().min(1).openapi({ description: "Workspace ID" });

export const aiAvailabilityQuery = z.object({
  workspaceId,
  projectId: z.string().min(1).optional().openapi({
    description: "Also answer for this project's AI switch.",
  }),
});

export const aiWorkspaceQuery = z.object({ workspaceId });

const MAX_CAP_MICROS = 1_000_000_000_000; // one million dollars
const MAX_DAILY_TOKENS = 1_000_000_000;
const MAX_MODEL_NAME = 200;
const MAX_ALLOWED_MODELS = 50;
export const MAX_RETENTION_DAYS = 3650;

const dataRoute = z.enum(["local", "blocked"]);
const retentionDays = z
  .number()
  .int()
  .min(1)
  .max(MAX_RETENTION_DAYS)
  .nullable()
  .optional();

export const updateAiSettingsBody = z
  .strictObject({
    workspaceId,
    enabled: z.boolean().optional().openapi({
      description: "Opt the workspace in to AI (the instance must allow it).",
    }),
    monthlyCapMicros: z
      .number()
      .int()
      .min(0)
      .max(MAX_CAP_MICROS)
      .nullable()
      .optional()
      .openapi({
        description:
          "Monthly spend cap in micro-dollars (1,000,000 = $1) by list price; null removes it. Calls are refused with AI_BUDGET_EXCEEDED once reached.",
      }),
    userDailyCapTokens: z
      .number()
      .int()
      .min(0)
      .max(MAX_DAILY_TOKENS)
      .nullable()
      .optional()
      .openapi({
        description:
          "Tokens (input plus output) each person may use per UTC day; null removes the cap.",
      }),
    requireApprovalForWrites: z.boolean().optional().openapi({
      description: "AI changes always wait for a person's approval.",
    }),
    holdCrossProjectWrites: z.boolean().optional().openapi({
      description:
        "An agent's change that reaches a project other than the one its run started in waits for a person's approval, and chat Autopilot leaves such plans for review. Rights are unchanged; this only adds the approval step.",
    }),
    includeRestricted: z.boolean().optional().openapi({
      description:
        "Let AI read restricted projects (for people who can see them). Their data then only goes where the instance allows restricted data.",
    }),
    localOnly: z.boolean().optional().openapi({
      description: "Send every AI call to the instance's local model.",
    }),
    redactPii: z.boolean().optional().openapi({
      description:
        "Replace emails, phone numbers, card numbers and tokens with placeholders before cloud calls.",
    }),
    autoTranslateComments: z.boolean().optional().openapi({
      description:
        "Translate comments written in another language for each reader without a click. Off by default; translations are cached per comment and language.",
    }),
    embeddingsEnabled: z.boolean().optional().openapi({
      description:
        "Semantic search: embed tasks, pages and comments so Ask and the duplicate check also find work by meaning, not only by words. Needs the server's embeddings endpoint and pgvector on its database (409 otherwise). Turning it off deletes the workspace's embeddings; full-text search always keeps working.",
    }),
    webSearchEnabled: z.boolean().optional().openapi({
      description:
        "Let Ask search the web when someone turns it on for a question. Only the question is sent to the instance's search provider, never workspace content. Works only when the instance has a search provider.",
    }),
    storeConversations: z.boolean().optional().openapi({
      description:
        "Keep Ask conversations on the server so people can reopen, rename and pin them on any device. Off by default: conversations then stay in the browser. While off, stored conversations are neither listed nor written.",
    }),
    allowAutopilot: z.boolean().optional().openapi({
      description:
        "Let chat apply AI-proposed changes without a review step. Changes are still recorded and can be undone.",
    }),
    allowedProviders: z
      .array(z.enum(ALLOW_LIST_PROVIDERS))
      .min(1)
      .max(ALLOW_LIST_PROVIDERS.length)
      .nullable()
      .optional()
      .openapi({
        description:
          'The providers AI calls may go to; "local" is the instance\'s own endpoint. A filter over what the instance offers, so it can only narrow: calls to any other provider are refused with AI_ROUTE_BLOCKED. null removes the list.',
      }),
    allowedModels: z
      .array(z.string().trim().min(1).max(MAX_MODEL_NAME))
      .min(1)
      .max(MAX_ALLOWED_MODELS)
      .nullable()
      .optional()
      .openapi({
        description:
          "The model names AI calls may use, as the settings list them. When a feature's usual model is not on the list, another listed model of the same provider is used; with none, the call is refused with AI_ROUTE_BLOCKED. null removes the list.",
      }),
    dataRoutes: z
      .strictObject({
        public: dataRoute.optional(),
        private: dataRoute.optional(),
        restricted: dataRoute.optional(),
      })
      .optional()
      .openapi({
        description:
          'A stricter destination per kind of data than the instance\'s: "local" (the local model only) or "blocked" (never sent). Kinds left out follow the instance. The stricter of instance and workspace always wins. Replaces the whole object; {} removes every route. "local" needs the instance\'s local model (409 otherwise).',
      }),
    disabledApps: z
      .array(z.enum(APP_KEYS))
      .max(APP_KEYS.length)
      .optional()
      .transform((apps) => apps && [...new Set(apps)])
      .openapi({
        description:
          "Apps to switch AI off for. Their AI features are hidden and refused with AI_DISABLED, and the assistant no longer reads their records. Replaces the whole list; [] switches AI on for every app.",
      }),
    runRetentionDays: retentionDays.openapi({
      description:
        "Delete finished agent runs, with their steps and approvals, this many days after they were queued. null keeps them. Changes of a deleted run can no longer be undone from the run.",
    }),
    promptRetentionDays: retentionDays.openapi({
      description:
        "Clear the request text and the model's text that runs keep when the instance stores prompts, this many days after the run was queued; the run itself stays. null keeps them.",
    }),
    conversationRetentionDays: retentionDays.openapi({
      description:
        "Delete stored Ask conversations this many days after their last change, pinned ones too. null keeps them.",
    }),
    key: z
      .object({
        provider: z.enum(["anthropic", "openai_compatible"]),
        apiKey: z.string().trim().min(8).max(512),
      })
      .nullable()
      .optional()
      .openapi({
        description:
          "The workspace's own provider key, sealed on the server and never returned; null removes it. Only when the instance allows workspace keys.",
      }),
  })
  .openapi("UpdateAiSettings");

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD")
  .optional();

export const aiUsageQuery = z.object({
  workspaceId,
  from: isoDate.openapi({
    description: "First day (UTC, inclusive). Default: the 1st of this month.",
  }),
  to: isoDate.openapi({
    description: "Last day (UTC, inclusive). Default: today.",
  }),
});

export const instanceAiUsageQuery = aiUsageQuery.omit({ workspaceId: true });

export const instanceAiTestBody = z
  .strictObject({
    target: z.enum(["cloud", "local", "speech"]).optional().openapi({
      description:
        "Which endpoint to test: the cloud provider (default), the local model, or the speech-to-text endpoint (sent one second of silence).",
    }),
  })
  .openapi("InstanceAiTest");
