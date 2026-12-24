import "./instrument";

import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { OpenAPIHono } from "@hono/zod-openapi";
import * as Sentry from "@sentry/node";
import type { Session, User } from "better-auth/types";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Hono } from "hono";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import a2aRoutes, { a2aWellKnownRoutes } from "./a2a";
import { setA2aApiFetch } from "./a2a/api";
import activity from "./activity";
import ai from "./ai";
import aiAgent from "./ai-agent";
import { setAgentApiFetch } from "./ai-agent/credential";
import aiAsk from "./ai-ask";
import aiBrief from "./ai-brief";
import aiBudget from "./ai-budget";
import aiBuild from "./ai-build";
import { setInternalApiFetch } from "./ai-build/dispatch";
import aiCapture from "./ai-capture";
import aiChatBuild from "./ai-chat-build";
import aiCommercial from "./ai-commercial";
import aiConnectors from "./ai-connectors";
import aiConversations from "./ai-conversation";
import aiExtract from "./ai-extract";
import aiFeedback from "./ai-feedback";
import aiFilters from "./ai-filters";
import aiMemoryNotes from "./ai-memory-notes";
import aiPeople from "./ai-people";
import aiPlant from "./ai-plant";
import aiRule from "./ai-rule";
import aiSkills from "./ai-skills";
import aiSpeech from "./ai-speech";
import aiTranslate from "./ai-translate";
import aiTriage from "./ai-triage";
import aiWriting from "./ai-writing";
import analytics from "./analytics";
import analyticsReport from "./analytics-report";
import apiKeyRoutes from "./api-key";
import { refuseMalformedApiKeys } from "./api-key/guard";
import {
  flushApiRequestLog,
  recordApiKeyRequest,
  routeTemplateOf,
} from "./api-key/request-log";
import appRecord from "./app-record";
// wave2-I: approval policies, server PDFs and the "who can" report.
import approvalPolicy from "./approval-policy";
import archive from "./archive";
import assetRegister from "./asset-register";
import attendance from "./attendance";
import auditLog, { auditCapture } from "./audit-log";
import { auth } from "./auth";
import { organizationRoutes } from "./auth-openapi";
import { authRouteInventory } from "./auth-route-inventory";
import automationRule from "./automation-rule";
import billing from "./billing";
import calendar from "./calendar";
import calendarFeed, { calendarFeedPublic } from "./calendar-feed";
// wave2-J: engineering change requests inside the Items app.
import changeRequest from "./change-request";
import codingAgent from "./coding-agent";
import column from "./column";
import comment from "./comment";
import companyProfile from "./company-profile";
import config from "./config";
import configurator from "./configurator";
import costing from "./costing";
import { cspReportRoutes } from "./csp-report";
import customField from "./custom-field";
import customer from "./customer";
import publicPortal from "./customer-portal/public";
import cycle from "./cycle";
import db, { connectDatabaseClient, getDatabase, schema } from "./database";
import { withStartupMigrationLock } from "./database/migration-lock";
import { prepareDatabaseStartup } from "./database/prepare-database-startup";
import { waitForDatabase } from "./database/wait-for-database";
import delivery from "./delivery";
import { desktopSignInRoutes } from "./desktop-sign-in-openapi";
import discordIntegration from "./discord-integration";
import drawing from "./drawing";
import estimate from "./estimate";
import { eventContext } from "./events";
import externalImport from "./external-import";
import externalLink from "./external-link";
import favorite from "./favorite";
import feedback from "./feedback";
import feedbackAdmin from "./feedback/admin";
import finance from "./finance";
import genericWebhookIntegration from "./generic-webhook-integration";
import geometry from "./geometry";
import giteaIntegration, { handleGiteaWebhookRoute } from "./gitea-integration";
import githubIntegration, {
  handleGithubWebhookRoute,
} from "./github-integration";
import home from "./home";
import identity from "./identity";
import { REPOST_SCRIPT, REPOST_SCRIPT_PATH } from "./identity/saml-request";
import insight from "./insight";
import insightAi from "./insight/ai";
import inspection from "./inspection";
import getInstanceStatus from "./instance/controllers/get-instance-status";
import instanceAdmin from "./instance-admin";
import {
  initializeInstanceSettings,
  stopInstanceSettings,
} from "./instance-settings/snapshot";
import intake from "./intake";
import intakeEmail from "./intake-email";
import intakeEmailInbound from "./intake-email/webhook";
import intakeForm from "./intake-form";
import publicIntakeForm from "./intake-form/public";
import inventoryCount from "./inventory-count";
import inventoryDocument from "./inventory-document";
import inventoryStock from "./inventory-stock";
import invitation from "./invitation";
// wave2-G: the Items app.
import items from "./item";
import itemCost from "./item-cost";
// wave2-M: make methods (BOM and routing) inside the Items app.
import itemMethod from "./item-method";
import jiraImport from "./jira-import";
import label from "./label";
import listView from "./list-view";
import lot from "./lot";
import lotTrace from "./lot-trace";
import machineSignal from "./machine-signal";
import machinePush from "./machine-signal/push";
import maintenance from "./maintenance";
import mattermostIntegration from "./mattermost-integration";
import mcpRoutes, { type McpOAuthRoutes, mcpWellKnownRoutes } from "./mcp";
import { migrateColumns } from "./migrations/column-migration";
import { migrateNotificationInbox } from "./migrations/notification-inbox-migration";
import { migratePageCommentThreads } from "./migrations/page-comment-thread-migration";
import { migratePublications } from "./migrations/publication-migration";
import { backfillRoleActions } from "./migrations/role-action-backfill";
import { migrateTaskArchive } from "./migrations/task-archive-migration";
import { migrateTaskAssignees } from "./migrations/task-assignee-migration";
import { stopModelRunner } from "./model-conversion/runner";
import moduleRouter from "./module";
import moduleHelp from "./module-help";
import notification from "./notification";
import notificationPreferences from "./notification-preferences";
import { warnAboutPushSubject } from "./notification-preferences/web-push";
import notifyGroups from "./notify-group";
import numbering from "./numbering";
import oauth from "./oauth";
import {
  checkRedis,
  isDraining,
  markDraining,
} from "./observability/lifecycle";
import { installLogContext } from "./observability/log-context";
import { PROMETHEUS_CONTENT_TYPE } from "./observability/metrics";
import {
  answerMetricsRequest,
  startMetricsServer,
} from "./observability/metrics-endpoint";
import {
  currentRequestId,
  REQUEST_ID_HEADER,
  requestObservability,
} from "./observability/request-context";
import {
  startUpdateChecks,
  stopUpdateChecks,
} from "./observability/update-check";
import { createRoute, errorResponse, jsonResponse, z } from "./openapi";
import page from "./page";
import { shutdownPageRooms } from "./page/collab/rooms";
import { pageCollabWebSocket } from "./page/collab/ws-route";
import pageCanvas from "./page-canvas";
import pageCollection from "./page-collection";
import pageJournal from "./page-journal";
import pageTag from "./page-tag";
import recordPdf from "./pdf";
import people from "./people";
import planning from "./planning";
import { initializePlugins } from "./plugins";
import { migrateGitHubIntegration } from "./plugins/github/migration";
import printing from "./printing";
import productionFloor from "./production-floor";
import project from "./project";
import projectAutomation from "./project-automation";
import projectTemplate from "./project-template";
import projectUpdate from "./project-update";
import publicBoard from "./public-board";
import { perIpLimit, publicResponseHeaders } from "./public-board/gate";
import { publicBoardInstanceState } from "./public-board/instance-state";
import {
  legacyProjectDescription,
  legacyPublicProject,
  legacyTaskDescription,
} from "./public-board/legacy";
import { PUBLIC_LIMITS } from "./public-board/limits";
import publicPage from "./public-page";
import publicWhiteboard from "./public-whiteboard";
import publication from "./publication";
import purchaseOrder from "./purchase-order";
import quality from "./quality";
import qualityGaugeImport from "./quality/gauge-import-routes";
import quickLink from "./quick-link";
import reaction from "./reaction";
import recentVisit from "./recent-visit";
// wave2-H: record files, the file library, record fields, tags and comments.
import recordComment from "./record-comment";
import recordField from "./record-field";
import recordFile from "./record-file";
import recordImport from "./record-import/routes";
import rfq from "./rfq";
import roleReport from "./role-report";
import sales from "./sales";
import salesInvoice from "./sales-invoice";
import salesOrder from "./sales-order";
import publicOrder from "./sales-order/public";
import salesQuote from "./sales-quote";
import publicQuote from "./sales-quote/public";
import scan from "./scan";
import schedule from "./schedule";
import service from "./service";
import serviceJob from "./service-job";
import publicServiceJob from "./service-job/public";
import serviceReturn from "./service-return";
import serviceUnit from "./service-unit";
import shareLink from "./share-link";
import publicSupplier from "./share-link/public";
import signature from "./signature";
import site from "./site";
import skill from "./skill";
import supplier from "./supplier";
import timeWeek from "./time-week";
import training from "./training";
import trash from "./trash";
import unit from "./unit";
import wallboard, { wallboardScreen } from "./wallboard";
import whiteboard from "./whiteboard";
import { shutdownWhiteboardRooms } from "./whiteboard/collab/rooms";
import { whiteboardCollabWebSocket } from "./whiteboard/collab/ws-route";
import whiteboardAi from "./whiteboard-ai";
import workInstruction from "./work-instruction";
import workOrder from "./work-order";
import workOrderCost from "./work-order-cost";
import workOrderMaterial from "./work-order-material";
import workspaceApp from "./workspace-app";
// wave2-L: workspace backup and restore, and workspace automation rules.
import { workspaceBackup, workspaceRestore } from "./workspace-backup";
import workspaceRule from "./workspace-rule";
import "./inventory/subscribers";
import "./lot/subscribers";
import "./production/subscribers";
import "./customer/subscribers";
import "./people/subscribers";
import "./purchasing/subscribers";
import "./sales/subscribers";
import "./schedule/subscribers";
import "./service/subscribers";
import "./recent-visit/subscribers";
import "./workspace/members-realtime";
import "./ws/workspace-hints";
import { initializeSemanticMemory } from "./ai-memory/lifecycle";
import floorOperator from "./floor-operator";
import importRun from "./import-run";
import { initializeScheduler, shutdownScheduler } from "./scheduler";
import search from "./search";
import { runSearchIndexBackfill } from "./search/backfill";
import { securityTxtRoutes } from "./security-txt";
import sharedDevice, { sharedDeviceLockScreen } from "./shared-device";
import slackApp from "./slack-app";
import { setSlackApiFetch } from "./slack-app/acting-user";
import { handleSlackEventsRoute } from "./slack-app/http";
import {
  startSlackSocketManager,
  stopSlackSocketManager,
} from "./slack-app/socket";
import slackIntegration from "./slack-integration";
import sticky from "./sticky";
import { storageReadError } from "./storage/read-errors";
import { getPrivateObject } from "./storage/s3";
import storageUpload from "./storage/upload-route";
import subscription from "./subscription";
import task from "./task";
import { boardSchema, descriptionPageSchema } from "./task/response";
import { descriptionPageQuery, listTasksQuery } from "./task/schema";
import taskApproval from "./task-approval";
import taskAttachment from "./task-attachment";
import taskCopy from "./task-copy";
import taskDraft from "./task-draft";
import taskExport from "./task-export";
import { stopExportRunner } from "./task-export/runner";
import taskLink from "./task-link";
import taskQuery from "./task-query";
import taskRecurrence from "./task-recurrence";
import taskRelation from "./task-relation";
import taskTemplate from "./task-template";
import telegramIntegration from "./telegram-integration";
import timeEntry from "./time-entry";
import { endOwnerlessTimers } from "./time-entry/ownerless-timers";
import user from "./user";
import getAvatar from "./user/controllers/get-avatar";
import { applyRateLimitHeaders } from "./utils/api-key-rate-limit";
import {
  assetResponseType,
  PDF_TYPE,
  pdfPreviewPolicy,
} from "./utils/asset-response";
import {
  assetBoardShowsComments,
  assetGone,
  assetInTrash,
  assetOnPublicBoard,
  assetPublicHolder,
} from "./utils/asset-trash";
import { authenticateApiRequest } from "./utils/authenticate-api-request";
import {
  authorizeAssetAccess,
  isPublicAsset,
} from "./utils/authorize-asset-access";
import { backfillRolePermissions } from "./utils/backfill-role-permissions";
import { getInvitationDetails } from "./utils/check-registration-allowed";
import { clientIpMiddleware } from "./utils/client-ip";
import { corsPolicy, listenHost } from "./utils/cors-policy";
import { csrfGuard } from "./utils/csrf-guard";
import { isDatabaseReady } from "./utils/database-ready";
import { databaseValueMessage } from "./utils/database-value-error";
import {
  downloadHostGuard,
  downloadOrigin,
  isDownloadHostRequest,
  releaseObjectBody,
  showsAsPage,
  signedAssetUrl,
  verifyAssetSignature,
} from "./utils/download-origin";
import { forwardToAuth } from "./utils/forward-to-auth";
import { migrateApiKeyReferenceId } from "./utils/migrate-apikey-reference-id";
import { migrateNotificationPreferencesSchema } from "./utils/migrate-notification-preferences-schema";
import { migrateSessionColumn } from "./utils/migrate-session-column";
import { migrateWorkspaceUserEmail } from "./utils/migrate-workspace-user-email";
import { normalizeApiServerUrl } from "./utils/openapi-spec";
import { requestBodyLimit } from "./utils/request-body-limit";
import { securityHeaders } from "./utils/security-headers";
import { seedDefaultWorkspaceRoles } from "./utils/seed-default-workspace-roles";
import { applyServerTimeouts } from "./utils/server-timeouts";
import { validateWorkspaceAccess } from "./utils/validate-workspace-access";
import view from "./view";
import webhook from "./webhook";
import {
  startWebhookDispatcher,
  stopWebhookDispatcher,
} from "./webhook/dispatch/dispatcher";
import workflowRule from "./workflow-rule";
import workspace from "./workspace";
import {
  addConnection,
  addUserConnection,
  initializeWebSocketAdapter,
  removeConnection,
  removeUserConnection,
  shutdownWebSocketAdapter,
  startConnectionRechecks,
} from "./ws";
import { socketCredentialOf } from "./ws/credentials";
import {
  assertWebSocketOrigin,
  handleWebSocketMessage,
  MAX_WEBSOCKET_FRAME_BYTES,
} from "./ws/security";

type ApiKey = {
  id: string;
  userId: string;
  enabled: boolean;
  permissions: Record<string, string[]> | null;
  projectIds?: string[] | null;
  readOnly?: boolean;
};

type AppVariables = {
  Variables: {
    user: User | null;
    session: Session | null;
    userId: string;
    apiKey?: ApiKey;
  };
};

const readinessChecksSchema = z
  .object({
    database: z.enum(["ok", "unavailable"]),
    redis: z.enum(["ok", "unavailable", "disabled"]).openapi({
      description:
        "The realtime Redis: disabled when none is configured. Reported, never a reason for 503.",
    }),
    draining: z.boolean().openapi({
      description: "The instance is shutting down.",
    }),
  })
  .openapi("ReadinessChecks");

type ApiVariables = {
  Variables: {
    user: User | null;
    session: Session | null;
    userId: string;
    userEmail: string;
    apiKey?: ApiKey;
  };
};

function buildContentDisposition(filename: string, inline: boolean) {
  const normalized = filename
    .normalize("NFC")
    .replace(/[\r\n"]/g, "")
    .trim();
  const safeFilename = normalized || "file";
  const asciiFallback =
    safeFilename
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/]/g, "-")
      .replace(/[^\x20-\x7E]+/g, "_")
      .replace(/\s+/g, " ")
      .trim() || "file";
  const encodedFilename = encodeURIComponent(safeFilename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

  const disposition = inline ? "inline" : "attachment";
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedFilename}`;
}

export function createApp() {
  const app = new Hono<AppVariables>();
  // First: the request ID, metrics and access log see every request.
  app.use("*", requestObservability());
  app.use("*", clientIpMiddleware());

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      // expected errors (401/404/...) are not reported; real failures are
      if (err.status >= 500) {
        Sentry.captureException(err);
      }
      return err.getResponse();
    }

    Sentry.captureException(err);
    // The ID ties the answer to the server log line (observability/).
    const requestId = currentRequestId();
    console.error("Unhandled API error:", err);
    const refusedValue = databaseValueMessage(err);
    if (refusedValue) return c.text(refusedValue, 400);
    return c.json(
      { message: "Internal Server Error", ...(requestId ? { requestId } : {}) },
      500,
    );
  });
  const nodeWs = createNodeWebSocket({ app });
  // node-ws exposes its ws server, but does not accept constructor options.
  // Set the receiver limit before any connection can upgrade, including
  // fragmented messages, before node-ws converts text buffers to strings.
  // 1 MiB for page collaboration; the project and user sockets keep their
  // 64-byte rule in handleWebSocketMessage (see ws/security.ts).
  nodeWs.wss.options.maxPayload = MAX_WEBSOCKET_FRAME_BYTES;
  nodeWs.wss.options.perMessageDeflate = false;
  const { upgradeWebSocket, injectWebSocket } = nodeWs;
  const allowedCors = corsPolicy();
  if (allowedCors.warning) console.warn(allowedCors.warning);

  app.use(
    "*",
    cors({
      credentials: true,
      // Content-Disposition: a separately hosted web app names its downloads
      // (PDFs, exports) as the API does.
      exposeHeaders: [REQUEST_ID_HEADER, "Content-Disposition"],
      // A separately hosted web app preflights nearly every request (it sends
      // X-Margaya-Window-Id); browsers may reuse a preflight this long (some
      // cap it at 2 hours).
      maxAge: 7200,
      origin: (origin) => allowedCors.allow(origin),
    }),
  );

  app.use("*", securityHeaders());
  // The optional download origin answers signed file links only.
  app.use("*", downloadHostGuard());
  // After CORS, so a refused write still carries the CORS answer.
  app.use("/api/*", csrfGuard());
  app.use("/api/*", refuseMalformedApiKeys());

  // Large boards return multi-MB JSON (board/task list responses embed
  // labels and external links per task); gzip cuts that by 85-95% since
  // JSON with repeated keys compresses extremely well.
  app.use(compress());

  const api = new OpenAPIHono<ApiVariables>();

  // Before any route reads a body: one size ceiling for every request.
  api.use("*", requestBodyLimit());

  // Liveness only: it stays OK while the database is down, so an orchestrator
  // doesn't restart a healthy process for a database problem. Readiness is
  // /health/ready.
  api.get("/health", (c) => {
    return c.json({ status: "ok" });
  });

  api.openapi(
    createRoute({
      method: "get",
      operationId: "getReadiness",
      path: "/health/ready",
      tags: ["Instance"],
      summary: "Check readiness",
      description:
        "Whether this instance can serve requests: it tests the database connection, and answers 503 while the instance shuts down so load balancers stop sending it traffic. checks.redis reports the optional realtime Redis without failing on it: Redis only relays realtime updates between instances. Use it for readiness probes and uptime checks; GET /health only reports that the process is running.",
      security: [],
      responses: {
        200: jsonResponse(
          "The database answered",
          z
            .object({
              status: z.literal("ready"),
              checks: readinessChecksSchema,
            })
            .openapi("ReadinessReady"),
        ),
        503: jsonResponse(
          "The database didn't answer, or the instance is shutting down. Details are in the server log",
          z
            .object({
              status: z.literal("unavailable"),
              checks: readinessChecksSchema,
            })
            .openapi("ReadinessUnavailable"),
        ),
      },
    }),
    async (c) => {
      const [databaseReady, redis] = await Promise.all([
        isDatabaseReady(() => getDatabase().execute(sql`SELECT 1`)),
        checkRedis(),
      ]);
      const draining = isDraining();
      const checks = {
        database: databaseReady ? ("ok" as const) : ("unavailable" as const),
        redis: redis.state,
        draining,
      };
      return databaseReady && !draining
        ? c.json({ status: "ready" as const, checks }, 200)
        : c.json({ status: "unavailable" as const, checks }, 503);
    },
  );

  // Prometheus metrics, off unless MARGAYA_METRICS_ENABLED=true and
  // MARGAYA_METRICS_TOKEN is set (observability/metrics-endpoint.ts). A
  // separate MARGAYA_METRICS_PORT listener serves /metrics without this
  // route.
  api.openapi(
    createRoute({
      method: "get",
      operationId: "getMetrics",
      path: "/metrics",
      tags: ["Instance"],
      summary: "Read Prometheus metrics",
      description:
        "Prometheus text-format metrics: HTTP requests and latency by route template, WebSocket connections, the database pool, scheduled job runs and failures, email and webhook queue backlogs, AI calls and tokens, and process stats. Off by default: answers 404 unless MARGAYA_METRICS_ENABLED is true and MARGAYA_METRICS_TOKEN is set, and then needs that token as a Bearer credential (not an API key). Labels never name users, workspaces or other records.",
      security: [{ metricsToken: [] }],
      responses: {
        200: {
          description: "The metrics",
          content: { "text/plain": { schema: z.string() } },
        },
        401: errorResponse("Missing or wrong metrics token"),
        404: errorResponse("Metrics are off, or no token is set"),
      },
    }),
    async (c) => {
      const answer = await answerMetricsRequest(c.req.header("Authorization"), {
        viaPort: false,
      });
      c.header("cache-control", "no-store");
      if (answer.status !== 200) return c.text(answer.body, answer.status);
      // The exposition format's own content type, version included.
      return c.text(answer.body, 200, {
        "content-type": PROMETHEUS_CONTENT_TYPE,
      });
    },
  );

  const instanceStatusApi = api.openapi(
    createRoute({
      method: "get",
      operationId: "getInstanceStatus",
      path: "/instance/status",
      tags: ["Instance"],
      summary: "Get instance status",
      description:
        "Public instance setup status. When hasUsers is false the next signup becomes the instance admin.",
      security: [],
      responses: {
        200: jsonResponse(
          "Instance status",
          z
            .object({ hasUsers: z.boolean(), hasAdmin: z.boolean() })
            .openapi("InstanceStatus"),
        ),
      },
    }),
    async (c) => c.json(await getInstanceStatus(), 200),
  );

  // Deprecated: `{id}` is a board link token (B12 §3.4).
  const legacyPublicMiddleware = [
    publicResponseHeaders(),
    perIpLimit(PUBLIC_LIMITS.read),
  ];
  const publicProjectApi = api
    .openapi(
      createRoute({
        method: "get",
        operationId: "getPublicProject",
        path: "/public-project/{id}",
        tags: ["Projects"],
        summary: "Get a public project board",
        deprecated: true,
        middleware: legacyPublicMiddleware,
        description:
          "Read a public board in bounded task pages. Visibility is checked before loading tasks. Continue through pagination.totalPages for all tasks and through relatedPage/pagination.relatedTotalPages for their complete related records.",
        security: [],
        request: {
          params: z.object({ id: z.string() }),
          query: listTasksQuery,
        },
        responses: {
          200: jsonResponse(
            "A public board page",
            boardSchema.shape.data
              .extend({ pagination: boardSchema.shape.pagination })
              .openapi("PublicBoardPage"),
          ),
          404: errorResponse(
            "Unknown link, an unpublished or archived board, or public boards are off",
          ),
          400: errorResponse("Invalid pagination or filters"),
          503: errorResponse("Task list request timed out"),
        },
      }),
      async (c) => {
        const { id } = c.req.valid("param");
        const project = await legacyPublicProject(id, c.req.valid("query"));
        return c.json(project, 200);
      },
      (result) => {
        if (!result.success)
          throw new HTTPException(400, {
            message: "Invalid task pagination or filters",
          });
      },
    )
    .openapi(
      createRoute({
        method: "get",
        operationId: "getPublicProjectDescriptionPage",
        path: "/public-project/{id}/description",
        tags: ["Projects"],
        summary: "Read a public project description page",
        deprecated: true,
        middleware: legacyPublicMiddleware,
        description:
          "The board project's description in pages of 32,768 characters, for a description larger than 64 KiB that GET /public-project/{id} omits (descriptionDeferred). `{id}` is the board's link token. Start at offset 0 and follow nextOffset until it is null; offsets count Unicode characters. Send the version from the first page with each later one: if the project was edited in between, the answer is 409 and the read starts again from offset 0. Works without signing in.",
        security: [],
        request: {
          params: z.object({ id: z.string() }),
          query: descriptionPageQuery,
        },
        responses: {
          200: jsonResponse(
            "Public project description page",
            descriptionPageSchema,
          ),
          400: errorResponse("Invalid description cursor"),
          404: errorResponse("Public project not found"),
          409: errorResponse("Description changed or no longer public"),
          503: errorResponse("Description request timed out"),
        },
      }),
      async (c) =>
        c.json(
          await legacyProjectDescription(
            c.req.valid("param").id,
            c.req.valid("query"),
          ),
          200,
        ),
      (result) => {
        if (!result.success)
          throw new HTTPException(400, {
            message: "Invalid description cursor",
          });
      },
    )
    .openapi(
      createRoute({
        method: "get",
        operationId: "getPublicTaskDescriptionPage",
        path: "/public-project/{id}/task/{taskId}/description",
        tags: ["Projects"],
        summary: "Read a public task description page",
        deprecated: true,
        middleware: legacyPublicMiddleware,
        description:
          "A task's description in pages of 32,768 characters, for a description larger than 64 KiB that GET /public-project/{id} omits (descriptionDeferred). `{id}` is the board's link token, and the task must be on that board. Start at offset 0 and follow nextOffset until it is null; offsets count Unicode characters. Send the version from the first page with each later one: if the task was edited in between, the answer is 409 and the read starts again from offset 0. Works without signing in.",
        security: [],
        request: {
          params: z.object({ id: z.string(), taskId: z.string() }),
          query: descriptionPageQuery,
        },
        responses: {
          200: jsonResponse(
            "Public task description page",
            descriptionPageSchema,
          ),
          400: errorResponse("Invalid description cursor"),
          404: errorResponse("Public task not found"),
          409: errorResponse("Description changed or no longer public"),
          503: errorResponse("Description request timed out"),
        },
      }),
      async (c) => {
        const { id, taskId } = c.req.valid("param");
        return c.json(
          await legacyTaskDescription(id, taskId, c.req.valid("query")),
          200,
        );
      },
      (result) => {
        if (!result.success)
          throw new HTTPException(400, {
            message: "Invalid description cursor",
          });
      },
    );

  // Before the app-wide auth middleware: each route resolves its own viewer.
  const publicBoardApi = api.route("/public-board", publicBoard);
  // Request forms and the inbound mail webhook (#8) authenticate on their
  // own: nobody signs in to send a request.
  const publicIntakeFormApi = api.route("/public-form", publicIntakeForm);
  const intakeEmailInboundApi = api.route("/intake-email", intakeEmailInbound);
  // Suppliers answer a quote request or confirm an order by link.
  const publicSupplierApi = api.route("/public-supplier", publicSupplier);
  // Customers answer a quote or an estimate and follow their orders by link.
  const publicQuoteApi = api.route("/public-customer", publicQuote);
  const publicOrderApi = api.route("/public-customer", publicOrder);
  const publicServiceJobApi = api.route("/public-customer", publicServiceJob);
  const publicPortalApi = api.route("/public-customer", publicPortal);
  // Machines send their state with the key of their source.
  const machinePushApi = api.route("/machine-push", machinePush);
  const publicPageApi = api.route("/public-page", publicPage);
  const publicWhiteboardApi = api.route("/public-whiteboard", publicWhiteboard);
  // Calendar apps fetch feeds without a session; the URL token authenticates.
  api.route("/calendar-feed", calendarFeedPublic);
  // Wall screens fetch with the screen link's token, never a session.
  const wallboardScreenApi = api.route("/wallboard-screen", wallboardScreen);
  // A shared device's lock screen; its device cookie authenticates.
  const sharedDeviceLockScreenApi = api.route(
    "/shared-device/device",
    sharedDeviceLockScreen,
  );

  api.post("/github-integration/webhook", handleGithubWebhookRoute);

  api.post(
    "/gitea-integration/webhook/:integrationId",
    handleGiteaWebhookRoute,
  );

  // Slack app HTTP mode: signed by Slack, not by a session (slack-app/http.ts).
  api.post("/slack/events/:workspaceId", handleSlackEventsRoute);

  const invitationPublicApi = api.get("/invitation/public/:id", async (c) => {
    const { id } = c.req.param();
    const result = await getInvitationDetails(id);
    return c.json(result);
  });

  api.openapi(
    createRoute({
      method: "get",
      operationId: "getSession",
      path: "/auth/get-session",
      tags: ["Authentication"],
      summary: "Get session",
      description:
        "Get the current authenticated session, or null when the caller is not signed in. Served by Better Auth.",
      security: [],
      responses: {
        200: {
          description: "Current session details, or null when unauthenticated",
        },
      },
    }),
    (c) => forwardToAuth(c.req.raw),
  );

  api.openapi(
    createRoute({
      method: "get",
      operationId: "getAsset",
      path: "/asset/{id}",
      tags: ["Assets"],
      summary: "Download asset",
      description:
        "Download an uploaded asset. Readable without signing in only when its public board shows it: a description image of a task the board shows (not archived, not in triage, in the backlog only when the board shows the backlog), or a file of a public comment on one while the board shows comments (task attachments never are), and not in the trash, or in the trash while such a task (its description or a public comment) or a published page still shows it; images, PDFs, audio and video are served inline with their own type, plain-text files (text, CSV, Markdown, JSON) inline as text/plain, and everything else (HTML, SVG and scripts included) as an application/octet-stream attachment. An inline PDF may be framed by this server's web app, for its file preview; nothing else may be framed. Add ?download=1 to always download.",
      security: [],
      request: {
        params: z.object({ id: z.string() }),
        query: z.object({
          download: z.string().optional().openapi({
            description:
              "1 or true forces an attachment Content-Disposition, even for files that are otherwise shown inline.",
          }),
        }),
      },
      responses: {
        200: {
          description: "The requested asset binary stream",
          content: { "*/*": { schema: { type: "string", format: "binary" } } },
        },
        302: {
          description:
            "Only when the instance sets MARGAYA_DOWNLOAD_URL: a file that would be shown inline, requested as a page (a browser tab or frame, or without a Sec-Fetch-Dest header), redirects to a signed link on the download address that is valid for 5 to 10 minutes. Requests from scripts (fetch) and image, audio and video elements get the file here",
        },
        304: { description: "Not modified" },
        404: {
          description:
            "Asset not found, or the caller has no access to it (another workspace's file, a private page's file, a file outside an API key's projects or permissions, or a file of a task, page or project in the trash that no live page, task description or comment links)",
        },
      },
    }),
    async (c) => {
      const { id } = c.req.param();
      const [asset] = await db
        .select({
          id: schema.assetTable.id,
          objectKey: schema.assetTable.objectKey,
          mimeType: schema.assetTable.mimeType,
          filename: schema.assetTable.filename,
          surface: schema.assetTable.surface,
          workspaceId: schema.assetTable.workspaceId,
          projectId: schema.assetTable.projectId,
          // On its live public board, not merely in a public project.
          isPublic: assetOnPublicBoard,
          pageAccess: schema.pageTable.access,
          pageOwnerId: schema.pageTable.ownerId,
          inTrash: assetInTrash,
          gone: assetGone,
          publicHolder: assetPublicHolder,
          // B12 §3.13: comment uploads are not linked to their comment
          // row, so a public comment is found by its reference to the asset.
          // Only while the board shows comments.
          inPublicComment: sql<boolean>`exists (
            select 1 from ${schema.activityTable}
            where ${schema.activityTable.taskId} = ${schema.assetTable.taskId}
              and ${schema.activityTable.type} = 'comment'
              and ${schema.activityTable.visibility} = 'public'
              and ${schema.activityTable.content} like '%/api/asset/' || ${schema.assetTable.id} || '%'
          ) and ${assetBoardShowsComments}`,
        })
        .from(schema.assetTable)
        .innerJoin(
          schema.projectTable,
          eq(schema.assetTable.projectId, schema.projectTable.id),
        )
        .leftJoin(
          schema.pageTable,
          eq(schema.assetTable.pageId, schema.pageTable.id),
        )
        .leftJoin(
          schema.taskTable,
          eq(schema.assetTable.taskId, schema.taskTable.id),
        )
        .where(eq(schema.assetTable.id, id))
        .limit(1);

      if (!asset) {
        throw new HTTPException(404, { message: "Asset not found" });
      }
      // With public boards switched off no board shows the file.
      if (asset.isPublic && !(await publicBoardInstanceState()).publicBoards) {
        asset.isPublic = false;
      }

      try {
        await authorizeAssetAccess(c, asset);
      } catch (error) {
        // A signed-in caller without access learns nothing about the file,
        // not even that it exists.
        if (error instanceof HTTPException && error.status === 403) {
          throw new HTTPException(404, { message: "Asset not found" });
        }
        throw error;
      }

      try {
        const object = await getPrivateObject(asset.objectKey);
        const storedContentType =
          (object.contentType || asset.mimeType)
            .toLowerCase()
            .split(";")[0]
            ?.trim() ?? "";
        const download = c.req.query("download");
        const forceDownload = download === "1" || download === "true";
        const { inline, contentType } = assetResponseType(
          storedContentType,
          forceDownload,
        );
        // An inline PDF may be framed by the web app's file preview; every
        // other response keeps the API's deny-all policy.
        const framable = inline && contentType === PDF_TYPE;
        // A file opened as a page moves to the optional download origin;
        // reads by the web app stay here (utils/download-origin.ts).
        const filesOrigin = downloadOrigin();
        if (
          filesOrigin &&
          inline &&
          showsAsPage(c.req.header("sec-fetch-dest"))
        ) {
          releaseObjectBody(object.body);
          return new Response(null, {
            status: 302,
            headers: {
              Location: signedAssetUrl(filesOrigin, asset.id),
              "Cache-Control": "no-store",
              Vary: "Sec-Fetch-Dest",
            },
          });
        }

        return new Response(object.body as BodyInit, {
          headers: {
            ...(filesOrigin ? { Vary: "Sec-Fetch-Dest" } : {}),
            "Cache-Control": isPublicAsset(asset)
              ? "public, max-age=300"
              : "private, max-age=120",
            "Content-Disposition": buildContentDisposition(
              asset.filename,
              inline,
            ),
            "Content-Length": object.contentLength?.toString() || "",
            "Content-Type": contentType,
            "X-Content-Type-Options": "nosniff",
            ...(framable
              ? {
                  "Content-Security-Policy": pdfPreviewPolicy(),
                  "X-Frame-Options": "SAMEORIGIN",
                }
              : {}),
            ETag: object.etag || "",
            "Last-Modified": object.lastModified?.toUTCString() || "",
          },
        });
      } catch (error) {
        console.error("Failed to stream asset:", error);
        throw storageReadError(error, "Asset object not found");
      }
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      operationId: "getSignedAssetFile",
      path: "/asset/{id}/inline",
      tags: ["Assets"],
      summary: "Open a file on the download address",
      description:
        "Serves one file from a signed link that GET /asset/{id} redirects to when the instance sets MARGAYA_DOWNLOAD_URL. The link itself is the credential: it names one file and expires after 5 to 10 minutes, and no cookie or key is read. Files are shown inline with the same types as GET /asset/{id} when the link is opened on the download address, and only downloaded anywhere else. On the download address, every other route answers 404.",
      security: [],
      request: {
        params: z.object({ id: z.string() }),
        query: z.object({
          expires: z.string().optional().openapi({
            description: "Expiry of the link, in seconds since the epoch.",
          }),
          signature: z.string().optional().openapi({
            description: "The server's signature over the file and expiry.",
          }),
        }),
      },
      responses: {
        200: {
          description: "The file",
          content: { "*/*": { schema: { type: "string", format: "binary" } } },
        },
        404: {
          description:
            "No download address is set, the link is invalid or expired, or the file is gone",
        },
      },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const { expires, signature } = c.req.valid("query");
      const filesOrigin = downloadOrigin();
      if (!filesOrigin || !verifyAssetSignature(id, expires, signature)) {
        throw new HTTPException(404, { message: "Link expired or invalid" });
      }
      const [asset] = await db
        .select({
          objectKey: schema.assetTable.objectKey,
          mimeType: schema.assetTable.mimeType,
          filename: schema.assetTable.filename,
        })
        .from(schema.assetTable)
        .where(eq(schema.assetTable.id, id))
        .limit(1);
      if (!asset) {
        throw new HTTPException(404, { message: "Asset not found" });
      }

      try {
        const object = await getPrivateObject(asset.objectKey);
        const storedContentType =
          (object.contentType || asset.mimeType)
            .toLowerCase()
            .split(";")[0]
            ?.trim() ?? "";
        // Anywhere but the download origin a signed link only downloads, so
        // it can never show a file on the app's own origin.
        const { inline, contentType } = assetResponseType(
          storedContentType,
          !isDownloadHostRequest(c, filesOrigin),
        );
        return new Response(object.body as BodyInit, {
          headers: {
            "Cache-Control": "private, max-age=300",
            "Content-Disposition": buildContentDisposition(
              asset.filename,
              inline,
            ),
            "Content-Length": object.contentLength?.toString() || "",
            "Content-Type": contentType,
            "X-Content-Type-Options": "nosniff",
            ETag: object.etag || "",
            "Last-Modified": object.lastModified?.toUTCString() || "",
          },
        });
      } catch (error) {
        console.error("Failed to stream asset:", error);
        throw storageReadError(error, "Asset object not found");
      }
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      operationId: "getUserAvatar",
      path: "/user/avatar/{id}",
      tags: ["User"],
      summary: "Download avatar",
      description:
        "Download a user avatar by its avatar ID. Public, immutable, and cache-friendly: the id changes whenever the avatar is replaced.",
      security: [],
      request: { params: z.object({ id: z.string() }) },
      responses: {
        200: {
          description: "The avatar image",
          content: {
            "image/*": { schema: { type: "string", format: "binary" } },
          },
        },
        304: { description: "Not modified" },
        404: { description: "Avatar not found" },
      },
    }),
    async (c) => {
      const { id } = c.req.valid("param");
      const avatar = await getAvatar(id);

      if (!avatar) {
        throw new HTTPException(404, { message: "Avatar not found" });
      }

      const etag = `"${avatar.id}"`;
      if (c.req.header("If-None-Match") === etag) {
        return new Response(null, { status: 304, headers: { ETag: etag } });
      }

      return new Response(new Uint8Array(avatar.data) as BodyInit, {
        headers: {
          "Cache-Control": "public, max-age=31536000, immutable",
          "Content-Length": avatar.size.toString(),
          "Content-Type": avatar.mimeType,
          "X-Content-Type-Options": "nosniff",
          ETag: etag,
          "Last-Modified": avatar.updatedAt.toUTCString(),
        },
      });
    },
  );

  const configApi = api.route("/config", config);
  // Before the app-wide auth middleware: the signed token is the credential,
  // like a presigned S3 URL.
  api.route("/storage", storageUpload);

  api.openAPIRegistry.registerComponent("securitySchemes", "metricsToken", {
    type: "http",
    scheme: "bearer",
    description: "The MARGAYA_METRICS_TOKEN value (only for GET /metrics)",
  });
  api.openAPIRegistry.registerComponent("securitySchemes", "bearerAuth", {
    type: "http",
    scheme: "bearer",
    description: "API key or session token (Bearer)",
  });
  organizationRoutes(api.openAPIRegistry);
  authRouteInventory(api.openAPIRegistry);
  desktopSignInRoutes(api.openAPIRegistry);

  api.get("/openapi", (c) => {
    const document = api.getOpenAPI31Document({
      openapi: "3.1.0",
      info: {
        title: "Margaya API",
        version: "1.0.0",
        description:
          "Margaya Project Management API - Manage projects, tasks, labels, and more",
      },
      servers: [
        {
          url: normalizeApiServerUrl(
            process.env.MARGAYA_API_URL || "https://margaya.example.com",
          ),
          description: "Margaya API Server",
        },
      ],
      security: [{ bearerAuth: [] }],
    });

    // Every authenticated route sits behind the same app-wide
    // authenticateApiRequest middleware, so the shared 401 is injected here
    // rather than repeated on all ~120 route definitions. Routes that opt out
    // of auth declare `security: []` and are skipped.
    const httpMethods = [
      "get",
      "post",
      "put",
      "delete",
      "patch",
      "options",
      "head",
      "trace",
    ];
    const paths = (document.paths ?? {}) as Record<
      string,
      Record<
        string,
        { responses?: Record<string, unknown>; security?: unknown[] }
      >
    >;
    for (const operations of Object.values(paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        if (!httpMethods.includes(method) || !operation.responses) continue;
        if (
          Array.isArray(operation.security) &&
          operation.security.length === 0
        ) {
          continue;
        }
        operation.responses["401"] ??= {
          description: "Missing or invalid credentials",
        };
      }
    }

    return c.json(document);
  });

  // Better Auth serves GET /auth/device as JSON. Browsers that open the API URL
  // directly expect a page, so redirect full document navigations to the web app.
  const authDeviceQuerySchema = z.object({
    user_code: z.string().optional().openapi({
      description: "The device authorization user code.",
    }),
    ui: z.enum(["1"]).optional().openapi({
      description:
        "Force a redirect to the web UI, for clients that do not send Sec-Fetch-* headers.",
    }),
  });

  api.openapi(
    createRoute({
      method: "get",
      operationId: "getDeviceAuthorizationPage",
      path: "/auth/device",
      tags: ["Authentication"],
      summary: "Device authorization page",
      description:
        "Better Auth serves this as JSON. A top-level browser navigation is redirected to the web app's device screen instead, so opening the URL by hand shows a page rather than a JSON blob.",
      security: [],
      request: { query: authDeviceQuerySchema },
      responses: {
        302: {
          description: "Redirects the browser to the web app device screen",
        },
        200: { description: "Device authorization payload from Better Auth" },
      },
    }),
    async (c) => {
      const { user_code: userCode, ui } = c.req.valid("query");
      const secFetchDest = c.req.header("Sec-Fetch-Dest");
      const forceUiRedirect = ui === "1";
      // Top-level browser tab / address bar (not `fetch()` / XHR from the SPA).
      // Optional `ui=1` forces redirect when Sec-Fetch-* headers are missing (e.g. some clients).
      if (forceUiRedirect || secFetchDest === "document") {
        const clientUrl = (
          process.env.MARGAYA_CLIENT_URL || "http://localhost:5173"
        ).replace(/\/$/, "");
        const deviceUrl = new URL(`${clientUrl}/device`);
        if (userCode) {
          deviceUrl.searchParams.set("user_code", userCode);
        }
        return c.redirect(deviceUrl.toString(), 302);
      }
      return auth.handler(c.req.raw);
    },
  );

  // Before the auth routes: the audit log records their outcomes too.
  api.use("*", auditCapture());

  // The script of the SAML re-post page, whose policy allows no inline script.
  api.get(REPOST_SCRIPT_PATH.replace(/^\/api/, ""), (c) =>
    c.body(REPOST_SCRIPT, 200, {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "public, max-age=3600",
    }),
  );

  api.on(["POST", "GET", "PUT", "PATCH", "DELETE"], "/auth/*", (c) =>
    forwardToAuth(c.req.raw),
  );

  api.route("/", mcpRoutes);
  // A2A authenticates like MCP (a2a/index.ts), before the session middleware.
  api.route("/", a2aRoutes);
  // Browsers send policy reports signed out (csp-report/index.ts).
  api.route("/", cspReportRoutes);

  api.use("*", async (c, next) => {
    const path = c.req.path;
    if (
      path.startsWith("/api/mcp") ||
      path === "/api/a2a" ||
      path === "/api/csp-report" ||
      path.startsWith("/api/.well-known/") ||
      path === "/api/billing/webhook"
    ) {
      return next();
    }
    return Sentry.withIsolationScope(async () => {
      Sentry.setUser(null);
      const startedAt = performance.now();
      let failedStatus: number | null = null;
      try {
        await authenticateApiRequest(c);
        const windowId = c.req.header("X-Margaya-Window-Id");
        const userId = c.get("userId");
        const initiatorId = windowId ? `${userId}:${windowId}` : userId;
        await eventContext.run({ initiatorId }, next);
        // After next(): the final response, error responses included.
        applyRateLimitHeaders(c);
        return;
      } catch (error) {
        if (!(error instanceof HTTPException)) {
          console.error("API authentication failed:", error);
          failedStatus = 500;
          throw new HTTPException(500, { message: "Internal Server Error" });
        }
        failedStatus = error.status;
        throw error;
      } finally {
        Sentry.setUser(null);
        // The per-key request log (api-key/request-log.ts): metadata only.
        const apiKey = c.get("apiKey");
        // An MCP connection is shaped like a key but has no key row.
        if (apiKey?.id) {
          recordApiKeyRequest({
            apiKeyId: apiKey.id,
            method: c.req.method,
            route: routeTemplateOf(c),
            status: failedStatus ?? c.res.status,
            startedAt,
          });
        }
      }
    });
  });

  const oauthApi = api.route("/oauth", oauth);

  const billingApi = api.route("/billing", billing);
  const projectApi = api.route("/project", project);
  const projectTemplateApi = api.route("/project-template", projectTemplate);
  const taskApi = api.route("/task", task);
  const columnApi = api.route("/column", column);
  const activityApi = api.route("/activity", activity);
  const commentApi = api.route("/comment", comment);
  const timeEntryApi = api.route("/time-entry", timeEntry);
  const labelApi = api.route("/label", label);
  const notificationApi = api.route("/notification", notification);
  const notificationPreferencesApi = api.route(
    "/notification-preferences",
    notificationPreferences,
  );
  const searchApi = api.route("/search", search);
  const githubIntegrationApi = api.route(
    "/github-integration",
    githubIntegration,
  );
  const giteaIntegrationApi = api.route("/gitea-integration", giteaIntegration);
  const genericWebhookIntegrationApi = api.route(
    "/generic-webhook-integration",
    genericWebhookIntegration,
  );
  const discordIntegrationApi = api.route(
    "/discord-integration",
    discordIntegration,
  );
  const mattermostIntegrationApi = api.route(
    "/mattermost-integration",
    mattermostIntegration,
  );
  const slackIntegrationApi = api.route("/slack-integration", slackIntegration);
  const slackAppApi = api.route("/slack-app", slackApp);
  const telegramIntegrationApi = api.route(
    "/telegram-integration",
    telegramIntegration,
  );
  const taskRelationApi = api.route("/task-relation", taskRelation);
  const taskLinkApi = api.route("/task-link", taskLink);
  const taskAttachmentApi = api.route("/task-attachment", taskAttachment);
  const taskCopyApi = api.route("/task-copy", taskCopy);
  const taskTemplateApi = api.route("/task-template", taskTemplate);
  const taskRecurrenceApi = api.route("/task-recurrence", taskRecurrence);
  const jiraImportApi = api.route("/jira-import", jiraImport);
  const externalImportApi = api.route("/external-import", externalImport);
  const externalLinkApi = api.route("/external-link", externalLink);
  const workflowRuleApi = api.route("/workflow-rule", workflowRule);
  const taskApprovalApi = api.route("/task-approval", taskApproval);
  const invitationApi = api.route("/invitation", invitation);
  const workspaceApi = api.route("/workspace", workspace);
  const customFieldApi = api.route("/custom-field", customField);
  const userApi = api.route("/user", user);
  const favoriteApi = api.route("/favorite", favorite);
  const recentVisitApi = api.route("/recent-visit", recentVisit);
  const cycleApi = api.route("/cycle", cycle);
  const calendarFeedApi = api.route("/calendar-feed", calendarFeed);
  const wallboardApi = api.route("/wallboard", wallboard);
  const sharedDeviceApi = api.route("/shared-device", sharedDevice);
  const floorOperatorApi = api.route("/floor-operator", floorOperator);
  const moduleApi = api.route("/module", moduleRouter);
  const estimateApi = api.route("/estimate", estimate);
  const intakeApi = api.route("/intake", intake);
  const intakeEmailApi = api.route("/intake-email", intakeEmail);
  const intakeFormApi = api.route("/intake-form", intakeForm);
  const taskQueryApi = api.route("/task-query", taskQuery);
  const subscriptionApi = api.route("/subscription", subscription);
  const reactionApi = api.route("/reaction", reaction);
  const viewApi = api.route("/view", view);
  const stickyApi = api.route("/sticky", sticky);
  const quickLinkApi = api.route("/quick-link", quickLink);
  const homeApi = api.route("/home", home);
  const analyticsApi = api.route("/analytics", analytics);
  const deliveryApi = api.route("/delivery", delivery);
  const analyticsReportApi = api.route("/analytics-report", analyticsReport);
  const taskDraftApi = api.route("/task-draft", taskDraft);
  const taskExportApi = api.route("/task-export", taskExport);
  const importRunApi = api.route("/import-run", importRun);
  const archiveApi = api.route("/archive", archive);
  const trashApi = api.route("/trash", trash);
  const projectAutomationApi = api.route(
    "/project-automation",
    projectAutomation,
  );
  const projectUpdateApi = api.route("/project-update", projectUpdate);
  const inspectionApi = api.route("/inspection", inspection);
  const assetRegisterApi = api.route("/asset-register", assetRegister);
  // The Costing app.
  const costingApi = api.route("/costing", costing);
  // Full paths (/workspace/{id}/apps, /site/{id}, /unit/{id}...).
  const workspaceAppApi = api.route("/", workspaceApp);
  const siteApi = api.route("/", site);
  const unitApi = api.route("/", unit);
  // /workspace/{id}/numbering, /records, /tasks/{id}/records, /scan.
  const numberingApi = api.route("/workspace", numbering);
  const appRecordApi = api.route("/workspace", appRecord);
  // wave2-I: /workspace/{id}/records/{type}/{id}/pdf/{document},
  // /approval-policies and /roles/who-can.
  const recordPdfApi = api.route("/workspace", recordPdf);
  // wave2-H: /workspace/{id}/records/{type}/{id}/files|fields|tags|comments,
  // /record-files/{id}, /files, /record-fields/{type} and /record-tags/{type}.
  const recordFileApi = api.route("/workspace", recordFile);
  const recordFieldApi = api.route("/workspace", recordField);
  const recordCommentApi = api.route("/workspace", recordComment);
  const approvalPolicyApi = api.route("/workspace", approvalPolicy);
  const notifyGroupApi = api.route("/workspace", notifyGroups);
  const roleReportApi = api.route("/workspace", roleReport);
  const moduleHelpApi = api.route("/workspace", moduleHelp);
  const scanApi = api.route("/workspace", scan);
  // The Quality app.
  const qualityApi = api.route("/quality", quality);
  const qualityGaugeImportApi = api.route("/quality", qualityGaugeImport);
  // The Maintenance app.
  const maintenanceApi = api.route("/maintenance", maintenance);
  // wave2-G: the Items app.
  const itemsApi = api.route("/items", items);
  // wave2-M: make methods, under the same /items prefix.
  const itemMethodApi = api.route("/items", itemMethod);
  // wave2-J: engineering change requests.
  const changeRequestApi = api.route("/change-request", changeRequest);
  // The Inventory app.
  const inventoryDocumentApi = api.route("/inventory", inventoryDocument);
  const inventoryStockApi = api.route("/inventory", inventoryStock);
  const inventoryCountApi = api.route("/inventory", inventoryCount);
  // The Purchasing app.
  const supplierApi = api.route("/purchasing", supplier);
  const purchaseOrderApi = api.route("/purchasing", purchaseOrder);
  const rfqApi = api.route("/purchasing", rfq);
  const itemCostApi = api.route("/items", itemCost);
  const companyProfileApi = api.route("/workspace", companyProfile);
  const shareLinkApi = api.route("/workspace", shareLink);
  // The Lots app.
  const lotApi = api.route("/lots", lot);
  const lotTraceApi = api.route("/lots", lotTrace);
  // The Production app.
  const workOrderApi = api.route("/production", workOrder);
  const workOrderMaterialApi = api.route("/production", workOrderMaterial);
  const productionFloorApi = api.route("/production", productionFloor);
  const workOrderCostApi = api.route("/production", workOrderCost);
  const workInstructionApi = api.route("/work-instructions", workInstruction);
  // Customers, Sales, Service, People, Scheduling and machine signals.
  const customerApi = api.route("/customers", customer);
  const salesApi = api.route("/sales", sales);
  const salesQuoteApi = api.route("/sales", salesQuote);
  const salesOrderApi = api.route("/sales", salesOrder);
  const salesInvoiceApi = api.route("/sales", salesInvoice);
  const listViewApi = api.route("/list-view", listView);
  const serviceApi = api.route("/service", service);
  const serviceUnitApi = api.route("/service", serviceUnit);
  const recordImportApi = api.route("/record-import", recordImport);
  const serviceJobApi = api.route("/service", serviceJob);
  const serviceReturnApi = api.route("/service", serviceReturn);
  const peopleApi = api.route("/people", people);
  const skillApi = api.route("/people", skill);
  const attendanceApi = api.route("/people", attendance);
  const timeWeekApi = api.route("/people", timeWeek);
  const calendarApi = api.route("/scheduling", calendar);
  const scheduleApi = api.route("/scheduling", schedule);
  const machineSignalApi = api.route("/machine-signals", machineSignal);
  const planningApi = api.route("/planning", planning);
  const financeApi = api.route("/finance", finance);
  const trainingApi = api.route("/training", training);
  const aiExtractApi = api.route("/ai-extract", aiExtract);
  const drawingApi = api.route("/drawings", drawing);
  const geometryApi = api.route("/geometry", geometry);
  const aiCommercialApi = api.route("/ai-commercial", aiCommercial);
  const aiPlantApi = api.route("/ai-plant", aiPlant);
  const aiPeopleApi = api.route("/ai-people", aiPeople);
  const configuratorApi = api.route("/configurator", configurator);
  const printingApi = api.route("/printing", printing);
  const signatureApi = api.route("/signatures", signature);
  const pageApi = api.route("/page", page);
  const pageTagApi = api.route("/page-tag", pageTag);
  const pageCollectionApi = api.route("/page-collection", pageCollection);
  const pageJournalApi = api.route("/page-journal", pageJournal);
  const pageCanvasApi = api.route("/page-canvas", pageCanvas);
  const whiteboardApi = api.route("/whiteboard", whiteboard);
  const webhookApi = api.route("/webhook", webhook);
  const auditLogApi = api.route("/audit-log", auditLog);
  const publicationApi = api.route("/publication", publication);
  const instanceAdminApi = api.route("/instance-admin", instanceAdmin);
  const identityApi = api.route("/instance-admin/identity", identity);
  const feedbackAdminApi = api.route("/instance-admin/feedback", feedbackAdmin);
  const feedbackApi = api.route("/feedback", feedback);
  const apiKeyApi = api.route("/api-key", apiKeyRoutes);
  const aiApi = api.route("/ai", ai);
  const aiAskApi = api.route("/ai/ask", aiAsk);
  const aiFeedbackApi = api.route("/ai/feedback", aiFeedback);
  const aiMemoryNotesApi = api.route("/ai/memory", aiMemoryNotes);
  const aiSkillsApi = api.route("/ai/skills", aiSkills);
  const aiConversationsApi = api.route("/ai/conversations", aiConversations);
  const aiSpeechApi = api.route("/ai/speech", aiSpeech);
  const aiBuildApi = api.route("/ai/build", aiBuild);
  const aiWritingApi = api.route("/ai/writing", aiWriting);
  const aiTriageApi = api.route("/ai/triage", aiTriage);
  const aiRuleApi = api.route("/ai/rules", aiRule);
  const automationRuleApi = api.route("/automation-rule", automationRule);
  // wave2-L: owner-only backups, restores into a new workspace, and
  // workspace automation rules.
  const workspaceBackupApi = api.route("/workspace-backup", workspaceBackup);
  const workspaceRestoreApi = api.route("/workspace-restore", workspaceRestore);
  const workspaceRuleApi = api.route("/workspace-automation", workspaceRule);
  const aiTranslateApi = api.route("/ai/translate", aiTranslate);
  const aiBriefApi = api.route("/ai/brief", aiBrief);
  const insightApi = api.route("/insight", insight);
  const aiInsightApi = api.route("/ai/insight", insightAi);
  const aiAgentApi = api.route("/ai/agents", aiAgent);
  const aiConnectorsApi = api.route("/ai/connectors", aiConnectors);
  const codingAgentApi = api.route("/coding-agent", codingAgent);
  const aiCaptureApi = api.route("/ai/capture", aiCapture);
  const aiChatBuildApi = api.route("/ai/chat", aiChatBuild);
  const aiFiltersApi = api.route("/ai/filters", aiFilters);
  const aiBudgetApi = api.route("/ai/budget-status", aiBudget);
  const aiWhiteboardApi = api.route("/ai/whiteboard", whiteboardAi);

  app.route("/", securityTxtRoutes());
  app.route("/", a2aWellKnownRoutes());
  app.route(
    "/",
    mcpWellKnownRoutes(
      (process.env.MARGAYA_API_URL || "http://localhost:1337").replace(
        /\/api\/?$/,
        "",
      ),
    ),
  );

  // Page collaboration socket (Yjs sync and awareness, binary frames).
  api.get("/ws/page/:pageId", pageCollabWebSocket(upgradeWebSocket));
  // Whiteboard collaboration socket (the same wire format as pages).
  api.get(
    "/ws/whiteboard/:whiteboardId",
    whiteboardCollabWebSocket(upgradeWebSocket),
  );

  // User-scoped WebSocket endpoint; MUST be registered before /ws/:projectId
  // so the literal path "user" isn't consumed by the param route.
  api.get(
    "/ws/user",
    upgradeWebSocket(async (c) => {
      assertWebSocketOrigin(c.req.raw.headers);
      try {
        await authenticateApiRequest(c);
      } catch (error) {
        if (error instanceof HTTPException) {
          throw error;
        }
        console.error("API authentication failed:", error);
        throw new HTTPException(500, { message: "Internal Server Error" });
      }

      const userId = c.get("userId");
      const credential = socketCredentialOf(c);
      // A shared device hears only of its own workspace.
      const deviceWorkspaceId = (
        c.get("apiKey") as { sharedDevice?: { workspaceId: string } } | null
      )?.sharedDevice?.workspaceId;
      let conn: ReturnType<typeof addUserConnection> | null = null;

      return {
        onOpen(_evt, ws) {
          if (userId) {
            conn = addUserConnection(userId, ws, credential, {
              workspaceId: deviceWorkspaceId,
            });
          }
        },
        onMessage: handleWebSocketMessage,
        onClose() {
          if (conn && userId) {
            removeUserConnection(userId, conn);
          }
        },
      };
    }),
  );

  api.get(
    "/ws/:projectId",
    upgradeWebSocket(async (c) => {
      assertWebSocketOrigin(c.req.raw.headers);
      const projectId = c.req.param("projectId");

      try {
        await authenticateApiRequest(c);
      } catch (error) {
        if (error instanceof HTTPException) {
          throw error;
        }
        console.error("API authentication failed:", error);
        throw new HTTPException(500, { message: "Internal Server Error" });
      }

      const userId = c.get("userId");

      if (projectId) {
        const [project] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            deletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.projectTable)
          .where(eq(schema.projectTable.id, projectId))
          .limit(1);

        // A trashed project (C7) reads as gone.
        if (!project || project.deletedAt) {
          throw new HTTPException(401, { message: "Unauthorized" });
        }

        // A restricted project's non-members are refused (404).
        await validateWorkspaceAccess(
          userId,
          project.workspaceId,
          undefined,
          projectId,
        );
      }

      const windowId = c.req.query("windowId");
      const initiatorId = windowId ? `${userId}:${windowId}` : userId;
      const credential = socketCredentialOf(c);
      let conn: ReturnType<typeof addConnection> | null = null;

      return {
        onOpen(_evt, ws) {
          if (projectId) {
            conn = addConnection(
              projectId,
              ws,
              userId,
              initiatorId,
              credential,
            );
          }
        },
        onMessage: handleWebSocketMessage,
        onClose() {
          if (conn && projectId) {
            removeConnection(projectId, conn);
          }
        },
      };
    }),
  );

  app.route("/api", api);
  // "Talk to build" creates items through the API's own routes (ai-build).
  setInternalApiFetch((request, env) => app.fetch(request, env));
  // Agent tools call the API's own routes with a run key (ai-agent).
  setAgentApiFetch((request, env) => app.fetch(request, env));
  // A2A requests run as in-process API calls with the caller's credential.
  setA2aApiFetch((request, env) => app.fetch(request, env));
  // Slack actions run as the linked user through the API's own routes.
  setSlackApiFetch((request, env) => app.fetch(request, env));

  return {
    app,
    api,
    injectWebSocket,
    activityApi,
    billingApi,
    columnApi,
    commentApi,
    configApi,
    discordIntegrationApi,
    externalLinkApi,
    favoriteApi,
    genericWebhookIntegrationApi,
    githubIntegrationApi,
    giteaIntegrationApi,
    invitationApi,
    invitationPublicApi,
    labelApi,
    notificationApi,
    notificationPreferencesApi,
    projectApi,
    projectTemplateApi,
    publicProjectApi,
    publicBoardApi,
    publicPageApi,
    publicWhiteboardApi,
    publicationApi,
    instanceAdminApi,
    identityApi,
    feedbackAdminApi,
    feedbackApi,
    apiKeyApi,
    recentVisitApi,
    searchApi,
    mattermostIntegrationApi,
    slackIntegrationApi,
    slackAppApi,
    taskApi,
    taskRelationApi,
    taskLinkApi,
    taskAttachmentApi,
    taskCopyApi,
    taskTemplateApi,
    taskRecurrenceApi,
    jiraImportApi,
    externalImportApi,
    telegramIntegrationApi,
    timeEntryApi,
    userApi,
    workflowRuleApi,
    taskApprovalApi,
    workspaceApi,
    customFieldApi,
    cycleApi,
    calendarFeedApi,
    wallboardApi,
    wallboardScreenApi,
    sharedDeviceApi,
    sharedDeviceLockScreenApi,
    floorOperatorApi,
    moduleApi,
    estimateApi,
    intakeApi,
    intakeEmailApi,
    intakeFormApi,
    publicIntakeFormApi,
    publicSupplierApi,
    publicQuoteApi,
    publicOrderApi,
    publicServiceJobApi,
    publicPortalApi,
    machinePushApi,
    intakeEmailInboundApi,
    taskQueryApi,
    subscriptionApi,
    reactionApi,
    viewApi,
    stickyApi,
    quickLinkApi,
    homeApi,
    analyticsApi,
    deliveryApi,
    analyticsReportApi,
    taskDraftApi,
    taskExportApi,
    importRunApi,
    archiveApi,
    trashApi,
    projectAutomationApi,
    projectUpdateApi,
    inspectionApi,
    assetRegisterApi,
    costingApi,
    workspaceAppApi,
    siteApi,
    unitApi,
    numberingApi,
    appRecordApi,
    recordPdfApi,
    recordFileApi,
    recordFieldApi,
    recordCommentApi,
    approvalPolicyApi,
    notifyGroupApi,
    roleReportApi,
    moduleHelpApi,
    scanApi,
    qualityApi,
    qualityGaugeImportApi,
    maintenanceApi,
    itemsApi,
    itemMethodApi,
    changeRequestApi,
    inventoryDocumentApi,
    inventoryStockApi,
    inventoryCountApi,
    supplierApi,
    purchaseOrderApi,
    rfqApi,
    itemCostApi,
    companyProfileApi,
    shareLinkApi,
    lotApi,
    lotTraceApi,
    workOrderApi,
    workOrderMaterialApi,
    productionFloorApi,
    workOrderCostApi,
    workInstructionApi,
    customerApi,
    salesApi,
    salesQuoteApi,
    salesOrderApi,
    salesInvoiceApi,
    listViewApi,
    serviceApi,
    serviceUnitApi,
    recordImportApi,
    serviceJobApi,
    serviceReturnApi,
    peopleApi,
    skillApi,
    attendanceApi,
    timeWeekApi,
    calendarApi,
    scheduleApi,
    machineSignalApi,
    planningApi,
    financeApi,
    trainingApi,
    aiExtractApi,
    drawingApi,
    geometryApi,
    aiCommercialApi,
    aiPlantApi,
    aiPeopleApi,
    configuratorApi,
    printingApi,
    signatureApi,
    pageApi,
    pageTagApi,
    pageCollectionApi,
    pageJournalApi,
    pageCanvasApi,
    whiteboardApi,
    webhookApi,
    auditLogApi,
    aiApi,
    aiAskApi,
    aiFeedbackApi,
    aiMemoryNotesApi,
    aiSkillsApi,
    aiConversationsApi,
    aiSpeechApi,
    aiBuildApi,
    aiWritingApi,
    aiTriageApi,
    aiRuleApi,
    automationRuleApi,
    workspaceBackupApi,
    workspaceRestoreApi,
    workspaceRuleApi,
    aiTranslateApi,
    aiBriefApi,
    insightApi,
    aiInsightApi,
    aiAgentApi,
    aiConnectorsApi,
    codingAgentApi,
    aiCaptureApi,
    aiChatBuildApi,
    aiFiltersApi,
    aiBudgetApi,
    aiWhiteboardApi,
    oauthApi,
    instanceStatusApi,
  };
}

export async function runStartupTasks() {
  const currentDir = dirname(fileURLToPath(import.meta.url));

  await prepareDatabaseStartup({
    waitForDatabase: async () => {
      await waitForDatabase({
        query: async () => {
          await getDatabase().execute(sql`SELECT 1`);
        },
      });
    },
    // Schema migrations, data repairs and seeds all run under one advisory
    // lock, so replicas starting together take turns instead of racing.
    runStartupMigrations: () =>
      withStartupMigrationLock(connectDatabaseClient, async (client) => {
        await migrateWorkspaceUserEmail();
        await migrateSessionColumn();

        console.log("🔄 Migrating database...");
        await migrate(drizzle(client), {
          migrationsFolder: `${currentDir}/../drizzle`,
        });
        console.log("✅ Database migrated successfully!");

        // After Drizzle migrations: apikey table must exist so we can align
        // columns with Better Auth (reference_id + nullable user_id).
        await migrateApiKeyReferenceId();

        await migrateNotificationPreferencesSchema();
        await migrateGitHubIntegration();
        await migrateColumns();
        // After the columns exist: archived tasks get their column back.
        await migrateTaskArchive();
        await migrateTaskAssignees();
        // After both: it needs task_assignee rows and task.created_by (B10).
        await migrateNotificationInbox();
        // B12: boards public before publications existed keep their links.
        await migratePublications();
        // Page comments an older instance wrote during a rolling upgrade.
        await migratePageCommentThreads();
        await seedDefaultWorkspaceRoles();
        // After the seed: rows it just inserted already hold every resource.
        await backfillRolePermissions();
        // New actions on resources the rows already hold.
        await backfillRoleActions();
      }),
  });

  // B12: DB-backed instance settings; the auth facade and email read them.
  await initializeInstanceSettings();

  initializePlugins();
  initializeScheduler();
  // A bad push key pair or a contact push services may refuse, said once now
  // rather than at the first push.
  warnAboutPushSubject();
  // A1: index rows written before full-text search existed, in the
  // background so a large install starts serving at once.
  void runSearchIndexBackfill().catch((error) => {
    console.error("Search index backfill failed", error);
  });
  // Timers that accounts deleted by an older version left running.
  void endOwnerlessTimers().catch((error) => {
    console.error("Ending the timers of deleted accounts failed", error);
  });
  // D1: optional semantic search; reports whether pgvector exists and, when
  // a workspace uses it, indexes in the background.
  void initializeSemanticMemory().catch((error) => {
    console.error("Semantic search startup check failed", error);
  });
  startWebhookDispatcher();
  // Socket Mode connections to Slack (outbound; no public URL needed).
  startSlackSocketManager();
  await initializeWebSocketAdapter();
  startConnectionRechecks();
}

export async function startServer(
  injectWebSocket: ReturnType<typeof createNodeWebSocket>["injectWebSocket"],
  port = Number(process.env.PORT) || 1337,
) {
  // Log lines written for a request name its X-Request-Id; MARGAYA_LOG_FORMAT
  // =json makes them JSON (observability/log-context.ts).
  installLogContext();
  try {
    await runStartupTasks();
  } catch (error) {
    console.error("❌ Database migration failed!", error);
    process.exit(1);
  }

  let shuttingDown = false;

  const server = serve(
    {
      fetch: app.fetch,
      port,
      // Unset: every interface. Development CORS reads the same value.
      hostname: listenHost(),
    },
    () => {
      console.log(
        `⚡ API is running at ${process.env.MARGAYA_API_URL || "http://localhost:1337"}`,
      );
    },
  );

  applyServerTimeouts(server);
  injectWebSocket(server);
  const metricsServer = startMetricsServer();
  startUpdateChecks();

  const gracefulShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    // Readiness answers 503 from here on.
    markDraining();

    console.log("🛑 Shutting down gracefully...");
    shutdownScheduler();
    stopUpdateChecks();
    metricsServer?.close();
    stopExportRunner();
    // Its file is queued again for the next start (or another instance).
    await stopModelRunner().catch(() => undefined);
    stopWebhookDispatcher();
    stopSlackSocketManager();
    stopInstanceSettings();
    await flushApiRequestLog();
    // Page rooms persist (and tell clients to reconnect) before the
    // broadcast adapter goes away.
    await shutdownPageRooms();
    await shutdownWhiteboardRooms();
    await shutdownWebSocketAdapter();
    server.close();
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void gracefulShutdown();
  });

  process.on("SIGINT", () => {
    void gracefulShutdown();
  });
}

const createdApp = createApp();
const {
  app,
  injectWebSocket,
  activityApi,
  billingApi,
  columnApi,
  commentApi,
  configApi,
  discordIntegrationApi,
  externalLinkApi,
  favoriteApi,
  genericWebhookIntegrationApi,
  githubIntegrationApi,
  giteaIntegrationApi,
  invitationApi,
  invitationPublicApi,
  labelApi,
  mattermostIntegrationApi,
  notificationApi,
  notificationPreferencesApi,
  projectApi,
  projectTemplateApi,
  publicProjectApi,
  publicBoardApi,
  publicPageApi,
  publicWhiteboardApi,
  publicationApi,
  instanceAdminApi,
  identityApi,
  feedbackAdminApi,
  feedbackApi,
  apiKeyApi,
  recentVisitApi,
  searchApi,
  slackIntegrationApi,
  slackAppApi,
  taskApi,
  taskRelationApi,
  taskLinkApi,
  taskAttachmentApi,
  taskCopyApi,
  taskTemplateApi,
  taskRecurrenceApi,
  jiraImportApi,
  externalImportApi,
  telegramIntegrationApi,
  timeEntryApi,
  userApi,
  workflowRuleApi,
  taskApprovalApi,
  workspaceApi,
  customFieldApi,
  cycleApi,
  calendarFeedApi,
  wallboardApi,
  wallboardScreenApi,
  sharedDeviceApi,
  sharedDeviceLockScreenApi,
  floorOperatorApi,
  moduleApi,
  estimateApi,
  intakeApi,
  intakeEmailApi,
  intakeFormApi,
  publicIntakeFormApi,
  publicSupplierApi,
  publicQuoteApi,
  publicOrderApi,
  publicServiceJobApi,
  publicPortalApi,
  machinePushApi,
  intakeEmailInboundApi,
  taskQueryApi,
  subscriptionApi,
  reactionApi,
  viewApi,
  stickyApi,
  quickLinkApi,
  homeApi,
  analyticsApi,
  deliveryApi,
  analyticsReportApi,
  taskDraftApi,
  taskExportApi,
  importRunApi,
  archiveApi,
  trashApi,
  projectAutomationApi,
  projectUpdateApi,
  inspectionApi,
  assetRegisterApi,
  costingApi,
  workspaceAppApi,
  siteApi,
  unitApi,
  numberingApi,
  appRecordApi,
  recordPdfApi,
  recordFileApi,
  recordFieldApi,
  recordCommentApi,
  approvalPolicyApi,
  notifyGroupApi,
  roleReportApi,
  moduleHelpApi,
  scanApi,
  qualityApi,
  qualityGaugeImportApi,
  maintenanceApi,
  itemsApi,
  itemMethodApi,
  changeRequestApi,
  inventoryDocumentApi,
  inventoryStockApi,
  inventoryCountApi,
  supplierApi,
  purchaseOrderApi,
  rfqApi,
  itemCostApi,
  companyProfileApi,
  shareLinkApi,
  lotApi,
  lotTraceApi,
  workOrderApi,
  workOrderMaterialApi,
  productionFloorApi,
  workOrderCostApi,
  workInstructionApi,
  customerApi,
  salesApi,
  salesQuoteApi,
  salesOrderApi,
  salesInvoiceApi,
  listViewApi,
  serviceApi,
  serviceUnitApi,
  recordImportApi,
  serviceJobApi,
  serviceReturnApi,
  peopleApi,
  skillApi,
  attendanceApi,
  timeWeekApi,
  calendarApi,
  scheduleApi,
  machineSignalApi,
  planningApi,
  financeApi,
  trainingApi,
  aiExtractApi,
  drawingApi,
  geometryApi,
  aiCommercialApi,
  aiPlantApi,
  aiPeopleApi,
  configuratorApi,
  printingApi,
  signatureApi,
  pageApi,
  pageTagApi,
  pageCollectionApi,
  pageJournalApi,
  pageCanvasApi,
  whiteboardApi,
  webhookApi,
  auditLogApi,
  aiApi,
  aiAskApi,
  aiFeedbackApi,
  aiMemoryNotesApi,
  aiSkillsApi,
  aiConversationsApi,
  aiSpeechApi,
  aiBuildApi,
  aiWritingApi,
  aiTriageApi,
  aiRuleApi,
  automationRuleApi,
  workspaceBackupApi,
  workspaceRestoreApi,
  workspaceRuleApi,
  aiTranslateApi,
  aiBriefApi,
  insightApi,
  aiInsightApi,
  aiAgentApi,
  aiConnectorsApi,
  codingAgentApi,
  aiCaptureApi,
  aiChatBuildApi,
  aiFiltersApi,
  aiBudgetApi,
  aiWhiteboardApi,
  oauthApi,
  instanceStatusApi,
} = createdApp;

const entrypoint = process.argv[1];
const isMainModule =
  entrypoint !== undefined &&
  entrypoint !== "" &&
  import.meta.url === pathToFileURL(entrypoint).href;

if (isMainModule) {
  void startServer(injectWebSocket);
}

// The typed client in @margaya/libs is built from these pieces and joined:
// a client type over more than about 70 routers passes the compiler's
// instantiation limit (TS2589). Add a router to the piece it belongs to, and
// split a piece in two before it grows past about 60.

// Tasks and projects, with their chat and code integrations.
export type TaskAppType =
  | typeof billingApi
  | typeof configApi
  | typeof projectApi
  | typeof projectTemplateApi
  | typeof taskApi
  | typeof columnApi
  | typeof activityApi
  | typeof commentApi
  | typeof timeEntryApi
  | typeof labelApi
  | typeof notificationApi
  | typeof notificationPreferencesApi
  | typeof searchApi
  | typeof githubIntegrationApi
  | typeof giteaIntegrationApi
  | typeof genericWebhookIntegrationApi
  | typeof discordIntegrationApi
  | typeof mattermostIntegrationApi
  | typeof slackIntegrationApi
  | typeof slackAppApi
  | typeof telegramIntegrationApi
  | typeof taskRelationApi
  | typeof taskLinkApi
  | typeof taskAttachmentApi
  | typeof taskCopyApi
  | typeof taskTemplateApi
  | typeof taskRecurrenceApi
  | typeof jiraImportApi
  | typeof externalImportApi
  | typeof externalLinkApi
  | typeof workflowRuleApi
  | typeof taskApprovalApi;

// Workspaces, people, pages, whiteboards, intake and public forms.
export type WorkspaceAppType =
  | typeof invitationApi
  | typeof workspaceApi
  | typeof customFieldApi
  | typeof userApi
  | typeof favoriteApi
  | typeof recentVisitApi
  | typeof cycleApi
  | typeof calendarFeedApi
  | typeof wallboardApi
  | typeof wallboardScreenApi
  | typeof sharedDeviceApi
  | typeof sharedDeviceLockScreenApi
  | typeof floorOperatorApi
  | typeof moduleApi
  | typeof estimateApi
  | typeof intakeApi
  | typeof intakeEmailApi
  | typeof intakeFormApi
  | typeof publicIntakeFormApi
  | typeof publicSupplierApi
  | typeof publicQuoteApi
  | typeof publicOrderApi
  | typeof publicServiceJobApi
  | typeof publicPortalApi
  | typeof machinePushApi
  | typeof intakeEmailInboundApi
  | typeof taskQueryApi
  | typeof subscriptionApi
  | typeof reactionApi
  | typeof viewApi
  | typeof stickyApi
  | typeof quickLinkApi
  | typeof homeApi
  | typeof analyticsApi
  | typeof deliveryApi
  | typeof analyticsReportApi
  | typeof taskDraftApi
  | typeof taskExportApi
  | typeof importRunApi
  | typeof archiveApi
  | typeof trashApi
  | typeof projectAutomationApi
  | typeof projectUpdateApi
  | typeof pageApi
  | typeof pageTagApi
  | typeof pageCollectionApi
  | typeof pageJournalApi
  | typeof pageCanvasApi
  | typeof whiteboardApi;

// AI, webhooks, audit, backups, public links, API keys and instance admin.
export type PlatformAppType =
  | typeof webhookApi
  | typeof auditLogApi
  | typeof aiApi
  | typeof aiAskApi
  | typeof aiFeedbackApi
  | typeof aiMemoryNotesApi
  | typeof aiSkillsApi
  | typeof aiConversationsApi
  | typeof aiSpeechApi
  | typeof aiBuildApi
  | typeof aiWritingApi
  | typeof aiTriageApi
  | typeof aiRuleApi
  | typeof automationRuleApi
  | typeof workspaceBackupApi
  | typeof workspaceRestoreApi
  | typeof workspaceRuleApi
  | typeof aiTranslateApi
  | typeof aiBriefApi
  | typeof insightApi
  | typeof aiInsightApi
  | typeof aiAgentApi
  | typeof aiConnectorsApi
  | typeof codingAgentApi
  | typeof aiCaptureApi
  | typeof aiChatBuildApi
  | typeof aiFiltersApi
  | typeof aiBudgetApi
  | typeof aiWhiteboardApi
  | typeof publicProjectApi
  | typeof publicBoardApi
  | typeof publicPageApi
  | typeof publicWhiteboardApi
  | typeof publicationApi
  | typeof instanceAdminApi
  | typeof identityApi
  | typeof feedbackAdminApi
  | typeof feedbackApi
  | typeof apiKeyApi
  | typeof invitationPublicApi
  | typeof oauthApi
  | typeof instanceStatusApi
  | McpOAuthRoutes;

// Plant records, quality, maintenance, items, stock and purchasing.
export type SupplyAppType =
  | typeof inspectionApi
  | typeof assetRegisterApi
  | typeof costingApi
  | typeof workspaceAppApi
  | typeof siteApi
  | typeof unitApi
  | typeof numberingApi
  | typeof appRecordApi
  | typeof recordPdfApi
  | typeof recordFileApi
  | typeof recordFieldApi
  | typeof recordCommentApi
  | typeof approvalPolicyApi
  | typeof notifyGroupApi
  | typeof roleReportApi
  | typeof moduleHelpApi
  | typeof scanApi
  | typeof qualityApi
  | typeof qualityGaugeImportApi
  | typeof maintenanceApi
  | typeof itemsApi
  | typeof itemMethodApi
  | typeof changeRequestApi
  | typeof inventoryDocumentApi
  | typeof inventoryStockApi
  | typeof inventoryCountApi
  | typeof supplierApi
  | typeof purchaseOrderApi
  | typeof rfqApi
  | typeof itemCostApi
  | typeof companyProfileApi
  | typeof shareLinkApi
  | typeof lotApi
  | typeof lotTraceApi;

// Production, sales, service, people, planning, finance and plant AI.
export type OperationsAppType =
  | typeof workOrderApi
  | typeof workOrderMaterialApi
  | typeof productionFloorApi
  | typeof workOrderCostApi
  | typeof workInstructionApi
  | typeof customerApi
  | typeof salesApi
  | typeof salesQuoteApi
  | typeof salesOrderApi
  | typeof salesInvoiceApi
  | typeof listViewApi
  | typeof serviceApi
  | typeof serviceUnitApi
  | typeof recordImportApi
  | typeof serviceJobApi
  | typeof serviceReturnApi
  | typeof peopleApi
  | typeof skillApi
  | typeof attendanceApi
  | typeof timeWeekApi
  | typeof calendarApi
  | typeof scheduleApi
  | typeof machineSignalApi
  | typeof planningApi
  | typeof financeApi
  | typeof trainingApi
  | typeof aiExtractApi
  | typeof drawingApi
  | typeof geometryApi
  | typeof aiCommercialApi
  | typeof aiPlantApi
  | typeof aiPeopleApi
  | typeof configuratorApi
  | typeof printingApi
  | typeof signatureApi;

export type WorkAppType = TaskAppType | WorkspaceAppType | PlatformAppType;
export type ManufacturingAppType = SupplyAppType | OperationsAppType;
export type AppType = WorkAppType | ManufacturingAppType;

export default app;
