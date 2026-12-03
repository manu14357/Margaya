import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

export type ImportRun = InferResponseType<
  (typeof client)["import-run"][":id"]["$get"],
  200
>;
export type ImportRunSummary = InferResponseType<
  (typeof client)["import-run"]["project"][":projectId"]["$get"],
  200
>[number];
export type ImportReport = NonNullable<ImportRun["report"]>;
export type ImportRunKind = ImportRun["kind"];

async function runOf(response: Response): Promise<ImportRun> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as ImportRun;
}

/**
 * Starts a page import from a zip of Markdown and HTML files. The file is
 * the raw request body; a dry run reads it and writes nothing.
 */
export async function startPageImport({
  projectId,
  file,
  fileName,
  dryRun,
}: {
  projectId: string;
  file: Blob;
  fileName: string;
  dryRun: boolean;
}) {
  const response = await client["import-run"].pages[":projectId"].$post(
    {
      param: { projectId },
      query: { dryRun: dryRun ? "true" : "false", fileName },
    },
    { init: { body: file } },
  );
  return runOf(response);
}

export type GithubImportInput = InferRequestType<
  (typeof client)["import-run"]["github"][":projectId"]["$post"]
>["json"];

/**
 * Starts an import of a repository's issues: through the project's GitHub
 * connection, or with a token for the repository named with it. The token
 * goes to the server with this request only.
 */
export async function startGithubImport({
  projectId,
  ...json
}: GithubImportInput & { projectId: string }) {
  const response = await client["import-run"].github[":projectId"].$post({
    param: { projectId },
    json,
  });
  return runOf(response);
}

export type JiraExportImportOptions = {
  statusMap?: Record<string, string>;
  priorityMap?: Record<
    string,
    "no-priority" | "low" | "medium" | "high" | "urgent"
  >;
  mode?: "skip" | "update";
  issueTypeAsLabel?: boolean;
  importComments?: boolean;
  importHistory?: boolean;
  sprintsAsCycles?: boolean;
  componentsAsModules?: boolean;
};

/**
 * Starts an import of a JSON or XML export of issues. The file is the raw
 * request body, sent as plain bytes whatever its type; the options travel
 * in the address as JSON text.
 */
export async function startJiraExportImport({
  projectId,
  file,
  fileName,
  dryRun,
  options,
}: {
  projectId: string;
  file: Blob;
  fileName: string;
  dryRun: boolean;
  options: JiraExportImportOptions;
}) {
  const response = await client["import-run"].jira[":projectId"].$post(
    {
      param: { projectId },
      query: {
        dryRun: dryRun ? "true" : "false",
        fileName,
        options: JSON.stringify(options),
      },
    },
    {
      init: {
        body: new Blob([file], { type: "application/octet-stream" }),
      },
    },
  );
  return runOf(response);
}

export async function getImportRun(id: string) {
  const response = await client["import-run"][":id"].$get({ param: { id } });
  return runOf(response);
}

export async function listImportRuns(projectId: string) {
  const response = await client["import-run"].project[":projectId"].$get({
    param: { projectId },
  });
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}
