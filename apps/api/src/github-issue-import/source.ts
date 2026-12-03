import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { Octokit } from "octokit";
import db from "../database";
import { integrationTable } from "../database/schema";
import { ImportFailure } from "../import-run/failure";
import {
  type GitHubConfig,
  hasVerifiedGitHubBinding,
} from "../plugins/github/config";
import { getVerifiedInstallationOctokit } from "../plugins/github/utils/github-app";
import { boundedGithubFetch } from "../utils/bounded-github-fetch";
import {
  type GithubReader,
  type GithubRepository,
  probeRepository,
} from "./reader";

// Where an import reads from: the project's GitHub connection, or a
// personal access token typed in for this one import. The token lives in
// the reader for as long as the run and nowhere else.

export type GithubImportSource = {
  reader: GithubReader;
  repository: GithubRepository;
  /** `owner/name`, as GitHub writes it now. */
  nameWithOwner: string;
  repositoryId: number;
  /**
   * The project's connection when it is to this very repository: imported
   * tasks are linked to their issues, like tasks the sync creates.
   */
  linkIntegrationId: string | null;
  /** The project syncs to another repository: new tasks open issues there. */
  syncsElsewhere: boolean;
};

type Connection = { id: string; config: GitHubConfig };

async function loadConnection(projectId: string): Promise<Connection | null> {
  const integration = await db.query.integrationTable.findFirst({
    where: and(
      eq(integrationTable.projectId, projectId),
      eq(integrationTable.type, "github"),
    ),
  });
  if (!integration?.isActive) return null;
  let config: GitHubConfig;
  try {
    config = JSON.parse(integration.config);
  } catch {
    return null;
  }
  if (!hasVerifiedGitHubBinding(config) || !config.installationId) return null;
  return { id: integration.id, config };
}

function badRequest(message: string) {
  return new HTTPException(400, { message });
}

/**
 * Opens the source and checks it once, so a wrong token or a missing
 * connection is answered at once rather than as a failed run.
 */
export async function openGithubSource(
  projectId: string,
  input: { token?: string; repository?: string },
): Promise<GithubImportSource> {
  const connection = await loadConnection(projectId);

  if (!input.token) {
    if (!connection) {
      throw badRequest(
        "This project has no working GitHub connection. Connect a repository, or use an access token.",
      );
    }
    let reader: GithubReader;
    try {
      reader = await getVerifiedInstallationOctokit(connection.config, true);
    } catch {
      throw new HTTPException(502, {
        message:
          "The connected repository could not be verified. Check the GitHub connection and try again.",
      });
    }
    const repository = {
      owner: connection.config.repositoryOwner,
      name: connection.config.repositoryName,
    };
    return {
      reader,
      repository,
      nameWithOwner: `${repository.owner}/${repository.name}`,
      repositoryId: connection.config.repositoryId as number,
      linkIntegrationId: connection.id,
      syncsElsewhere: false,
    };
  }

  const [owner = "", name = ""] = (input.repository ?? "").split("/");
  const repository = { owner, name };
  // Same bounded transport as the connection's imports: GitHub's API host
  // only, no redirects, a size cap and a timeout on every request.
  const reader: GithubReader = new Octokit({
    auth: input.token,
    throttle: { enabled: false },
    retry: { enabled: false },
    request: { fetch: boundedGithubFetch, timeout: 10_000 },
  });
  let found: Awaited<ReturnType<typeof probeRepository>>;
  try {
    // Asked once: a form waits for this answer.
    found = await probeRepository(reader, repository, { retries: 0 });
  } catch (error) {
    if (error instanceof ImportFailure) throw badRequest(error.message);
    throw error;
  }
  const same = connection?.config.repositoryId === found.databaseId;
  return {
    reader,
    repository,
    nameWithOwner: found.nameWithOwner,
    repositoryId: found.databaseId,
    linkIntegrationId: same && connection ? connection.id : null,
    syncsElsewhere: Boolean(connection) && !same,
  };
}
