import type { AppKey } from "@margaya/apps";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import { requireAiEnabled } from "../ai/access";
import { aiOnForApp } from "../ai/apps";
import { AiError } from "../ai/errors";
import { aiCompleteJson } from "../ai/gateway";
import { buildSystemPrompt } from "../ai/prompt";
import { loadWorkspaceAiPolicy } from "../ai/workspace-settings";
import { userLocale } from "../ai-translate/locale";
import { yesNoWordsOf } from "../record-import/yes-no";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { appDisabledError, enabledWorkspaceApps } from "../workspace-app/gate";
import {
  IMPORT_KIND_INFO,
  IMPORT_KINDS,
  type ImportKind,
  importTargets,
} from "./import-kinds";
import {
  applyMatches,
  applyValues,
  type ColumnMatch,
  MATCH_INSTRUCTIONS,
  MATCH_JSON,
  matchByCode,
  matchMessage,
  matchValues,
  type SourceColumn,
  VALUE_INSTRUCTIONS,
  VALUE_JSON,
  type ValueMatch,
  valueMessage,
} from "./import-match";

const isKind = (value: string | undefined): value is ImportKind =>
  (IMPORT_KINDS as readonly string[]).includes(value ?? "");

/**
 * The app a file counts for: the first of its apps that is on and may use
 * AI. Null when it belongs to none (assets are part of every workspace).
 */
async function appOfImport(
  workspaceId: string,
  kind: ImportKind,
): Promise<AppKey | null> {
  const { apps } = IMPORT_KIND_INFO[kind];
  const [first] = apps;
  if (!first) return null;
  const enabled = await enabledWorkspaceApps(workspaceId);
  const on = apps.filter((app) => enabled.includes(app));
  if (on.length === 0) throw appDisabledError(first);
  const policy = await loadWorkspaceAiPolicy(workspaceId);
  const app = on.find((one) => aiOnForApp(policy, one));
  if (!app) {
    throw new AiError("AI_DISABLED", "AI is turned off for this app");
  }
  return app;
}

/**
 * The gate of `/{workspaceId}/imports/{kind}/…`: the import's own right, its
 * app and AI for that app. Reads the raw path: middleware runs before the
 * validators.
 */
export async function importAccess(c: Context, next: Next) {
  const kind = c.req.param("kind");
  if (!isKind(kind)) {
    throw new HTTPException(400, { message: "Unknown kind of import" });
  }
  return requireWorkspacePermission(IMPORT_KIND_INFO[kind].permission)(
    c,
    async () => {
      const app = await appOfImport(c.get("workspaceId") as string, kind);
      c.set("importApp", app);
      await requireAiEnabled(app)(c, next);
    },
  );
}

/**
 * Which column of a file is which column of the import, and which word is
 * which choice. Only reads; the file itself never comes here.
 */
export async function matchImport(
  caller: { workspaceId: string; userId: string },
  app: AppKey | null,
  kind: ImportKind,
  columns: SourceColumn[],
) {
  const { workspaceId, userId } = caller;
  const namesOnly = IMPORT_KIND_INFO[kind].namesOnly === true;
  const targets = await importTargets(workspaceId, kind);
  const locale = await userLocale(userId);
  let usedAi = false;
  const ask = async (
    instructions: string,
    content: string,
    jsonSchema: Record<string, unknown>,
    lines: number,
  ) => {
    usedAi = true;
    const { value } = await aiCompleteJson<unknown>({
      workspaceId,
      userId,
      feature: "import_assist",
      app,
      tier: "fast",
      system: buildSystemPrompt({ instructions, locale }),
      messages: [{ role: "user", content }],
      jsonSchema,
      maxTokens: 300 + lines * 40,
      effort: "low",
    });
    return value;
  };

  let matches: ColumnMatch[] = matchByCode(columns, targets);
  const taken = new Set(matches.flatMap((one) => one.target ?? []));
  const free = targets.filter((target) => !taken.has(target.key));
  const open = matches.filter((one) => !one.target && one.header.trim());
  if (open.length > 0 && free.length > 0) {
    const refs = new Map(
      open.map((one, index) => [`C${index + 1}`, one.index] as const),
    );
    const value = await ask(
      MATCH_INSTRUCTIONS,
      matchMessage(
        [...refs].flatMap(([ref, index]) => {
          const column = columns[index];
          return column ? [{ ref, column }] : [];
        }),
        free,
        namesOnly,
      ),
      MATCH_JSON,
      open.length,
    );
    matches = applyMatches(
      value,
      matches,
      refs,
      new Set(free.map((target) => target.key)),
    );
  }

  const words = yesNoWordsOf(locale);
  let values: ValueMatch[] = matches.flatMap((match) => {
    const target = targets.find((one) => one.key === match.target);
    const column = columns[match.index];
    return target && column ? matchValues(target, column.values, words) : [];
  });
  // A people file's cells stay here, words of fixed choices too: a custom
  // field's yes or no, or a skill level, says something about a person.
  const unread = namesOnly ? [] : values.filter((one) => !one.to);
  if (unread.length > 0) {
    const refs = new Map(
      unread.map((one, index) => [`V${index + 1}`, one] as const),
    );
    const value = await ask(
      VALUE_INSTRUCTIONS,
      valueMessage(
        [...refs].map(([ref, match]) => ({ ref, match })),
        targets,
      ),
      VALUE_JSON,
      unread.length,
    );
    values = applyValues(value, values, refs, targets);
  }

  return {
    columns: matches,
    values,
    targets: targets.map((target) => ({
      key: target.key,
      // A custom field's key is an id; its name is what people know.
      label: target.key.startsWith("field_")
        ? (target.aliases[0] ?? target.key)
        : target.key,
      required: target.required,
      options: target.yesNo ? ["true", "false"] : [...(target.options ?? [])],
    })),
    usedAi,
  };
}
