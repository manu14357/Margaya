import { z } from "../openapi";

export const GITHUB_ISSUE_STATES = ["all", "open", "closed"] as const;

/** `owner/name`, as GitHub writes a repository. */
const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export const githubImportOptions = z.object({
  state: z.enum(GITHUB_ISSUE_STATES).default("all").openapi({
    description: "Which issues to read: all, only open or only closed ones.",
  }),
  mode: z.enum(["skip", "update"]).default("skip").openapi({
    description:
      "What to do with issues imported before (matched by repository and number): skip them, or update them (needs task:update).",
  }),
  importComments: z.boolean().default(true).openapi({
    description:
      "Import comments with their author and time. Needs workspace:manage_settings; skipped with a note otherwise.",
  }),
  milestonesAsCycles: z.boolean().default(true).openapi({
    description:
      "Put the issues of a milestone into a cycle of the same name (created when missing). Needs the project's Cycles feature and cycle:create; otherwise the milestone is named in the description.",
  }),
  statusMap: z
    .object({
      open: z.string().max(100).optional(),
      closed: z.string().max(100).optional(),
      notPlanned: z.string().max(100).optional(),
    })
    .optional()
    .openapi({
      description:
        "Column slug (or `planned`) for open issues, closed issues and issues closed as not planned. States left out use the suggested match.",
    }),
});

export const githubImportBody = z
  .object({
    token: z.string().min(1).max(255).optional().openapi({
      description:
        "A personal access token that can read the repository's issues. It is used for this import only: never stored, logged or returned. Leave it out to read through the project's GitHub connection.",
    }),
    repository: z.string().regex(REPOSITORY).optional().openapi({
      description:
        "`owner/name` of the repository to read. Required with `token`; left out, the connected repository is read.",
      example: "octo-org/website",
    }),
    dryRun: z.boolean().default(false).openapi({
      description:
        "`true` reads everything and writes nothing: the report says what a real run would create.",
    }),
    options: githubImportOptions.default({
      state: "all",
      mode: "skip",
      importComments: true,
      milestonesAsCycles: true,
    }),
  })
  .refine((body) => !body.token || Boolean(body.repository), {
    message: "A token needs the repository to read",
    path: ["repository"],
  })
  .refine((body) => Boolean(body.token) || !body.repository, {
    message: "Reading another repository needs a token",
    path: ["token"],
  });

export type GithubImportOptions = z.infer<typeof githubImportOptions>;
