import { and, eq } from "drizzle-orm";
import { isHandoffIssue } from "../../../coding-agent/marker";
import db from "../../../database";
import {
  columnTable,
  integrationTable,
  projectTable,
  taskTable,
} from "../../../database/schema";
import { claimTaskNumber } from "../../../task/controllers/claim-task-numbers";
import { newTaskLanding } from "../../../task/landing";
import {
  completedAtForInsert,
  PLANNED_STATUS,
  parseStatusInput,
  taskGroupOf,
} from "../../../task/scope";
import { insertTaskActivity } from "../../../task-activity/insert-activity";
import type { GitHubConfig } from "../config";
import { createExternalLink, findExternalLink } from "../services/link-manager";
import { findAllIntegrationsByRepo } from "../services/task-service";
import { githubActor } from "../utils/actor";
import {
  extractIssuePriority,
  extractIssueStatus,
} from "../utils/extract-priority";
import { formatTaskDescriptionFromIssue } from "../utils/format";
import { getGithubApp, githubAppName } from "../utils/github-app";
import { addLabelsToIssue } from "../utils/labels";
import { resolveTargetStatus } from "../utils/resolve-column";

type IssueOpenedPayload = {
  action: string;
  issue: {
    number: number;
    title: string;
    body: string | null;
    html_url: string;
    labels?: Array<string | { name?: string }>;
    user: { login: string } | null;
  };
  installation?: { id: number };
  repository: {
    id: number;
    owner: { login: string };
    name: string;
    full_name: string;
  };
};

export async function handleIssueOpened(payload: IssueOpenedPayload) {
  const githubApp = getGithubApp();
  if (!githubApp) {
    return;
  }

  const { issue, repository } = payload;

  if (isHandoffIssue(issue.body)) return;

  const appName = githubAppName();
  if (appName && issue.user?.login === `${appName}[bot]`) {
    console.log(
      `Issue #${issue.number} was created by the configured GitHub App, skipping task creation`,
    );
    return;
  }

  const integrations = await findAllIntegrationsByRepo(payload);

  if (integrations.length === 0) {
    return;
  }

  for (const integration of integrations) {
    const config = JSON.parse(integration.config) as GitHubConfig;
    const projectId = integration.projectId;

    const priority = extractIssuePriority(issue.labels);
    const status = extractIssueStatus(issue.labels);

    const createdTask = await db.transaction(async (tx) => {
      // Use the same integration lock as resumable imports before checking the
      // link. The task and link must either both commit or both roll back.
      const [current] = await tx
        .select()
        .from(integrationTable)
        .where(eq(integrationTable.id, integration.id))
        .for("update");
      if (!current?.isActive || current.config !== integration.config)
        return null;
      const existingLink = await findExternalLink(
        integration.id,
        "issue",
        String(issue.number),
        tx,
      );
      if (existingLink) return null;
      const resolvedStatus = await resolveTargetStatus(
        projectId,
        "issue_opened",
        status || "to-do",
        tx,
      );
      // Only a project without columns falls back to a status:archived
      // label; the task is then created planned and archived (D7).
      const archived = parseStatusInput(resolvedStatus).archive;
      const targetStatus = archived ? PLANNED_STATUS : resolvedStatus;
      const targetColumn = await tx.query.columnTable.findFirst({
        where: and(
          eq(columnTable.projectId, projectId),
          eq(columnTable.slug, targetStatus),
        ),
      });
      // A column that requires approval takes no new task (task/landing.ts).
      const landing = await newTaskLanding(tx, projectId, {
        status: targetStatus,
        columnId: targetColumn?.id ?? null,
        group: taskGroupOf(targetStatus, targetColumn),
      });
      const number = await claimTaskNumber(projectId, tx);
      const [task] = await tx
        .insert(taskTable)
        .values({
          projectId,
          userId: null,
          title: issue.title,
          description: formatTaskDescriptionFromIssue(issue.body),
          status: landing.status,
          columnId: landing.columnId,
          completedAt: completedAtForInsert(landing.group, new Date()),
          archivedAt: archived ? new Date() : null,
          priority: priority ?? "low",
          number,
        })
        .returning();
      if (!task) throw new Error("Failed to create task from GitHub issue");
      await createExternalLink(
        {
          taskId: task.id,
          integrationId: integration.id,
          resourceType: "issue",
          externalId: String(issue.number),
          url: issue.html_url,
          title: issue.title,
          metadata: {
            state: "open",
            createdFrom: "github",
            author: issue.user?.login,
          },
        },
        tx,
      );
      // The task's "created" history row, signed with the issue's author
      // (no task.created event runs the usual activity writer here).
      await insertTaskActivity(
        {
          taskId: task.id,
          type: "created",
          userId: null,
          eventData: { integration: githubActor(issue.user) },
        },
        tx,
      );
      return task;
    });
    if (!createdTask) continue;

    const project = await db.query.projectTable.findFirst({
      where: eq(projectTable.id, projectId),
    });

    if (!project) {
      console.error("Project not found for task linking comment");
      continue;
    }

    const clientUrl = process.env.MARGAYA_CLIENT_URL || "http://localhost:5173";
    const taskUrl = `${clientUrl}/dashboard/workspace/${project.workspaceId}/project/${projectId}/task/${createdTask.id}`;
    const taskIdentifier = `${project.slug.toUpperCase()}-${createdTask.number}`;

    try {
      let installationId = config.installationId;
      if (!installationId) {
        const { data: installation } =
          await githubApp.octokit.rest.apps.getRepoInstallation({
            owner: repository.owner.login,
            repo: repository.name,
          });
        installationId = installation.id;
      }

      const octokit = await githubApp.getInstallationOctokit(installationId);

      const existingLabels =
        issue.labels
          ?.map((label) => (typeof label === "string" ? label : label.name))
          .filter(Boolean) || [];

      const labelsToAdd: string[] = [];

      if (priority && !existingLabels.includes(`priority:${priority}`)) {
        labelsToAdd.push(`priority:${priority}`);
      }

      if (status && !existingLabels.includes(`status:${status}`)) {
        labelsToAdd.push(`status:${status}`);
      }

      if (labelsToAdd.length > 0) {
        await addLabelsToIssue(
          octokit,
          repository.owner.login,
          repository.name,
          issue.number,
          labelsToAdd,
        );
      }

      if (config.commentTaskLinkOnGitHubIssue !== false) {
        await octokit.rest.issues.createComment({
          owner: repository.owner.login,
          repo: repository.name,
          issue_number: issue.number,
          body: `[${taskIdentifier}](${taskUrl})`,
        });
      }
    } catch (error) {
      console.error("Failed to process GitHub issue:", error);
    }
  }
}
