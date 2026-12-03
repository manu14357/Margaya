import { jiraImportOptions } from "../jira-import/schema";
import { z } from "../openapi";

export const jiraExportOptions = jiraImportOptions.extend({
  importHistory: z.boolean().default(true).openapi({
    description:
      "Import each issue's change history as activity marked as imported, with its original author and time. Needs workspace:manage_settings; skipped with a warning otherwise. Only JSON exports carry history.",
  }),
});

export type JiraExportOptions = z.infer<typeof jiraExportOptions>;

/** The options travel in the address: keep them well inside its limits. */
const MAX_OPTIONS_CHARS = 4000;

export const jiraExportQuery = z.object({
  dryRun: z.enum(["true", "false"]).optional().openapi({
    description:
      "`true` reads everything and writes nothing: the report says what a real run would create, and lists the file's statuses and priorities with a suggested match. Default false.",
  }),
  fileName: z.string().max(255).optional().openapi({
    description: "The file's name, shown in the import history.",
  }),
  options: z.string().max(MAX_OPTIONS_CHARS).optional().openapi({
    description:
      'The import options as JSON text, at most 4,000 characters, for example `{"mode":"update","statusMap":{"In Review":"in-review"}}`: `statusMap` (status name → column slug, or `planned`), `priorityMap` (priority name → a Margaya priority), `mode` (skip or update), `issueTypeAsLabel`, `importComments`, `importHistory`, `sprintsAsCycles` and `componentsAsModules`. Statuses and priorities left out use the suggested match, so only the changed ones need sending.',
  }),
});

/** The options of a request, or null when they can't be read. */
export function readJiraExportOptions(
  text: string | undefined,
): JiraExportOptions | null {
  let raw: unknown = {};
  if (text) {
    try {
      raw = JSON.parse(text);
    } catch {
      return null;
    }
  }
  const parsed = jiraExportOptions.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
