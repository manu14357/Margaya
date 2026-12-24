import { createId } from "@paralleldrive/cuid2";
import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { AiProvenance } from "../ai/provenance-types";
import type {
  BriefAudience,
  BriefScopeType,
  BriefSnapshot,
} from "../ai-brief/types";
import type {
  RegisterItemKind,
  RegisterItemProperty,
  RegisterItemStatus,
} from "../asset-register/types";
import type { ColumnGroup } from "../column/groups";
import type { CommentThreadAnchor } from "../comment-thread/types";
import type { CycleProgressSnapshot } from "../cycle/types";
import type {
  FavoriteEntityType,
  RecentVisitEntityType,
} from "../entity-reference/types";
import type { EstimateType } from "../estimate/types";
import type { FeedbackFeature, FeedbackPageType } from "../feedback/constants";
import type {
  GeometryFailure,
  GeometryStatus,
  GeometrySummary,
} from "../geometry/types";
import type { GitHubImportState } from "../github-integration/import-state";
import type {
  ImportReport,
  ImportRunKind,
  ImportRunStatus,
} from "../import-run/types";
import type {
  InspectionAnswerValues,
  InspectionFollowUpMode,
  InspectionOutcome,
  InspectionResult,
  InspectionRunStatus,
  InspectionSection,
} from "../inspection/types";
import type { RecordModelFacts } from "../model-conversion/types";
import type { ModuleStatus } from "../module/types";
import type {
  PageAccess,
  PageLogoKind,
  PageReferenceType,
} from "../page/types";
import type { PageCollectionRules } from "../page-collection/types";
import type { PageTagColor } from "../page-tag/types";
import type {
  ProjectUpdateFacts,
  ProjectUpdateHealth,
} from "../project-update/types";
import type { MsaMethod, MsaReadings, MsaResult } from "../quality/msa";
import type {
  TaskExportFormat,
  TaskExportKind,
  TaskExportStatus,
  TaskExportStorage,
} from "../task-export/types";
import type {
  ViewAccess,
  ViewDisplay,
  ViewDisplayProperties,
  ViewFilters,
} from "../view/types";
import type {
  WallboardGoodWhen,
  WallboardSlide,
  WallboardTheme,
  WallboardTileKind,
} from "../wallboard/types";
import type {
  WebhookAttempt,
  WebhookDeliveryStatus,
  WebhookDeliveryTrigger,
  WebhookDisabledReason,
  WebhookEntityType,
} from "../webhook/types";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const userTable = pgTable(
  "user",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified")
      .$defaultFn(() => false)
      .notNull(),
    image: text("image"),
    locale: text("locale"),
    // IANA zone for server-rendered user-facing times (reminders, digests).
    // Null means "not chosen yet": the server falls back to UTC.
    timezone: text("timezone"),
    // Per-user web preferences (theme, week start, display toggles). Null means
    // "never saved": the client keeps its defaults. Validated on write.
    preferences: jsonb("preferences").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    isAnonymous: boolean("is_anonymous").default(false),
    role: text("role"),
    banned: boolean("banned").default(false),
    banReason: text("ban_reason"),
    banExpires: timestamp("ban_expires", { mode: "date" }),
    // Better Auth's two-factor plugin: TOTP is on once the first code checks.
    twoFactorEnabled: boolean("two_factor_enabled").default(false),
    // "agent" for AI agents (ai-agent/): workspace members that can't sign in,
    // receive invitations or email, and are never billed as seats.
    kind: text("kind").$type<"human" | "agent">().notNull().default("human"),
  },
  (table) => [
    check("user_kind_check", sql`${table.kind} in ('human', 'agent')`),
    index("user_kind_agent_idx")
      .on(table.kind)
      .where(sql`${table.kind} = 'agent'`),
  ],
);

// Better Auth's two-factor plugin: the encrypted TOTP secret and recovery
// codes of one account. Deleted with the account.
export const twoFactorTable = pgTable(
  "two_factor",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: timestamp("locked_until", { mode: "date" }),
  },
  (table) => [index("two_factor_user_id_idx").on(table.userId)],
);

export const sessionTable = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    activeOrganizationId: text("active_organization_id"),
    activeTeamId: text("active_team_id"),
    impersonatedBy: text("impersonated_by"),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const accountTable = pgTable(
  "account",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      mode: "date",
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      mode: "date",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const userAvatarTable = pgTable(
  "user_avatar",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .unique("user_avatar_user_id_unique")
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("user_avatar_userId_idx").on(table.userId)],
);

export const verificationTable = pgTable(
  "verification",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const workspaceTable = pgTable("workspace", {
  id: text("id")
    .$defaultFn(() => createId())
    .primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  logo: text("logo"),
  metadata: text("metadata"),
  description: text("description"),
  // What the workspace is for: "projects", "manufacturing" or "both". It
  // only picks the starting apps, the home screen and the rail grouping;
  // apps stay switchable one by one. Existing workspaces are "both".
  kind: text("kind")
    .$type<"projects" | "manufacturing" | "both">()
    .notNull()
    .default("both"),
  // IANA zone that defines "today" and day boundaries for server-side date
  // logic (cycles, automations, reminders). UTC keeps legacy behaviour.
  timezone: text("timezone").notNull().default("UTC"),
  // The working week (0 Sunday to 6 Saturday) and the holidays, as
  // workspace-local dates. Repeating tasks that skip non-working days move
  // past them.
  workingDays: integer("working_days")
    .array()
    .notNull()
    .default(sql`'{1,2,3,4,5}'::integer[]`),
  holidays: date("holidays", { mode: "string" })
    .array()
    .notNull()
    .default(sql`'{}'::date[]`),
  // Pages may be published to a public link only while this is on.
  allowPublicPages: boolean("allow_public_pages").notNull().default(false),
  // External agents may hand work to the workspace over A2A only while this
  // is on.
  allowA2a: boolean("allow_a2a").notNull().default(false),
  // Who sees other members' email addresses: "everyone" in the workspace, or
  // "admins" (those who may manage members, workspace/member-emails.ts).
  memberEmailVisibility: text("member_email_visibility")
    .notNull()
    .default("everyone"),
  // Set while a deletion is pending: the workspace is read-only, and the
  // purge job deletes it once `deletionDueAt` has passed. Null otherwise.
  deletionScheduledAt: timestamp("deletion_scheduled_at", { mode: "date" }),
  deletionDueAt: timestamp("deletion_due_at", { mode: "date" }),
  deletionScheduledById: text("deletion_scheduled_by_id").references(
    () => userTable.id,
    { onDelete: "set null", onUpdate: "cascade" },
  ),
  createdAt: timestamp("created_at", { mode: "date" }).notNull(),
});

export const workspaceUserTable = pgTable(
  "workspace_member",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
      }),
    role: text("role").default("member").notNull(),
    joinedAt: timestamp("joined_at", { mode: "date" }).notNull(),
  },
  (table) => [
    index("workspace_member_workspaceId_idx").on(table.workspaceId),
    index("workspace_member_userId_idx").on(table.userId),
  ],
);

export const workspaceBillingTable = pgTable(
  "workspace_billing",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .unique("workspace_billing_workspace_id_unique")
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    foundingFree: boolean("founding_free").notNull().default(false),
    trialEndsAt: timestamp("trial_ends_at", { mode: "date" }),
    creemCustomerId: text("creem_customer_id"),
    creemSubscriptionId: text("creem_subscription_id").unique(),
    creemProductId: text("creem_product_id"),
    plan: text("plan"),
    billingInterval: text("billing_interval"),
    status: text("status"),
    seats: integer("seats").notNull().default(1),
    currentPeriodEnd: timestamp("current_period_end", { mode: "date" }),
    canceledAt: timestamp("canceled_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("workspace_billing_workspaceId_idx").on(table.workspaceId)],
);

export const trialGrantTable = pgTable("trial_grant", {
  emailHash: text("email_hash").primaryKey(),
  trialEndsAt: timestamp("trial_ends_at", { mode: "date" }).notNull(),
  createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
});

export const billingEventTable = pgTable("billing_event", {
  id: text("id").primaryKey(),
  eventType: text("event_type").notNull(),
  processedAt: timestamp("processed_at", { mode: "date" })
    .defaultNow()
    .notNull(),
});

export const teamTable = pgTable(
  "team",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").$onUpdate(
      () => /* @__PURE__ */ new Date(),
    ),
  },
  (table) => [index("team_workspaceId_idx").on(table.workspaceId)],
);

export const teamMemberTable = pgTable(
  "team_member",
  {
    id: text("id").primaryKey(),
    teamId: text("team_id")
      .notNull()
      .references(() => teamTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
  },
  (table) => [
    index("teamMember_teamId_idx").on(table.teamId),
    index("teamMember_userId_idx").on(table.userId),
  ],
);

export const invitationTable = pgTable(
  "invitation",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role"),
    teamId: text("team_id"),
    status: text("status").default("pending").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("invitation_workspaceId_idx").on(table.workspaceId),
    index("invitation_email_idx").on(table.email),
    index("invitation_inviterId_idx").on(table.inviterId),
  ],
);

export const workspaceRoleTable = pgTable(
  "workspace_role",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    role: text("role").notNull(),
    permission: text("permission").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("workspace_role_workspaceId_idx").on(table.workspaceId),
    index("workspace_role_role_idx").on(table.role),
  ],
);

export const projectTable = pgTable(
  "project",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    slug: text("slug").notNull(),
    icon: text("icon").default("Layout"),
    name: text("name").notNull(),
    description: text("description"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    isPublic: boolean("is_public").default(false),
    archivedAt: timestamp("archived_at", { mode: "date" }),
    lastTaskNumber: integer("last_task_number").notNull().default(0),
    position: integer("position").notNull().default(0),
    // Per-project feature toggles. A disabled feature hides its UI and its
    // API routes answer 403; stored data is kept.
    cyclesEnabled: boolean("cycles_enabled").notNull().default(true),
    modulesEnabled: boolean("modules_enabled").notNull().default(true),
    viewsEnabled: boolean("views_enabled").notNull().default(true),
    pagesEnabled: boolean("pages_enabled").notNull().default(true),
    whiteboardsEnabled: boolean("whiteboards_enabled").notNull().default(true),
    intakeEnabled: boolean("intake_enabled").notNull().default(false),
    estimatesEnabled: boolean("estimates_enabled").notNull().default(false),
    timeTrackingEnabled: boolean("time_tracking_enabled")
      .notNull()
      .default(true),
    // AI features (ai/): effective only while the instance and the workspace
    // have AI on. Off excludes the project from AI context and AI routes.
    aiEnabled: boolean("ai_enabled").notNull().default(true),
    // Project status updates (project-update/): opt-in, off for every
    // existing project.
    updatesEnabled: boolean("updates_enabled").notNull().default(false),
    // Inspection checklists (inspection/): opt-in, off for every existing
    // project.
    inspectionsEnabled: boolean("inspections_enabled").notNull().default(false),
    // Triage Copilot (ai-triage/): apply suggested labels at once, each
    // application audited. Off: people accept every suggestion themselves.
    aiTriageAutoApplyLabels: boolean("ai_triage_auto_apply_labels")
      .notNull()
      .default(false),
    // Optional project lead and default assignee. Both must be workspace
    // members; the API clears them when the member leaves the workspace.
    leadUserId: text("lead_user_id").references(() => userTable.id, {
      onDelete: "set null",
    }),
    defaultAssigneeUserId: text("default_assignee_user_id").references(
      () => userTable.id,
      { onDelete: "set null" },
    ),
    // Set while the project is in the trash (with its tasks, whose
    // `trashBatchId` is this project's id). Trashed projects behave as if
    // they no longer exist outside the trash views; see project/trash.ts.
    deletedAt: timestamp("deleted_at", { mode: "date" }),
    deletedBy: text("deleted_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    // "open": reachable through workspace roles. "restricted": only its
    // project members, plus workspace owners and admins (project/visibility.ts).
    visibility: text("visibility")
      .$type<"open" | "restricted">()
      .notNull()
      .default("open"),
    // Project on hold, the one allowed project column (round 4,
    // R23). Set while work is stopped: the project takes no new time entries
    // or timers from then on (stopping a running timer always works).
    heldAt: timestamp("held_at", { mode: "date" }),
    heldBy: text("held_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    holdReason: text("hold_reason"),
  },
  (table) => [
    unique("project_workspace_id_id_unique").on(table.workspaceId, table.id),
    index("project_workspaceId_position_idx").on(
      table.workspaceId,
      table.position,
    ),
    // Workspace trash list and the auto purge.
    index("project_workspaceId_deletedAt_idx")
      .on(table.workspaceId, table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    // Visibility filters look up a workspace's restricted projects only.
    index("project_workspaceId_restricted_idx")
      .on(table.workspaceId)
      .where(sql`${table.visibility} = 'restricted'`),
  ],
);

// Members of a restricted project. `role` is a workspace role name (a
// built-in or custom role); a member's rights there are what both their
// workspace role and this role grant. Rows on an open project are kept but
// grant nothing extra.
export const projectMemberTable = pgTable(
  "project_member",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"),
    addedBy: text("added_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.userId] }),
    index("project_member_userId_idx").on(table.userId),
  ],
);

// Projects a pending invitation adds the invitee to, each with a project
// role, when it is accepted: how a guest starts with projects.
export const invitationProjectTable = pgTable(
  "invitation_project",
  {
    invitationId: text("invitation_id")
      .notNull()
      .references(() => invitationTable.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    role: text("role").notNull(),
    addedBy: text("added_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.invitationId, table.projectId] }),
    index("invitation_project_projectId_idx").on(table.projectId),
  ],
);

export const columnTable = pgTable(
  "column",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    position: integer("position").notNull().default(0),
    icon: text("icon"),
    color: text("color"),
    // `group` is an SQL reserved word, hence the column name.
    group: text("status_group")
      .$type<ColumnGroup>()
      .notNull()
      .default("unstarted"),
    // API-maintained mirror of "closed" (group completed or cancelled), kept
    // for existing readers such as reminders and integrations.
    isFinal: boolean("is_final").default(false).notNull(),
    // Approval records (task-approval/): a task enters this column only with
    // a current approved approval record.
    requiresApproval: boolean("requires_approval").default(false).notNull(),
    // Lock-on-close: tasks in this column are read-only until reopened.
    // Applies only while the column is in a closed group.
    locksTasks: boolean("locks_tasks").default(false).notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("column_projectId_idx").on(table.projectId),
    index("column_projectId_statusGroup_idx").on(table.projectId, table.group),
    // Intake (B7) creates the one triage column lazily; this keeps concurrent
    // first submissions from creating two.
    uniqueIndex("column_project_triage_unique")
      .on(table.projectId)
      .where(sql`${table.group} = 'triage'`),
  ],
);

export const workflowRuleTable = pgTable(
  "workflow_rule",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    integrationType: text("integration_type").notNull(),
    eventType: text("event_type").notNull(),
    columnId: text("column_id")
      .notNull()
      .references(() => columnTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("workflow_rule_projectId_idx").on(table.projectId),
    index("workflow_rule_columnId_idx").on(table.columnId),
  ],
);

export const taskTable = pgTable(
  "task",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").default(0),
    number: integer("number").default(1),
    userId: text("assignee_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").notNull().default("to-do"),
    columnId: text("column_id").references(() => columnTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    priority: text("priority").default("low").notNull(),
    startDate: timestamp("start_date", { mode: "date" }),
    dueDate: timestamp("due_date", { mode: "date" }),
    // A task that marks one date: the timeline draws it as a diamond on its
    // due date. Everything else about it (status, relations, trash) is an
    // ordinary task, so the rest of the app needn't know.
    isMilestone: boolean("is_milestone").notNull().default(false),
    // Set when the task enters a completed-group column, cleared when it
    // leaves one; archiving never touches it. See task/scope.ts.
    completedAt: timestamp("completed_at", { mode: "date" }),
    // Set while the task is archived. Orthogonal to the column: `status` and
    // `columnId` keep the task's column. `status = 'archived'` is only
    // a legacy input alias; the boot migration converts old rows.
    archivedAt: timestamp("archived_at", { mode: "date" }),
    // Who created the task; null for integration-made tasks and deleted
    // users.
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Null, or a point of the active estimate system of the task's own
    // project. The estimate routes and the task move repair tasks before any
    // change that would break this; the FK action is only a backstop.
    estimatePointId: text("estimate_point_id").references(
      () => estimatePointTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Set while the task is in the trash; trashed tasks behave as if they no
    // longer exist outside the trash views (see task/trash.ts). Tasks trashed
    // together share `trashBatchId`: the id of the task or project whose
    // delete trashed them, so restoring it brings back exactly that batch.
    deletedAt: timestamp("deleted_at", { mode: "date" }),
    deletedBy: text("deleted_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    trashBatchId: text("trash_batch_id"),
    // Set when AI wrote the description (ai/provenance.ts); null for
    // human-written text.
    aiProvenance: jsonb("ai_provenance").$type<AiProvenance>(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_projectId_idx").on(table.projectId),
    // Trash (C7): the per-project trash list and the auto purge, plus batch
    // restores and purges.
    index("task_projectId_deletedAt_idx")
      .on(table.projectId, table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    index("task_trashBatchId_idx")
      .on(table.trashBatchId)
      .where(sql`${table.trashBatchId} is not null`),
    index("task_dueDate_idx").on(table.dueDate),
    index("task_assigneeId_idx").on(table.userId),
    index("task_columnId_idx").on(table.columnId),
    index("task_projectId_completedAt_idx").on(
      table.projectId,
      table.completedAt,
    ),
    // Analytics (B8): the "created" series and created-date ranges.
    index("task_projectId_createdAt_idx").on(table.projectId, table.createdAt),
    index("task_estimatePointId_idx").on(table.estimatePointId),
    // Task query engine (B4): status and group filters, the default
    // (non-archived) scope in manual order, archived-only lists, updated and
    // due-date orders, and creator filters.
    index("task_projectId_status_idx").on(table.projectId, table.status),
    index("task_projectId_active_position_idx")
      .on(table.projectId, table.position)
      .where(sql`${table.archivedAt} is null`),
    // The board (GET /task/tasks/{projectId}): live tasks, archived ones
    // included, in (position, id) order, read page by page.
    index("task_projectId_live_position_idx")
      .on(table.projectId, table.position, table.id)
      .where(sql`${table.deletedAt} is null`),
    index("task_projectId_archivedAt_idx")
      .on(table.projectId, table.archivedAt)
      .where(sql`${table.archivedAt} is not null`),
    index("task_projectId_updatedAt_idx").on(table.projectId, table.updatedAt),
    // Scheduled automations (B11): unarchived tasks, least recently updated
    // first, without walking the archive.
    index("task_projectId_updatedAt_active_idx")
      .on(table.projectId, table.updatedAt)
      .where(sql`${table.archivedAt} is null`),
    index("task_projectId_dueDate_idx").on(table.projectId, table.dueDate),
    index("task_createdBy_idx").on(table.createdBy),
    unique("task_project_number_unique").on(table.projectId, table.number),
  ],
);

export const billingReminderSentTable = pgTable(
  "billing_reminder_sent",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    reminderType: text("reminder_type").notNull(),
    trialEndsAt: timestamp("trial_ends_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("billing_reminder_sent_workspaceId_idx").on(table.workspaceId),
    index("billing_reminder_sent_userId_idx").on(table.userId),
    unique("billing_reminder_sent_user_type_unique").on(
      table.userId,
      table.reminderType,
    ),
  ],
);

export const jobLeaseTable = pgTable("job_lease", {
  name: text("name").primaryKey(),
  owner: text("owner").notNull(),
  expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
});

// Object keys handed out for a browser upload. A key that never became an
// asset row within a day is an abandoned upload; the sweep removes its bytes.
export const storageUploadTable = pgTable(
  "storage_upload",
  {
    objectKey: text("object_key").primaryKey(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [index("storage_upload_createdAt_idx").on(table.createdAt)],
);

export const taskReminderSentTable = pgTable(
  "task_reminder_sent",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    reminderType: text("reminder_type").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_reminder_sent_taskId_idx").on(table.taskId),
    unique("task_reminder_sent_task_type_unique").on(
      table.taskId,
      table.reminderType,
    ),
  ],
);

export const TIME_ENTRY_WORK_KINDS = ["setup", "labour", "machine"] as const;
export type TimeEntryWorkKind = (typeof TIME_ENTRY_WORK_KINDS)[number];

export const timeEntryTable = pgTable(
  "time_entry",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    description: text("description"),
    startTime: timestamp("start_time", { mode: "date" }).notNull(),
    endTime: timestamp("end_time", { mode: "date" }),
    duration: integer("duration").default(0),
    // Whether the time is billable to the customer (Costing app).
    // Not money: the bill rate snapshot lives in the cost ledger.
    billable: boolean("billable").notNull().default(false),
    // Time on a work order's operation (Production app); the task is then
    // the order's own. Machine time has no user.
    operationId: text("operation_id").references(
      (): AnyPgColumn => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // A correction made after the week was signed off names the entry it
    // corrects; that entry stays as it was approved. A correction holds only
    // the difference, so it goes with the entry it corrects.
    correctsId: text("corrects_id").references(
      (): AnyPgColumn => timeEntryTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    workKind: text("work_kind").$type<TimeEntryWorkKind>(),
    workCenterId: text("work_center_id").references(
      (): AnyPgColumn => workCenterTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("time_entry_taskId_idx").on(table.taskId),
    index("time_entry_userId_idx").on(table.userId),
    // Most entries are not floor work, so these hold only the ones that are.
    index("time_entry_operationId_idx")
      .on(table.operationId)
      .where(sql`${table.operationId} is not null`),
    index("time_entry_workCenterId_idx")
      .on(table.workCenterId)
      .where(sql`${table.workCenterId} is not null`),
    index("time_entry_correctsId_idx")
      .on(table.correctsId)
      .where(sql`${table.correctsId} is not null`),
    // A machine runs one thing at a time.
    uniqueIndex("time_entry_open_machine_unique")
      .on(table.workCenterId)
      .where(sql`${table.workKind} = 'machine' and ${table.endTime} is null`),
    check(
      "time_entry_work_kind_check",
      sql`${table.workKind} is null or ${table.workKind} in ('setup', 'labour', 'machine')`,
    ),
  ],
);

export const activityTable = pgTable(
  "activity",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    type: text("type").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    content: text("content"),
    eventData: jsonb("event_data"),
    externalUserName: text("external_user_name"),
    externalUserAvatar: text("external_user_avatar"),
    externalSource: text("external_source"),
    externalUrl: text("external_url"),
    // B12 K10: a comment is internal (the default) or public, shown on the
    // project's public board. Other activity types stay internal.
    visibility: text("visibility")
      .$type<"internal" | "public">()
      .notNull()
      .default("internal"),
    // A reply's top-level comment (one level of threads); null for
    // top-level comments and every other activity type.
    parentId: text("parent_id"),
    // Comments only: set when AI wrote the text (ai/provenance.ts).
    aiProvenance: jsonb("ai_provenance").$type<AiProvenance>(),
  },
  (table) => [
    // Deleting a comment keeps its replies: they move up into the feed as
    // top-level comments, as a deleted page's children move to the root.
    foreignKey({
      name: "activity_parent_id_activity_id_fk",
      columns: [table.parentId],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    // Loading a thread's replies; only replies have a parent, so the index
    // stays as small as the replies themselves.
    index("activity_parent_id_idx")
      .on(table.parentId)
      .where(sql`${table.parentId} is not null`),
    index("activity_task_id_idx").on(table.taskId),
    index("activity_userId_idx").on(table.userId),
    // "Your work" and member profile feeds: one person's newest rows first,
    // read in index order instead of sorting their whole history. NULLS FIRST
    // is PostgreSQL's default for DESC, so `order by ... desc` matches it;
    // drizzle's plain .desc() would emit NULLS LAST, which the planner skips.
    index("activity_userId_createdAt_idx").on(
      table.userId,
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    unique("activity_task_external_source_external_url_unique").on(
      table.taskId,
      table.externalSource,
      table.externalUrl,
    ),
    check(
      "activity_visibility_check",
      sql`${table.visibility} in ('internal', 'public')`,
    ),
    // Public comment lists, counts and moderation stay cheap however large
    // the activity table grows.
    index("activity_public_comment_idx")
      .on(table.taskId, table.createdAt, table.id)
      .where(sql`${table.type} = 'comment' and ${table.visibility} = 'public'`),
  ],
);

export const assetTable = pgTable(
  "asset",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    activityId: text("activity_id").references(() => activityTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    // Set for files uploaded into a page (surface "page"). Set null, not
    // cascade: duplicates keep pointing at the source page's assets, and the
    // page delete re-points or removes them itself.
    pageId: text("page_id").references(() => pageTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    objectKey: text("object_key").notNull().unique(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    kind: text("kind").notNull().default("image"),
    surface: text("surface").notNull().default("description"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("asset_workspaceId_idx").on(table.workspaceId),
    index("asset_projectId_idx").on(table.projectId),
    index("asset_taskId_idx").on(table.taskId),
    index("asset_activityId_idx").on(table.activityId),
    index("asset_createdBy_idx").on(table.createdBy),
    index("asset_pageId_idx").on(table.pageId),
  ],
);

export const labelTable = pgTable(
  "label",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    name: text("name").notNull(),
    color: text("color").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    deletionStartedAt: timestamp("deletion_started_at", { mode: "date" }),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    workspaceId: text("workspace_id").references(() => workspaceTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("label_task_id_idx").on(table.taskId),
    index("label_workspace_id_idx").on(table.workspaceId),
    index("label_workspace_cascade_idx")
      .on(table.workspaceId, table.name, table.createdAt, table.id)
      .where(sql`${table.taskId} is not null`),
    unique("label_task_name_unique").on(table.taskId, table.name),
    uniqueIndex("label_workspace_name_unique")
      .on(table.workspaceId, table.name)
      .where(sql`${table.taskId} is null`),
  ],
);

export const notificationTable = pgTable(
  "notification",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    title: text("title"),
    content: text("content"),
    type: text("type").notNull().default("info"),
    eventData: jsonb("event_data"),
    isRead: boolean("is_read").default(false),
    resourceId: text("resource_id"),
    resourceType: text("resource_type"),
    // Derived on the server from the resource (task → its project's
    // workspace, workspace → itself). Null only for resource-less rows,
    // which show in every workspace's inbox.
    workspaceId: text("workspace_id").references(() => workspaceTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    // Who caused it; null for system rows (reminders) and integrations.
    actorId: text("actor_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Inbox state: archived, snoozed until an instant, and when a snooze
    // ended (the Inbox view sorts by coalesce(resurfaced_at, created_at)).
    archivedAt: timestamp("archived_at", { mode: "date", withTimezone: true }),
    snoozedUntil: timestamp("snoozed_until", {
      mode: "date",
      withTimezone: true,
    }),
    resurfacedAt: timestamp("resurfaced_at", {
      mode: "date",
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("notification_userId_idx").on(table.userId),
    index("notification_workspaceId_idx").on(table.workspaceId),
    index("notification_actorId_idx").on(table.actorId),
    index("notification_inbox_idx").on(
      table.userId,
      table.workspaceId,
      sql`coalesce(${table.resurfacedAt}, ${table.createdAt}) desc`,
      table.id.desc(),
    ),
    index("notification_snoozedUntil_idx")
      .on(table.snoozedUntil)
      .where(sql`${table.snoozedUntil} is not null`),
    index("notification_resource_idx").on(table.resourceType, table.resourceId),
    index("notification_workspace_missing_idx")
      .on(table.id)
      .where(
        sql`${table.workspaceId} is null and ${table.resourceType} is not null`,
      ),
  ],
);

export const userNotificationPreferenceTable = pgTable(
  "user_notification_preference",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    emailEnabled: boolean("email_enabled").default(false).notNull(),
    ntfyEnabled: boolean("ntfy_enabled").default(false).notNull(),
    ntfyServerUrl: text("ntfy_server_url"),
    ntfyTopic: text("ntfy_topic"),
    ntfyToken: text("ntfy_token"),
    gotifyEnabled: boolean("gotify_enabled").default(false).notNull(),
    gotifyServerUrl: text("gotify_server_url"),
    gotifyToken: text("gotify_token"),
    webhookEnabled: boolean("webhook_enabled").default(false).notNull(),
    webhookUrl: text("webhook_url"),
    webhookSecret: text("webhook_secret"),
    taskAssignmentEnabled: boolean("task_assignment_enabled")
      .default(true)
      .notNull(),
    taskCommentEnabled: boolean("task_comment_enabled").default(true).notNull(),
    taskStatusChangeEnabled: boolean("task_status_change_enabled")
      .default(true)
      .notNull(),
    // Priority, due date and title changes on tasks the user watches.
    taskUpdateEnabled: boolean("task_update_enabled").default(true).notNull(),
    dueDateReminderEnabled: boolean("due_date_reminder_enabled")
      .default(true)
      .notNull(),
    dueDateReminderLeadTimeMinutes: integer(
      "due_date_reminder_lead_time_minutes",
    )
      .default(1440)
      .notNull(),
    // The modules (app keys) whose notices this person switched off. What
    // each sends, and what always arrives, is in @margaya/apps (notices).
    mutedModules: text("muted_modules").array().notNull().default([]),
    // Optional summary email: off, daily or weekly (on digestWeekday,
    // 0 = Sunday) at digestHour in the user's local time.
    digestFrequency: text("digest_frequency").default("off").notNull(),
    digestWeekday: integer("digest_weekday").default(1).notNull(),
    digestHour: integer("digest_hour").default(8).notNull(),
    // Stamped when a digest period is handled (sent, or skipped as empty),
    // so a period never sends twice.
    lastDigestSentAt: timestamp("last_digest_sent_at", {
      mode: "date",
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
);

// One browser or installed app that receives web push for a user. The browser
// owns the endpoint, so a device that changes accounts moves its row to the new
// user. Rows whose push service answers 404 or 410 are deleted on delivery.
export const pushSubscriptionTable = pgTable(
  "push_subscription",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    // A subscription only works with the key it was made with; rows from
    // before a key rotation can never be delivered again.
    vapidPublicKey: text("vapid_public_key").notNull(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("push_subscription_user_id_idx").on(table.userId)],
);

// Email notifications waiting for their batch window
// (EMAIL_NOTIFICATION_BATCH_WINDOW_SECONDS). The scheduler sends one email
// per user per window and deletes the rows it handled; `claimedAt` keeps
// two senders off the same rows and lets a crashed claim be retried.
export const notificationEmailQueueTable = pgTable(
  "notification_email_queue",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    notificationId: text("notification_id")
      .notNull()
      .unique()
      .references(() => notificationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    claimedAt: timestamp("claimed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("notification_email_queue_user_created_idx").on(
      table.userId,
      table.createdAt,
    ),
  ],
);

// Deliveries held back by quiet hours or focus mode: one row per held
// notification, naming the channels (push, email, desktop, ntfy, gotify,
// webhook) it skipped. When the user's quiet time ends, the release job
// sends one summary per channel and deletes the rows.
export const notificationDeliveryHoldTable = pgTable(
  "notification_delivery_hold",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    notificationId: text("notification_id")
      .notNull()
      .unique()
      .references(() => notificationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    channels: text("channels").array().notNull(),
    claimedAt: timestamp("claimed_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("notification_delivery_hold_user_idx").on(table.userId)],
);

export const userNotificationWorkspaceRuleTable = pgTable(
  "user_notification_workspace_rule",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    isActive: boolean("is_active").default(true).notNull(),
    emailEnabled: boolean("email_enabled").default(false).notNull(),
    ntfyEnabled: boolean("ntfy_enabled").default(false).notNull(),
    gotifyEnabled: boolean("gotify_enabled").default(false).notNull(),
    webhookEnabled: boolean("webhook_enabled").default(false).notNull(),
    pushEnabled: boolean("push_enabled").default(true).notNull(),
    projectMode: text("project_mode").default("all").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("user_notification_workspace_rule_userId_idx").on(table.userId),
    index("user_notification_workspace_rule_workspaceId_idx").on(
      table.workspaceId,
    ),
    unique("user_notification_workspace_rule_user_workspace_unique").on(
      table.userId,
      table.workspaceId,
    ),
    unique("user_notification_workspace_rule_workspace_id_id_unique").on(
      table.workspaceId,
      table.id,
    ),
  ],
);

export const userNotificationWorkspaceProjectTable = pgTable(
  "user_notification_workspace_project",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceRuleId: text("workspace_rule_id").notNull(),
    projectId: text("project_id").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.workspaceId, table.workspaceRuleId],
      foreignColumns: [
        userNotificationWorkspaceRuleTable.workspaceId,
        userNotificationWorkspaceRuleTable.id,
      ],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.projectId],
      foreignColumns: [projectTable.workspaceId, projectTable.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    index("user_notification_workspace_project_ruleId_idx").on(
      table.workspaceRuleId,
    ),
    index("user_notification_workspace_project_projectId_idx").on(
      table.projectId,
    ),
    index("user_notification_workspace_project_workspaceId_projectId_idx").on(
      table.workspaceId,
      table.projectId,
    ),
    index("unwp_workspaceId_workspaceRuleId_idx").on(
      table.workspaceId,
      table.workspaceRuleId,
    ),
    unique("user_notification_workspace_project_rule_project_unique").on(
      table.workspaceRuleId,
      table.projectId,
    ),
  ],
);

export const githubIntegrationTable = pgTable("github_integration", {
  id: text("id")
    .$defaultFn(() => createId())
    .primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    })
    .unique(),
  repositoryOwner: text("repository_owner").notNull(),
  repositoryName: text("repository_name").notNull(),
  installationId: integer("installation_id"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const integrationTable = pgTable(
  "integration",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    type: text("type").notNull(),
    config: text("config").notNull(),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("integration_projectId_idx").on(table.projectId),
    index("integration_type_idx").on(table.type),
    unique("integration_project_type_unique").on(table.projectId, table.type),
  ],
);

// Two-way Slack (#10): one bot connection per workspace. Tokens and the
// signing secret are sealed with the secret box (slack-app/secrets.ts) and
// never leave the server. `mode` is "socket" (an outbound WebSocket, no
// public URL needed) or "http" (signed Events and Interactivity requests).
export const slackConnectionTable = pgTable(
  "slack_connection",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    mode: text("mode").notNull().default("socket"),
    botToken: text("bot_token").notNull(),
    appToken: text("app_token"),
    signingSecret: text("signing_secret"),
    teamId: text("team_id"),
    teamName: text("team_name"),
    botUserId: text("bot_user_id"),
    defaultProjectId: text("default_project_id").references(
      () => projectTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    expandTaskKeys: boolean("expand_task_keys").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    lastConnectedAt: timestamp("last_connected_at", { mode: "date" }),
    lastError: text("last_error"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("slack_connection_workspace_unique").on(table.workspaceId),
    index("slack_connection_team_idx").on(table.teamId),
  ],
);

// A Slack user acting as a Margaya user in one workspace. Every Slack action
// runs as `userId` through the normal API authorization.
export const slackUserLinkTable = pgTable(
  "slack_user_link",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    slackTeamId: text("slack_team_id").notNull(),
    slackUserId: text("slack_user_id").notNull(),
    slackUserName: text("slack_user_name"),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    unique("slack_user_link_identity_unique").on(
      table.workspaceId,
      table.slackTeamId,
      table.slackUserId,
    ),
    index("slack_user_link_user_idx").on(table.userId),
  ],
);

export const githubImportTable = pgTable("github_import", {
  integrationId: text("integration_id")
    .primaryKey()
    .references(() => integrationTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
  runId: text("run_id")
    .notNull()
    .$defaultFn(() => createId()),
  state: jsonb("state").$type<GitHubImportState>().notNull(),
  updatedAt: timestamp("updated_at", { mode: "date" })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export const externalLinkTable = pgTable(
  "external_link",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    integrationId: text("integration_id")
      .notNull()
      .references(() => integrationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    resourceType: text("resource_type").notNull(),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    title: text("title"),
    metadata: text("metadata"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("external_link_taskId_idx").on(table.taskId),
    index("external_link_integrationId_idx").on(table.integrationId),
    index("external_link_externalId_idx").on(table.externalId),
    index("external_link_resourceType_idx").on(table.resourceType),
  ],
);

// User-added web links of a task. Integration-owned links live in
// external_link instead. `url` is stored normalized (utils/link-url.ts), so
// the unique index also rejects the same page written two ways.
export const taskLinkTable = pgTable(
  "task_link",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    url: text("url").notNull(),
    title: text("title"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("task_link_task_url_unique").on(table.taskId, table.url),
    index("task_link_createdBy_idx").on(table.createdBy),
  ],
);

export const commentTable = pgTable(
  "comment",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("comment_task_idx").on(table.taskId),
    index("comment_user_idx").on(table.userId),
  ],
);

export const taskRelationTable = pgTable(
  "task_relation",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    sourceTaskId: text("source_task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    targetTaskId: text("target_task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    relationType: text("relation_type").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  // Stored types: subtask (source is the parent), blocks, related, duplicate,
  // start_before and finish_before; see task-relation/types.ts. "One parent"
  // and "one relation per pair" are API rules, not constraints, because
  // existing installations may already hold rows that break them.
  (table) => [
    index("task_relation_source_type_idx").on(
      table.sourceTaskId,
      table.relationType,
    ),
    index("task_relation_target_type_idx").on(
      table.targetTaskId,
      table.relationType,
    ),
  ],
);

export const apikeyTable = pgTable(
  "apikey",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    configId: text("config_id").default("default").notNull(),
    name: text("name"),
    start: text("start"),
    referenceId: text("reference_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    prefix: text("prefix"),
    key: text("key").notNull(),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
    }),
    refillInterval: integer("refill_interval"),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at", { mode: "date" }),
    enabled: boolean("enabled").default(true),
    rateLimitEnabled: boolean("rate_limit_enabled").default(true),
    rateLimitTimeWindow: integer("rate_limit_time_window").default(86400000),
    rateLimitMax: integer("rate_limit_max").default(10),
    requestCount: integer("request_count").default(0),
    remaining: integer("remaining"),
    lastRequest: timestamp("last_request", { mode: "date" }),
    expiresAt: timestamp("expires_at", { mode: "date" }),
    createdAt: timestamp("created_at", { mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull(),
    permissions: text("permissions"),
    metadata: text("metadata"),
  },
  (table) => [
    index("apikey_configId_idx").on(table.configId),
    index("apikey_key_idx").on(table.key),
    index("apikey_referenceId_idx").on(table.referenceId),
    index("apikey_userId_idx").on(table.userId),
  ],
);

// Requests made with an API key, for the key owner: metadata only (method,
// route template, status, duration), never bodies, query strings or
// headers. Kept API_REQUEST_LOG_RETENTION_DAYS (api-key/request-log.ts).
export const apiRequestLogTable = pgTable(
  "api_request_log",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    apiKeyId: text("api_key_id")
      .notNull()
      .references(() => apikeyTable.id, { onDelete: "cascade" }),
    method: text("method").notNull(),
    route: text("route").notNull(),
    status: integer("status").notNull(),
    durationMs: integer("duration_ms").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("api_request_log_key_created_idx").on(
      table.apiKeyId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("api_request_log_created_idx").on(table.createdAt),
  ],
);

// Read-only iCalendar subscription feeds (calendar-feed/). Each row is one
// person's feed of one scope ("my_tasks" or "planning" for a workspace,
// "project" for one project) with its own secret URL token. Only a SHA-256
// hash of the token is stored, so the URL is shown once; regenerating
// replaces the hash and revoking deletes the row. Every fetch re-checks
// membership and project visibility.
export const calendarFeedTable = pgTable(
  "calendar_feed",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, { onDelete: "cascade" }),
    // Set only for kind "project".
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
    }),
    kind: text("kind").$type<"my_tasks" | "planning" | "project">().notNull(),
    // The calendar's display name (X-WR-CALNAME), in the creator's language.
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    // The token's first characters, to tell feeds apart; never enough to use.
    tokenStart: text("token_start").notNull(),
    lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    // One feed per person and scope; creating again regenerates its token.
    uniqueIndex("calendar_feed_user_workspace_kind_unique")
      .on(table.userId, table.workspaceId, table.kind)
      .where(sql`${table.projectId} is null`),
    uniqueIndex("calendar_feed_user_project_unique")
      .on(table.userId, table.projectId)
      .where(sql`${table.projectId} is not null`),
    index("calendar_feed_userId_idx").on(table.userId),
    index("calendar_feed_workspaceId_userId_idx").on(
      table.workspaceId,
      table.userId,
    ),
    index("calendar_feed_projectId_idx").on(table.projectId),
  ],
);

// Shared devices (shared-device/): a tablet at a line or dock stays enrolled
// in one workspace, and people unlock it as themselves with a personal PIN.
// Off for a workspace until an admin turns it on.
export const sharedDeviceSettingsTable = pgTable("shared_device_settings", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaceTable.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  // Members are asked to set a PIN; nobody is ever blocked for not having one.
  pinRequired: boolean("pin_required").notNull().default(false),
  // A device locks itself after this many idle minutes.
  idleMinutes: integer("idle_minutes").notNull().default(2),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const sharedDeviceTable = pgTable(
  "shared_device",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    location: text("location"),
    // Null: every project the person who unlocks can see.
    projectIds: jsonb("project_ids").$type<string[]>(),
    // SHA-256 of the device credential, set once the setup link is used.
    secretHash: text("secret_hash").unique(),
    // SHA-256 of the one-time setup code, cleared when it is used.
    setupCodeHash: text("setup_code_hash").unique(),
    setupExpiresAt: timestamp("setup_expires_at", {
      mode: "date",
      withTimezone: true,
    }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    enrolledAt: timestamp("enrolled_at", { mode: "date", withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("shared_device_workspaceId_idx").on(table.workspaceId)],
);

// The person sessions opened on a shared device. The session row itself is
// Better Auth's; this ties it to the device, its workspace and its limits.
export const sharedDeviceSessionTable = pgTable(
  "shared_device_session",
  {
    sessionId: text("session_id")
      .primaryKey()
      .references(() => sessionTable.id, { onDelete: "cascade" }),
    deviceId: text("device_id")
      .notNull()
      .references(() => sharedDeviceTable.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, { onDelete: "cascade" }),
    lastSeenAt: timestamp("last_seen_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("shared_device_session_deviceId_idx").on(table.deviceId),
    index("shared_device_session_userId_idx").on(table.userId),
  ],
);

// A person's shared-device PIN (Argon2id, like passwords) and optional badge
// code (an HMAC, so badges can be looked up without being stored).
export const userDevicePinTable = pgTable(
  "user_device_pin",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => userTable.id, { onDelete: "cascade" }),
    pinHash: text("pin_hash").notNull(),
    badgeCodeHash: text("badge_code_hash"),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("user_device_pin_badgeCodeHash_idx").on(table.badgeCodeHash),
  ],
);

export const deviceCodeTable = pgTable(
  "device_code",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    deviceCode: text("device_code").notNull(),
    userCode: text("user_code").notNull(),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
    status: text("status").notNull(),
    lastPolledAt: timestamp("last_polled_at", { mode: "date" }),
    pollingInterval: integer("polling_interval"),
    clientId: text("client_id"),
    scope: text("scope"),
  },
  (table) => [
    uniqueIndex("device_code_device_code_uidx").on(table.deviceCode),
    uniqueIndex("device_code_user_code_uidx").on(table.userCode),
    index("device_code_user_id_idx").on(table.userId),
  ],
);

export const mcpOauthStateTable = pgTable(
  "mcp_oauth_state",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    payload: jsonb("payload").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("mcp_oauth_state_kind_key_uidx").on(table.kind, table.key),
    index("mcp_oauth_state_expiresAt_idx").on(table.expiresAt),
  ],
);

// One approval of an MCP or A2A client by a person (mcp/tokens.ts): the family
// its access and refresh tokens belong to. Deleting the row revokes them all.
export const mcpOauthGrantTable = pgTable(
  "mcp_oauth_grant",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // A registered client's id, or the URL of its metadata document.
    clientId: text("client_id").notNull(),
    clientName: text("client_name"),
    // The host that published the client's metadata document; null for a
    // client that registered itself, whose name nobody checked.
    clientHost: text("client_host"),
    // The audience: tokens of this grant work at this endpoint only.
    // "app": a workspace's OAuth app (oauth_app); its tokens work at the REST
    // API, inside that workspace only.
    resource: text("resource").$type<"mcp" | "a2a" | "app">().notNull(),
    scope: text("scope").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
    // The grant ends here however often it is refreshed.
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    check(
      "mcp_oauth_grant_resource_check",
      sql`${table.resource} in ('mcp', 'a2a', 'app')`,
    ),
    index("mcp_oauth_grant_user_id_idx").on(table.userId),
    index("mcp_oauth_grant_expires_at_idx").on(table.expiresAt),
  ],
);

// Access and refresh tokens of a grant, stored as SHA-256 hashes only. A
// refresh token is used once: `usedAt` marks it, and seeing it again revokes
// the grant.
export const mcpOauthTokenTable = pgTable(
  "mcp_oauth_token",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    grantId: text("grant_id")
      .notNull()
      .references(() => mcpOauthGrantTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind").$type<"access" | "refresh">().notNull(),
    tokenHash: text("token_hash").notNull(),
    scope: text("scope").notNull(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    usedAt: timestamp("used_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "mcp_oauth_token_kind_check",
      sql`${table.kind} in ('access', 'refresh')`,
    ),
    uniqueIndex("mcp_oauth_token_token_hash_uidx").on(table.tokenHash),
    index("mcp_oauth_token_grant_id_idx").on(table.grantId),
    index("mcp_oauth_token_expires_at_idx").on(table.expiresAt),
  ],
);

// Auth-schema compatible aliases in schema.ts
export const user = userTable;
export const session = sessionTable;
export const account = accountTable;
export const verification = verificationTable;
export const workspace = workspaceTable;
export const team = teamTable;
export const teamMember = teamMemberTable;
export const workspace_member = workspaceUserTable;
export const invitation = invitationTable;
export const organizationRole = workspaceRoleTable;
export const apikey = apikeyTable;
export const deviceCode = deviceCodeTable;

// Auth-schema compatible relation exports in schema.ts
export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  teamMembers: many(teamMember),
  workspace_members: many(workspace_member),
  invitations: many(invitation),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const workspaceRelations = relations(workspace, ({ many }) => ({
  teams: many(team),
  workspace_members: many(workspace_member),
  invitations: many(invitation),
}));

export const teamRelations = relations(team, ({ one, many }) => ({
  workspace: one(workspace, {
    fields: [team.workspaceId],
    references: [workspace.id],
  }),
  teamMembers: many(teamMember),
}));

export const teamMemberRelations = relations(teamMember, ({ one }) => ({
  team: one(team, {
    fields: [teamMember.teamId],
    references: [team.id],
  }),
  user: one(user, {
    fields: [teamMember.userId],
    references: [user.id],
  }),
}));

export const workspace_memberRelations = relations(
  workspace_member,
  ({ one }) => ({
    workspace: one(workspace, {
      fields: [workspace_member.workspaceId],
      references: [workspace.id],
    }),
    user: one(user, {
      fields: [workspace_member.userId],
      references: [user.id],
    }),
  }),
);

export const invitationRelations = relations(invitation, ({ one }) => ({
  workspace: one(workspace, {
    fields: [invitation.workspaceId],
    references: [workspace.id],
  }),
  user: one(user, {
    fields: [invitation.inviterId],
    references: [user.id],
  }),
}));

export const organizationRoleRelations = relations(
  organizationRole,
  ({ one }) => ({
    workspace: one(workspace, {
      fields: [organizationRole.workspaceId],
      references: [workspace.id],
    }),
  }),
);

export const customFieldDefinitionTable = pgTable(
  "custom_field_definition",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    // CUSTOM_FIELD_TYPES in custom-field/field-types.ts.
    type: text("type").notNull(),
    required: boolean("required").default(false).notNull(),
    defaultValue: text("default_value"),
    options: jsonb("options"),
    // Formula fields only: the expression tree (custom-field/formula.ts).
    formula: jsonb("formula").$type<{
      result: "number" | "date";
      expression: Record<string, unknown>;
    }>(),
    position: integer("position").default(0).notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("custom_field_def_projectId_idx").on(table.projectId)],
);

export const customFieldValueTable = pgTable(
  "custom_field_value",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    fieldId: text("field_id")
      .notNull()
      .references(() => customFieldDefinitionTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    value: text("value"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("custom_field_value_taskId_idx").on(table.taskId),
    index("custom_field_value_fieldId_idx").on(table.fieldId),
    index("custom_field_value_field_value_idx").on(table.fieldId, table.value),
    unique("custom_field_value_task_field_unique").on(
      table.taskId,
      table.fieldId,
    ),
  ],
);

// Personal favorites, per user and workspace. `entity_id` is polymorphic, so
// cleanup on entity delete is explicit (entity-reference/registry.ts); the
// project FK cascade covers project deletes.
export const favoriteTable = pgTable(
  "favorite",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    entityType: text("entity_type").$type<FavoriteEntityType>().notNull(),
    entityId: text("entity_id").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("favorite_user_entity_unique").on(
      table.userId,
      table.entityType,
      table.entityId,
    ),
    index("favorite_user_workspace_position_idx").on(
      table.userId,
      table.workspaceId,
      table.position,
    ),
    index("favorite_entity_idx").on(table.entityType, table.entityId),
    index("favorite_projectId_idx").on(table.projectId),
  ],
);

// The last visited entities per user and workspace, trimmed to 20 on write.
export const recentVisitTable = pgTable(
  "recent_visit",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    entityType: text("entity_type").$type<RecentVisitEntityType>().notNull(),
    entityId: text("entity_id").notNull(),
    visitedAt: timestamp("visited_at", { mode: "date" }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    unique("recent_visit_user_entity_unique").on(
      table.userId,
      table.entityType,
      table.entityId,
    ),
    index("recent_visit_user_workspace_visited_idx").on(
      table.userId,
      table.workspaceId,
      table.visitedAt,
    ),
    index("recent_visit_entity_idx").on(table.entityType, table.entityId),
    index("recent_visit_projectId_idx").on(table.projectId),
  ],
);

// Personal markdown notes on Home, readable only by their owner. The
// plain-text projection feeds search and is never returned.
export const stickyTable = pgTable(
  "sticky",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    content: text("content").notNull().default(""),
    contentText: text("content_text").notNull().default(""),
    color: text("color").notNull().default("yellow"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("sticky_user_workspace_position_idx").on(
      table.userId,
      table.workspaceId,
      table.position,
      table.id,
    ),
    index("sticky_workspaceId_idx").on(table.workspaceId),
  ],
);

// Personal links on Home, one per normalized URL per user and workspace.
export const quickLinkTable = pgTable(
  "quick_link",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    url: text("url").notNull(),
    title: text("title"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("quick_link_user_workspace_url_unique").on(
      table.userId,
      table.workspaceId,
      table.url,
    ),
    index("quick_link_user_workspace_created_idx").on(
      table.userId,
      table.workspaceId,
      table.createdAt,
    ),
    index("quick_link_workspaceId_idx").on(table.workspaceId),
  ],
);

// Home widget order and visibility per user and workspace. Stored keys are
// normalized on read, so rows written before a widget existed stay valid.
export const homePreferenceTable = pgTable(
  "home_preference",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    widgets: jsonb("widgets")
      .$type<Array<{ key: string; enabled: boolean }>>()
      .notNull()
      .default([]),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("home_preference_user_workspace_unique").on(
      table.userId,
      table.workspaceId,
    ),
    index("home_preference_workspaceId_idx").on(table.workspaceId),
  ],
);

// A time-boxed iteration of a project. Dates are inclusive calendar days with
// no time zone; the status (draft, upcoming, current, completed) is derived
// from them against the server's UTC date and never stored.
export const cycleTable = pgTable(
  "cycle",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    sortOrder: doublePrecision("sort_order").notNull().default(65535),
    archivedAt: timestamp("archived_at", { mode: "date" }),
    // The progress report frozen by the first transfer of unfinished tasks,
    // so a completed cycle keeps its numbers after that work leaves.
    progressSnapshot: jsonb("progress_snapshot").$type<CycleProgressSnapshot>(),
    // Auto-rollover (opt-in per project): set once the job has handled this
    // ended cycle, whether or not anything moved, so it never runs twice.
    rolledOverAt: timestamp("rolled_over_at", { mode: "date" }),
    rolloverResult: jsonb("rollover_result").$type<{
      outcome: "moved" | "nothing_to_move" | "no_next_cycle";
      movedCount: number;
      targetCycleId: string | null;
      targetCycleName: string | null;
    }>(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("cycle_projectId_idx").on(table.projectId),
    index("cycle_ownerId_idx").on(table.ownerId),
    index("cycle_createdBy_idx").on(table.createdBy),
    check(
      "cycle_dates_check",
      sql`(${table.startDate} is null and ${table.endDate} is null) or (${table.startDate} is not null and ${table.endDate} is not null and ${table.startDate} <= ${table.endDate})`,
    ),
  ],
);

// Cycle membership. The task id is the primary key, so a task is in at most
// one cycle by construction.
export const cycleTaskTable = pgTable(
  "cycle_task",
  {
    taskId: text("task_id")
      .primaryKey()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    cycleId: text("cycle_id")
      .notNull()
      .references(() => cycleTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    addedBy: text("added_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    addedAt: timestamp("added_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("cycle_task_cycleId_idx").on(table.cycleId),
    index("cycle_task_addedBy_idx").on(table.addedBy),
  ],
);

// A named, feature-level grouping of tasks inside one project; a task can be
// in any number of modules. The status is set by hand. Dates are optional
// inclusive calendar days with no time zone. Names are unique per project,
// case-insensitively, archived modules included.
export const moduleTable = pgTable(
  "module",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    description: text("description"),
    status: text("status").$type<ModuleStatus>().notNull().default("backlog"),
    startDate: date("start_date", { mode: "string" }),
    targetDate: date("target_date", { mode: "string" }),
    leadId: text("lead_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    position: integer("position").notNull().default(0),
    archivedAt: timestamp("archived_at", { mode: "date" }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("module_project_name_unique").on(
      table.projectId,
      sql`lower(${table.name})`,
    ),
    index("module_projectId_position_idx").on(table.projectId, table.position),
    index("module_leadId_idx").on(table.leadId),
    index("module_createdBy_idx").on(table.createdBy),
    check(
      "module_dates_check",
      sql`${table.startDate} is null or ${table.targetDate} is null or ${table.startDate} <= ${table.targetDate}`,
    ),
  ],
);

// Module membership (many-to-many). Nothing ties the task's project to the
// module's project here, so writes check it and reads join on it.
export const moduleTaskTable = pgTable(
  "module_task",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    moduleId: text("module_id")
      .notNull()
      .references(() => moduleTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    unique("module_task_module_task_unique").on(table.moduleId, table.taskId),
    index("module_task_taskId_idx").on(table.taskId),
    index("module_task_createdBy_idx").on(table.createdBy),
  ],
);

export const moduleMemberTable = pgTable(
  "module_member",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    moduleId: text("module_id")
      .notNull()
      .references(() => moduleTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    unique("module_member_module_user_unique").on(table.moduleId, table.userId),
    index("module_member_userId_idx").on(table.userId),
  ],
);

// User-created reference links of a module. Integration-owned task links live
// in external_link instead.
export const moduleLinkTable = pgTable(
  "module_link",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    moduleId: text("module_id")
      .notNull()
      .references(() => moduleTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    url: text("url").notNull(),
    title: text("title"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("module_link_module_url_unique").on(table.moduleId, table.url),
    index("module_link_createdBy_idx").on(table.createdBy),
  ],
);

// An estimate system of a project: points, categories or time (minutes). A
// project may keep several, but at most one is active (the partial unique
// index); tasks only ever point at the active one's values. Names are unique
// per project, case-insensitively. The type never changes after insert.
export const estimateTable = pgTable(
  "estimate",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    type: text("type").$type<EstimateType>().notNull(),
    isActive: boolean("is_active").notNull().default(false),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("estimate_project_name_unique").on(
      table.projectId,
      sql`lower(${table.name})`,
    ),
    uniqueIndex("estimate_project_active_unique")
      .on(table.projectId)
      .where(sql`${table.isActive}`),
    index("estimate_createdBy_idx").on(table.createdBy),
    check(
      "estimate_type_check",
      sql`${table.type} in ('points', 'categories', 'time')`,
    ),
  ],
);

// One value of an estimate system. `value` is the display text (whole
// minutes for time systems); `numericValue` is the parsed number that totals
// sum, null for categories. Positions are 1..n per system, kept contiguous by
// the API, which also enforces value uniqueness.
export const estimatePointTable = pgTable(
  "estimate_point",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    estimateId: text("estimate_id")
      .notNull()
      .references(() => estimateTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    value: text("value").notNull(),
    numericValue: doublePrecision("numeric_value"),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("estimate_point_estimateId_position_idx").on(
      table.estimateId,
      table.position,
    ),
  ],
);

// A task's assignees, the source of truth for who a task is assigned to.
// `task.assignee_id` mirrors the first row (lowest position) and only the
// helpers in task/assignee-writes.ts (plus the startup repair) write it,
// in the same transaction as these rows. Rows are inserted and deleted,
// never updated; gaps in `position` are fine.
export const taskAssigneeTable = pgTable(
  "task_assignee",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    unique("task_assignee_task_user_unique").on(table.taskId, table.userId),
    index("task_assignee_userId_idx").on(table.userId),
    index("task_assignee_taskId_position_idx").on(table.taskId, table.position),
  ],
);

// Permission resources already added to the existing default role rows, so
// each new resource is backfilled once and a later admin edit that removes it
// is never undone. See utils/backfill-role-permissions.ts.
export const rolePermissionBackfillTable = pgTable("role_permission_backfill", {
  resource: text("resource").primaryKey(),
  appliedAt: timestamp("applied_at", { mode: "date" }).defaultNow().notNull(),
});

// Who watches a task (B10). `subscribed = false` is an explicit unsubscribe
// (muted), which also silences an assignee's watcher notifications. A
// task's watchers are its subscribed rows plus its assignees, minus muted
// rows. `reason` is why the row was last turned on.
export const taskSubscriberTable = pgTable(
  "task_subscriber",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    subscribed: boolean("subscribed").default(true).notNull(),
    reason: text("reason").default("manual").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("task_subscriber_task_user_unique").on(table.taskId, table.userId),
    index("task_subscriber_userId_idx").on(table.userId),
  ],
);

// Who is @mentioned where: the task description (comment_id null) or one
// comment. Mirrors the latest content for the `mention` filter;
// notifications diff old against new content instead.
export const taskMentionTable = pgTable(
  "task_mention",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    commentId: text("comment_id").references(() => activityTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("task_mention_description_unique")
      .on(table.taskId, table.userId)
      .where(sql`${table.commentId} is null`),
    uniqueIndex("task_mention_comment_unique")
      .on(table.commentId, table.userId)
      .where(sql`${table.commentId} is not null`),
    index("task_mention_taskId_idx").on(table.taskId),
    index("task_mention_userId_idx").on(table.userId, table.taskId),
    index("task_mention_commentId_idx").on(table.commentId),
  ],
);

// Emoji reactions on a task (comment_id null) or on one of its comments.
// `task_id` is always set, so one query loads a task's and its comments'
// reactions. Rows are only inserted and deleted.
export const reactionTable = pgTable(
  "reaction",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    commentId: text("comment_id").references(() => activityTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("reaction_task_user_emoji_unique")
      .on(table.taskId, table.userId, table.emoji)
      .where(sql`${table.commentId} is null`),
    uniqueIndex("reaction_comment_user_emoji_unique")
      .on(table.commentId, table.userId, table.emoji)
      .where(sql`${table.commentId} is not null`),
    index("reaction_taskId_createdAt_idx").on(table.taskId, table.createdAt),
    index("reaction_commentId_idx").on(table.commentId),
    index("reaction_userId_idx").on(table.userId),
  ],
);

// A saved task query (B4): filters, display and shown properties, for one
// project or (project_id null) the whole workspace. The API always writes the
// project's own workspace, and every read joins on it. Private views are
// visible to their owner only; an ownerless private view is purged lazily.
export const savedViewTable = pgTable(
  "saved_view",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    filters: jsonb("filters")
      .$type<ViewFilters>()
      .notNull()
      .default({ version: 1, root: null, archived: "exclude" }),
    // Normalized with the scope's defaults on read.
    display: jsonb("display")
      .$type<Partial<ViewDisplay>>()
      .notNull()
      .default({}),
    displayProperties: jsonb("display_properties")
      .$type<Partial<ViewDisplayProperties>>()
      .notNull()
      .default({}),
    access: text("access").$type<ViewAccess>().notNull().default("workspace"),
    isLocked: boolean("is_locked").notNull().default(false),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    lockedBy: text("locked_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("saved_view_workspace_project_idx").on(
      table.workspaceId,
      table.projectId,
    ),
    index("saved_view_projectId_idx").on(table.projectId),
    index("saved_view_ownerId_idx").on(table.ownerId),
    index("saved_view_lockedBy_idx").on(table.lockedBy),
    check(
      "saved_view_access_check",
      sql`${table.access} in ('private', 'workspace')`,
    ),
  ],
);

// Intake (B7): one row per request. The request itself is a task in the
// project's triage column; this row holds the triage state. `projectId` is the
// queue it was submitted to, which an accepted task may later leave.
export const intakeItemTable = pgTable(
  "intake_item",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // pending, snoozed, accepted, declined or duplicate. A snooze whose time
    // has passed reads as pending (intake/status.ts).
    status: text("status").notNull().default("pending"),
    snoozedUntil: timestamp("snoozed_until", {
      mode: "date",
      withTimezone: true,
    }),
    duplicateOfTaskId: text("duplicate_of_task_id").references(
      () => taskTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    resolutionNote: text("resolution_note"),
    source: text("source").notNull().default("in_app"),
    submittedBy: text("submitted_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Who sent an email or form request; they have no Margaya account.
    // Only triagers see it (intake:read), never the public form.
    submitterEmail: text("submitter_email"),
    submitterName: text("submitter_name"),
    // A request-form reporter's private status link (/request-status/<token>):
    // it shows the status and reporterNote, nothing else.
    statusToken: text("status_token"),
    // Where status emails go; set only when the reporter asked for them. Kept
    // apart from submitterEmail, which the form's admin chose to collect.
    reporterEmail: text("reporter_email"),
    reporterLocale: text("reporter_locale"),
    // A short note triagers write for the reporter (public on the status page).
    reporterNote: text("reporter_note"),
    // The last state a status email went out for, so none is sent twice.
    reporterNotified: text("reporter_notified"),
    triagedBy: text("triaged_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    triagedAt: timestamp("triaged_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("intake_item_task_unique").on(table.taskId),
    unique("intake_item_status_token_unique").on(table.statusToken),
    index("intake_item_project_status_created_idx").on(
      table.projectId,
      table.status,
      table.createdAt,
    ),
    index("intake_item_snoozed_until_idx")
      .on(table.snoozedUntil)
      .where(sql`${table.status} = 'snoozed'`),
    index("intake_item_submitted_by_idx").on(table.submittedBy),
    index("intake_item_duplicate_of_idx").on(table.duplicateOfTaskId),
    index("intake_item_triaged_by_idx").on(table.triagedBy),
    // Analytics (B8): the "triaged" series and the median time to triage.
    index("intake_item_project_triagedAt_idx")
      .on(table.projectId, table.triagedAt)
      .where(sql`${table.triagedAt} is not null`),
  ],
);

// Email intake (#8): one row per project. Mail reaches the project through
// the instance mailbox or webhook (plus-address `<base>+<addressToken>@...`)
// or through the project's own IMAP mailbox. The IMAP password is sealed
// with the secret box (purpose "intake-imap").
export const intakeEmailSettingsTable = pgTable(
  "intake_email_settings",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    enabled: boolean("enabled").notNull().default(false),
    addressToken: text("address_token").notNull(),
    allowedDomains: jsonb("allowed_domains")
      .$type<string[]>()
      .notNull()
      .default([]),
    blockedDomains: jsonb("blocked_domains")
      .$type<string[]>()
      .notNull()
      .default([]),
    imapEnabled: boolean("imap_enabled").notNull().default(false),
    imapHost: text("imap_host"),
    imapPort: integer("imap_port"),
    imapSecurity: text("imap_security")
      .$type<"tls" | "starttls">()
      .notNull()
      .default("tls"),
    imapUsername: text("imap_username"),
    imapPassword: text("imap_password"),
    imapFolder: text("imap_folder").notNull().default("INBOX"),
    lastPolledAt: timestamp("last_polled_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastReceivedAt: timestamp("last_received_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("intake_email_settings_project_unique").on(table.projectId),
    unique("intake_email_settings_address_token_unique").on(table.addressToken),
    index("intake_email_settings_imap_idx")
      .on(table.projectId)
      .where(sql`${table.enabled} and ${table.imapEnabled}`),
    check(
      "intake_email_settings_imap_security_check",
      sql`${table.imapSecurity} in ('tls', 'starttls')`,
    ),
  ],
);

// Every inbound message filed into a project (#8): skips a message seen
// twice and threads replies (In-Reply-To / References) onto their request.
export const intakeEmailMessageTable = pgTable(
  "intake_email_message",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    intakeItemId: text("intake_item_id")
      .notNull()
      .references(() => intakeItemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    messageId: text("message_id").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("intake_email_message_project_message_unique").on(
      table.projectId,
      table.messageId,
    ),
    index("intake_email_message_item_idx").on(table.intakeItemId),
  ],
);

// Public request form (#8): one per project, reached by its link token.
// Field modes are off, optional or required.
export const intakeFormTable = pgTable(
  "intake_form",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    enabled: boolean("enabled").notNull().default(false),
    token: text("token").notNull(),
    title: text("title"),
    intro: text("intro"),
    descriptionField: text("description_field")
      .$type<"off" | "optional" | "required">()
      .notNull()
      .default("optional"),
    emailField: text("email_field")
      .$type<"off" | "optional" | "required">()
      .notNull()
      .default("required"),
    nameField: text("name_field")
      .$type<"off" | "optional" | "required">()
      .notNull()
      .default("optional"),
    customFieldIds: jsonb("custom_field_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    confirmationMessage: text("confirmation_message"),
    // Photos and PDFs on the public form: off, optional or required.
    photoField: text("photo_field")
      .$type<"off" | "optional" | "required">()
      .notNull()
      .default("off"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("intake_form_project_unique").on(table.projectId),
    unique("intake_form_token_unique").on(table.token),
    check(
      "intake_form_field_modes_check",
      sql`${table.descriptionField} in ('off', 'optional', 'required') and ${table.emailField} in ('off', 'optional', 'required') and ${table.nameField} in ('off', 'optional', 'required')`,
    ),
    check(
      "intake_form_photo_field_check",
      sql`${table.photoField} in ('off', 'optional', 'required')`,
    ),
  ],
);

// Prefilled request-form links (QR labels): values for some of the form's
// custom fields, optionally locked. Reached as /request-form/<form token>
// ?preset=<id>; rotating the form link retires every preset link with it.
export const intakeFormPresetTable = pgTable(
  "intake_form_preset",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The label's title line, shown on the form as well (e.g. "Press 4").
    name: text("name").notNull(),
    values: jsonb("values")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    lockedFieldIds: jsonb("locked_field_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    // A "report a problem" label's asset: a request sent through this link
    // is linked to it (asset-register/). Null for an ordinary prefilled link.
    registerItemId: text("register_item_id").references(
      () => registerItemTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("intake_form_preset_project_idx").on(table.projectId, table.name),
    index("intake_form_preset_created_by_idx").on(table.createdBy),
    index("intake_form_preset_registerItemId_idx").on(table.registerItemId),
  ],
);

// Drafts (B11): a task its owner has not published yet. Kept out of `task`,
// so no task reader, counter or integration can ever see one, and no task
// number is taken before publishing. Private to `createdBy`. Cycle, module
// and estimate ids are soft references, revalidated when publishing.
export const taskDraftTable = pgTable(
  "task_draft",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // A deleted project leaves a workspace-level draft.
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdBy: text("created_by")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    status: text("status"),
    priority: text("priority").notNull().default("no-priority"),
    assigneeIds: jsonb("assignee_ids").$type<string[]>().notNull().default([]),
    labels: jsonb("labels")
      .$type<{ name: string; color: string }[]>()
      .notNull()
      .default([]),
    startDate: timestamp("start_date", { mode: "date" }),
    dueDate: timestamp("due_date", { mode: "date" }),
    customFieldValues: jsonb("custom_field_values")
      .$type<{ fieldId: string; value: string }[]>()
      .notNull()
      .default([]),
    cycleId: text("cycle_id"),
    moduleIds: jsonb("module_ids").$type<string[]>().notNull().default([]),
    estimatePointId: text("estimate_point_id"),
    // The chosen parent; a deleted parent leaves a top-level draft.
    parentTaskId: text("parent_task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_draft_owner_workspace_updated_idx").on(
      table.createdBy,
      table.workspaceId,
      table.updatedAt,
    ),
    index("task_draft_projectId_idx").on(table.projectId),
    index("task_draft_workspaceId_idx").on(table.workspaceId),
  ],
);

// Scheduled automations (B11): one row per project, created on the first
// settings write; no row means both rules are off. Turning a rule off keeps
// its months and column. The job records its last run here.
export const projectAutomationTable = pgTable(
  "project_automation",
  {
    projectId: text("project_id")
      .primaryKey()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    autoArchiveEnabled: boolean("auto_archive_enabled")
      .notNull()
      .default(false),
    autoArchiveMonths: integer("auto_archive_months").notNull().default(3),
    autoCloseEnabled: boolean("auto_close_enabled").notNull().default(false),
    autoCloseMonths: integer("auto_close_months").notNull().default(3),
    // Deleting the column pauses auto-close instead of blocking the delete.
    autoCloseColumnId: text("auto_close_column_id").references(
      () => columnTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    lastCheckedAt: timestamp("last_checked_at", { mode: "date" }),
    lastArchivedAt: timestamp("last_archived_at", { mode: "date" }),
    lastArchivedCount: integer("last_archived_count").notNull().default(0),
    lastClosedAt: timestamp("last_closed_at", { mode: "date" }),
    lastClosedCount: integer("last_closed_count").notNull().default(0),
    // Cycle auto-rollover: off by default. `cycleRolloverSince` is the first
    // end date (workspace day) that rolls over, so turning it on never moves
    // the work of cycles that ended long ago.
    cycleRolloverEnabled: boolean("cycle_rollover_enabled")
      .notNull()
      .default(false),
    cycleRolloverSince: date("cycle_rollover_since", { mode: "string" }),
    lastRolledOverAt: timestamp("last_rolled_over_at", { mode: "date" }),
    lastRolledOverCount: integer("last_rolled_over_count").notNull().default(0),
    // Flow anomaly alerts: off by default. The daily check runs once per
    // workspace day (`flowAlertsCheckedOn`); alerts go to the project lead.
    flowAlertsEnabled: boolean("flow_alerts_enabled").notNull().default(false),
    flowAlertsCheckedOn: date("flow_alerts_checked_on", { mode: "string" }),
    lastFlowAlertAt: timestamp("last_flow_alert_at", { mode: "date" }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "project_automation_months_check",
      sql`${table.autoArchiveMonths} between 1 and 12 and ${table.autoCloseMonths} between 1 and 12`,
    ),
    // The job's queue: enabled projects, least recently checked first.
    index("project_automation_active_idx")
      .on(table.lastCheckedAt)
      .where(sql`${table.autoArchiveEnabled} or ${table.autoCloseEnabled}`),
    index("project_automation_closeColumnId_idx").on(table.autoCloseColumnId),
    index("project_automation_updatedBy_idx").on(table.updatedBy),
    // The flow alert job's queue: opted-in projects, least recently checked.
    index("project_automation_flow_alerts_idx")
      .on(table.flowAlertsCheckedOn)
      .where(sql`${table.flowAlertsEnabled}`),
  ],
);

// One row per flow anomaly a project raised: metric and week window. The
// unique key makes "at most one notification per anomaly per window" hold
// across reruns and instances.
export const flowAlertTable = pgTable(
  "flow_alert",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    metric: text("metric")
      .$type<"wip" | "cycle_time" | "throughput">()
      .notNull(),
    direction: text("direction").$type<"high" | "low">().notNull(),
    windowStart: date("window_start", { mode: "string" }).notNull(),
    windowEnd: date("window_end", { mode: "string" }).notNull(),
    value: doublePrecision("value").notNull(),
    baselineMedian: doublePrecision("baseline_median").notNull(),
    baselineScale: doublePrecision("baseline_scale").notNull(),
    notifiedUserId: text("notified_user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    unique("flow_alert_project_metric_window_unique").on(
      table.projectId,
      table.metric,
      table.windowStart,
    ),
    index("flow_alert_projectId_createdAt_idx").on(
      table.projectId,
      table.createdAt,
    ),
    index("flow_alert_notifiedUserId_idx").on(table.notifiedUserId),
    check(
      "flow_alert_metric_check",
      sql`${table.metric} in ('wip', 'cycle_time', 'throughput')`,
    ),
    check(
      "flow_alert_direction_check",
      sql`${table.direction} in ('high', 'low')`,
    ),
  ],
);

// Task templates: optional per-project presets for new tasks. Columns,
// labels (workspace label ids), members and estimate points can go stale;
// the API drops stale references on read, so a template never blocks a
// create.
export const taskTemplateTable = pgTable(
  "task_template",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    titlePattern: text("title_pattern").notNull().default(""),
    description: text("description").notNull().default(""),
    columnId: text("column_id").references(() => columnTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    priority: text("priority"),
    labelIds: jsonb("label_ids").$type<string[]>().notNull().default([]),
    assigneeIds: jsonb("assignee_ids").$type<string[]>().notNull().default([]),
    estimatePointId: text("estimate_point_id").references(
      () => estimatePointTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Sub-task titles, created under the new task in this order.
    subtasks: jsonb("subtasks").$type<string[]>().notNull().default([]),
    // Custom field id -> value the new task starts with.
    customFieldValues: jsonb("custom_field_values")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    // A repeat rule (setTaskRecurrenceBody) put on each new task; null = none.
    recurrence: jsonb("recurrence").$type<{
      frequency: "daily" | "weekly" | "monthly" | "yearly";
      interval?: number;
      weekdays?: number[];
      monthDay?: number;
      monthWeek?: 1 | 2 | 3 | 4 | -1;
      monthWeekday?: number;
      skipNonWorkingDays?: boolean;
      resetSubtasks?: boolean;
      trigger?: "completion" | "schedule";
      endDate?: string | null;
      maxOccurrences?: number | null;
    } | null>(),
    position: integer("position").notNull().default(0),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_template_projectId_position_idx").on(
      table.projectId,
      table.position,
    ),
    uniqueIndex("task_template_project_name_unique").on(
      table.projectId,
      sql`lower(${table.name})`,
    ),
    index("task_template_columnId_idx").on(table.columnId),
    index("task_template_estimatePointId_idx").on(table.estimatePointId),
    index("task_template_createdBy_idx").on(table.createdBy),
  ],
);

// Recurring tasks (opt-in). One rule per series, held by the series' current
// task. Completing that task (trigger `completion`) or reaching
// `next_run_date` in the workspace's time zone (trigger `schedule`) creates
// the next instance and moves the rule onto it, in one transaction under the
// rule's row lock, so one occurrence never yields two tasks. Dates are
// workspace-local calendar dates.
export const taskRecurrenceTable = pgTable(
  "task_recurrence",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // daily | weekly | monthly | yearly
    frequency: text("frequency").notNull(),
    interval: integer("interval").notNull().default(1),
    // Weekly only: 0 Sunday to 6 Saturday.
    weekdays: integer("weekdays").array(),
    // Monthly only: 1 to 31, clamped to the month's last day.
    monthDay: integer("month_day"),
    // Monthly and yearly, set together instead of a day number: the 1st to
    // 4th (1 to 4) or last (-1) `month_weekday` (0 Sunday to 6 Saturday).
    monthWeek: integer("month_week"),
    monthWeekday: integer("month_weekday"),
    // An occurrence on a non-working day of the workspace lands on the next
    // working day.
    skipNonWorkingDays: boolean("skip_non_working_days")
      .notNull()
      .default(false),
    // The next instance gets an open copy of this one's sub-tasks.
    resetSubtasks: boolean("reset_subtasks").notNull().default(false),
    // completion | schedule
    trigger: text("trigger").notNull().default("completion"),
    // The current instance's occurrence date; the pattern counts from it.
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
    // Days the current instance was moved past `anchor_date` to reach a
    // working day, so the rhythm keeps counting from the occurrence itself.
    movedDays: integer("moved_days").notNull().default(0),
    endDate: date("end_date", { mode: "string" }),
    maxOccurrences: integer("max_occurrences"),
    // Instances so far, the first task included.
    occurrenceCount: integer("occurrence_count").notNull().default(1),
    // Schedule trigger only: when the job creates the next instance. Null
    // once the series has ended.
    nextRunDate: date("next_run_date", { mode: "string" }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("task_recurrence_taskId_unique").on(table.taskId),
    index("task_recurrence_nextRunDate_idx")
      .on(table.nextRunDate)
      .where(sql`${table.nextRunDate} is not null`),
    index("task_recurrence_createdBy_idx").on(table.createdBy),
  ],
);

// Saved analytics reports: a named chart-builder configuration. Private
// reports are visible to their owner only; workspace reports to everyone
// with analytics access. The scope is re-checked against the viewer on use.
export const analyticsReportTable = pgTable(
  "analytics_report",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    name: text("name").notNull(),
    visibility: text("visibility")
      .$type<"private" | "workspace">()
      .notNull()
      .default("private"),
    config: jsonb("config").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("analytics_report_workspaceId_idx").on(table.workspaceId),
    index("analytics_report_ownerId_idx").on(table.ownerId),
    check(
      "analytics_report_visibility_check",
      sql`${table.visibility} in ('private', 'workspace')`,
    ),
  ],
);

// Pages (B5): project documents. The Yjs state is the source of truth for
// the content; markdown and plain text are projections the server rewrites
// on every content write. `projectId` is nullable for later workspace-level
// pages, but always set today. `updatedAt` is set explicitly (no $onUpdate):
// lock, access, archive and position changes must not bump it.
export const pageTable = pgTable(
  "page",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    parentId: text("parent_id"),
    position: integer("position").notNull().default(0),
    title: text("title").notNull().default(""),
    logoKind: text("logo_kind").$type<PageLogoKind>(),
    logoValue: text("logo_value"),
    access: text("access").$type<PageAccess>().notNull().default("public"),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    isLocked: boolean("is_locked").notNull().default(false),
    lockedById: text("locked_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    lockedAt: timestamp("locked_at", { mode: "date" }),
    archivedAt: timestamp("archived_at", { mode: "date" }),
    isFullWidth: boolean("is_full_width").notNull().default(false),
    // The page's canvas (page-canvas/): a whiteboard in the same project,
    // created the first time someone opens the page as a canvas. One board
    // per page; a board deleted for good leaves the page without a canvas.
    canvasWhiteboardId: text("canvas_whiteboard_id")
      .references(() => whiteboardTable.id, {
        onDelete: "set null",
        onUpdate: "cascade",
      })
      .unique("page_canvas_whiteboard_id_unique"),
    // The read-only public link: set while published, cleared (revoked) on
    // unpublish. A later publish issues a new token.
    publicToken: text("public_token").unique("page_public_token_unique"),
    publishedAt: timestamp("published_at", { mode: "date" }),
    publishedById: text("published_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    contentYjs: bytea("content_yjs"),
    contentMarkdown: text("content_markdown").notNull().default(""),
    contentText: text("content_text").notNull().default(""),
    contentVersion: integer("content_version").notNull().default(0),
    // Set when AI wrote or added to the content (ai/provenance.ts). Pages
    // are collaborative, so this marks the page, not single blocks.
    aiProvenance: jsonb("ai_provenance").$type<AiProvenance>(),
    createdById: text("created_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedById: text("updated_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Set while the page is in the trash. Only archived pages can be deleted
    // and a trashed page stays archived, so every read that skips archived
    // pages skips trashed ones too.
    deletedAt: timestamp("deleted_at", { mode: "date" }),
    deletedById: text("deleted_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Workspace page tags (page_tag ids). Not foreign keys: deleting a tag
    // removes its id from every page, and reads skip unknown ids.
    tagIds: text("tag_ids").array().notNull().default(sql`'{}'::text[]`),
    // Set on a person's daily journal entry: the owner's calendar day.
    journalDate: date("journal_date", { mode: "string" }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    // Deleting a page for good moves any children left to the root.
    foreignKey({
      name: "page_parent_id_page_id_fk",
      columns: [table.parentId],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    index("page_project_parent_position_idx").on(
      table.projectId,
      table.parentId,
      table.position,
    ),
    index("page_workspace_idx").on(table.workspaceId),
    index("page_owner_idx").on(table.ownerId),
    index("page_parent_idx").on(table.parentId),
    index("page_lockedById_idx").on(table.lockedById),
    index("page_createdById_idx").on(table.createdById),
    index("page_updatedById_idx").on(table.updatedById),
    index("page_deletedById_idx").on(table.deletedById),
    index("page_projectId_deletedAt_idx")
      .on(table.projectId, table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    index("page_tag_ids_idx").using("gin", table.tagIds),
    index("page_journal_idx")
      .on(table.projectId, table.ownerId, table.journalDate)
      .where(sql`${table.journalDate} is not null`),
    check("page_access_check", sql`${table.access} in ('public', 'private')`),
    check(
      "page_logo_check",
      sql`(${table.logoKind} is null and ${table.logoValue} is null) or (${table.logoKind} in ('emoji', 'icon') and ${table.logoValue} is not null)`,
    ),
  ],
);

// A project's collaborative canvas (whiteboard/). The board itself is the
// Yjs state in `content_yjs`; `content_text` and `element_count` are
// projections written on every persist, for search and the list.
export const whiteboardTable = pgTable(
  "whiteboard",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    title: text("title").notNull().default(""),
    // One emoji, or null.
    icon: text("icon"),
    isLocked: boolean("is_locked").notNull().default(false),
    lockedById: text("locked_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    lockedAt: timestamp("locked_at", { mode: "date" }),
    archivedAt: timestamp("archived_at", { mode: "date" }),
    // Set while the board is in the trash; only archived boards get there.
    deletedAt: timestamp("deleted_at", { mode: "date" }),
    deletedById: text("deleted_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // The read-only public link; a new token on every publish.
    publicToken: text("public_token").unique("whiteboard_public_token_unique"),
    publishedAt: timestamp("published_at", { mode: "date" }),
    publishedById: text("published_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    contentYjs: bytea("content_yjs"),
    contentText: text("content_text").notNull().default(""),
    elementCount: integer("element_count").notNull().default(0),
    contentVersion: integer("content_version").notNull().default(0),
    createdById: text("created_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedById: text("updated_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("whiteboard_projectId_archivedAt_idx").on(
      table.projectId,
      table.archivedAt,
    ),
    index("whiteboard_workspace_idx").on(table.workspaceId),
    index("whiteboard_deletedAt_idx")
      .on(table.deletedAt)
      .where(sql`${table.deletedAt} is not null`),
    index("whiteboard_lockedById_idx").on(table.lockedById),
    index("whiteboard_createdById_idx").on(table.createdById),
    index("whiteboard_updatedById_idx").on(table.updatedById),
    index("whiteboard_deletedById_idx").on(table.deletedById),
    index("whiteboard_publishedById_idx").on(table.publishedById),
  ],
);

// Images placed on a whiteboard. Only raster types whose bytes were checked
// after upload get a row; the storage object goes when the board is deleted
// for good.
export const whiteboardAssetTable = pgTable(
  "whiteboard_asset",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    whiteboardId: text("whiteboard_id")
      .notNull()
      .references(() => whiteboardTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    objectKey: text("object_key").notNull().unique(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    width: integer("width"),
    height: integer("height"),
    createdById: text("created_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("whiteboard_asset_whiteboard_idx").on(table.whiteboardId),
    index("whiteboard_asset_workspace_idx").on(table.workspaceId),
    index("whiteboard_asset_createdById_idx").on(table.createdById),
  ],
);

// Which tasks have a card on which board, rewritten from the board's
// content on every persist ("On whiteboards" on a task).
export const whiteboardTaskLinkTable = pgTable(
  "whiteboard_task_link",
  {
    whiteboardId: text("whiteboard_id")
      .notNull()
      .references(() => whiteboardTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
  },
  (table) => [
    primaryKey({ columns: [table.whiteboardId, table.taskId] }),
    index("whiteboard_task_link_task_idx").on(table.taskId),
  ],
);

// A board's history for its project members (the audit log is for admins):
// lifecycle changes and at most one "edited" row per person per board every
// ten minutes. `metadata` holds the board title at the time, never content.
export const whiteboardActivityTable = pgTable(
  "whiteboard_activity",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    whiteboardId: text("whiteboard_id")
      .notNull()
      .references(() => whiteboardTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    actorId: text("actor_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    action: text("action").notNull(),
    metadata: jsonb("metadata").$type<{ title?: string | null }>(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Newest first per board; NULLS FIRST matches a plain `desc` order.
    index("whiteboard_activity_whiteboard_created_idx").on(
      table.whiteboardId,
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    index("whiteboard_activity_workspace_idx").on(table.workspaceId),
    index("whiteboard_activity_actor_idx").on(table.actorId),
  ],
);

// Saved states of a board (whiteboard/versions.ts), as plain elements and
// settings rather than Yjs, so they survive changes to the live document's
// shape. `kind`: "auto" (the board as it was before an editing session, at
// most one every 10 minutes), "manual" (saved by someone, optionally named)
// or "restore" (the content a restore put back). At most 20 automatic and
// restore versions and 20 manual ones are kept per board. `content_hash`
// ignores version stamps, so identical states are not stored twice in a row.
export const whiteboardVersionTable = pgTable(
  "whiteboard_version",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    whiteboardId: text("whiteboard_id")
      .notNull()
      .references(() => whiteboardTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind").notNull().default("auto"),
    name: text("name"),
    createdById: text("created_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    contributorIds: jsonb("contributor_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    contentJson: jsonb("content_json")
      .$type<{ elements: unknown[]; settings: Record<string, unknown> }>()
      .notNull(),
    contentHash: text("content_hash").notNull().default(""),
    elementCount: integer("element_count").notNull().default(0),
    // The version a restore copied; no foreign key, it may be trimmed later.
    restoredFromId: text("restored_from_id"),
    // When the board was in this state (its last save before the snapshot).
    savedAt: timestamp("saved_at", { mode: "date" }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("whiteboard_version_whiteboard_created_idx").on(
      table.whiteboardId,
      table.createdAt,
    ),
    index("whiteboard_version_workspace_idx").on(table.workspaceId),
    index("whiteboard_version_createdById_idx").on(table.createdById),
  ],
);

// Comments on a page. They go with the page when it is deleted for good and
// stay internal: public links never show them. A deleted account keeps its
// comments without an author.
export const pageCommentTable = pgTable(
  "page_comment",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    pageId: text("page_id")
      .notNull()
      .references(() => pageTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("page_comment_page_created_idx").on(table.pageId, table.createdAt),
    index("page_comment_user_idx").on(table.userId),
  ],
);

// Comment threads (C3) on a page or a whiteboard: exactly one of the two.
// `anchor_kind`: page, text or block on pages; board, element or point on
// boards (comment-thread/types.ts). The workspace and project come from the
// page or board, so a moved page keeps its threads right. They go with the
// page or board when it is deleted for good and never show on public links.
// Older flat `page_comment` rows were copied in as page-level threads, each
// thread and its first comment keeping the old comment's id.
export const commentThreadTable = pgTable(
  "comment_thread",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    pageId: text("page_id").references(() => pageTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    whiteboardId: text("whiteboard_id").references(() => whiteboardTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    anchorKind: text("anchor_kind").notNull().default("page"),
    anchor: jsonb("anchor").$type<CommentThreadAnchor>(),
    /** The selected text (or element label) when the thread began. */
    quote: text("quote"),
    createdById: text("created_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    resolvedAt: timestamp("resolved_at", { mode: "date", withTimezone: true }),
    resolvedById: text("resolved_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    /** Bumped by every reply, edit, resolve and reopen. */
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("comment_thread_page_created_idx").on(table.pageId, table.createdAt),
    index("comment_thread_whiteboard_created_idx").on(
      table.whiteboardId,
      table.createdAt,
    ),
    index("comment_thread_created_by_idx").on(table.createdById),
    index("comment_thread_resolved_by_idx").on(table.resolvedById),
    check(
      "comment_thread_one_target",
      sql`(${table.pageId} is null) <> (${table.whiteboardId} is null)`,
    ),
  ],
);

// The comments of a thread, oldest first; the first one opens the thread.
// A deleted account keeps its comments without an author.
export const threadCommentTable = pgTable(
  "thread_comment",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    threadId: text("thread_id")
      .notNull()
      .references(() => commentThreadTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("thread_comment_thread_created_idx").on(
      table.threadId,
      table.createdAt,
    ),
    index("thread_comment_user_idx").on(table.userId),
  ],
);

// Emoji reactions on a thread comment (the keys of reaction/emoji.ts).
// Rows are only inserted and deleted.
export const threadCommentReactionTable = pgTable(
  "thread_comment_reaction",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    commentId: text("comment_id")
      .notNull()
      .references(() => threadCommentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("thread_comment_reaction_unique").on(
      table.commentId,
      table.userId,
      table.emoji,
    ),
    index("thread_comment_reaction_user_idx").on(table.userId),
  ],
);

// How each person last viewed a page: as the page or as its canvas
// (page-canvas/). A missing row reads as "page".
export const pageViewPreferenceTable = pgTable(
  "page_view_preference",
  {
    pageId: text("page_id")
      .notNull()
      .references(() => pageTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    mode: text("mode").$type<"page" | "canvas">().notNull().default("page"),
    updatedAt: timestamp("updated_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pageId, table.userId] }),
    index("page_view_preference_user_idx").on(table.userId),
    check(
      "page_view_preference_mode_check",
      sql`${table.mode} in ('page', 'canvas')`,
    ),
  ],
);

// Who watches a page: its subscribed rows plus its owner, minus muted rows.
// `subscribed = false` is an explicit unwatch (muted).
export const pageSubscriberTable = pgTable(
  "page_subscriber",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    pageId: text("page_id")
      .notNull()
      .references(() => pageTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    subscribed: boolean("subscribed").default(true).notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("page_subscriber_page_user_unique").on(table.pageId, table.userId),
    index("page_subscriber_userId_idx").on(table.userId),
  ],
);

// Saved page templates: markdown that "New page from template" copies. A
// null `projectId` makes the template available in every project of the
// workspace.
export const pageTemplateTable = pgTable(
  "page_template",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    name: text("name").notNull(),
    logoKind: text("logo_kind").$type<PageLogoKind>(),
    logoValue: text("logo_value"),
    contentMarkdown: text("content_markdown").notNull().default(""),
    createdById: text("created_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("page_template_workspace_project_idx").on(
      table.workspaceId,
      table.projectId,
    ),
    index("page_template_project_idx").on(table.projectId),
    index("page_template_createdById_idx").on(table.createdById),
    check(
      "page_template_logo_check",
      sql`(${table.logoKind} is null and ${table.logoValue} is null) or (${table.logoKind} in ('emoji', 'icon') and ${table.logoValue} is not null)`,
    ),
  ],
);

// Saved snapshots of a page's content (JSON and markdown, not Yjs). A later
// save by the same user within 10 minutes updates the newest one; at most 20
// are kept per page.
export const pageVersionTable = pgTable(
  "page_version",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    pageId: text("page_id")
      .notNull()
      .references(() => pageTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    contributorIds: jsonb("contributor_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    title: text("title").notNull().default(""),
    contentJson: jsonb("content_json")
      .$type<Record<string, unknown>>()
      .notNull(),
    contentMarkdown: text("content_markdown").notNull().default(""),
    lastSavedAt: timestamp("last_saved_at", { mode: "date" })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("page_version_page_saved_idx").on(table.pageId, table.lastSavedAt),
    index("page_version_ownerId_idx").on(table.ownerId),
  ],
);

// Saved versions of a task's description (C9). A later save by the same
// author within 10 minutes updates the newest one; at most 50 are kept per
// task. They go with the task when it is deleted for good.
export const taskDescriptionVersionTable = pgTable(
  "task_description_version",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Null for the description a task had before its history began, and for
    // deleted users.
    authorId: text("author_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    content: text("content").notNull().default(""),
    savedAt: timestamp("saved_at", { mode: "date" }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("task_description_version_task_saved_idx").on(
      table.taskId,
      table.savedAt,
    ),
    index("task_description_version_authorId_idx").on(table.authorId),
  ],
);

// Approval records (task-approval/): a request asks named people to approve
// a task. Decisions live on the approver rows. A request is never edited
// after it resolves; asking again makes a new one, so the history stays.
// `fingerprint` is the task's state when it was requested (task-approval/
// fingerprint.ts).
export const taskApprovalRequestTable = pgTable(
  "task_approval_request",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    requestedBy: text("requested_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reason: text("reason").notNull(),
    // The policy that asked. Someone who approves their own request may do so
    // only while the policy names nobody else (approval-policy/self-approval).
    policyId: text("policy_id").references(
      (): AnyPgColumn => approvalPolicyTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // How many approvals make it approved; the approver count means "all".
    requiredCount: integer("required_count").notNull(),
    // Approvers decide one after another, in `position` order.
    ordered: boolean("ordered").notNull().default(false),
    status: text("status")
      .$type<
        "pending" | "approved" | "rejected" | "changes_requested" | "cancelled"
      >()
      .notNull()
      .default("pending"),
    fingerprint: jsonb("fingerprint").$type<Record<string, string>>().notNull(),
    // The fingerprint when it became approved: later edits read as
    // "changed since approval".
    approvedFingerprint: jsonb("approved_fingerprint").$type<
      Record<string, string>
    >(),
    resolvedAt: timestamp("resolved_at", { mode: "date" }),
    cancelledBy: text("cancelled_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_approval_request_task_created_idx").on(
      table.taskId,
      table.createdAt,
    ),
    // One open request per task.
    uniqueIndex("task_approval_request_task_pending_unique")
      .on(table.taskId)
      .where(sql`${table.status} = 'pending'`),
    index("task_approval_request_requestedBy_idx").on(table.requestedBy),
    index("task_approval_request_policyId_idx").on(table.policyId),
    check(
      "task_approval_request_status_check",
      sql`${table.status} in ('pending', 'approved', 'rejected', 'changes_requested', 'cancelled')`,
    ),
    check(
      "task_approval_request_required_count_check",
      sql`${table.requiredCount} >= 1`,
    ),
  ],
);

export const taskApprovalApproverTable = pgTable(
  "task_approval_approver",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    requestId: text("request_id")
      .notNull()
      .references(() => taskApprovalRequestTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Set null keeps the record when the account is deleted; `userName`
    // still says who it was.
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    userName: text("user_name").notNull(),
    position: integer("position").notNull(),
    decision: text("decision").$type<
      "approved" | "rejected" | "changes_requested"
    >(),
    comment: text("comment"),
    decidedAt: timestamp("decided_at", { mode: "date" }),
    // The task's state when this person decided.
    fingerprint: jsonb("fingerprint").$type<Record<string, string>>(),
    // The column the task was in when this person decided.
    statusName: text("status_name"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("task_approval_approver_request_idx").on(
      table.requestId,
      table.position,
    ),
    // Keeps "set null" on account deletion from scanning the table.
    index("task_approval_approver_userId_idx").on(table.userId),
    // "Awaiting my approval".
    index("task_approval_approver_user_open_idx")
      .on(table.userId)
      .where(sql`${table.decision} is null`),
    unique("task_approval_approver_request_user_unique").on(
      table.requestId,
      table.userId,
    ),
    check(
      "task_approval_approver_decision_check",
      sql`${table.decision} is null or ${table.decision} in ('approved', 'rejected', 'changes_requested')`,
    ),
  ],
);

// Members, tasks and pages a page's content references. Rows stay while the
// reference stays, so `createdAt` is when it first appeared. Targets are not
// foreign keys; reads filter out the ones that are gone.
export const pageReferenceTable = pgTable(
  "page_reference",
  {
    pageId: text("page_id")
      .notNull()
      .references(() => pageTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    entityType: text("entity_type").$type<PageReferenceType>().notNull(),
    entityId: text("entity_id").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "page_reference_pkey",
      columns: [table.pageId, table.entityType, table.entityId],
    }),
    index("page_reference_entity_idx").on(table.entityType, table.entityId),
    check(
      "page_reference_entity_type_check",
      sql`${table.entityType} in ('user', 'task', 'page')`,
    ),
  ],
);

// Workspace-wide page tags. Pages hold the ids (page.tag_ids); a rename or
// recolour shows on every page at once.
export const pageTagTable = pgTable(
  "page_tag",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    color: text("color").$type<PageTagColor>().notNull().default("gray"),
    createdById: text("created_by_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("page_tag_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("page_tag_createdById_idx").on(table.createdById),
  ],
);

// A person's saved page list in a workspace: rules (tags, creator, project,
// updated date) plus pages added or left out by hand. Personal, shown in
// their Pages sidebar. Page ids are not foreign keys; reads skip pages that
// are gone or hidden.
export const pageCollectionTable = pgTable(
  "page_collection",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    rules: jsonb("rules")
      .$type<PageCollectionRules>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    includedPageIds: text("included_page_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    excludedPageIds: text("excluded_page_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("page_collection_workspace_owner_idx").on(
      table.workspaceId,
      table.ownerId,
      table.position,
    ),
    index("page_collection_ownerId_idx").on(table.ownerId),
  ],
);

// Asynchronous task exports (B13). One row per requested export: the queue,
// the job's lease and the download history. Files live in object storage
// when it is configured, otherwise in `task_export_file`. Deleting a
// project keeps its exports (their files are snapshots until they expire).
export const taskExportTable = pgTable(
  "task_export",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    requestedBy: text("requested_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // "tasks", or "workspace": a ZIP of the whole workspace (workspace-export/).
    kind: text("kind").$type<TaskExportKind>().notNull().default("tasks"),
    format: text("format").$type<TaskExportFormat>().notNull(),
    // Resolved when the export is requested, in export order.
    projectIds: text("project_ids").array().notNull(),
    splitByProject: boolean("split_by_project").notNull().default(false),
    includeArchived: boolean("include_archived").notNull().default(true),
    // Whole-workspace exports: whether stored files go into the archive.
    includeFiles: boolean("include_files").notNull().default(false),
    status: text("status")
      .$type<TaskExportStatus>()
      .notNull()
      .default("queued"),
    // A safe, user-facing reason; never raw exception text.
    error: text("error"),
    taskCount: integer("task_count"),
    // Whole-workspace exports: files written, and files storage no longer had.
    fileCount: integer("file_count"),
    missingFileCount: integer("missing_file_count"),
    fileName: text("file_name"),
    contentType: text("content_type"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    storage: text("storage").$type<TaskExportStorage>(),
    // The full object key, S3_KEY_PREFIX included. Null for database
    // storage and once the file has expired.
    objectKey: text("object_key"),
    attempts: integer("attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", {
      mode: "date",
      withTimezone: true,
    }),
    startedAt: timestamp("started_at", { mode: "date", withTimezone: true }),
    completedAt: timestamp("completed_at", {
      mode: "date",
      withTimezone: true,
    }),
    expiresAt: timestamp("expires_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("task_export_history_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("task_export_requester_idx").on(
      table.requestedBy,
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index("task_export_queue_idx")
      .on(table.createdAt)
      .where(sql`${table.status} = 'queued'`),
    index("task_export_expiry_idx")
      .on(table.expiresAt)
      .where(sql`${table.status} = 'completed'`),
  ],
);

// The finished file of an export stored in Postgres, used when object
// storage is not configured (at most 25 MiB, enforced by the job).
export const taskExportFileTable = pgTable("task_export_file", {
  exportId: text("export_id")
    .primaryKey()
    .references(() => taskExportTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
  content: bytea("content").notNull(),
  createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
    .defaultNow()
    .notNull(),
});

// Workspace webhooks (B13a): signed HTTP deliveries of workspace events to
// endpoints an admin registers. Separate from the per-project generic
// webhook integration and from personal notification webhooks.
export const workspaceWebhookTable = pgTable(
  "workspace_webhook",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name"),
    // Normalized (lower-case scheme and host, no fragment, no default port).
    url: text("url").notNull(),
    // Subscription patterns: "*", "<family>.*" or exact public event names.
    events: text("events").array().notNull().default(sql`ARRAY['*']::text[]`),
    isActive: boolean("is_active").notNull().default(true),
    disabledReason: text("disabled_reason").$type<WebhookDisabledReason>(),
    disabledAt: timestamp("disabled_at", { mode: "date", withTimezone: true }),
    // Sealed with the AES-256-GCM secret box (key derived from AUTH_SECRET).
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretLast4: text("secret_last4").notNull(),
    previousSecretCiphertext: text("previous_secret_ciphertext"),
    previousSecretExpiresAt: timestamp("previous_secret_expires_at", {
      mode: "date",
      withTimezone: true,
    }),
    secretRotatedAt: timestamp("secret_rotated_at", {
      mode: "date",
      withTimezone: true,
    }),
    // Consecutive deliveries that failed for good since the last success.
    failureStreak: integer("failure_streak").notNull().default(0),
    failingSince: timestamp("failing_since", {
      mode: "date",
      withTimezone: true,
    }),
    lastSuccessAt: timestamp("last_success_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastFailureAt: timestamp("last_failure_at", {
      mode: "date",
      withTimezone: true,
    }),
    // Receives the auto-disable email.
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("workspace_webhook_workspace_url_unique").on(
      table.workspaceId,
      table.url,
    ),
    index("workspace_webhook_active_idx")
      .on(table.workspaceId)
      .where(sql`${table.isActive}`),
    index("workspace_webhook_created_by_idx").on(table.createdBy),
  ],
);

// The webhook outbox and delivery log. Any instance claims due rows with
// FOR UPDATE SKIP LOCKED; `body` is serialized once so every attempt sends
// identical bytes. Rows are deleted after WEBHOOK_DELIVERY_RETENTION_DAYS.
export const webhookDeliveryTable = pgTable(
  "webhook_delivery",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    webhookId: text("webhook_id")
      .notNull()
      .references(() => workspaceWebhookTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    event: text("event").notNull(),
    entityType: text("entity_type").$type<WebhookEntityType>().notNull(),
    entityId: text("entity_id"),
    // No FK: the log outlives a deleted project.
    projectId: text("project_id"),
    summary: text("summary"),
    body: text("body").notNull(),
    status: text("status")
      .$type<WebhookDeliveryStatus>()
      .notNull()
      .default("pending"),
    trigger: text("trigger")
      .$type<WebhookDeliveryTrigger>()
      .notNull()
      .default("event"),
    redeliveryOf: text("redelivery_of"),
    coalesceKey: text("coalesce_key"),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(6),
    nextAttemptAt: timestamp("next_attempt_at", {
      mode: "date",
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
    lockedUntil: timestamp("locked_until", {
      mode: "date",
      withTimezone: true,
    }),
    lastAttemptAt: timestamp("last_attempt_at", {
      mode: "date",
      withTimezone: true,
    }),
    responseStatus: integer("response_status"),
    responseSnippet: text("response_snippet"),
    // A safe message, never raw exception text.
    error: text("error"),
    durationMs: integer("duration_ms"),
    attempts: jsonb("attempts")
      .$type<WebhookAttempt[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", {
      mode: "date",
      withTimezone: true,
    }),
  },
  (table) => [
    foreignKey({
      name: "webhook_delivery_redelivery_of_fk",
      columns: [table.redeliveryOf],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    index("webhook_delivery_due_idx")
      .on(table.nextAttemptAt)
      .where(sql`${table.status} = 'pending'`),
    index("webhook_delivery_lease_idx")
      .on(table.lockedUntil)
      .where(sql`${table.status} = 'sending'`),
    index("webhook_delivery_log_idx").on(
      table.webhookId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("webhook_delivery_created_idx").on(table.createdAt),
    index("webhook_delivery_workspace_idx").on(table.workspaceId),
    uniqueIndex("webhook_delivery_coalesce_unique")
      .on(table.webhookId, table.coalesceKey)
      .where(
        sql`${table.status} = 'pending' and ${table.attemptCount} = 0 and ${table.coalesceKey} is not null`,
      ),
    index("webhook_delivery_redelivery_of_idx").on(table.redeliveryOf),
  ],
);

// B12: a project's public board. One row per project, kept when the board is
// unpublished so republishing restores the same link and settings.
// `project.is_public` mirrors "published" for older readers.
export const projectPublicationTable = pgTable(
  "project_publication",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    linkToken: text("link_token").notNull(),
    publishedAt: timestamp("published_at", { mode: "date" }),
    publishedBy: text("published_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    layouts: jsonb("layouts")
      .$type<("board" | "list")[]>()
      .notNull()
      .default(["board", "list"]),
    defaultLayout: text("default_layout")
      .$type<"board" | "list">()
      .notNull()
      .default("board"),
    commentsEnabled: boolean("comments_enabled").notNull().default(false),
    reactionsEnabled: boolean("reactions_enabled").notNull().default(false),
    votesEnabled: boolean("votes_enabled").notNull().default(false),
    requestsEnabled: boolean("requests_enabled").notNull().default(false),
    allowGuests: boolean("allow_guests").notNull().default(false),
    showAssignees: boolean("show_assignees").notNull().default(false),
    showBacklog: boolean("show_backlog").notNull().default(false),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("project_publication_project_unique").on(table.projectId),
    unique("project_publication_link_token_unique").on(table.linkToken),
    index("project_publication_published_by_idx").on(table.publishedBy),
    check(
      "project_publication_default_layout_check",
      sql`${table.defaultLayout} in ('board', 'list')`,
    ),
  ],
);

// B12: people blocked from taking part on one public board.
export const publicBoardBlockTable = pgTable(
  "public_board_block",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    blockedBy: text("blocked_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "public_board_block_pk",
      columns: [table.projectId, table.userId],
    }),
    index("public_board_block_user_idx").on(table.userId),
    index("public_board_block_blocked_by_idx").on(table.blockedBy),
  ],
);

// B12: public board votes, one per (task, account), +1 or -1.
export const taskVoteTable = pgTable(
  "task_vote",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    value: smallint("value").notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: "task_vote_pk",
      columns: [table.taskId, table.userId],
    }),
    index("task_vote_user_idx").on(table.userId),
    check("task_vote_value_check", sql`${table.value} in (-1, 1)`),
  ],
);

// B12: DB-backed instance settings, one row per catalog key. Non-secret
// values are JSON; secrets are sealed with the secret box and never returned.
// No row means "not set here": the environment or the default applies.
export const instanceSettingTable = pgTable(
  "instance_setting",
  {
    key: text("key").primaryKey(),
    value: jsonb("value").$type<string | number | boolean>(),
    secret: text("secret"),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
  },
  (table) => [
    index("instance_setting_updated_by_idx").on(table.updatedBy),
    check(
      "instance_setting_one_value_check",
      sql`(${table.value} is null) <> (${table.secret} is null)`,
    ),
  ],
);

// Workspace audit log: append-only record of administrative actions. Actor
// and target names are snapshots so entries stay readable after the user,
// key or target is gone. Metadata is redacted before it is written (see
// `audit-log/redact.ts`); no secret ever lands here.
export const auditLogTable = pgTable(
  "audit_log",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    actorType: text("actor_type")
      .$type<"user" | "api_key" | "agent" | "automation" | "system">()
      .notNull(),
    actorUserId: text("actor_user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // No foreign key: a revoked key's entries must outlive the key.
    apiKeyId: text("api_key_id"),
    actorName: text("actor_name"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audit_log_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
      table.id.desc(),
    ),
    index("audit_log_workspace_action_idx").on(
      table.workspaceId,
      table.action,
      table.createdAt.desc(),
    ),
    index("audit_log_workspace_actor_idx").on(
      table.workspaceId,
      table.actorUserId,
      table.createdAt.desc(),
    ),
    index("audit_log_created_idx").on(table.createdAt),
  ],
);

// Instance-level audit trail: what instance admins (and the recovery CLI)
// changed. Never holds secret values, only which keys changed.
export const instanceAuditLogTable = pgTable(
  "instance_audit_log",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    actorType: text("actor_type").$type<"user" | "system">().notNull(),
    actorUserId: text("actor_user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    actorName: text("actor_name"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    targetLabel: text("target_label"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("instance_audit_log_created_idx").on(
      table.createdAt.desc(),
      table.id.desc(),
    ),
  ],
);

// AI (ai/): a workspace's opt-in and policy. No row means AI is off for the
// workspace. An own provider key is sealed with the secret box (purpose
// "ai-workspace-key") and never returned; only its last four characters are
// kept for display.
/** workspace_ai_setting.data_routes: a stricter destination per data tier. */
export type AiDataRoutes = Partial<
  Record<"public" | "private" | "restricted", "local" | "blocked">
>;

export const workspaceAiSettingTable = pgTable(
  "workspace_ai_setting",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    enabled: boolean("enabled").notNull().default(false),
    // The provider the workspace's own key is for; null uses the instance's.
    provider: text("provider").$type<"anthropic" | "openai_compatible">(),
    secret: text("secret"),
    secretLast4: text("secret_last4"),
    // Null means no cap.
    monthlyCapMicros: bigint("monthly_cap_micros", { mode: "number" }),
    userDailyCapTokens: integer("user_daily_cap_tokens"),
    requireApprovalForWrites: boolean("require_approval_for_writes")
      .notNull()
      .default(false),
    // An agent's change outside the project its run started in waits for
    // approval (ai-agent/cross-project.ts).
    holdCrossProjectWrites: boolean("hold_cross_project_writes")
      .notNull()
      .default(false),
    // Restricted projects stay out of AI context unless this is on.
    includeRestricted: boolean("include_restricted").notNull().default(false),
    // Every call goes to the instance's local endpoint.
    localOnly: boolean("local_only").notNull().default(false),
    redactPii: boolean("redact_pii").notNull().default(false),
    embeddingsEnabled: boolean("embeddings_enabled").notNull().default(false),
    // Translate-on-read (ai-translate/): comments in another language are
    // translated for each reader without a click.
    autoTranslateComments: boolean("auto_translate_comments")
      .notNull()
      .default(false),
    // Ask may add web search results (cloud destinations only).
    webSearchEnabled: boolean("web_search_enabled").notNull().default(false),
    // Chat history kept on the server (opt-in; the default is the browser).
    storeConversations: boolean("store_conversations").notNull().default(false),
    // Build mode may apply its plan without the Confirm step.
    allowAutopilot: boolean("allow_autopilot").notNull().default(false),
    // Governance. Null leaves the instance's rules as they are: no
    // narrowing (ai/allow-list.ts, ai/router.ts) and nothing cleaned up
    // (ai/retention.ts).
    allowedProviders: jsonb("allowed_providers").$type<string[]>(),
    allowedModels: jsonb("allowed_models").$type<string[]>(),
    dataRoutes: jsonb("data_routes").$type<AiDataRoutes>(),
    // Apps AI is switched off for (ai/apps.ts); null or [] means none.
    disabledApps: jsonb("disabled_apps").$type<string[]>(),
    runRetentionDays: integer("run_retention_days"),
    promptRetentionDays: integer("prompt_retention_days"),
    conversationRetentionDays: integer("conversation_retention_days"),
    // Stored prompts of runs created before this are already cleared, so
    // each clean-up pass only visits newer runs.
    promptsClearedTo: timestamp("prompts_cleared_to", {
      mode: "date",
      withTimezone: true,
    }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "workspace_ai_setting_secret_sealed_check",
      sql`${table.secret} is null or ${table.secret} like 'sbx:v1:%'`,
    ),
    check(
      "workspace_ai_setting_caps_check",
      sql`(${table.monthlyCapMicros} is null or ${table.monthlyCapMicros} >= 0) and (${table.userDailyCapTokens} is null or ${table.userDailyCapTokens} >= 0)`,
    ),
    check(
      "workspace_ai_setting_retention_check",
      sql`(${table.runRetentionDays} is null or ${table.runRetentionDays} >= 1) and (${table.promptRetentionDays} is null or ${table.promptRetentionDays} >= 1) and (${table.conversationRetentionDays} is null or ${table.conversationRetentionDays} >= 1)`,
    ),
  ],
);

// The AI ledger: one row per model call, counts only (no prompt or answer
// text). Budgets are checked against it before each call.
export const aiUsageTable = pgTable(
  "ai_usage",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Agents and runs come later; no foreign keys yet.
    agentId: text("agent_id"),
    runId: text("run_id"),
    feature: text("feature").notNull(),
    // The app the call worked for; null outside the apps (ai/apps.ts).
    app: text("app"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    tier: text("tier").notNull(),
    dataTier: text("data_tier").notNull(),
    status: text("status")
      .$type<"ok" | "error" | "refused" | "cancelled">()
      .notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("ai_usage_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("ai_usage_user_created_idx").on(table.userId, table.createdAt),
  ],
);

// Translate-on-read (ai-translate/): one cached translation per source and
// reader language. content_hash is of the source text, so an edited source
// never gets a stale translation; the row is replaced on the next read.
// Exactly one source is set, and the row goes with it.
export const aiTranslationTable = pgTable(
  "ai_translation",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    commentId: text("comment_id").references(() => activityTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    pageId: text("page_id").references(() => pageTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    // The text is the JSON of the translated steps (ai-plant/translation.ts).
    workInstructionVersionId: text("work_instruction_version_id"),
    targetLocale: text("target_locale").notNull(),
    contentHash: text("content_hash").notNull(),
    // ISO 639-1 code the model detected; null when it could not tell.
    sourceLanguage: text("source_language"),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "ai_translation_one_source_check",
      sql`num_nonnulls(${table.commentId}, ${table.taskId}, ${table.pageId}, ${table.workInstructionVersionId}) = 1`,
    ),
    foreignKey({
      name: "ai_translation_instruction_version_fk",
      columns: [table.workInstructionVersionId],
      foreignColumns: [workInstructionVersionTable.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    unique("ai_translation_instruction_version_locale_unique").on(
      table.workInstructionVersionId,
      table.targetLocale,
    ),
    unique("ai_translation_comment_locale_unique").on(
      table.commentId,
      table.targetLocale,
    ),
    unique("ai_translation_task_locale_unique").on(
      table.taskId,
      table.targetLocale,
    ),
    unique("ai_translation_page_locale_unique").on(
      table.pageId,
      table.targetLocale,
    ),
    index("ai_translation_workspace_idx").on(table.workspaceId),
  ],
);

// Stakeholder briefs (ai-brief/): the computed facts each brief was written
// from, so the next brief of the scope can show what changed. The brief's
// text is not kept here; it lives in the Page it was saved as, if any.
// shared_at marks briefs that were saved or copied: the next diff is
// against the latest of those.
export const aiBriefTable = pgTable(
  "ai_brief",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    scopeType: text("scope_type").$type<BriefScopeType>().notNull(),
    // The cycle, module or project id (no foreign key: three tables).
    scopeId: text("scope_id").notNull(),
    audience: text("audience").$type<BriefAudience>().notNull(),
    facts: jsonb("facts").$type<BriefSnapshot>().notNull(),
    pageId: text("page_id").references(() => pageTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    sharedAt: timestamp("shared_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    index("ai_brief_scope_shared_idx").on(
      table.scopeType,
      table.scopeId,
      table.sharedAt,
    ),
    index("ai_brief_project_idx").on(table.projectId),
  ],
);

// Project status updates (project-update/): a dated post on a project's
// update timeline with a health value. `facts` keeps the computed numbers
// the update was drafted from (never model output), so readers can trace it
// back to tasks. `ai_provenance` labels text a model drafted before a person
// posted it (ai/provenance.ts), as on tasks, comments and pages.
export const projectUpdateTable = pgTable(
  "project_update",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    authorId: text("author_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    health: text("health").$type<ProjectUpdateHealth>().notNull(),
    summary: text("summary").notNull(),
    highlights: text("highlights"),
    blockers: text("blockers"),
    nextSteps: text("next_steps"),
    aiProvenance: jsonb("ai_provenance").$type<AiProvenance>(),
    facts: jsonb("facts").$type<ProjectUpdateFacts>(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    // The timeline and "latest update per project" read newest first.
    index("project_update_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
    index("project_update_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index("project_update_author_idx").on(table.authorId),
    check(
      "project_update_health_check",
      sql`${table.health} in ('on_track', 'at_risk', 'off_track')`,
    ),
  ],
);

export const projectUpdateCommentTable = pgTable(
  "project_update_comment",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    updateId: text("update_id")
      .notNull()
      .references(() => projectUpdateTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("project_update_comment_update_created_idx").on(
      table.updateId,
      table.createdAt,
    ),
    index("project_update_comment_user_idx").on(table.userId),
  ],
);

// Emoji reactions on an update; rows are only inserted and deleted.
export const projectUpdateReactionTable = pgTable(
  "project_update_reaction",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    updateId: text("update_id")
      .notNull()
      .references(() => projectUpdateTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("project_update_reaction_unique").on(
      table.updateId,
      table.userId,
      table.emoji,
    ),
    index("project_update_reaction_user_idx").on(table.userId),
  ],
);

// Who follows a project's updates: subscribed rows plus the project lead,
// minus muted rows (`subscribed = false` is an explicit unfollow).
export const projectUpdateSubscriberTable = pgTable(
  "project_update_subscriber",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    subscribed: boolean("subscribed").notNull().default(true),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("project_update_subscriber_project_user_unique").on(
      table.projectId,
      table.userId,
    ),
    index("project_update_subscriber_user_idx").on(table.userId),
  ],
);

// The optional weekly reminder to the project lead to post an update. No
// row means off. `last_reminded_at` keeps the job to one reminder a week.
export const projectUpdateReminderTable = pgTable(
  "project_update_reminder",
  {
    projectId: text("project_id")
      .primaryKey()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    enabled: boolean("enabled").notNull().default(false),
    // 0 = Sunday ... 6 = Saturday, in the workspace's time zone.
    weekday: smallint("weekday").notNull().default(5),
    lastRemindedAt: timestamp("last_reminded_at", {
      mode: "date",
      withTimezone: true,
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("project_update_reminder_enabled_idx")
      .on(table.enabled)
      .where(sql`${table.enabled}`),
    check(
      "project_update_reminder_weekday_check",
      sql`${table.weekday} between 0 and 6`,
    ),
  ],
);

// AI agents (ai-agent/): one row per agent, 1:1 with its `user` row
// (kind 'agent'), which is also the agent's workspace_member row and role.
// Instructions are written by workspace admins, so they are trusted.
export const agentTable = pgTable(
  "agent",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .unique("agent_user_id_unique")
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    description: text("description"),
    instructions: text("instructions").notNull().default(""),
    modelTier: text("model_tier")
      .$type<"fast" | "balanced" | "deep">()
      .notNull()
      .default("balanced"),
    // Null follows the workspace's routing; "local" always uses the
    // instance's local model.
    providerOverride: text("provider_override").$type<"local">(),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    enabled: boolean("enabled").notNull().default(true),
    // Null means no agent-level cap (the workspace's caps still apply).
    monthlyBudgetMicros: bigint("monthly_budget_micros", { mode: "number" }),
    // Null: every project the agent's role reaches; otherwise only these.
    projectIds: jsonb("project_ids").$type<string[]>(),
    // Saved prompts (ai_skill ids) the agent may follow.
    skillIds: jsonb("skill_ids").$type<string[]>().notNull().default([]),
    // The agent may use web search and the workspace's connectors.
    webAccess: boolean("web_access").notNull().default(false),
    // Run on every new intake request in the agent's projects (triage).
    // The runs act for intake_trigger_by, whoever last turned it on.
    intakeTriggerEnabled: boolean("intake_trigger_enabled")
      .notNull()
      .default(false),
    // What the run is asked to do; null uses the built-in triage request.
    intakeTriggerPrompt: text("intake_trigger_prompt"),
    intakeTriggerBy: text("intake_trigger_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("agent_workspace_idx").on(table.workspaceId),
    check(
      "agent_model_tier_check",
      sql`${table.modelTier} in ('fast', 'balanced', 'deep')`,
    ),
    check(
      "agent_budget_check",
      sql`${table.monthlyBudgetMicros} is null or ${table.monthlyBudgetMicros} >= 0`,
    ),
  ],
);

/** ai_run.input: the request text and, while paused, the open question. */
export type AiRunInput = {
  prompt?: string;
  /** A follow-up run: the earlier run's summary. */
  context?: string;
  question?: string;
  options?: string[];
  /** ISO instant the question was asked; it expires after 24 hours. */
  askedAt?: string;
  answers?: { question: string; answer: string }[];
};

// One agent run: a Postgres queue claimed with FOR UPDATE SKIP LOCKED under
// a lease (ai-agent/runner.ts). The principal is the person whose rights cap
// the run. dedupe_key makes triggers idempotent (one run per mention).
export const aiRunTable = pgTable(
  "ai_run",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    agentId: text("agent_id").references(() => agentTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    principalUserId: text("principal_user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    trigger: text("trigger")
      .$type<
        | "mention"
        | "assign"
        | "manual"
        | "schedule"
        | "automation"
        | "chat"
        | "intake"
      >()
      .notNull(),
    triggerRef: jsonb("trigger_ref").$type<Record<string, string>>(),
    dedupeKey: text("dedupe_key").unique("ai_run_dedupe_key_unique"),
    status: text("status")
      .$type<
        | "queued"
        | "running"
        | "awaiting_approval"
        | "needs_input"
        | "succeeded"
        | "failed"
        | "cancelled"
      >()
      .notNull()
      .default("queued"),
    lockedUntil: timestamp("locked_until", {
      mode: "date",
      withTimezone: true,
    }),
    attemptCount: integer("attempt_count").notNull().default(0),
    // The request text; when the run ends it is cleared, or kept (with the
    // answers to its questions) when the instance stores prompts
    // (ai.retention.storePrompts).
    // While paused for a person (needs_input) also the agent's question and
    // the answers so far; a follow-up ("chat") run carries the earlier
    // summary as context.
    input: jsonb("input").$type<AiRunInput>(),
    outputSummary: text("output_summary"),
    // A stable code (AI_BUDGET_EXCEEDED, INTERRUPTED, ...), never raw text.
    error: text("error"),
    tokenIn: integer("token_in").notNull().default(0),
    tokenOut: integer("token_out").notNull().default(0),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    toolCalls: integer("tool_calls").notNull().default(0),
    // The run's short-lived internal key (no foreign key: revoked keys go).
    apiKeyId: text("api_key_id"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    startedAt: timestamp("started_at", { mode: "date", withTimezone: true }),
    finishedAt: timestamp("finished_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    index("ai_run_status_locked_idx").on(table.status, table.lockedUntil),
    index("ai_run_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index("ai_run_agent_created_idx").on(table.agentId, table.createdAt),
    index("ai_run_task_idx").on(table.taskId),
    index("ai_run_api_key_idx").on(table.apiKeyId),
  ],
);

// One step of a run: a model call or a tool call. Arguments are redacted.
// A model step keeps the text the model wrote only when the instance stores
// prompts (ai.retention.storePrompts); otherwise no prompt or answer
// bodies. Write steps carry a `change` (the change set entry with before
// and after values) used for review and undo.
export const aiRunStepTable = pgTable(
  "ai_run_step",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => aiRunTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    seq: integer("seq").notNull(),
    kind: text("kind").$type<"model" | "tool">().notNull(),
    toolName: text("tool_name"),
    risk: text("risk").$type<"read" | "write" | "destructive">(),
    args: jsonb("args").$type<Record<string, unknown>>(),
    resultStatus: text("result_status")
      .$type<
        | "ok"
        | "error"
        | "denied"
        | "pending"
        | "applied"
        | "rejected"
        | "expired"
        | "reverted"
      >()
      .notNull(),
    resultRef: jsonb("result_ref").$type<Record<string, unknown>>(),
    // The model's text of a model step, only when prompts are stored.
    outputText: text("output_text"),
    change: jsonb("change").$type<Record<string, unknown>>(),
    tokenIn: integer("token_in").notNull().default(0),
    tokenOut: integer("token_out").notNull().default(0),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    appliedAt: timestamp("applied_at", { mode: "date", withTimezone: true }),
    revertedAt: timestamp("reverted_at", { mode: "date", withTimezone: true }),
    revertedBy: text("reverted_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [unique("ai_run_step_run_seq_unique").on(table.runId, table.seq)],
);

// A write an agent proposed that waits for its principal (Agent Desk).
// Expires after 24 hours; approving applies it through the API.
export const aiApprovalTable = pgTable(
  "ai_approval",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => aiRunTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    stepId: text("step_id")
      .notNull()
      .unique("ai_approval_step_unique")
      .references(() => aiRunStepTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    requestedForUserId: text("requested_for_user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    toolName: text("tool_name").notNull(),
    argsPreview: jsonb("args_preview").$type<Record<string, unknown>>(),
    status: text("status")
      .$type<"pending" | "approved" | "rejected" | "expired">()
      .notNull()
      .default("pending"),
    decidedBy: text("decided_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    decidedAt: timestamp("decided_at", { mode: "date", withTimezone: true }),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("ai_approval_requested_status_idx").on(
      table.requestedForUserId,
      table.status,
    ),
    index("ai_approval_workspace_status_idx").on(
      table.workspaceId,
      table.status,
    ),
    index("ai_approval_status_expires_idx").on(table.status, table.expiresAt),
  ],
);

// Coding-agent handoff (C4). Profiles are issue templates (a mention and an
// optional assignee) that reuse the project's GitHub or Gitea credentials;
// no third-party AI key is ever stored. Built-in profiles carry `builtin`
// and are seeded per workspace on first read; people may edit or disable
// them but not delete them.
export const codingAgentProfileTable = pgTable(
  "coding_agent_profile",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    builtin: text("builtin").$type<"claude_code" | "copilot" | "codex">(),
    name: text("name").notNull(),
    mention: text("mention").notNull().default(""),
    assignee: text("assignee"),
    enabled: boolean("enabled").notNull().default(true),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("coding_agent_profile_workspace_idx").on(table.workspaceId),
    unique("coding_agent_profile_builtin_unique").on(
      table.workspaceId,
      table.builtin,
    ),
  ],
);

// One task handed to a coding agent: the issue it was sent through and the
// pull request that came back. The timeline is the four timestamps; `state`
// is the latest step. Webhooks of the existing integrations move it.
export const codingHandoffTable = pgTable(
  "coding_handoff",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    integrationId: text("integration_id")
      .notNull()
      .references(() => integrationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    provider: text("provider").$type<"github" | "gitea">().notNull(),
    profileId: text("profile_id").references(() => codingAgentProfileTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    profileName: text("profile_name").notNull(),
    issueNumber: integer("issue_number").notNull(),
    issueUrl: text("issue_url").notNull(),
    prNumber: integer("pr_number"),
    prUrl: text("pr_url"),
    prTitle: text("pr_title"),
    state: text("state")
      .$type<
        "issue_created" | "working" | "ready_for_review" | "merged" | "closed"
      >()
      .notNull()
      .default("issue_created"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    workingAt: timestamp("working_at", { mode: "date", withTimezone: true }),
    readyAt: timestamp("ready_at", { mode: "date", withTimezone: true }),
    finishedAt: timestamp("finished_at", { mode: "date", withTimezone: true }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("coding_handoff_task_idx").on(table.taskId, table.createdAt),
    index("coding_handoff_integration_issue_idx").on(
      table.integrationId,
      table.issueNumber,
    ),
  ],
);

// Project automations ("When → If → Then", automation-rule/): one row per
// rule. trigger, conditions and actions are validated JSON (see
// automation-rule/vocabulary.ts); trigger_type mirrors trigger.type so the
// engine finds a project's rules for an event with one indexed read. Rules
// run without a model and act as the system actor "Automation".
export const automationRuleTable = pgTable(
  "automation_rule",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    triggerType: text("trigger_type").notNull(),
    trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
    // Null means no conditions: every matching event runs the actions.
    conditions: jsonb("conditions").$type<Record<string, unknown>>(),
    actions: jsonb("actions").$type<Record<string, unknown>[]>().notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    runCount: integer("run_count").notNull().default(0),
    failureCount: integer("failure_count").notNull().default(0),
    lastRunAt: timestamp("last_run_at", { mode: "date", withTimezone: true }),
    lastOutcome: text("last_outcome"),
    // Timed rules (schedule, not_started_within): when the per-minute timer
    // job next looks at the rule. Null for every other trigger and while
    // the rule is off. Claimed with a compare-and-set (automation-rule/jobs.ts).
    nextRunAt: timestamp("next_run_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("automation_rule_project_trigger_idx").on(
      table.projectId,
      table.enabled,
      table.triggerType,
    ),
    index("automation_rule_next_run_idx")
      .on(table.nextRunAt)
      .where(sql`${table.nextRunAt} is not null`),
  ],
);

// One automation run: a rule whose trigger and conditions matched a task,
// or a run the loop guard or rate limit skipped. Kept for
// AUTOMATION_RUN_RETENTION_DAYS (automation-rule/retention.ts). dedupe_key
// makes scheduled triggers (due date passed) fire once per task and date.
export const automationRunTable = pgTable(
  "automation_run",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    ruleId: text("rule_id")
      .notNull()
      .references(() => automationRuleTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    triggerType: text("trigger_type").notNull(),
    outcome: text("outcome")
      .$type<"success" | "partial" | "failed" | "skipped">()
      .notNull(),
    // A stable code (LOOP_DEPTH, RATE_LIMITED, ...) or a short message.
    error: text("error"),
    actions: jsonb("actions").$type<Record<string, unknown>[]>(),
    depth: integer("depth").notNull().default(0),
    dedupeKey: text("dedupe_key").unique("automation_run_dedupe_key_unique"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("automation_run_rule_created_idx").on(
      table.ruleId,
      table.createdAt.desc(),
    ),
    index("automation_run_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
    index("automation_run_task_created_idx").on(table.taskId, table.createdAt),
    index("automation_run_created_idx").on(table.createdAt),
  ],
);

// Work an external agent handed to the workspace over A2A (a2a/). The row
// maps the A2A task onto what Margaya made of it (a task, an intake request,
// an agent run or an answer); its state is read live from that. No message
// or answer bodies are stored.
export const a2aTaskTable = pgTable(
  "a2a_task",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The person whose credential sent the work; only they can read it.
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    apiKeyId: text("api_key_id"),
    contextId: text("context_id").notNull(),
    skill: text("skill")
      .$type<"create_task" | "triage_request" | "ask_workspace" | "run_agent">()
      .notNull(),
    refKind: text("ref_kind")
      .$type<"task" | "intake" | "ai_run" | "answer">()
      .notNull(),
    refId: text("ref_id"),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Set once an outcome no longer depends on anything else (an answer, a
    // cancellation, a failure before anything was made).
    finalState: text("final_state"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("a2a_task_user_created_idx").on(
      table.userId,
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index("a2a_task_context_idx").on(table.contextId),
  ],
);

// A2A push notification configs: where to POST a task's state changes
// (a2a/push.ts). The caller's token and credentials are sealed with
// secret-box and never returned. ref_kind / ref_id copy the task's mapping
// so a run or intake event finds its configs through one index.
export const a2aPushConfigTable = pgTable(
  "a2a_push_config",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    a2aTaskId: text("a2a_task_id")
      .notNull()
      .references(() => a2aTaskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    refKind: text("ref_kind").$type<"intake" | "ai_run">().notNull(),
    refId: text("ref_id").notNull(),
    url: text("url").notNull(),
    tokenSealed: text("token_sealed"),
    authScheme: text("auth_scheme"),
    authCredentialsSealed: text("auth_credentials_sealed"),
    // The last state delivered, so each change is sent once.
    lastState: text("last_state"),
    lastDeliveredAt: timestamp("last_delivered_at", {
      mode: "date",
      withTimezone: true,
    }),
    // An HTTP status or a short reason; never a response body.
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("a2a_push_config_task_idx").on(table.a2aTaskId),
    index("a2a_push_config_ref_idx").on(table.refKind, table.refId),
  ],
);

// --- AI chat, memory, skills, schedules and connectors (2026-10-26) ---

/**
 * A thumbs up or down on an AI answer. Holds no prompt or answer text: only
 * what was rated, by whom and with which model, plus an optional reason.
 */
export const aiFeedbackTable = pgTable(
  "ai_feedback",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    feature: text("feature").notNull(),
    rating: smallint("rating").notNull(),
    reason: text("reason"),
    provider: text("provider"),
    model: text("model"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("ai_feedback_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
  ],
);

// Product feedback for the instance's admins (feedback/): "Send feedback",
// the occasional survey and feature thumbs. It never leaves the instance.
// Context is coarse on purpose: a page type and the app version, never ids,
// titles or task content. Deleted with the account.
export const feedbackTable = pgTable(
  "feedback",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // general (Send feedback), survey (the micro-survey) or feature (thumbs).
    kind: text("kind").$type<"general" | "survey" | "feature">().notNull(),
    // faces3 1-3, faces5 1-5, stars 1-5, nps 0-10, thumbs 0-1.
    format: text("format")
      .$type<"faces3" | "faces5" | "stars" | "nps" | "thumbs">()
      .notNull(),
    // Null when "Send feedback" carries only a comment.
    score: smallint("score"),
    comment: text("comment"),
    pageType: text("page_type").$type<FeedbackPageType>(),
    feature: text("feature").$type<FeedbackFeature>(),
    appVersion: text("app_version"),
    client: text("client").$type<"web" | "desktop">(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    check(
      "feedback_kind_check",
      sql`${table.kind} in ('general', 'survey', 'feature')`,
    ),
    check(
      "feedback_format_check",
      sql`${table.format} in ('faces3', 'faces5', 'stars', 'nps', 'thumbs')`,
    ),
    check(
      "feedback_content_check",
      sql`${table.score} is not null or ${table.comment} is not null`,
    ),
    index("feedback_created_idx").on(table.createdAt.desc(), table.id.desc()),
    index("feedback_format_created_idx").on(table.format, table.createdAt),
    index("feedback_user_idx").on(table.userId),
  ],
);

// When the micro-survey may ask someone again (feedback/eligibility.ts). One
// row per person, created on their first check. Deleted with the account.
export const feedbackSurveyStateTable = pgTable("feedback_survey_state", {
  userId: text("user_id")
    .primaryKey()
    .references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
  // Days with the app open since the survey last asked.
  activeDays: integer("active_days").notNull().default(0),
  lastActiveOn: date("last_active_on", { mode: "string" }),
  lastShownAt: timestamp("last_shown_at", { mode: "date", withTimezone: true }),
  lastAnsweredAt: timestamp("last_answered_at", {
    mode: "date",
    withTimezone: true,
  }),
  snoozedUntil: timestamp("snoozed_until", {
    mode: "date",
    withTimezone: true,
  }),
  // "Don't ask again"; Send feedback stays available.
  optedOut: boolean("opted_out").notNull().default(false),
  updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

/** Ask conversations kept on the server when the workspace opts in. */
export const aiConversationTable = pgTable(
  "ai_conversation",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    title: text("title").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    turns: jsonb("turns").$type<Record<string, unknown>[]>().notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("ai_conversation_owner_idx").on(
      table.workspaceId,
      table.userId,
      table.updatedAt,
    ),
  ],
);

/**
 * Facts the AI should remember (for example the team's release day), for
 * the workspace, a project or one person. Shown and editable in settings.
 */
export const aiMemoryNoteTable = pgTable(
  "ai_memory_note",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    scope: text("scope").$type<"workspace" | "project" | "user">().notNull(),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    // The person a "user" note belongs to.
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    content: text("content").notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("ai_memory_note_workspace_idx").on(table.workspaceId, table.scope),
  ],
);

/** Saved, reusable prompts ("skills"), used from "/" and by agents. */
export const aiSkillTable = pgTable(
  "ai_skill",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    description: text("description"),
    prompt: text("prompt").notNull(),
    // Shared with the workspace, or private to its creator.
    shared: boolean("shared").notNull().default(true),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("ai_skill_workspace_idx").on(table.workspaceId)],
);

/** An agent run on a schedule (cron in a time zone). */
export const agentScheduleTable = pgTable(
  "agent_schedule",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    agentId: text("agent_id")
      .notNull()
      .references(() => agentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The task the run works on; null lets the run create its own output.
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    cron: text("cron").notNull(),
    timezone: text("timezone").notNull().default("UTC"),
    prompt: text("prompt").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    // The person whose rights cap the scheduled runs.
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    lastRunAt: timestamp("last_run_at", { mode: "date", withTimezone: true }),
    nextRunAt: timestamp("next_run_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("agent_schedule_due_idx").on(table.enabled, table.nextRunAt),
    index("agent_schedule_agent_idx").on(table.agentId),
  ],
);

/**
 * An outside MCP server the AI may call (code hosting, error tracking, …).
 * Personal to its owner, or shared with the workspace when userId is null.
 */
export const aiConnectorTable = pgTable(
  "ai_connector",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    authType: text("auth_type").$type<"none" | "header">().notNull(),
    // Sealed like other stored credentials; never returned by the API.
    secret: text("secret"),
    headerName: text("header_name"),
    enabled: boolean("enabled").notNull().default(true),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [index("ai_connector_workspace_idx").on(table.workspaceId)],
);

// SCIM provisioning connections, read by Better Auth's SCIM plugin: the
// `providerId`, `scimToken` and `organizationId` property names are its field
// names. Instance admins manage them (identity/); each is bound to a workspace
// and only a hash of its token is stored.
export const scimProviderTable = pgTable(
  "scim_provider",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    providerId: text("provider_id").notNull().unique(),
    scimToken: text("scim_token").notNull().unique(),
    organizationId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("scim_provider_workspace_idx").on(table.organizationId),
    index("scim_provider_created_by_idx").on(table.createdBy),
  ],
);

// SAML sign-in connections, read by Better Auth's SSO plugin (same note on the
// property names). `samlConfig` holds only public values: the identity
// provider's address and signing certificate.
export const ssoProviderTable = pgTable(
  "sso_provider",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    providerId: text("provider_id").notNull().unique(),
    issuer: text("issuer").notNull(),
    // Comma-separated email domains this identity provider may sign in.
    domain: text("domain").notNull(),
    // True on every row: an instance admin vouches for the domains.
    domainVerified: boolean("domain_verified").notNull().default(false),
    oidcConfig: text("oidc_config"),
    samlConfig: text("saml_config"),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    organizationId: text("workspace_id").references(() => workspaceTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("sso_provider_domain_idx").on(table.domain),
    index("sso_provider_user_idx").on(table.userId),
    index("sso_provider_workspace_idx").on(table.organizationId),
  ],
);

// One row per project created from a built-in template (project-template/):
// which template and version, the locale its text was written in, and the
// sample tasks it seeded, so "Remove example tasks" trashes exactly those.
// After creation a project is an ordinary project; nothing else reads this.
export const projectTemplateApplicationTable = pgTable(
  "project_template_application",
  {
    projectId: text("project_id")
      .primaryKey()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    templateId: text("template_id").notNull(),
    templateVersion: integer("template_version").notNull(),
    locale: text("locale").notNull(),
    sampleTaskIds: jsonb("sample_task_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    sampleRemovedAt: timestamp("sample_removed_at", {
      mode: "date",
      withTimezone: true,
    }),
    appliedBy: text("applied_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    appliedAt: timestamp("applied_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("project_template_application_templateId_idx").on(table.templateId),
    index("project_template_application_appliedBy_idx").on(table.appliedBy),
  ],
);

// One row per import started from a project's import dialog (import-run/): a
// dry run or a real one, its progress while it runs and its report afterwards.
// The uploaded file and any access token live only in the running process.
export const importRunTable = pgTable(
  "import_run",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    requestedBy: text("requested_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    kind: text("kind").$type<ImportRunKind>().notNull(),
    dryRun: boolean("dry_run").notNull().default(false),
    status: text("status")
      .$type<ImportRunStatus>()
      .notNull()
      .default("running"),
    // The file name or the repository, as the requester named it.
    source: text("source").notNull().default(""),
    done: integer("done").notNull().default(0),
    total: integer("total"),
    report: jsonb("report").$type<ImportReport>(),
    // A safe, user-facing reason; never raw exception text.
    error: text("error"),
    heartbeatAt: timestamp("heartbeat_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", {
      mode: "date",
      withTimezone: true,
    }),
  },
  (table) => [
    index("import_run_project_idx").on(table.projectId, table.createdAt.desc()),
    index("import_run_workspaceId_idx").on(table.workspaceId),
    index("import_run_requestedBy_idx").on(table.requestedBy),
  ],
);

// Inspection checklists (inspection/): reusable per-project definitions.
// Their items live in immutable versions, so editing a checklist never
// rewrites the runs recorded against an older version.
export const inspectionChecklistTable = pgTable(
  "inspection_checklist",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    description: text("description"),
    // The newest version number; runs started from now on use it.
    currentVersion: integer("current_version").notNull().default(1),
    // Below this score (0-100) an inspection fails; 100 fails on any failed
    // item. A failed critical item fails it whatever the score.
    passScore: integer("pass_score").notNull().default(100),
    followUpMode: text("follow_up_mode")
      .$type<InspectionFollowUpMode>()
      .notNull()
      .default("manual"),
    // Where follow-up tasks go; null means the inspection's own project.
    followUpProjectId: text("follow_up_project_id").references(
      () => projectTable.id,
      { onDelete: "set null" },
    ),
    followUpAssigneeId: text("follow_up_assignee_id").references(
      () => userTable.id,
      { onDelete: "set null" },
    ),
    // Due this many days after the follow-up opens; null leaves no due date.
    followUpDueDays: integer("follow_up_due_days"),
    archivedAt: timestamp("archived_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("inspection_checklist_projectId_idx").on(table.projectId),
    index("inspection_checklist_workspaceId_idx").on(table.workspaceId),
  ],
);

export const inspectionChecklistVersionTable = pgTable(
  "inspection_checklist_version",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    checklistId: text("checklist_id")
      .notNull()
      .references(() => inspectionChecklistTable.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    sections: jsonb("sections").$type<InspectionSection[]>().notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("inspection_checklist_version_unique").on(
      table.checklistId,
      table.version,
    ),
  ],
);

// One inspection of a task: pending (scheduled, not started), in progress
// (answers being recorded by its performer) or completed (read-only; later
// corrections are amendments).
export const inspectionRunTable = pgTable(
  "inspection_run",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, { onDelete: "cascade" }),
    // The work order operation it checks, when it checks one.
    operationId: text("operation_id").references(
      (): AnyPgColumn => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    checklistId: text("checklist_id")
      .notNull()
      .references(() => inspectionChecklistTable.id, { onDelete: "cascade" }),
    // Set when the run starts: the version it answers.
    versionId: text("version_id").references(
      () => inspectionChecklistVersionTable.id,
      { onDelete: "cascade" },
    ),
    status: text("status")
      .$type<InspectionRunStatus>()
      .notNull()
      .default("pending"),
    // Free-text asset or location ("Truck 7", "Dock 3").
    location: text("location"),
    // The register's asset or location inspected, when one was picked.
    assetId: text("asset_id").references(() => registerItemTable.id, {
      onDelete: "set null",
    }),
    performedBy: text("performed_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    startedAt: timestamp("started_at", { mode: "date", withTimezone: true }),
    completedAt: timestamp("completed_at", {
      mode: "date",
      withTimezone: true,
    }),
    score: integer("score"),
    outcome: text("outcome").$type<InspectionOutcome>(),
    criticalFailed: boolean("critical_failed").notNull().default(false),
    failedCount: integer("failed_count").notNull().default(0),
    // The performer's completion sign-off: who, when and what they stated.
    signOffBy: text("sign_off_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    signOffAt: timestamp("sign_off_at", { mode: "date", withTimezone: true }),
    signOffStatement: text("sign_off_statement"),
    amendedAt: timestamp("amended_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("inspection_run_taskId_idx").on(table.taskId),
    index("inspection_run_checklistId_idx").on(table.checklistId),
    index("inspection_run_operationId_idx").on(table.operationId),
    index("inspection_run_project_created_idx").on(
      table.projectId,
      table.createdAt.desc(),
    ),
    index("inspection_run_performedBy_idx").on(table.performedBy),
    index("inspection_run_assetId_idx").on(table.assetId),
    index("inspection_run_signOffBy_idx").on(table.signOffBy),
    index("inspection_run_createdBy_idx").on(table.createdBy),
  ],
);

export const inspectionAnswerTable = pgTable(
  "inspection_answer",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => inspectionRunTable.id, { onDelete: "cascade" }),
    // The item's id inside the run's checklist version.
    itemId: text("item_id").notNull(),
    result: text("result").$type<InspectionResult>(),
    numberValue: doublePrecision("number_value"),
    textValue: text("text_value"),
    // Task attachment (asset) ids on the run's task.
    photoIds: jsonb("photo_ids").$type<string[]>().notNull().default([]),
    comment: text("comment"),
    followUpTaskId: text("follow_up_task_id").references(() => taskTable.id, {
      onDelete: "set null",
    }),
    // Quality app: the gauge that measured this answer, and its
    // calibration status when it was used (kept for out-of-calibration
    // look-backs). The run's assetId stays "the thing inspected".
    gaugeId: text("gauge_id").references(() => registerItemTable.id, {
      onDelete: "set null",
    }),
    gaugeStatus: text("gauge_status"),
    answeredBy: text("answered_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("inspection_answer_run_item_unique").on(table.runId, table.itemId),
    index("inspection_answer_followUpTaskId_idx")
      .on(table.followUpTaskId)
      .where(sql`${table.followUpTaskId} is not null`),
    index("inspection_answer_answeredBy_idx").on(table.answeredBy),
    index("inspection_answer_gaugeId_idx")
      .on(table.gaugeId)
      .where(sql`${table.gaugeId} is not null`),
  ],
);

// A correction to a completed run: the answer before and after, why, and
// the score and outcome it moved. Never edited or deleted.
export const inspectionAmendmentTable = pgTable(
  "inspection_amendment",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => inspectionRunTable.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    before: jsonb("before").$type<InspectionAnswerValues>().notNull(),
    after: jsonb("after").$type<InspectionAnswerValues>().notNull(),
    reason: text("reason").notNull(),
    scoreBefore: integer("score_before"),
    scoreAfter: integer("score_after"),
    outcomeBefore: text("outcome_before").$type<InspectionOutcome>(),
    outcomeAfter: text("outcome_after").$type<InspectionOutcome>(),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("inspection_amendment_runId_idx").on(table.runId, table.createdAt),
    index("inspection_amendment_userId_idx").on(table.userId),
  ],
);

// Wallboards (wallboard/): a read-only, rotating display of one project for
// a wall screen. The screen link is a random token; only its hash is kept.
// The display reads with the rights of `ownerId` (whoever last saved the
// wallboard), re-checked on every request, so it never shows what that
// person can't see; without an owner it shows nothing.
export const wallboardTable = pgTable(
  "wallboard",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, { onDelete: "cascade" }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    theme: text("theme").$type<WallboardTheme>().notNull().default("dark"),
    showClock: boolean("show_clock").notNull().default(true),
    slides: jsonb("slides").$type<WallboardSlide[]>().notNull().default([]),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
    }),
    // Null while the screen link is turned off.
    tokenHash: text("token_hash").unique(),
    // The token's first characters, to tell links apart; never enough to use.
    tokenStart: text("token_start"),
    tokenCreatedAt: timestamp("token_created_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastSeenAt: timestamp("last_seen_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("wallboard_projectId_idx").on(table.projectId),
    index("wallboard_workspaceId_idx").on(table.workspaceId),
    index("wallboard_ownerId_idx").on(table.ownerId),
    check("wallboard_theme_check", sql`${table.theme} in ('dark', 'light')`),
  ],
);

// A wallboard's number tiles, in position order. Manual tiles hold a value
// set in the app or pushed by a script; the others are counted on display.
export const wallboardTileTable = pgTable(
  "wallboard_tile",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    wallboardId: text("wallboard_id")
      .notNull()
      .references(() => wallboardTable.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    label: text("label").notNull(),
    kind: text("kind").$type<WallboardTileKind>().notNull(),
    // kind "column": the column counted; a deleted column counts nothing.
    columnId: text("column_id").references(() => columnTable.id, {
      onDelete: "set null",
    }),
    // kind "label": the label name counted.
    labelName: text("label_name"),
    value: doublePrecision("value"),
    valueUpdatedAt: timestamp("value_updated_at", {
      mode: "date",
      withTimezone: true,
    }),
    unit: text("unit").notNull().default(""),
    target: doublePrecision("target"),
    goodWhen: text("good_when")
      .$type<WallboardGoodWhen>()
      .notNull()
      .default("above"),
    warnAt: doublePrecision("warn_at"),
    alertAt: doublePrecision("alert_at"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("wallboard_tile_wallboardId_idx").on(
      table.wallboardId,
      table.position,
    ),
    index("wallboard_tile_columnId_idx").on(table.columnId),
    check(
      "wallboard_tile_kind_check",
      sql`${table.kind} in ('manual', 'column', 'overdue', 'label')`,
    ),
    check(
      "wallboard_tile_good_when_check",
      sql`${table.goodWhen} in ('above', 'below')`,
    ),
  ],
);

// The asset and location register (asset-register/): a workspace list of
// the machines, vehicles, sites, areas and lines that tasks point at. It is a
// register, not a maintenance or inventory system: no quantities, costs,
// meters or parts. Locations nest (site > area > line); an asset sits in a
// location. Named "register item" because `asset` is an uploaded file here.
export const registerItemTable = pgTable(
  "register_item",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind").$type<RegisterItemKind>().notNull().default("asset"),
    name: text("name").notNull(),
    // Unique per workspace, ignoring case; printed on labels.
    code: text("code").notNull(),
    // A location of the same workspace; deleting it leaves its children at
    // the top level.
    parentId: text("parent_id"),
    status: text("status")
      .$type<RegisterItemStatus>()
      .notNull()
      .default("in_service"),
    properties: jsonb("properties")
      .$type<RegisterItemProperty[]>()
      .notNull()
      .default([]),
    notes: text("notes"),
    // The item's id in the system of record (ERP, CMMS, WMS) and a link to it.
    externalRef: text("external_ref"),
    externalUrl: text("external_url"),
    // Projects whose task pickers offer it; empty means every project.
    projectIds: jsonb("project_ids").$type<string[]>().notNull().default([]),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("register_item_workspace_code_unique").on(
      table.workspaceId,
      sql`lower(${table.code})`,
    ),
    index("register_item_workspace_name_idx").on(
      table.workspaceId,
      table.kind,
      table.name,
    ),
    index("register_item_parentId_idx").on(table.parentId),
    index("register_item_createdBy_idx").on(table.createdBy),
    foreignKey({
      name: "register_item_parent_id_register_item_id_fk",
      columns: [table.parentId],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    check(
      "register_item_kind_check",
      sql`${table.kind} in ('asset', 'location')`,
    ),
    check(
      "register_item_status_check",
      sql`${table.status} in ('in_service', 'out_of_service', 'retired')`,
    ),
  ],
);

// A task's links to register items. Inspection runs and intake requests are
// tasks too, so they reach an asset through these links.
export const taskRegisterItemTable = pgTable(
  "task_register_item",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    registerItemId: text("register_item_id")
      .notNull()
      .references(() => registerItemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.registerItemId] }),
    index("task_register_item_registerItemId_idx").on(table.registerItemId),
    index("task_register_item_createdBy_idx").on(table.createdBy),
  ],
);

// Idempotency keys of retried writes, such as the web app's offline outbox
// replaying queued changes: the first successful answer to a key is kept for
// a day, so a request sent again returns it instead of running twice. Keys
// belong to one user and are never shared.
export const idempotencyKeyTable = pgTable(
  "idempotency_key",
  {
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    // Method and path, so a key reused for another request is refused.
    fingerprint: text("fingerprint").notNull(),
    // Null while the first request still runs.
    responseStatus: integer("response_status"),
    responseBody: text("response_body"),
    responseType: text("response_type"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    expiresAt: timestamp("expires_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.key] }),
    index("idempotency_key_expiresAt_idx").on(table.expiresAt),
  ],
);

// Optional workspace apps (`@margaya/apps`). One row per app ever switched
// on; no row means the app was never on, so existing workspaces see no
// change. Turning an app off sets `enabled = false` and keeps every record,
// number and link, so turning it back on restores it as it was. `app_key`
// is checked against the registry in code, not a database enum.
export const workspaceAppTable = pgTable(
  "workspace_app",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    appKey: text("app_key").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    // App-level options, validated by the app's own schema on write. An
    // admin may set them before the first switch-on (a row with
    // `enabled_at` null). Never secrets: any member may read them.
    settings: jsonb("settings")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    // The last switch-on; null while the app was never on.
    enabledAt: timestamp("enabled_at", { mode: "date", withTimezone: true }),
    enabledBy: text("enabled_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    disabledAt: timestamp("disabled_at", { mode: "date", withTimezone: true }),
    disabledBy: text("disabled_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.appKey] }),
    index("workspace_app_enabledBy_idx").on(table.enabledBy),
    index("workspace_app_disabledBy_idx").on(table.disabledBy),
  ],
);

// Sites of a workspace (plants, warehouses, offices): part of the platform
// frame, so they work with every app off. Records that care about a site
// (work orders, stock documents, numbers with a {site} token) store
// `site_id` and reference it with `restrict`, so a site in use can only be
// archived. A site may point at a top-level register location so its labels
// and QR codes work.
export const siteTable = pgTable(
  "site",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Unique per workspace, ignoring case.
    code: text("code").notNull(),
    name: text("name").notNull(),
    // IANA zone; null means the workspace time zone.
    timezone: text("timezone"),
    registerItemId: text("register_item_id").references(
      () => registerItemTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    archivedAt: timestamp("archived_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("site_workspace_code_unique").on(
      table.workspaceId,
      sql`lower(${table.code})`,
    ),
    index("site_workspace_name_idx").on(table.workspaceId, table.name),
    uniqueIndex("site_register_item_unique").on(table.registerItemId),
    index("site_createdBy_idx").on(table.createdBy),
  ],
);

// Units of measure, a platform service open to every workspace member
// whether or not an app is on. The standard list is seeded once, the first
// time a workspace reads its units; `standard_code` marks those rows. "Each"
// (standard code EA) can never be renamed, turned off or deleted. A unit in
// use can only be turned off: app tables reference units with `restrict`.
export const unitTable = pgTable(
  "unit",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Case is kept (kg, mm); two codes may not differ only by case.
    code: text("code").notNull(),
    name: text("name").notNull(),
    dimension: text("dimension")
      .$type<"count" | "length" | "mass" | "volume" | "area" | "time">()
      .notNull(),
    // Decimal places a quantity in this unit may carry (0 to 6).
    decimals: smallint("decimals").notNull().default(0),
    // Inactive units only hide from pickers; records keep them.
    active: boolean("active").notNull().default(true),
    standardCode: text("standard_code"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("unit_workspace_code_unique").on(
      table.workspaceId,
      sql`lower(${table.code})`,
    ),
    uniqueIndex("unit_workspace_standard_code_unique").on(
      table.workspaceId,
      table.standardCode,
    ),
    index("unit_createdBy_idx").on(table.createdBy),
    check(
      "unit_dimension_check",
      sql`${table.dimension} in ('count', 'length', 'mass', 'volume', 'area', 'time')`,
    ),
    check(
      "unit_decimals_check",
      sql`${table.decimals} >= 0 and ${table.decimals} <= 6`,
    ),
  ],
);

// One quantity of `from_unit` equals `factor` of `to_unit`. A conversion
// works both ways, and conversions chain within a dimension, so the
// standard list only stores each unit's factor to its dimension's base.
export const unitConversionTable = pgTable(
  "unit_conversion",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    fromUnitId: text("from_unit_id")
      .notNull()
      .references(() => unitTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    toUnitId: text("to_unit_id")
      .notNull()
      .references(() => unitTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    factor: numeric("factor", { precision: 24, scale: 12 }).notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("unit_conversion_pair_unique").on(
      table.workspaceId,
      table.fromUnitId,
      table.toUnitId,
    ),
    index("unit_conversion_fromUnitId_idx").on(table.fromUnitId),
    index("unit_conversion_toUnitId_idx").on(table.toUnitId),
    index("unit_conversion_createdBy_idx").on(table.createdBy),
    check(
      "unit_conversion_distinct_units_check",
      sql`${table.fromUnitId} <> ${table.toUnitId}`,
    ),
    check("unit_conversion_factor_check", sql`${table.factor} > 0`),
  ],
);

// A floor operator: a workspace member with a PIN and no email who works
// only on the workspace's shared devices. The user row is a plain person
// (kind "human") with an address that can never receive mail; this row marks
// it so sign-in, invitations and manager roles refuse it
// (floor-operator/guards.ts). Removing an operator keeps the row and the
// user, so their history keeps its author and the account never opens.
export const floorOperatorTable = pgTable(
  "floor_operator",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => userTable.id, { onDelete: "cascade" }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    // Set while the operator may not unlock any device; cleared to restore.
    deactivatedAt: timestamp("deactivated_at", {
      mode: "date",
      withTimezone: true,
    }),
    // Set once the operator left the workspace for good.
    removedAt: timestamp("removed_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    index("floor_operator_workspaceId_idx").on(table.workspaceId),
    index("floor_operator_createdBy_idx").on(table.createdBy),
  ],
);

// The Quality app (quality/). Workspace-level records keyed to tasks and
// register items; nothing here adds a column or join to the task or board
// paths. Enum-like text columns carry check constraints, as elsewhere.

// One row per workspace once someone saves Quality settings; defaults apply
// until then (quality/settings.ts).
export const qualitySettingsTable = pgTable(
  "quality_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // What an out-of-calibration gauge does to an inspection answer: block
    // (default) refuses it; warn answers 409 until the warning is
    // acknowledged.
    gaugeGate: text("gauge_gate")
      .$type<"block" | "warn">()
      .notNull()
      .default("block"),
    // A gauge is "due soon" this many days before its next calibration.
    dueSoonDays: integer("due_soon_days").notNull().default(14),
    // Where the daily job opens a calibration task for a gauge that falls
    // due; null opens none (the gauge list still shows the status).
    calibrationProjectId: text("calibration_project_id").references(
      () => projectTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Close refuses while a verification action of the issue is open.
    closeRequiresVerification: boolean("close_requires_verification")
      .notNull()
      .default(false),
    // AQL sampling may switch to reduced inspection after ten accepted lots
    // in a row. Off: it stays at normal or tightened.
    allowReducedInspection: boolean("allow_reduced_inspection")
      .notNull()
      .default(false),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("quality_settings_calibrationProjectId_idx").on(
      table.calibrationProjectId,
    ),
    index("quality_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "quality_settings_gauge_gate_check",
      sql`${table.gaugeGate} in ('block', 'warn')`,
    ),
    check(
      "quality_settings_due_soon_days_check",
      sql`${table.dueSoonDays} between 0 and 365`,
    ),
  ],
);

// The workspace's list of nonconformance types. Archived types stay on the
// issues that use them but are not offered for new ones.
export const qualityIssueTypeTable = pgTable(
  "quality_issue_type",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    archivedAt: timestamp("archived_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("quality_issue_type_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("quality_issue_type_createdBy_idx").on(table.createdBy),
  ],
);

// A preset that fills a new NCR. Nothing points back at it: an
// NCR keeps the values it was made with, so a template is simply deleted.
export const qualityIssueTemplateTable = pgTable(
  "quality_issue_template",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    title: text("title"),
    description: text("description"),
    source: text("source").$type<"internal" | "supplier" | "customer">(),
    severity: text("severity").$type<"minor" | "major" | "critical">(),
    issueTypeId: text("issue_type_id").references(
      () => qualityIssueTypeTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The affected material line it starts with, when there is one.
    lineDescription: text("line_description"),
    // Actions a new NCR opens as typed sub-tasks, in this order. dueInDays
    // counts from the day the NCR is created.
    actions: jsonb("actions")
      .$type<
        {
          kind:
            | "containment"
            | "correction"
            | "root_cause"
            | "corrective"
            | "preventive"
            | "verification"
            | "communication";
          title: string;
          dueInDays: number | null;
        }[]
      >()
      .notNull()
      .default([]),
    // People asked to approve a new NCR's task. Those who can't approve on
    // that project when the NCR is created are left out.
    reviewerIds: jsonb("reviewer_ids").$type<string[]>().notNull().default([]),
    // Reviewers decide one after another, in the order listed.
    reviewersOrdered: boolean("reviewers_ordered").notNull().default(false),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("quality_issue_template_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("quality_issue_template_issueTypeId_idx").on(table.issueTypeId),
    index("quality_issue_template_createdBy_idx").on(table.createdBy),
    check(
      "quality_issue_template_source_check",
      sql`${table.source} is null or ${table.source} in ('internal', 'supplier', 'customer')`,
    ),
    check(
      "quality_issue_template_severity_check",
      sql`${table.severity} is null or ${table.severity} in ('minor', 'major', 'critical')`,
    ),
  ],
);

// A nonconformance report (NCR): attached 1:1 to the task people work on,
// like an inspection run. Closed while closedAt is set; the task's closed
// column locks it. Containment is derived on read from typed actions.
export const qualityIssueTable = pgTable(
  "quality_issue",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The readable number from the workspace's quality_issue sequence
    // (numbering/); never reused.
    number: text("number").notNull(),
    source: text("source")
      .$type<"internal" | "supplier" | "customer">()
      .notNull()
      .default("internal"),
    issueTypeId: text("issue_type_id").references(
      () => qualityIssueTypeTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    severity: text("severity")
      .$type<"minor" | "major" | "critical">()
      .notNull()
      .default("minor"),
    // Total quantity affected, when known (the lines carry the detail).
    quantity: doublePrecision("quantity"),
    // The supplier the problem came from (Purchasing app), when one was
    // named. Its SCARs go to this supplier.
    supplierId: text("supplier_id").references(
      (): AnyPgColumn => supplierTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    closedAt: timestamp("closed_at", { mode: "date", withTimezone: true }),
    closedBy: text("closed_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("quality_issue_taskId_unique").on(table.taskId),
    uniqueIndex("quality_issue_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    index("quality_issue_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index("quality_issue_projectId_idx").on(table.projectId),
    index("quality_issue_issueTypeId_idx").on(table.issueTypeId),
    index("quality_issue_supplierId_idx")
      .on(table.supplierId)
      .where(sql`${table.supplierId} is not null`),
    index("quality_issue_closedBy_idx").on(table.closedBy),
    index("quality_issue_createdBy_idx").on(table.createdBy),
    check(
      "quality_issue_source_check",
      sql`${table.source} in ('internal', 'supplier', 'customer')`,
    ),
    check(
      "quality_issue_severity_check",
      sql`${table.severity} in ('minor', 'major', 'critical')`,
    ),
  ],
);

// Affected material and its disposition. Until the Inventory app exists a
// disposition is a recorded decision: it moves no stock.
export const qualityIssueLineTable = pgTable(
  "quality_issue_line",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    issueId: text("issue_id")
      .notNull()
      .references(() => qualityIssueTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The affected item (Items app), when one was picked. The description
    // stays as written, so the line still reads once the item is gone.
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    description: text("description").notNull(),
    // The batch or serial number (Lots app), when one was picked: this line
    // holds it until it is decided. lot_or_serial keeps its number as text.
    lotId: text("lot_id").references((): AnyPgColumn => lotTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    lotOrSerial: text("lot_or_serial"),
    quantity: doublePrecision("quantity"),
    disposition: text("disposition")
      .$type<
        | "pending"
        | "use_as_is"
        | "rework"
        | "repair"
        | "scrap"
        | "return_to_supplier"
        | "return_to_customer"
        | "concession"
      >()
      .notNull()
      .default("pending"),
    decidedBy: text("decided_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    decidedAt: timestamp("decided_at", { mode: "date", withTimezone: true }),
    note: text("note"),
    // Rework and repair keep the lot on hold until a person says the work
    // is done; a new disposition clears it.
    reworkDoneAt: timestamp("rework_done_at", {
      mode: "date",
      withTimezone: true,
    }),
    reworkDoneBy: text("rework_done_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // The stock document that carries the decision out: the scrap
    // adjustment, or the shipment back to the customer. The step counts as
    // done once it is posted; voiding it opens the step again.
    stockDocumentId: text("stock_document_id").references(
      (): AnyPgColumn => inventoryDocumentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("quality_issue_line_issueId_idx").on(table.issueId, table.createdAt),
    index("quality_issue_line_stockDocumentId_idx").on(table.stockDocumentId),
    index("quality_issue_line_reworkDoneBy_idx").on(table.reworkDoneBy),
    index("quality_issue_line_workspaceId_idx").on(table.workspaceId),
    index("quality_issue_line_decidedBy_idx").on(table.decidedBy),
    index("quality_issue_line_itemId_idx").on(table.itemId),
    index("quality_issue_line_lotId_idx").on(table.lotId),
    index("quality_issue_line_createdBy_idx").on(table.createdBy),
    check(
      "quality_issue_line_disposition_check",
      sql`${table.disposition} in ('pending', 'use_as_is', 'rework', 'repair', 'scrap', 'return_to_supplier', 'return_to_customer', 'concession')`,
    ),
  ],
);

// Typed links from an issue. Phase-1 targets have real foreign keys
// (project, register item, inspection run); targets whose app does not
// exist yet are a text reference with the kind it will become. Links to
// tasks are record links (record-link/), not rows here.
export const qualityIssueLinkTable = pgTable(
  "quality_issue_link",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    issueId: text("issue_id")
      .notNull()
      .references(() => qualityIssueTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    targetType: text("target_type")
      .$type<"project" | "asset" | "inspection_run" | "record" | "reference">()
      .notNull(),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    registerItemId: text("register_item_id").references(
      () => registerItemTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    inspectionRunId: text("inspection_run_id").references(
      () => inspectionRunTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    // record only: an app record (work order, operation, purchase or sales
    // order, stock document, customer, ...) by its registered type and id.
    // The record may live in any app, so record_id is no foreign key; a link
    // whose record is gone or hidden reads as such.
    recordType: text("record_type"),
    recordId: text("record_id"),
    // reference only: free text naming what the NCR is about, kept readable
    // for links written before records could be linked.
    referenceKind: text("reference_kind"),
    referenceText: text("reference_text"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("quality_issue_link_issueId_idx").on(table.issueId),
    index("quality_issue_link_workspaceId_idx").on(table.workspaceId),
    index("quality_issue_link_projectId_idx")
      .on(table.projectId)
      .where(sql`${table.projectId} is not null`),
    index("quality_issue_link_registerItemId_idx")
      .on(table.registerItemId)
      .where(sql`${table.registerItemId} is not null`),
    index("quality_issue_link_inspectionRunId_idx")
      .on(table.inspectionRunId)
      .where(sql`${table.inspectionRunId} is not null`),
    index("quality_issue_link_createdBy_idx").on(table.createdBy),
    uniqueIndex("quality_issue_link_target_unique").on(
      table.issueId,
      table.targetType,
      sql`coalesce(${table.projectId}, ${table.registerItemId}, ${table.inspectionRunId}, ${table.recordType} || ':' || ${table.recordId}, lower(${table.referenceKind} || ':' || ${table.referenceText}))`,
    ),
    // "The NCRs about this record" on the record's own page.
    index("quality_issue_link_record_idx")
      .on(table.recordType, table.recordId)
      .where(sql`${table.recordId} is not null`),
    check(
      "quality_issue_link_target_check",
      sql`((${table.targetType} = 'project' and ${table.projectId} is not null and ${table.registerItemId} is null and ${table.inspectionRunId} is null and ${table.referenceText} is null)
        or (${table.targetType} = 'asset' and ${table.registerItemId} is not null and ${table.projectId} is null and ${table.inspectionRunId} is null and ${table.referenceText} is null)
        or (${table.targetType} = 'inspection_run' and ${table.inspectionRunId} is not null and ${table.projectId} is null and ${table.registerItemId} is null and ${table.referenceText} is null)
        or (${table.targetType} = 'record' and ${table.recordType} is not null and ${table.recordId} is not null and ${table.projectId} is null and ${table.registerItemId} is null and ${table.inspectionRunId} is null and ${table.referenceText} is null)
        or (${table.targetType} = 'reference' and ${table.referenceKind} is not null and ${table.referenceText} is not null and ${table.projectId} is null and ${table.registerItemId} is null and ${table.inspectionRunId} is null))
        and (${table.targetType} = 'record' or (${table.recordType} is null and ${table.recordId} is null))`,
    ),
  ],
);

// Typed CAPA actions: a 1:1 side table on a sub-task of an NCR, so the kind
// never becomes a task column. Containment status is derived from these.
export const qualityActionTable = pgTable(
  "quality_action",
  {
    taskId: text("task_id")
      .primaryKey()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    issueId: text("issue_id")
      .notNull()
      .references(() => qualityIssueTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind")
      .$type<
        | "containment"
        | "correction"
        | "root_cause"
        | "corrective"
        | "preventive"
        | "verification"
        | "communication"
      >()
      .notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("quality_action_issueId_idx").on(table.issueId),
    index("quality_action_workspace_kind_idx").on(
      table.workspaceId,
      table.kind,
    ),
    index("quality_action_createdBy_idx").on(table.createdBy),
    check(
      "quality_action_kind_check",
      sql`${table.kind} in ('containment', 'correction', 'root_cause', 'corrective', 'preventive', 'verification', 'communication')`,
    ),
  ],
);

// Gauge fields on a register item (1:1 side table, so register_item stays
// free of calibration columns). The calibration status is derived on read
// from lastResult and nextCalibrationDue, never stored.
// Kinds of gauge (caliper, micrometer, CMM ...), managed in the Quality
// settings. Never deleted: archived ones stay on their gauges.
export const gaugeTypeTable = pgTable(
  "gauge_type",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    archivedAt: timestamp("archived_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("gauge_type_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("gauge_type_createdBy_idx").on(table.createdBy),
  ],
);

export const gaugeTable = pgTable(
  "gauge",
  {
    registerItemId: text("register_item_id")
      .primaryKey()
      .references(() => registerItemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The readable gauge number from the workspace's gauge sequence.
    number: text("number").notNull(),
    gaugeRole: text("gauge_role")
      .$type<"master" | "working">()
      .notNull()
      .default("working"),
    gaugeTypeId: text("gauge_type_id").references(() => gaugeTypeTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    calibrationIntervalDays: integer("calibration_interval_days")
      .notNull()
      .default(180),
    // Kept in step with the newest calibration record.
    lastCalibratedAt: timestamp("last_calibrated_at", {
      mode: "date",
      withTimezone: true,
    }),
    lastResult: text("last_result").$type<"pass" | "fail">(),
    nextCalibrationDue: timestamp("next_calibration_due", {
      mode: "date",
      withTimezone: true,
    }),
    // Who looks after it; the calibration task is assigned to them.
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // The calibration task the daily job opened for the current due date,
    // and that due date, so it never opens two for one due date.
    dueTaskId: text("due_task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    alertedDueAt: timestamp("alerted_due_at", {
      mode: "date",
      withTimezone: true,
    }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("gauge_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    index("gauge_workspace_due_idx").on(
      table.workspaceId,
      table.nextCalibrationDue,
    ),
    index("gauge_ownerId_idx").on(table.ownerId),
    index("gauge_gaugeTypeId_idx").on(table.gaugeTypeId),
    index("gauge_dueTaskId_idx").on(table.dueTaskId),
    index("gauge_createdBy_idx").on(table.createdBy),
    check("gauge_role_check", sql`${table.gaugeRole} in ('master', 'working')`),
    check(
      "gauge_last_result_check",
      sql`${table.lastResult} is null or ${table.lastResult} in ('pass', 'fail')`,
    ),
    check(
      "gauge_interval_check",
      sql`${table.calibrationIntervalDays} between 1 and 3650`,
    ),
  ],
);

// Dated calibration evidence on a register item. Append-only: never edited
// or deleted (a wrong record is corrected by a newer one). Kept on the
// register item, so removing the gauge fields keeps the history.
export const calibrationRecordTable = pgTable(
  "calibration_record",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    registerItemId: text("register_item_id")
      .notNull()
      .references(() => registerItemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    calibratedAt: timestamp("calibrated_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    result: text("result").$type<"pass" | "fail">().notNull(),
    // Readings before and after adjustment: [{ label, nominal, reading, unit }].
    asFound: jsonb("as_found")
      .$type<
        {
          label: string;
          nominal: number | null;
          reading: number | null;
          unit: string | null;
        }[]
      >()
      .notNull()
      .default([]),
    asLeft: jsonb("as_left")
      .$type<
        {
          label: string;
          nominal: number | null;
          reading: number | null;
          unit: string | null;
        }[]
      >()
      .notNull()
      .default([]),
    standardUsed: text("standard_used"),
    temperature: doublePrecision("temperature"),
    humidity: doublePrecision("humidity"),
    // A member, or an outside lab named in text.
    performedBy: text("performed_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    performedByText: text("performed_by_text"),
    // The certificate: an attachment on the calibration task.
    certificateAttachmentId: text("certificate_attachment_id").references(
      () => assetTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    note: text("note"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("calibration_record_item_calibrated_idx").on(
      table.registerItemId,
      table.calibratedAt.desc(),
    ),
    index("calibration_record_workspaceId_idx").on(table.workspaceId),
    index("calibration_record_workspace_calibrated_idx").on(
      table.workspaceId,
      table.calibratedAt,
    ),
    index("calibration_record_performedBy_idx").on(table.performedBy),
    index("calibration_record_certificate_idx").on(
      table.certificateAttachmentId,
    ),
    index("calibration_record_taskId_idx").on(table.taskId),
    index("calibration_record_createdBy_idx").on(table.createdBy),
    check(
      "calibration_record_result_check",
      sql`${table.result} in ('pass', 'fail')`,
    ),
  ],
);

// A gauge R&R study on a gauge: every operator measures every part the same
// number of times. Readings are [operator][part][trial]; results are worked
// out on save, null while readings are missing.
export const gaugeStudyTable = pgTable(
  "gauge_study",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    registerItemId: text("register_item_id")
      .notNull()
      .references(() => registerItemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    method: text("method").$type<MsaMethod>().notNull().default("anova"),
    studiedOn: date("studied_on", { mode: "string" }).notNull(),
    // Names as written: operators need not be members.
    operators: jsonb("operators").$type<string[]>().notNull(),
    partCount: integer("part_count").notNull(),
    trialCount: integer("trial_count").notNull(),
    readings: jsonb("readings").$type<MsaReadings>().notNull(),
    unit: text("unit"),
    // The whole tolerance band (upper minus lower limit).
    tolerance: doublePrecision("tolerance"),
    results: jsonb("results").$type<MsaResult>(),
    note: text("note"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("gauge_study_item_studied_idx").on(
      table.registerItemId,
      table.studiedOn.desc(),
    ),
    index("gauge_study_workspaceId_idx").on(table.workspaceId),
    index("gauge_study_createdBy_idx").on(table.createdBy),
    index("gauge_study_updatedBy_idx").on(table.updatedBy),
    check(
      "gauge_study_method_check",
      sql`${table.method} in ('average_range', 'anova')`,
    ),
    check(
      "gauge_study_size_check",
      sql`${table.partCount} between 2 and 30 and ${table.trialCount} between 2 and 10`,
    ),
    check(
      "gauge_study_tolerance_check",
      sql`${table.tolerance} is null or ${table.tolerance} > 0`,
    ),
  ],
);

// Maintenance app (maintenance/). Work centers are the places work happens;
// each may wrap one register asset, which stays the machine's identity
// (labels, QR links, task links). Rates are not stored here: they are rows of
// the Costing app's `cost_rate` table with the work center as subject.
export const workCenterTable = pgTable(
  "work_center",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Unique per workspace and site, ignoring case.
    name: text("name").notNull(),
    description: text("description"),
    // A site in use can only be archived (site rows are `restrict`).
    siteId: text("site_id").references(() => siteTable.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    // The machine in the register; at most one work center per asset.
    registerItemId: text("register_item_id").references(
      () => registerItemTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    department: text("department"),
    defaultTimeUnit: text("default_time_unit")
      .$type<"minutes" | "hours">()
      .notNull()
      .default("minutes"),
    // Runs around the clock (lights-out); shifts arrive with People.
    alwaysOn: boolean("always_on").notNull().default(false),
    active: boolean("active").notNull().default(true),
    // Cache of the derived down state, for "down since" and the down/up
    // events. Reads of "down now" derive it from open orders instead.
    downSince: timestamp("down_since", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("work_center_workspace_site_name_unique").on(
      table.workspaceId,
      sql`coalesce(${table.siteId}, '')`,
      sql`lower(${table.name})`,
    ),
    uniqueIndex("work_center_registerItemId_unique")
      .on(table.registerItemId)
      .where(sql`${table.registerItemId} is not null`),
    index("work_center_siteId_idx").on(table.siteId),
    index("work_center_createdBy_idx").on(table.createdBy),
    check(
      "work_center_default_time_unit_check",
      sql`${table.defaultTimeUnit} in ('minutes', 'hours')`,
    ),
  ],
);

// The kinds of work a workspace does (milling, assembly, final inspection).
// Inside processes run on one or more work centers; outside processes are
// done by suppliers and have none.
export const processTable = pgTable(
  "process",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    type: text("type")
      .$type<"process" | "assembly" | "inspection" | "outside">()
      .notNull()
      .default("process"),
    defaultTimeUnit: text("default_time_unit")
      .$type<"minutes" | "hours">()
      .notNull()
      .default("minutes"),
    // Skills arrive with People (phase 5); Block is the default policy.
    requiresSkill: boolean("requires_skill").notNull().default(false),
    skillPolicy: text("skill_policy")
      .$type<"block" | "warn">()
      .notNull()
      .default("block"),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("process_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("process_createdBy_idx").on(table.createdBy),
    check(
      "process_type_check",
      sql`${table.type} in ('process', 'assembly', 'inspection', 'outside')`,
    ),
    check(
      "process_default_time_unit_check",
      sql`${table.defaultTimeUnit} in ('minutes', 'hours')`,
    ),
    check(
      "process_skill_policy_check",
      sql`${table.skillPolicy} in ('block', 'warn')`,
    ),
  ],
);

export const processWorkCenterTable = pgTable(
  "process_work_center",
  {
    processId: text("process_id")
      .notNull()
      .references(() => processTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
  },
  (table) => [
    primaryKey({ columns: [table.processId, table.workCenterId] }),
    index("process_work_center_workCenterId_idx").on(table.workCenterId),
  ],
);

// Named ways things fail, picked as an order's suspected and actual mode.
export const failureModeTable = pgTable(
  "failure_mode",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    type: text("type")
      .$type<"maintenance" | "quality" | "operations" | "other">()
      .notNull()
      .default("maintenance"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("failure_mode_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    check(
      "failure_mode_type_check",
      sql`${table.type} in ('maintenance', 'quality', 'operations', 'other')`,
    ),
  ],
);

// Preventive plans: a repeat pattern (the task-recurrence date maths) that
// creates one maintenance order per due occurrence in `project_id`. Catch-up
// only: nothing is created ahead of `lead_days`, and `maintenance_order`'s
// unique (plan_id, occurrence_date) keeps two runs from creating the same
// occurrence. Not a `task_recurrence` row: a plan is not tied to one task.
export const maintenancePlanTable = pgTable(
  "maintenance_plan",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    // The procedure, copied into each order's task description.
    description: text("description"),
    // Where its orders are created; a deleted project pauses the plan.
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    registerItemId: text("register_item_id").references(
      () => registerItemTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Each order gets a pending run of this checklist (inspections reused).
    checklistId: text("checklist_id").references(
      () => inspectionChecklistTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    assigneeId: text("assignee_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    frequency: text("frequency")
      .$type<"daily" | "weekly" | "monthly" | "quarterly" | "yearly">()
      .notNull(),
    interval: integer("interval").notNull().default(1),
    // Weekly only: 0 Sunday to 6 Saturday; empty means the anchor's weekday.
    weekdays: jsonb("weekdays").$type<number[]>().notNull().default([]),
    skipNonWorkingDays: boolean("skip_non_working_days")
      .notNull()
      .default(false),
    priority: text("priority").notNull().default("medium"),
    estimatedMinutes: integer("estimated_minutes"),
    takesOffline: boolean("takes_offline").notNull().default(false),
    // Days before an occurrence its order is created.
    leadDays: integer("lead_days").notNull().default(0),
    // Free text until the Inventory app brings parts.
    parts: text("parts"),
    // The first occurrence; the pattern counts from it.
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
    // The next occurrence not yet created.
    nextDueDate: date("next_due_date", { mode: "string" }),
    lastGeneratedAt: timestamp("last_generated_at", {
      mode: "date",
      withTimezone: true,
    }),
    // Usage next to the calendar: an order once the work center's machine
    // ran this many hours, or made this many pieces, since usage_since.
    usageMeter: text("usage_meter").$type<"run_hours" | "pieces">(),
    usageEvery: integer("usage_every"),
    usageSince: timestamp("usage_since", { mode: "date", withTimezone: true }),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("maintenance_plan_workspaceId_idx").on(table.workspaceId),
    index("maintenance_plan_due_idx")
      .on(table.nextDueDate)
      .where(sql`${table.active}`),
    index("maintenance_plan_projectId_idx").on(table.projectId),
    index("maintenance_plan_workCenterId_idx").on(table.workCenterId),
    index("maintenance_plan_registerItemId_idx").on(table.registerItemId),
    index("maintenance_plan_checklistId_idx").on(table.checklistId),
    index("maintenance_plan_assigneeId_idx").on(table.assigneeId),
    index("maintenance_plan_createdBy_idx").on(table.createdBy),
    check(
      "maintenance_plan_frequency_check",
      sql`${table.frequency} in ('daily', 'weekly', 'monthly', 'quarterly', 'yearly')`,
    ),
    check(
      "maintenance_plan_interval_check",
      sql`${table.interval} between 1 and 365`,
    ),
    index("maintenance_plan_usage_idx")
      .on(table.id)
      .where(sql`${table.usageMeter} is not null and ${table.active}`),
    check(
      "maintenance_plan_usage_check",
      sql`(${table.usageMeter} is null and ${table.usageEvery} is null) or (${table.usageMeter} in ('run_hours', 'pieces') and ${table.usageEvery} between 1 and 1000000)`,
    ),
    check(
      "maintenance_plan_lead_days_check",
      sql`${table.leadDays} between 0 and 90`,
    ),
    check(
      "maintenance_plan_offline_needs_duration_check",
      sql`not ${table.takesOffline} or ${table.estimatedMinutes} > 0`,
    ),
  ],
);

// A maintenance order: a task plus this side record (one per task). Status
// comes from the task's column group. Deleting the task deletes the record.
export const maintenanceOrderTable = pgTable(
  "maintenance_order",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Readable number from the numbering service (sequence maintenance_order).
    number: text("number").notNull(),
    source: text("source")
      .$type<"reactive" | "scheduled" | "quality">()
      .notNull()
      .default("reactive"),
    severity: text("severity")
      .$type<
        | "preventive"
        | "operator_performed"
        | "support_required"
        | "oem_required"
      >()
      .notNull()
      .default("support_required"),
    impact: text("impact")
      .$type<"down" | "planned" | "impact" | "none">()
      .notNull()
      .default("none"),
    takesOffline: boolean("takes_offline").notNull().default(false),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    registerItemId: text("register_item_id").references(
      () => registerItemTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    plannedStart: timestamp("planned_start", {
      mode: "date",
      withTimezone: true,
    }),
    plannedEnd: timestamp("planned_end", { mode: "date", withTimezone: true }),
    // Stamped by the first move to a started column and by completion;
    // editable to correct them. Reopening clears the end.
    actualStart: timestamp("actual_start", {
      mode: "date",
      withTimezone: true,
    }),
    actualEnd: timestamp("actual_end", { mode: "date", withTimezone: true }),
    suspectedFailureModeId: text("suspected_failure_mode_id").references(
      () => failureModeTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    actualFailureModeId: text("actual_failure_mode_id").references(
      () => failureModeTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    planId: text("plan_id").references(() => maintenancePlanTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    occurrenceDate: date("occurrence_date", { mode: "string" }),
    // Raised from the floor request form rather than the office.
    fromFloor: boolean("from_floor").notNull().default(false),
    // The status last seen, to tell transitions apart; reads derive it.
    lastStatus: text("last_status").notNull().default("open"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("maintenance_order_taskId_unique").on(table.taskId),
    uniqueIndex("maintenance_order_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    // One order per plan occurrence, whatever runs at the same time.
    uniqueIndex("maintenance_order_plan_occurrence_unique").on(
      table.planId,
      table.occurrenceDate,
    ),
    index("maintenance_order_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("maintenance_order_workCenterId_idx").on(table.workCenterId),
    index("maintenance_order_registerItemId_idx").on(table.registerItemId),
    index("maintenance_order_suspected_idx").on(table.suspectedFailureModeId),
    index("maintenance_order_actual_idx").on(table.actualFailureModeId),
    index("maintenance_order_createdBy_idx").on(table.createdBy),
    check(
      "maintenance_order_source_check",
      sql`${table.source} in ('reactive', 'scheduled', 'quality')`,
    ),
    check(
      "maintenance_order_severity_check",
      sql`${table.severity} in ('preventive', 'operator_performed', 'support_required', 'oem_required')`,
    ),
    check(
      "maintenance_order_impact_check",
      sql`${table.impact} in ('down', 'planned', 'impact', 'none')`,
    ),
    check(
      "maintenance_order_planned_window_check",
      sql`${table.plannedEnd} is null or ${table.plannedStart} is null or ${table.plannedEnd} >= ${table.plannedStart}`,
    ),
    check(
      "maintenance_order_actual_window_check",
      sql`${table.actualEnd} is null or ${table.actualStart} is null or ${table.actualEnd} >= ${table.actualStart}`,
    ),
  ],
);

// More work centers one order takes down or touches, besides its own.
export const maintenanceOrderWorkCenterTable = pgTable(
  "maintenance_order_work_center",
  {
    orderId: text("order_id")
      .notNull()
      .references(() => maintenanceOrderTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
  },
  (table) => [
    primaryKey({ columns: [table.orderId, table.workCenterId] }),
    index("maintenance_order_work_center_workCenterId_idx").on(
      table.workCenterId,
    ),
  ],
);

// Per-workspace Maintenance settings: the project floor requests land in.
export const maintenanceSettingsTable = pgTable(
  "maintenance_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    requestProjectId: text("request_project_id").references(
      () => projectTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("maintenance_settings_requestProjectId_idx").on(
      table.requestProjectId,
    ),
  ],
);

// Costing app (costing/): money captured against work. Amounts are integer
// minor units of the workspace currency (cents for USD). Margaya keeps no
// general ledger: these tables explain cost per project and task and feed an
// export to the customer's accounting system. Amounts never travel in
// events, WebSocket hints, webhooks or MCP output.

// One row per workspace, created on first write. `lockDate`: cost rows dated
// on or before it are refused (time entries and expenses there can no longer
// change). `currency` locks once the first cost row exists.
// The kinds of cost a workspace maps to accounts of its outside books.
export const COST_ACCOUNT_KINDS = [
  "labour",
  "machine",
  "overhead",
  "expense",
  "material",
] as const;
export type CostAccountKind = (typeof COST_ACCOUNT_KINDS)[number];
export type CostAccountCodes = Partial<Record<CostAccountKind, string>>;

export const costingSettingsTable = pgTable("costing_settings", {
  workspaceId: text("workspace_id")
    .primaryKey()
    .references(() => workspaceTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
  currency: text("currency").notNull().default("USD"),
  lockDate: date("lock_date", { mode: "string" }),
  // Whether new time entries start billable when the logger doesn't say.
  defaultBillable: boolean("default_billable").notNull().default(false),
  // The account code of each kind of cost in the outside books, written on
  // every line of the cost export. Margaya keeps no chart of accounts.
  accountCodes: jsonb("account_codes")
    .$type<CostAccountCodes>()
    .notNull()
    .default({}),
  updatedBy: text("updated_by").references(() => userTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  }),
  updatedAt: timestamp("updated_at", { mode: "date" })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

// Hourly rates with effective dates, for every subject in one table (round 4,
// R19): a member, a workspace role, a work center (Maintenance app) or the
// workspace default. kind: labour | machine | overhead (cost) or bill (what
// billable time is worth). `validTo` is inclusive; null means open-ended.
// A rate that priced anything is never edited: it is ended and a new one
// added. Overlaps for one subject and kind are refused in code, under a
// per-workspace advisory lock.
export const costRateTable = pgTable(
  "cost_rate",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind")
      .$type<"labour" | "machine" | "overhead" | "bill">()
      .notNull(),
    subjectType: text("subject_type")
      .$type<"default" | "member" | "role" | "work_center">()
      .notNull(),
    // User id (member), role name (role), work center id (work_center); ""
    // for the default, so one index covers every lookup.
    subjectId: text("subject_id").notNull().default(""),
    rateMinor: integer("rate_minor").notNull(),
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    validTo: date("valid_to", { mode: "string" }),
    note: text("note"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("cost_rate_lookup_idx").on(
      table.workspaceId,
      table.kind,
      table.subjectType,
      table.subjectId,
      table.validFrom,
    ),
    index("cost_rate_createdBy_idx").on(table.createdBy),
    check("cost_rate_rate_check", sql`${table.rateMinor} >= 0`),
    check(
      "cost_rate_range_check",
      sql`${table.validTo} is null or ${table.validTo} >= ${table.validFrom}`,
    ),
  ],
);

// Exchange rates of the workspace: one row says what one unit
// of `currency` was worth in the company currency (item-cost companyCurrency)
// from `validFrom` on, until a later row of the same currency. Used where two
// currencies meet (Costing rates pricing a work order kept in the company
// currency); every row priced that way keeps the rate it used, so a later
// rate never changes a cost already written.
export const exchangeRateTable = pgTable(
  "exchange_rate",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    currency: text("currency").notNull(),
    rate: numeric("rate", { precision: 20, scale: 10 }).notNull(),
    validFrom: date("valid_from", { mode: "string" }).notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("exchange_rate_day_unique").on(
      table.workspaceId,
      table.currency,
      table.validFrom,
    ),
    index("exchange_rate_createdBy_idx").on(table.createdBy),
    check("exchange_rate_rate_check", sql`${table.rate} > 0`),
  ],
);

// The project cost ledger. Append-only: a row is never updated or deleted
// by the API; a correction is a reversal row (`reversesId`, negated amounts,
// on the original's date) plus a new row. Each row keeps its source
// (`sourceType` time_entry | expense, `sourceId`), so a re-post negates
// exactly what was posted. Labour rows come from time entries priced at the
// rate valid on the entry's own date, never today's.
export const costEntryTable = pgTable(
  "cost_entry",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    kind: text("kind").$type<"labour" | "expense" | "material">().notNull(),
    sourceType: text("source_type").$type<"time_entry" | "expense">().notNull(),
    sourceId: text("source_id").notNull(),
    // Whose time or expense it is (null once they are removed).
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    // Labour: seconds of work. Expenses: null.
    seconds: integer("seconds"),
    // The hourly rate snapshot for labour rows; null for expenses.
    rateMinor: integer("rate_minor"),
    rateId: text("rate_id").references(() => costRateTable.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    billable: boolean("billable").notNull().default(false),
    // What billable time is worth (bill rate x hours); null when not billable
    // or no bill rate applies.
    billRateMinor: integer("bill_rate_minor"),
    billRateId: text("bill_rate_id").references(() => costRateTable.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    billAmountMinor: bigint("bill_amount_minor", { mode: "number" }),
    description: text("description"),
    reversesId: text("reverses_id"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    foreignKey({
      name: "cost_entry_reverses_id_cost_entry_id_fk",
      columns: [table.reversesId],
      foreignColumns: [table.id],
    }).onDelete("cascade"),
    // One reversal per row: a second reversal of the same row is refused.
    uniqueIndex("cost_entry_reversesId_unique").on(table.reversesId),
    index("cost_entry_project_date_idx").on(table.projectId, table.entryDate),
    index("cost_entry_workspace_date_idx").on(
      table.workspaceId,
      table.entryDate,
    ),
    index("cost_entry_task_idx").on(table.taskId),
    index("cost_entry_source_idx").on(table.sourceType, table.sourceId),
    index("cost_entry_userId_idx").on(table.userId),
    index("cost_entry_rateId_idx").on(table.rateId),
    index("cost_entry_billRateId_idx").on(table.billRateId),
    index("cost_entry_createdBy_idx").on(table.createdBy),
  ],
);

// The pricing of one time entry: which ledger row currently carries it.
// Kept beside the entry (not on `time_entry`) so time-entry reads, events
// and webhooks can never carry money. Rows are written only while the
// Costing app is on, or while the entry already has a posted row.
export const timeEntryCostTable = pgTable(
  "time_entry_cost",
  {
    timeEntryId: text("time_entry_id")
      .primaryKey()
      .references(() => timeEntryTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    // The live ledger row for the entry; null when no rate applied (the
    // entry counts as unpriced time).
    costEntryId: text("cost_entry_id").references(() => costEntryTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    pricedAt: timestamp("priced_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("time_entry_cost_workspace_date_idx").on(
      table.workspaceId,
      table.entryDate,
    ),
    index("time_entry_cost_costEntryId_idx").on(table.costEntryId),
  ],
);

// Budgets per project: one row per kind ("total", "labour", "expense",
// "material"). `minutes` is a planned-hours budget (total row only).
export const projectBudgetTable = pgTable(
  "project_budget",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind")
      .$type<"total" | "labour" | "expense" | "material">()
      .notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }),
    minutes: integer("minutes"),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.kind] }),
    index("project_budget_workspaceId_idx").on(table.workspaceId),
    index("project_budget_updatedBy_idx").on(table.updatedBy),
    check(
      "project_budget_amount_check",
      sql`${table.amountMinor} is null or ${table.amountMinor} >= 0`,
    ),
  ],
);

// Expense claims. status: submitted -> approved (posts a cost row) | rejected
// | withdrawn (by the submitter); approved -> voided (posts the reversal).
// Rows are kept in every state.
export const expenseTable = pgTable(
  "expense",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    kind: text("kind").$type<"expense" | "material">().notNull(),
    description: text("description").notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    billable: boolean("billable").notNull().default(false),
    status: text("status")
      .$type<"submitted" | "approved" | "rejected" | "withdrawn" | "voided">()
      .notNull()
      .default("submitted"),
    submittedBy: text("submitted_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    submittedAt: timestamp("submitted_at", { mode: "date" })
      .defaultNow()
      .notNull(),
    decidedBy: text("decided_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    decidedAt: timestamp("decided_at", { mode: "date" }),
    decisionNote: text("decision_note"),
    costEntryId: text("cost_entry_id").references(() => costEntryTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("expense_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.entryDate,
    ),
    index("expense_projectId_idx").on(table.projectId),
    index("expense_taskId_idx").on(table.taskId),
    index("expense_submittedBy_idx").on(table.submittedBy),
    index("expense_decidedBy_idx").on(table.decidedBy),
    index("expense_costEntryId_idx").on(table.costEntryId),
    check("expense_amount_check", sql`${table.amountMinor} > 0`),
  ],
);

// One row per cost export run (the file itself is rebuilt on demand from the
// append-only ledger). `lockedThrough` is set when the run advanced the lock
// date.
export const costExportTable = pgTable(
  "cost_export",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    fromDate: date("from_date", { mode: "string" }).notNull(),
    toDate: date("to_date", { mode: "string" }).notNull(),
    format: text("format").$type<"detail" | "summary">().notNull(),
    rowCount: integer("row_count").notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    lockedThrough: date("locked_through", { mode: "string" }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
  },
  (table) => [
    index("cost_export_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("cost_export_createdBy_idx").on(table.createdBy),
  ],
);

// Platform frame II: numbering, record links to tasks, record history and
// posting keys. Workspace-level tables keyed by (record_type, record_id);
// none adds a column or a join to the task or board path.

// One counter per workspace and sequence key (numbering/service.ts). A take
// is one UPDATE ... RETURNING inside the caller's transaction, so a rolled
// back insert also rolls back its number. `next` only ever moves up: no
// number is given back, gaps are allowed, and it never resets by period.
export const numberSequenceTable = pgTable(
  "number_sequence",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    key: text("key").notNull(),
    // May hold date tokens ({yyyy}, {yy}, {mm}, {ww}, {dd}) and {site}.
    prefix: text("prefix").notNull().default(""),
    suffix: text("suffix").notNull().default(""),
    // Minimum digits; a longer number is kept whole, never cut.
    padding: integer("padding").notNull().default(4),
    // The value the next take returns.
    next: bigint("next", { mode: "number" }).notNull().default(1),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.key] }),
    check(
      "number_sequence_padding_check",
      sql`${table.padding} >= 1 AND ${table.padding} <= 12`,
    ),
    check("number_sequence_next_check", sql`${table.next} >= 1`),
    index("number_sequence_updatedBy_idx").on(table.updatedBy),
  ],
);

// Links an app record (quality issue, maintenance order, ...) to a task
// (record-link/). The record owns its status; the task coordinates. Deleting
// the task removes the link only; deleting the record removes its links
// through removeRecordData(), and purging the task an NCR or order belongs
// to removes that record's links through removeTaskOwnedRecordData().
export const recordTaskLinkTable = pgTable(
  "record_task_link",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // related | created_from (the task was made from the record)
    role: text("role").notNull().default("related"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.recordType, table.recordId, table.taskId] }),
    index("record_task_link_taskId_idx").on(table.taskId),
    index("record_task_link_workspaceId_idx").on(table.workspaceId),
    index("record_task_link_createdBy_idx").on(table.createdBy),
  ],
);

// Which record a CSV import made from a row of another system's file, by
// that system's own number (record-import/source.ts). A second import of
// the same number is skipped, so a file can be imported again safely. The
// record is any type, so `record_id` is no foreign key; a row whose record
// is gone no longer counts.
export const recordImportSourceTable = pgTable(
  "record_import_source",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    sourceKey: text("source_key").notNull(),
    recordId: text("record_id").notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("record_import_source_key_unique").on(
      table.workspaceId,
      table.recordType,
      sql`lower(${table.sourceKey})`,
    ),
    index("record_import_source_record_idx").on(
      table.recordType,
      table.recordId,
    ),
    index("record_import_source_createdBy_idx").on(table.createdBy),
  ],
);

// Which workspace groups hear of a module event (notify-group/): a gauge
// that falls due, a new maintenance order, a finished work order. One row
// per workspace and topic; no row means nobody beyond the usual people.
export const notifyGroupSettingTable = pgTable(
  "notify_group_setting",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    topic: text("topic").notNull(),
    groupIds: jsonb("group_ids").$type<string[]>().notNull().default([]),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.topic] }),
    index("notify_group_setting_updatedBy_idx").on(table.updatedBy),
  ],
);

// Append-only history of app records (record-event/). Never updated; rows
// go with their record (removeRecordData) or their workspace. An app may
// write one "deleted" entry after removeRecordData; it stays until the
// workspace goes.
// `changes` holds field changes as { field: { from, to } } plus any extra
// detail an action needs (acknowledged warning codes, linked task keys),
// with display names saved so a later rename does not rewrite history.
export const recordEventTable = pgTable(
  "record_event",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    action: text("action").notNull(),
    actorId: text("actor_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    changes: jsonb("changes")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("record_event_record_idx").on(
      table.workspaceId,
      table.recordType,
      table.recordId,
      table.createdAt,
    ),
    index("record_event_actorId_idx").on(table.actorId),
  ],
);

// Idempotency keys of postings (utils/posting/safe-posting.ts), written in
// the posting's own transaction: a replay with the same key returns the
// first result and writes nothing. Swept after POSTING_KEY_TTL.
export const postingKeyTable = pgTable(
  "posting_key",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    key: text("key").notNull(),
    // What was posted, for example "maintenance.order_complete".
    scope: text("scope").notNull(),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    result: jsonb("result"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.key] }),
    index("posting_key_createdAt_idx").on(table.createdAt),
    index("posting_key_userId_idx").on(table.userId),
  ],
);

// Engineering changes (change requests). A change request is a task with a
// side row: only tasks with a `change_request` row get stage
// rules and the engineering freeze. The method lock reads `stage`.
export const CHANGE_REQUEST_STAGES = [
  "draft",
  "in_review",
  "approved",
  "released",
  "cancelled",
] as const;
export type ChangeRequestStage = (typeof CHANGE_REQUEST_STAGES)[number];

export const CHANGE_REQUEST_ITEM_TYPES = [
  "version",
  "revision",
  "new_part",
] as const;
export type ChangeRequestItemType = (typeof CHANGE_REQUEST_ITEM_TYPES)[number];

export const changeRequestCategoryTable = pgTable(
  "change_request_category",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("change_request_category_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
  ],
);

export const changeRequestTable = pgTable(
  "change_request",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The change request IS this task (1:1). Deleting the task deletes it.
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // From the numbering service, sequence key `change_request`, prefix "CR-".
    number: text("number").notNull(),
    stage: text("stage").$type<ChangeRequestStage>().notNull().default("draft"),
    categoryId: text("category_id").references(
      () => changeRequestCategoryTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    reason: text("reason"),
    // The approval request the last submit opened (or reused). Only a
    // decision on this request moves the stage; requests opened elsewhere on
    // the task never do. Null until the first submit.
    approvalRequestId: text("approval_request_id").references(
      () => taskApprovalRequestTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    stageChangedAt: timestamp("stage_changed_at", {
      mode: "date",
      withTimezone: true,
    }),
    releasedAt: timestamp("released_at", { mode: "date", withTimezone: true }),
    releasedBy: text("released_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("change_request_taskId_unique").on(table.taskId),
    uniqueIndex("change_request_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    index("change_request_workspace_stage_idx").on(
      table.workspaceId,
      table.stage,
    ),
    index("change_request_categoryId_idx").on(table.categoryId),
    index("change_request_approvalRequestId_idx").on(table.approvalRequestId),
    index("change_request_releasedBy_idx").on(table.releasedBy),
    index("change_request_createdBy_idx").on(table.createdBy),
    check(
      "change_request_stage_check",
      sql`${table.stage} in ('draft', 'in_review', 'approved', 'released', 'cancelled')`,
    ),
  ],
);
// One affected item of a change request. `version` drafts a new method
// version of `item_id`; `revision` drafts a new revision (a new item row,
// `new_item_id`); `new_part` drafts a new item (`new_item_id`), optionally
// replacing `item_id` (then the old item is superseded on release, with the
// cutover below). `draft_method_id` is the draft method this change owns
// until release. `released_at` marks the item done, so a repeated release
// skips it.
export const changeRequestItemTable = pgTable(
  "change_request_item",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    changeRequestId: text("change_request_id")
      .notNull()
      .references(() => changeRequestTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    changeType: text("change_type").$type<ChangeRequestItemType>().notNull(),
    // The item changed (version, revision), or the one a new part replaces.
    // Restrict: an item named on a change is in use (deleteItem answers 409).
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    // The revision or new part this change created (inactive until release).
    newItemId: text("new_item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    draftMethodId: text("draft_method_id").references(
      () => itemMethodTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The method the draft was copied from (the item's active method then),
    // kept so the diff and the release warnings compare against it.
    baseMethodId: text("base_method_id").references(() => itemMethodTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Cutover for a new part that replaces an item: written as the old
    // item's supersession on release (item_supersession). Null otherwise.
    supersessionMode: text("supersession_mode").$type<ItemSupersessionMode>(),
    discontinuedOn: date("discontinued_on", { mode: "string" }),
    effectiveFrom: date("effective_from", { mode: "string" }),
    note: text("note"),
    position: integer("position").notNull().default(0),
    releasedAt: timestamp("released_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("change_request_item_changeRequestId_position_idx").on(
      table.changeRequestId,
      table.position,
    ),
    // One entry per existing item per change request.
    uniqueIndex("change_request_item_change_item_unique")
      .on(table.changeRequestId, table.itemId)
      .where(sql`${table.itemId} is not null`),
    index("change_request_item_workspace_item_idx").on(
      table.workspaceId,
      table.itemId,
    ),
    index("change_request_item_itemId_idx").on(table.itemId),
    index("change_request_item_newItemId_idx").on(table.newItemId),
    index("change_request_item_draftMethodId_idx").on(table.draftMethodId),
    index("change_request_item_baseMethodId_idx").on(table.baseMethodId),
    index("change_request_item_createdBy_idx").on(table.createdBy),
    check(
      "change_request_item_type_check",
      sql`${table.changeType} in ('version', 'revision', 'new_part')`,
    ),
    check(
      "change_request_item_supersession_check",
      sql`${table.supersessionMode} is null or (${table.changeType} = 'new_part' and ${table.itemId} is not null and ${table.supersessionMode} in ('consume_first', 'prefer_new', 'stock_only', 'no_stock'))`,
    ),
    check(
      "change_request_item_cutover_dates_check",
      sql`${table.discontinuedOn} is null or ${table.effectiveFrom} is null or ${table.effectiveFrom} >= ${table.discontinuedOn}`,
    ),
    // Versions and revisions change an existing item.
    check(
      "change_request_item_source_check",
      sql`${table.changeType} = 'new_part' or ${table.itemId} is not null`,
    ),
  ],
);

// Per workspace: the "Engineering changes" project change requests live in.
// Created from the engineering-change template on first use.
export const changeRequestSettingsTable = pgTable(
  "change_request_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    projectId: text("project_id").references(() => projectTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("change_request_settings_projectId_idx").on(table.projectId),
  ],
);

// The Items app: the item master. One row per item revision; every revision
// of a part shares its number, and `is_current_revision` marks the one lists
// show (moved only when a revision is released). Items are workspace records:
// tasks link to them through `task_item`, never the reverse, so the task and
// board paths gain no column or join. No cost or price lives here.
export const ITEM_KINDS = [
  "part",
  "material",
  "tool",
  "consumable",
  "service",
] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

// How the item is supplied: one field instead of three interlocked ones.
export const ITEM_SUPPLIES = ["make", "buy", "stock"] as const;
export type ItemSupply = (typeof ITEM_SUPPLIES)[number];

// Batch and serial are stored values for later; the API offers only none
// and quantity until the Lots app exists.
export const ITEM_TRACKINGS = ["none", "quantity", "batch", "serial"] as const;
export type ItemTracking = (typeof ITEM_TRACKINGS)[number];

export const ITEM_REVISION_STATUSES = [
  "draft",
  "released",
  "obsolete",
] as const;
export type ItemRevisionStatus = (typeof ITEM_REVISION_STATUSES)[number];

export const itemCategoryTable = pgTable(
  "item_category",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    description: text("description"),
    // Defaults a new item in this category starts with; never a ledger group.
    defaultKind: text("default_kind").$type<ItemKind>(),
    defaultSupply: text("default_supply").$type<ItemSupply>(),
    defaultTracking: text("default_tracking").$type<ItemTracking>(),
    defaultUnitId: text("default_unit_id").references(() => unitTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    archivedAt: timestamp("archived_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("item_category_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("item_category_defaultUnitId_idx").on(table.defaultUnitId),
    index("item_category_createdBy_idx").on(table.createdBy),
    check(
      "item_category_default_kind_check",
      sql`${table.defaultKind} is null or ${table.defaultKind} in ('part', 'material', 'tool', 'consumable', 'service')`,
    ),
    check(
      "item_category_default_supply_check",
      sql`${table.defaultSupply} is null or ${table.defaultSupply} in ('make', 'buy', 'stock')`,
    ),
    check(
      "item_category_default_tracking_check",
      sql`${table.defaultTracking} is null or ${table.defaultTracking} in ('none', 'quantity', 'batch', 'serial')`,
    ),
  ],
);

export const itemTable = pgTable(
  "item",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The part number, shared by every revision (sequence `item`, or typed).
    number: text("number").notNull(),
    // "" is the initial revision.
    revision: text("revision").notNull().default(""),
    isCurrentRevision: boolean("is_current_revision").notNull().default(true),
    kind: text("kind").$type<ItemKind>().notNull(),
    name: text("name").notNull(),
    description: text("description"),
    unitId: text("unit_id")
      .notNull()
      .references(() => unitTable.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    supply: text("supply").$type<ItemSupply>().notNull().default("buy"),
    tracking: text("tracking").$type<ItemTracking>().notNull().default("none"),
    categoryId: text("category_id").references(() => itemCategoryTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Usable on new tasks and BOM lines. Inactive items keep every link.
    active: boolean("active").notNull().default(true),
    revisionStatus: text("revision_status")
      .$type<ItemRevisionStatus>()
      .notNull()
      .default("draft"),
    // The change request that created this item or revision; never cleared,
    // so a new part stays traceable to its change (file 02).
    createdByChangeId: text("created_by_change_id").references(
      () => changeRequestTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The record file (record_attachment, kind thumbnail) shown on lists.
    thumbnailFileId: text("thumbnail_file_id").references(
      () => recordAttachmentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Of one unit of the item, in kilograms.
    weightKg: numeric("weight_kg", { precision: 16, scale: 6 }),
    externalRef: text("external_ref"),
    externalUrl: text("external_url"),
    // Free key/value text properties; never costs.
    properties: jsonb("properties")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    releasedAt: timestamp("released_at", { mode: "date", withTimezone: true }),
    releasedBy: text("released_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    // A part and a consumable may share a number; revisions of one may not.
    uniqueIndex("item_workspace_number_revision_kind_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
      table.revision,
      table.kind,
    ),
    // At most one current revision per number and kind.
    uniqueIndex("item_current_revision_unique")
      .on(table.workspaceId, sql`lower(${table.number})`, table.kind)
      .where(sql`${table.isCurrentRevision}`),
    index("item_workspace_number_idx").on(table.workspaceId, table.number),
    index("item_workspace_current_idx").on(
      table.workspaceId,
      table.isCurrentRevision,
      table.createdAt,
    ),
    index("item_categoryId_idx").on(table.categoryId),
    index("item_unitId_idx").on(table.unitId),
    index("item_createdByChangeId_idx").on(table.createdByChangeId),
    index("item_releasedBy_idx").on(table.releasedBy),
    index("item_createdBy_idx").on(table.createdBy),
    index("item_updatedBy_idx").on(table.updatedBy),
    check(
      "item_kind_check",
      sql`${table.kind} in ('part', 'material', 'tool', 'consumable', 'service')`,
    ),
    check(
      "item_supply_check",
      sql`${table.supply} in ('make', 'buy', 'stock')`,
    ),
    check(
      "item_tracking_check",
      sql`${table.tracking} in ('none', 'quantity', 'batch', 'serial')`,
    ),
    check(
      "item_revision_status_check",
      sql`${table.revisionStatus} in ('draft', 'released', 'obsolete')`,
    ),
  ],
);

// One row per workspace, written the first time settings are saved; no row
// means the defaults (release control warn, numbers from the sequence).
export const itemSettingsTable = pgTable(
  "item_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // What a method write on a released revision does: off allows it, warn
    // asks for an acknowledgement, enforce refuses it.
    releaseControl: text("release_control")
      .$type<"off" | "warn" | "enforce">()
      .notNull()
      .default("warn"),
    // auto: new items take the next number of sequence `item` unless one is
    // typed; manual: a number must be typed.
    numberMode: text("number_mode")
      .$type<"auto" | "manual">()
      .notNull()
      .default("auto"),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("item_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "item_settings_release_control_check",
      sql`${table.releaseControl} in ('off', 'warn', 'enforce')`,
    ),
    check(
      "item_settings_number_mode_check",
      sql`${table.numberMode} in ('auto', 'manual')`,
    ),
  ],
);

export const TASK_ITEM_ROLES = ["output", "material", "reference"] as const;
export type TaskItemRole = (typeof TASK_ITEM_ROLES)[number];

// Items a task produces (output), uses (material) or only mentions
// (reference). Mirrors task_register_item; an item in use refuses delete.
export const taskItemTable = pgTable(
  "task_item",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    quantity: numeric("quantity", { precision: 18, scale: 6 }),
    unitId: text("unit_id").references(() => unitTable.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    role: text("role").$type<TaskItemRole>().notNull().default("material"),
    position: integer("position").notNull().default(0),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.itemId] }),
    index("task_item_itemId_idx").on(table.itemId),
    index("task_item_workspaceId_idx").on(table.workspaceId),
    index("task_item_unitId_idx").on(table.unitId),
    index("task_item_createdBy_idx").on(table.createdBy),
    check(
      "task_item_role_check",
      sql`${table.role} in ('output', 'material', 'reference')`,
    ),
    check(
      "task_item_quantity_check",
      sql`${table.quantity} is null or ${table.quantity} > 0`,
    ),
  ],
);

export const ITEM_SUPERSESSION_MODES = [
  "consume_first",
  "prefer_new",
  "stock_only",
  "no_stock",
] as const;
export type ItemSupersessionMode = (typeof ITEM_SUPERSESSION_MODES)[number];

// One supersession per predecessor: the old item gives way to the successor
// from `effective_from`. Until Inventory and Production exist it only warns
// on new use. Clearing it is an explicit delete, never a save without mode.
export const itemSupersessionTable = pgTable(
  "item_supersession",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    predecessorItemId: text("predecessor_item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Null only in no_stock mode (the item is simply discontinued).
    successorItemId: text("successor_item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    mode: text("mode").$type<ItemSupersessionMode>().notNull(),
    discontinuedOn: date("discontinued_on", { mode: "string" }),
    effectiveFrom: date("effective_from", { mode: "string" }),
    // Successor units per predecessor unit.
    factor: numeric("factor", { precision: 24, scale: 12 })
      .notNull()
      .default("1"),
    note: text("note"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("item_supersession_predecessor_unique").on(
      table.predecessorItemId,
    ),
    index("item_supersession_workspaceId_idx").on(table.workspaceId),
    index("item_supersession_successorItemId_idx").on(table.successorItemId),
    index("item_supersession_createdBy_idx").on(table.createdBy),
    check(
      "item_supersession_mode_check",
      sql`${table.mode} in ('consume_first', 'prefer_new', 'stock_only', 'no_stock')`,
    ),
    check(
      "item_supersession_not_self_check",
      sql`${table.successorItemId} is null or ${table.successorItemId} <> ${table.predecessorItemId}`,
    ),
    check("item_supersession_factor_check", sql`${table.factor} > 0`),
    check(
      "item_supersession_successor_check",
      sql`${table.mode} = 'no_stock' or ${table.successorItemId} is not null`,
    ),
  ],
);

// The Items app's make methods (item-method/): how an item is made, as
// numbered versions holding its BOM lines and its routing operations. Only a
// draft is edited; activating one archives the active version and repoints
// parent BOM lines (item-method/activate.ts). Every write goes through the
// one lock (item-method/lock.ts). No cost or price lives on these rows; the
// report-only roll-up snapshot (`item_cost_rollup`) is read behind cost:read.
export const ITEM_METHOD_STATUSES = ["draft", "active", "archived"] as const;
export type ItemMethodStatus = (typeof ITEM_METHOD_STATUSES)[number];

// sub_assembly: made, with its own method (exploded); kit: made, its parts
// issued straight into the parent; bought and stock follow the component.
export const ITEM_METHOD_LINE_TYPES = [
  "sub_assembly",
  "kit",
  "bought",
  "stock",
] as const;
export type ItemMethodLineType = (typeof ITEM_METHOD_LINE_TYPES)[number];

export const ITEM_OPERATION_TYPES = [
  "process",
  "assembly",
  "inspection",
] as const;
export type ItemOperationType = (typeof ITEM_OPERATION_TYPES)[number];

// The inspection answer types, plus a pick from a list.
export const ITEM_OPERATION_STEP_KINDS = [
  "pass_fail",
  "number",
  "text",
  "photo",
  "list",
] as const;
export type ItemOperationStepKind = (typeof ITEM_OPERATION_STEP_KINDS)[number];

export const itemMethodTable = pgTable(
  "item_method",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // 1, 2, 3 ... per item; never reused.
    version: integer("version").notNull(),
    status: text("status").$type<ItemMethodStatus>().notNull().default("draft"),
    // Set while a change request owns this draft; frozen in its review.
    changeId: text("change_id").references(() => changeRequestTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    note: text("note"),
    activatedAt: timestamp("activated_at", {
      mode: "date",
      withTimezone: true,
    }),
    activatedBy: text("activated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    archivedAt: timestamp("archived_at", { mode: "date", withTimezone: true }),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("item_method_item_version_unique").on(
      table.itemId,
      table.version,
    ),
    // One active version per item; the activation lock keeps it so.
    uniqueIndex("item_method_one_active_unique")
      .on(table.itemId)
      .where(sql`${table.status} = 'active'`),
    index("item_method_workspaceId_idx").on(table.workspaceId),
    index("item_method_changeId_idx").on(table.changeId),
    index("item_method_activatedBy_idx").on(table.activatedBy),
    index("item_method_createdBy_idx").on(table.createdBy),
    check(
      "item_method_status_check",
      sql`${table.status} in ('draft', 'active', 'archived')`,
    ),
    check("item_method_version_check", sql`${table.version} >= 1`),
  ],
);

// The routing: ordered operations. Times are minutes: setup once per lot,
// run per unit. A work center is a Maintenance work center or plain text.
export const itemMethodOperationTable = pgTable(
  "item_method_operation",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    methodId: text("method_id")
      .notNull()
      .references(() => itemMethodTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    name: text("name").notNull(),
    type: text("type").$type<ItemOperationType>().notNull().default("process"),
    // The same in every copy of the operation, so what names it (inspection
    // plans, document links) can follow a new version of the method.
    lineageId: text("lineage_id")
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    // Restrict: a process or work center a routing uses is deactivated, not
    // deleted (the delete paths answer 409). The checklist stays set null:
    // it belongs to a project, and purging the project must not be blocked;
    // deleteChecklist refuses one a routing uses.
    processId: text("process_id").references(() => processTable.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "restrict",
      onUpdate: "cascade",
    }),
    workCenterText: text("work_center_text"),
    setupMinutes: numeric("setup_minutes", { precision: 12, scale: 3 })
      .notNull()
      .default("0"),
    runMinutes: numeric("run_minutes", { precision: 12, scale: 4 })
      .notNull()
      .default("0"),
    // Runs alongside the previous operation instead of after it.
    parallel: boolean("parallel").notNull().default(false),
    instruction: text("instruction"),
    inspectionChecklistId: text("inspection_checklist_id").references(
      () => inspectionChecklistTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The work instruction shown at this operation; work orders take its
    // published version.
    workInstructionId: text("work_instruction_id").references(
      (): AnyPgColumn => workInstructionTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    workInstructionRequired: boolean("work_instruction_required")
      .notNull()
      .default(false),
    // Who works here needs this skill (People app), besides what the process
    // and the work center ask for.
    skillId: text("skill_id").references((): AnyPgColumn => skillTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("item_method_operation_method_position_idx").on(
      table.methodId,
      table.position,
    ),
    index("item_method_operation_workspaceId_idx").on(table.workspaceId),
    index("item_method_operation_processId_idx").on(table.processId),
    index("item_method_operation_workCenterId_idx").on(table.workCenterId),
    index("item_method_operation_workInstructionId_idx").on(
      table.workInstructionId,
    ),
    index("item_method_operation_skillId_idx").on(table.skillId),
    index("item_method_operation_inspectionChecklistId_idx").on(
      table.inspectionChecklistId,
    ),
    check(
      "item_method_operation_type_check",
      sql`${table.type} in ('process', 'assembly', 'inspection')`,
    ),
    check(
      "item_method_operation_minutes_check",
      sql`${table.setupMinutes} >= 0 and ${table.runMinutes} >= 0`,
    ),
  ],
);

// A BOM line. `parent_item_id` repeats the method's item so the database can
// refuse a line that uses its own parent, and the loop walk can follow
// parent -> component edges without a join.
export const itemMethodLineTable = pgTable(
  "item_method_line",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    methodId: text("method_id")
      .notNull()
      .references(() => itemMethodTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    parentItemId: text("parent_item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // An item used in a BOM can't be deleted.
    componentItemId: text("component_item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    // The component's method version a made line explodes through; kept on
    // its active version by every activation.
    componentMethodId: text("component_method_id").references(
      () => itemMethodTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    quantity: numeric("quantity", { precision: 18, scale: 6 }).notNull(),
    unitId: text("unit_id")
      .notNull()
      .references(() => unitTable.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    // Component units per line unit; required when the line's unit is not
    // the component's own unit (never converted silently).
    conversionFactor: numeric("conversion_factor", {
      precision: 24,
      scale: 12,
    }),
    // Expected loss, added on top of the quantity in roll-ups and explodes.
    scrapPercent: numeric("scrap_percent", { precision: 7, scale: 3 })
      .notNull()
      .default("0"),
    position: integer("position").notNull().default(0),
    lineType: text("line_type").$type<ItemMethodLineType>().notNull(),
    // The operation it is consumed at (same method).
    operationId: text("operation_id").references(
      () => itemMethodOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    note: text("note"),
    // How a work order takes it: by hand, or by itself as pieces are
    // completed.
    consume: text("consume")
      .$type<"manual" | "backflush">()
      .notNull()
      .default("manual"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("item_method_line_method_position_idx").on(
      table.methodId,
      table.position,
    ),
    // Where-used and the activation repoint.
    index("item_method_line_componentItemId_idx").on(table.componentItemId),
    index("item_method_line_parentItemId_idx").on(table.parentItemId),
    index("item_method_line_componentMethodId_idx").on(table.componentMethodId),
    index("item_method_line_operationId_idx").on(table.operationId),
    index("item_method_line_unitId_idx").on(table.unitId),
    index("item_method_line_workspaceId_idx").on(table.workspaceId),
    check(
      "item_method_line_not_parent_check",
      sql`${table.componentItemId} <> ${table.parentItemId}`,
    ),
    check("item_method_line_quantity_check", sql`${table.quantity} > 0`),
    check(
      "item_method_line_factor_check",
      sql`${table.conversionFactor} is null or ${table.conversionFactor} > 0`,
    ),
    check(
      "item_method_line_scrap_check",
      sql`${table.scrapPercent} >= 0 and ${table.scrapPercent} < 100`,
    ),
    check(
      "item_method_line_consume_check",
      sql`${table.consume} in ('manual', 'backflush')`,
    ),
    check(
      "item_method_line_type_check",
      sql`${table.lineType} in ('sub_assembly', 'kit', 'bought', 'stock')`,
    ),
  ],
);

// Typed steps of an operation (2+): what the operator records.
export const itemOperationStepTable = pgTable(
  "item_operation_step",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    operationId: text("operation_id")
      .notNull()
      .references(() => itemMethodOperationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    kind: text("kind").$type<ItemOperationStepKind>().notNull(),
    label: text("label").notNull(),
    help: text("help"),
    required: boolean("required").notNull().default(false),
    // number: the accepted range (inclusive) and its unit.
    min: numeric("min", { precision: 18, scale: 6 }),
    max: numeric("max", { precision: 18, scale: 6 }),
    unit: text("unit"),
    // list: the choices.
    options: jsonb("options").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("item_operation_step_operation_position_idx").on(
      table.operationId,
      table.position,
    ),
    index("item_operation_step_workspaceId_idx").on(table.workspaceId),
    check(
      "item_operation_step_kind_check",
      sql`${table.kind} in ('pass_fail', 'number', 'text', 'photo', 'list')`,
    ),
    check(
      "item_operation_step_range_check",
      sql`${table.min} is null or ${table.max} is null or ${table.min} <= ${table.max}`,
    ),
  ],
);

// Tools an operation needs (2+): a tool item and how many.
export const itemOperationToolTable = pgTable(
  "item_operation_tool",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    operationId: text("operation_id")
      .notNull()
      .references(() => itemMethodOperationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    toolItemId: text("tool_item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    quantity: numeric("quantity", { precision: 18, scale: 6 })
      .notNull()
      .default("1"),
    note: text("note"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("item_operation_tool_operation_tool_unique").on(
      table.operationId,
      table.toolItemId,
    ),
    index("item_operation_tool_toolItemId_idx").on(table.toolItemId),
    index("item_operation_tool_workspaceId_idx").on(table.workspaceId),
    check("item_operation_tool_quantity_check", sql`${table.quantity} > 0`),
  ],
);

// Process parameters of an operation (2+): speeds, feeds, temperatures.
export const itemOperationParameterTable = pgTable(
  "item_operation_parameter",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    operationId: text("operation_id")
      .notNull()
      .references(() => itemMethodOperationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    key: text("key").notNull(),
    value: text("value").notNull(),
    unit: text("unit"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("item_operation_parameter_operation_key_unique").on(
      table.operationId,
      sql`lower(${table.key})`,
    ),
    index("item_operation_parameter_workspaceId_idx").on(table.workspaceId),
  ],
);

// One BOM cost roll-up run (2+): a report-only snapshot per unit, in minor
// units of the costing currency. Nothing writes an item cost from it. Read
// only with cost:read; never in events, sockets, webhooks or MCP.
export const itemCostRollupTable = pgTable(
  "item_cost_rollup",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    methodId: text("method_id").references(() => itemMethodTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    methodVersion: integer("method_version").notNull(),
    // The lot the setup time is spread over.
    lotSize: numeric("lot_size", { precision: 18, scale: 6 }).notNull(),
    currency: text("currency").notNull(),
    // The day whose rates were used (YYYY-MM-DD).
    rateDate: date("rate_date", { mode: "string" }).notNull(),
    materialMinor: numeric("material_minor", {
      precision: 20,
      scale: 4,
    }).notNull(),
    labourMinor: numeric("labour_minor", { precision: 20, scale: 4 }).notNull(),
    machineMinor: numeric("machine_minor", {
      precision: 20,
      scale: 4,
    }).notNull(),
    overheadMinor: numeric("overhead_minor", {
      precision: 20,
      scale: 4,
    }).notNull(),
    totalMinor: numeric("total_minor", { precision: 20, scale: 4 }).notNull(),
    // Per-node breakdown, the rates used, assumed component costs and what
    // was missing. Shape: item-method/rollup.ts (RollupDetail).
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
    ranBy: text("ran_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    ranAt: timestamp("ran_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("item_cost_rollup_item_ranAt_idx").on(table.itemId, table.ranAt),
    index("item_cost_rollup_workspaceId_idx").on(table.workspaceId),
    index("item_cost_rollup_methodId_idx").on(table.methodId),
    index("item_cost_rollup_ranBy_idx").on(table.ranBy),
    check("item_cost_rollup_lot_check", sql`${table.lotSize} > 0`),
  ],
);

// Sample data a module loaded on request ("Load sample data" on the
// module's intro card), one row per record it created, so "Remove sample
// data" deletes exactly those and nothing a person made. A row with
// record_type "load" (record_id = the app key) marks a load in progress or
// done; the unique index makes a second, concurrent load fail fast.
export const moduleSampleRecordTable = pgTable(
  "module_sample_record",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    appKey: text("app_key").notNull(),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("module_sample_record_unique_idx").on(
      table.workspaceId,
      table.appKey,
      table.recordType,
      table.recordId,
    ),
    index("module_sample_record_createdBy_idx").on(table.createdBy),
  ],
);

// Workspace restores (workspace-backup/restore/): one row per upload of a
// backup archive, a dry run (reads and reports, writes nothing) or a restore
// into a NEW workspace. The run goes on in the process that received the
// upload; the row carries its progress and report, and the sweep fails a run
// whose heartbeat stopped. Never holds the archive or any of its content.
export const workspaceRestoreTable = pgTable(
  "workspace_restore",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    dryRun: boolean("dry_run").notNull().default(true),
    status: text("status")
      .$type<"running" | "completed" | "failed">()
      .notNull()
      .default("running"),
    // The uploaded file's name, as the browser sent it.
    source: text("source").notNull().default(""),
    // The new workspace's name (restores only).
    workspaceName: text("workspace_name"),
    // reading | checking | restoring | files | finishing
    phase: text("phase").notNull().default("reading"),
    done: integer("done").notNull().default(0),
    total: integer("total"),
    report: jsonb("report").$type<Record<string, unknown>>(),
    // A safe, user-facing reason; never raw exception text.
    error: text("error"),
    // The workspace a completed restore created. Null for dry runs, failed
    // runs, and once that workspace is deleted.
    workspaceId: text("workspace_id").references(() => workspaceTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    heartbeatAt: timestamp("heartbeat_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", {
      mode: "date",
      withTimezone: true,
    }),
  },
  (table) => [
    index("workspace_restore_requester_idx").on(
      table.requestedBy,
      table.createdAt.desc(),
    ),
    index("workspace_restore_running_idx")
      .on(table.heartbeatAt)
      .where(sql`${table.status} = 'running'`),
    index("workspace_restore_workspaceId_idx").on(table.workspaceId),
  ],
);

// Workspace automation rules (workspace-rule/): rules of
// the whole workspace that react to module records (an NCR raised or closed,
// an inspection failed, a maintenance order down or completed, an item
// method activated, a change request released). Project rules
// (automation_rule) are separate and unchanged. trigger and actions are
// validated JSON (workspace-rule/vocabulary.ts); trigger_type mirrors
// trigger.type so the engine finds a workspace's rules with one indexed read.
export const workspaceAutomationRuleTable = pgTable(
  "workspace_automation_rule",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    triggerType: text("trigger_type").notNull(),
    trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
    actions: jsonb("actions").$type<Record<string, unknown>[]>().notNull(),
    // Who last saved the rule: the person every run's rights are checked for.
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    runCount: integer("run_count").notNull().default(0),
    failureCount: integer("failure_count").notNull().default(0),
    lastRunAt: timestamp("last_run_at", { mode: "date", withTimezone: true }),
    lastOutcome: text("last_outcome"),
    // The canvas (conditions, branches, waits; workspace-rule/flow.ts).
    // Null: the actions run in order. With a flow, actions holds the flow's
    // action steps too, so every reference check reads one list.
    flow: jsonb("flow").$type<Record<string, unknown>>(),
    // The ready-made automation the rule was switched on from.
    templateKey: text("template_key"),
    // Failed runs in a row; at RULE_FAILURE_LIMIT the rule turns off.
    failureStreak: integer("failure_streak").notNull().default(0),
    // Why the rule turned itself off ("failing"); cleared on save.
    turnedOffReason: text("turned_off_reason"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("workspace_automation_rule_trigger_idx").on(
      table.workspaceId,
      table.enabled,
      table.triggerType,
    ),
    index("workspace_automation_rule_createdBy_idx").on(table.createdBy),
    index("workspace_automation_rule_updatedBy_idx").on(table.updatedBy),
  ],
);

// Earlier saves of a workspace rule: its name, trigger, actions and canvas
// as they were, newest kept (workspace-rule/versions.ts). Turning a rule on
// or off is not a version. Rows go with their rule.
export const workspaceAutomationRuleVersionTable = pgTable(
  "workspace_automation_rule_version",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    ruleId: text("rule_id").notNull(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    version: integer("version").notNull(),
    name: text("name").notNull(),
    trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
    actions: jsonb("actions").$type<Record<string, unknown>[]>().notNull(),
    flow: jsonb("flow").$type<Record<string, unknown>>(),
    savedBy: text("saved_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Named by hand: the generated name is longer than PostgreSQL keeps.
    foreignKey({
      name: "workspace_automation_rule_version_rule_fk",
      columns: [table.ruleId],
      foreignColumns: [workspaceAutomationRuleTable.id],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    uniqueIndex("workspace_automation_rule_version_rule_idx").on(
      table.ruleId,
      table.version,
    ),
    index("workspace_automation_rule_version_workspaceId_idx").on(
      table.workspaceId,
    ),
    index("workspace_automation_rule_version_savedBy_idx").on(table.savedBy),
  ],
);

// One workspace rule run: a rule whose trigger matched a record, or a run
// the guards skipped. Kept for WORKSPACE_RULE_RUN_RETENTION_DAYS. Holds the
// record's type and id only, never its fields.
export const workspaceAutomationRunTable = pgTable(
  "workspace_automation_run",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    ruleId: text("rule_id")
      .notNull()
      .references(() => workspaceAutomationRuleTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    triggerType: text("trigger_type").notNull(),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    // "waiting" while a canvas rule's run is paused on a wait step.
    outcome: text("outcome")
      .$type<"success" | "partial" | "failed" | "skipped" | "waiting">()
      .notNull(),
    // A stable code (RECORD_HIDDEN, NO_RULE_OWNER, LOOP_DEPTH, ...).
    error: text("error"),
    actions: jsonb("actions").$type<Record<string, unknown>[]>(),
    // Every step's result in order (conditions, waits, actions).
    steps: jsonb("steps").$type<Record<string, unknown>[]>(),
    // The trigger's ids and flags (project, task), for a retry.
    context: jsonb("context").$type<Record<string, unknown>>(),
    // The run this one retried. No foreign key: old runs are swept, and
    // a retry stands on its own (it keeps its record, steps and context).
    retryOf: text("retry_of"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("workspace_automation_run_rule_idx").on(
      table.ruleId,
      table.createdAt.desc(),
    ),
    index("workspace_automation_run_workspace_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index("workspace_automation_run_created_idx").on(table.createdAt),
  ],
);

// Approval policies: "records of type X (at or above amount Y) need approval
// by these people or roles". A policy only picks approvers; the approval
// itself is the record task's ordinary approval request (task-approval), so
// tasks and app records share one engine. No row means no approval needed.
export const approvalPolicyTable = pgTable(
  "approval_policy",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // An app record type with approvals, for example change_request.
    recordType: text("record_type").notNull(),
    name: text("name").notNull(),
    // The lowest record total the policy covers, in `currency`; null covers
    // every record of the type (and records without a total).
    minAmount: numeric("min_amount", { precision: 18, scale: 4 }),
    currency: text("currency"),
    approverUserIds: jsonb("approver_user_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    // Role names (built-in or custom): every member holding one is asked.
    approverRoles: jsonb("approver_roles")
      .$type<string[]>()
      .notNull()
      .default([]),
    // Departments of the People app: everyone in them is asked.
    approverDepartmentIds: jsonb("approver_department_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    // Workspace groups: every person in them is asked.
    approverGroupIds: jsonb("approver_group_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    // Approvals needed; null means every approver.
    requiredCount: integer("required_count"),
    ordered: boolean("ordered").notNull().default(false),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("approval_policy_workspace_type_idx").on(
      table.workspaceId,
      table.recordType,
    ),
    index("approval_policy_createdBy_idx").on(table.createdBy),
    index("approval_policy_updatedBy_idx").on(table.updatedBy),
    check(
      "approval_policy_required_count_check",
      sql`${table.requiredCount} is null or ${table.requiredCount} >= 1`,
    ),
    check(
      "approval_policy_min_amount_check",
      sql`${table.minAmount} is null or ${table.minAmount} >= 0`,
    ),
  ],
);

// Files on app records (items first): a workspace-level link table, because
// `asset.project_id` is NOT NULL and records belong to no project. Bytes go
// through the storage service like task attachments (presign, finalize,
// sweep). `kind` is file | thumbnail | pdf. Rows go with their record
// (removeRecordData queues the objects for the upload sweep) or workspace.
export const recordAttachmentTable = pgTable(
  "record_attachment",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    objectKey: text("object_key").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    kind: text("kind").notNull().default("file"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // Not unique: a new item revision shares the objects of the 3D models it
    // starts with. Bytes go when the last row naming them does.
    index("record_attachment_object_key_idx").on(table.objectKey),
    index("record_attachment_record_idx").on(
      table.workspaceId,
      table.recordType,
      table.recordId,
      table.createdAt,
    ),
    index("record_attachment_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("record_attachment_created_by_idx").on(table.createdBy),
    check("record_attachment_size_positive", sql`${table.size} > 0`),
    check(
      "record_attachment_kind",
      sql`${table.kind} in ('file', 'thumbnail', 'pdf')`,
    ),
  ],
);

// Engineering metadata of a record file (2+): its role, the revision label
// printed on it, the released flag (a released file can't be deleted until
// it is unreleased) and restriction groups. The groups are workspace role
// names; empty means everyone with the record's permission. Owners always
// pass, so nobody locks a workspace out of its own files.
export const itemFileMetaTable = pgTable(
  "item_file_meta",
  {
    fileId: text("file_id")
      .primaryKey()
      .references(() => recordAttachmentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // drawing | model | spec | certificate | other
    role: text("role").notNull().default("other"),
    revisionLabel: text("revision_label"),
    released: boolean("released").notNull().default(false),
    releasedAt: timestamp("released_at", { mode: "date", withTimezone: true }),
    releasedBy: text("released_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    readRoles: text("read_roles").array().notNull().default(sql`'{}'::text[]`),
    writeRoles: text("write_roles")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("item_file_meta_workspace_idx").on(table.workspaceId),
    index("item_file_meta_released_by_idx").on(table.releasedBy),
    index("item_file_meta_updated_by_idx").on(table.updatedBy),
    check(
      "item_file_meta_role",
      sql`${table.role} in ('drawing', 'model', 'spec', 'certificate', 'other')`,
    ),
  ],
);

// The web model of a 3D or CAD record file: what the server made of it (a
// compact GLB, a picture, its size) and how far that got. Rebuildable from
// the file, so backups leave it out. One row per file, gone with the file;
// `facts` is RecordModelFacts (model-conversion/types.ts).
export const recordFileModelTable = pgTable(
  "record_file_model",
  {
    fileId: text("file_id")
      .primaryKey()
      .references(() => recordAttachmentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // queued | running | ready | failed
    status: text("status").notNull().default("queued"),
    // Why it failed: a ModelFailure code, never server detail.
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    // The claim of the instance running it, held until `lockedUntil`.
    runId: text("run_id"),
    lockedUntil: timestamp("locked_until", {
      mode: "date",
      withTimezone: true,
    }),
    requestedAt: timestamp("requested_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    finishedAt: timestamp("finished_at", { mode: "date", withTimezone: true }),
    // Null on a ready file that is a web model already (glTF).
    webKey: text("web_key"),
    webSize: bigint("web_size", { mode: "number" }),
    posterKey: text("poster_key"),
    facts: jsonb("facts").$type<RecordModelFacts>(),
  },
  (table) => [
    index("record_file_model_queue_idx")
      .on(table.requestedAt)
      .where(sql`${table.status} in ('queued', 'running')`),
    index("record_file_model_workspace_idx").on(table.workspaceId),
    // The upload sweep looks stored files up by key.
    index("record_file_model_web_key_idx")
      .on(table.webKey)
      .where(sql`${table.webKey} is not null`),
    index("record_file_model_poster_key_idx")
      .on(table.posterKey)
      .where(sql`${table.posterKey} is not null`),
    check(
      "record_file_model_status",
      sql`${table.status} in ('queued', 'running', 'ready', 'failed')`,
    ),
  ],
);

// Custom fields on app records (2+), per workspace and record type. The type
// is fixed once created; `options` holds the choices of list types.
export const recordFieldDefinitionTable = pgTable(
  "record_field_definition",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    // text | number | date | dropdown | boolean | multi_select | url
    type: text("type").notNull(),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    uniqueIndex("record_field_definition_key_idx").on(
      table.workspaceId,
      table.recordType,
      table.key,
    ),
    index("record_field_definition_created_by_idx").on(table.createdBy),
    check(
      "record_field_definition_type",
      sql`${table.type} in ('text', 'number', 'date', 'dropdown', 'boolean', 'multi_select', 'url')`,
    ),
  ],
);

// One value per record and field, stored as text like task custom fields
// (list types as a JSON array). No row means no value.
export const recordFieldValueTable = pgTable(
  "record_field_value",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    definitionId: text("definition_id")
      .notNull()
      .references(() => recordFieldDefinitionTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    value: text("value").notNull(),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.recordType, table.recordId, table.definitionId],
    }),
    index("record_field_value_definition_idx").on(table.definitionId),
    index("record_field_value_workspace_idx").on(table.workspaceId),
    index("record_field_value_updated_by_idx").on(table.updatedBy),
  ],
);

// Free tags on app records (2+); the workspace's tags of a type are the
// suggestions. Case-insensitively unique per record.
export const recordTagTable = pgTable(
  "record_tag",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    name: text("name").notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("record_tag_record_name_idx").on(
      table.recordType,
      table.recordId,
      sql`lower(${table.name})`,
    ),
    index("record_tag_workspace_type_idx").on(
      table.workspaceId,
      table.recordType,
    ),
    index("record_tag_created_by_idx").on(table.createdBy),
  ],
);

// Comments on app records (2+), oldest first. Its own small table: the
// comment-thread tables are anchored to pages and whiteboards by foreign
// keys and a one-target check, which a record (no foreign key) can't join.
export const recordCommentTable = pgTable(
  "record_comment",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    editedAt: timestamp("edited_at", { mode: "date", withTimezone: true }),
  },
  (table) => [
    index("record_comment_record_idx").on(
      table.workspaceId,
      table.recordType,
      table.recordId,
      table.createdAt,
    ),
    index("record_comment_user_idx").on(table.userId),
  ],
);

// The Inventory and Purchasing apps, the guard rules both read, and the
// platform share links. Quantities are numeric(18, 6) in the item's own unit
// and handled as decimal strings (@margaya/apps precision). Prices are
// numeric(18, 6) and totals numeric(18, 4) in major units of one currency per
// document. References that must not vanish under history use "no action":
// deleting the target alone is refused (23503), while purging a workspace,
// which removes both sides in one statement, still works.
const p3Id = () =>
  text("id")
    .$defaultFn(() => createId())
    .primaryKey();
const p3Workspace = () =>
  text("workspace_id")
    .notNull()
    .references(() => workspaceTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    });
const p3User = (name: string) =>
  text(name).references(() => userTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });
const p3Task = (name: string) =>
  text(name).references(() => taskTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });
const p3Project = (name: string) =>
  text(name).references(() => projectTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });
/** A stored bin: history keeps it, so its register item can't be deleted. */
const p3Bin = (name: string) =>
  text(name).references(() => registerItemTable.id, { onUpdate: "cascade" });
/** A bin named by a setting: cleared when the bin is deleted. */
const p3OptionalBin = (name: string) =>
  text(name).references(() => registerItemTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });
const p3Item = (name = "item_id") =>
  text(name).references(() => itemTable.id, { onUpdate: "cascade" });
const p3Unit = (name: string) =>
  text(name).references(() => unitTable.id, { onUpdate: "cascade" });
const p3Site = (name = "site_id") =>
  text(name).references(() => siteTable.id, { onUpdate: "cascade" });
const p3Time = (name: string) =>
  timestamp(name, { mode: "date", withTimezone: true });
const p3CreatedAt = () => p3Time("created_at").defaultNow().notNull();
const p3UpdatedAt = () =>
  p3Time("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull();
const p3Quantity = (name: string) => numeric(name, { precision: 18, scale: 6 });
const p3Price = (name: string) => numeric(name, { precision: 18, scale: 6 });
const p3Amount = (name: string) => numeric(name, { precision: 18, scale: 4 });
const p3Factor = (name: string) => numeric(name, { precision: 24, scale: 12 });
const p3Percent = (name: string) => numeric(name, { precision: 7, scale: 3 });

export const NEGATIVE_STOCK_MODES = ["allow", "warn", "block"] as const;
export type NegativeStockMode = (typeof NEGATIVE_STOCK_MODES)[number];
export const WITHIN_TOLERANCE_MODES = ["warn", "silent"] as const;
export type WithinToleranceMode = (typeof WITHIN_TOLERANCE_MODES)[number];

export const inventorySettingsTable = pgTable(
  "inventory_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    defaultNegativeStock: text("default_negative_stock")
      .$type<NegativeStockMode>()
      .notNull()
      .default("block"),
    // Shipping more than the source line asks for: 0 blocks any; above the
    // tolerance is always blocked.
    overShipmentTolerancePct: p3Percent("over_shipment_tolerance_pct")
      .notNull()
      .default("0"),
    overShipmentWithinTolerance: text("over_shipment_within_tolerance")
      .$type<WithinToleranceMode>()
      .notNull()
      .default("warn"),
    // Where the task an approval policy needs is created (adjustments and
    // count posts); asked for only once such a policy exists.
    approvalProjectId: p3Project("approval_project_id"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("inventory_settings_approvalProjectId_idx").on(
      table.approvalProjectId,
    ),
    index("inventory_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "inventory_settings_negative_check",
      sql`${table.defaultNegativeStock} in ('allow', 'warn', 'block')`,
    ),
    check(
      "inventory_settings_tolerance_check",
      sql`${table.overShipmentTolerancePct} >= 0 and ${table.overShipmentTolerancePct} <= 100 and ${table.overShipmentWithinTolerance} in ('warn', 'silent')`,
    ),
  ],
);

// What a site adds for stock. A site is the platform `site` row.
export const inventorySiteSettingsTable = pgTable(
  "inventory_site_settings",
  {
    siteId: text("site_id")
      .primaryKey()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    // Null: the workspace default. Read for every bin of the site.
    negativeStock: text("negative_stock").$type<NegativeStockMode>(),
    defaultReceivingBinId: p3OptionalBin("default_receiving_bin_id"),
    // Receipt lines waiting for inspection go here (a non-nettable bin).
    inspectionBinId: p3OptionalBin("inspection_bin_id"),
    // Goods an inspection lot rejects are moved here (a non-nettable bin).
    rejectBinId: p3OptionalBin("reject_bin_id"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("inventory_site_settings_workspace_idx").on(table.workspaceId),
    index("inventory_site_settings_receiving_idx").on(
      table.defaultReceivingBinId,
    ),
    index("inventory_site_settings_inspection_idx").on(table.inspectionBinId),
    index("inventory_site_settings_reject_idx").on(table.rejectBinId),
    index("inventory_site_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "inventory_site_settings_negative_check",
      sql`${table.negativeStock} is null or ${table.negativeStock} in ('allow', 'warn', 'block')`,
    ),
  ],
);

// A bin is a register item of kind location with a row here. The register
// keeps the tree, codes and labels; this keeps what stock needs.
export const inventoryLocationTable = pgTable(
  "inventory_location",
  {
    registerItemId: text("register_item_id")
      .primaryKey()
      .references(() => registerItemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    siteId: p3Site().notNull(),
    // False: stock here is on hand but not available (quarantine,
    // inspection, scrap cages).
    nettable: boolean("nettable").notNull().default(true),
    // Free tags a storage rule can ask for: "cold", "hazmat", "rack".
    storageTypes: text("storage_types").array().notNull().default([]),
    // Stock staged at a work center.
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    active: boolean("active").notNull().default(true),
    lastCountedAt: p3Time("last_counted_at"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("inventory_location_workspace_site_idx").on(
      table.workspaceId,
      table.siteId,
    ),
    index("inventory_location_siteId_idx").on(table.siteId),
    index("inventory_location_workCenterId_idx").on(table.workCenterId),
  ],
);

// Planning per item and site: minimum, maximum and where to ask for more.
export const inventoryItemSettingsTable = pgTable(
  "inventory_item_settings",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    siteId: text("site_id")
      .notNull()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    defaultBinId: p3OptionalBin("default_bin_id"),
    minQuantity: p3Quantity("min_quantity"),
    maxQuantity: p3Quantity("max_quantity"),
    reorderQuantity: p3Quantity("reorder_quantity"),
    leadTimeDays: integer("lead_time_days"),
    // Where a "below minimum" task goes; null creates none.
    reorderProjectId: p3Project("reorder_project_id"),
    // The open reorder task, so one shortage never opens two.
    reorderTaskId: p3Task("reorder_task_id"),
    belowMinimumSince: p3Time("below_minimum_since"),
    inspectOnReceipt: boolean("inspect_on_receipt").notNull().default(false),
    inspectionChecklistId: text("inspection_checklist_id").references(
      () => inspectionChecklistTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    primaryKey({
      name: "inventory_item_settings_pk",
      columns: [table.itemId, table.siteId],
    }),
    index("inventory_item_settings_workspace_site_idx").on(
      table.workspaceId,
      table.siteId,
    ),
    index("inventory_item_settings_siteId_idx").on(table.siteId),
    // The "Below minimum" view of the stock list.
    index("inventory_item_settings_below_idx")
      .on(table.workspaceId, table.itemId)
      .where(sql`${table.belowMinimumSince} is not null`),
    index("inventory_item_settings_defaultBinId_idx").on(table.defaultBinId),
    index("inventory_item_settings_reorderProjectId_idx").on(
      table.reorderProjectId,
    ),
    index("inventory_item_settings_reorderTaskId_idx").on(table.reorderTaskId),
    index("inventory_item_settings_checklist_idx").on(
      table.inspectionChecklistId,
    ),
    index("inventory_item_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "inventory_item_settings_quantities_check",
      sql`(${table.minQuantity} is null or ${table.minQuantity} >= 0) and (${table.maxQuantity} is null or ${table.maxQuantity} >= 0) and (${table.reorderQuantity} is null or ${table.reorderQuantity} > 0) and (${table.minQuantity} is null or ${table.maxQuantity} is null or ${table.maxQuantity} >= ${table.minQuantity})`,
    ),
  ],
);

export const INVENTORY_REASON_KINDS = ["adjust", "scrap"] as const;
export type InventoryReasonKind = (typeof INVENTORY_REASON_KINDS)[number];

export const inventoryReasonTable = pgTable(
  "inventory_reason",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    kind: text("kind").$type<InventoryReasonKind>().notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_reason_workspace_name_unique").on(
      table.workspaceId,
      table.kind,
      sql`lower(${table.name})`,
    ),
    check(
      "inventory_reason_kind_check",
      sql`${table.kind} in ('adjust', 'scrap')`,
    ),
  ],
);

// The kinds of place a location can be (cold, hazmat, bulk...). Locations
// and storage rules pick from this list; names are kept in lower case, as
// the rules compare them by text.
export const inventoryStorageTypeTable = pgTable(
  "inventory_storage_type",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_storage_type_workspace_name_unique").on(
      table.workspaceId,
      table.name,
    ),
  ],
);

export const INVENTORY_DOCUMENT_KINDS = [
  "receipt",
  "shipment",
  "transfer",
  "adjustment",
  // Material a work order takes; a line with direction "in" is a return.
  "issue",
] as const;
export type InventoryDocumentKind = (typeof INVENTORY_DOCUMENT_KINDS)[number];
export const INVENTORY_DOCUMENT_STATUSES = [
  "draft",
  // Waiting for an approval policy (adjustments only).
  "in_approval",
  // A transfer that left its first site, or a move inside one site that is
  // part done.
  "in_transit",
  "posted",
  "voided",
] as const;
export type InventoryDocumentStatus =
  (typeof INVENTORY_DOCUMENT_STATUSES)[number];
export const INVENTORY_SOURCE_TYPES = [
  "purchase_order",
  "work_order",
  // Shipments to a customer, and goods a customer sends back.
  "sales_order",
  "service_return",
  // Parts a service job uses.
  "service_job",
  // Spare parts a maintenance order uses.
  "maintenance_order",
  // Received goods sent back to their supplier.
  "supplier_return",
  // A packed box or pallet moved to another bin as one.
  "handling_unit",
] as const;
export type InventorySourceType = (typeof INVENTORY_SOURCE_TYPES)[number];

// The one stock-document model. Purchasing receipts are rows here with a
// source; no other app keeps its own receipt or shipment.
export const inventoryDocumentTable = pgTable(
  "inventory_document",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    kind: text("kind").$type<InventoryDocumentKind>().notNull(),
    status: text("status")
      .$type<InventoryDocumentStatus>()
      .notNull()
      .default("draft"),
    siteId: p3Site(),
    // A transfer to another site goes through in_transit.
    toSiteId: p3Site("to_site_id"),
    sourceType: text("source_type").$type<InventorySourceType>(),
    sourceId: text("source_id"),
    // Why it exists: "customer", "supplier_return", "sample",
    // "opening_stock", "kanban"...
    purpose: text("purpose"),
    reference: text("reference"),
    partnerName: text("partner_name"),
    // Shipments: how they travel and on what delivery terms, from the order.
    shippingMethod: text("shipping_method"),
    incoterm: text("incoterm").$type<Incoterm>(),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    notes: text("notes"),
    // The task an approval runs on, or the task the document answers.
    taskId: p3Task("task_id"),
    // The approval request of the last submit: only its decision lets an
    // adjustment post; requests opened elsewhere on the task never do.
    approvalRequestId: text("approval_request_id").references(
      () => taskApprovalRequestTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // SHA-256 of an imported file; the same file is refused twice.
    importHash: text("import_hash"),
    // Whether posting wrote the stock ledger. A purchase receipt while the
    // Inventory app is off moves only the order's counters.
    stockPosted: boolean("stock_posted").notNull().default(false),
    // The day the movement counts for, chosen when posting.
    postingDate: date("posting_date", { mode: "string" }),
    shippedBy: p3User("shipped_by"),
    shippedAt: p3Time("shipped_at"),
    postedBy: p3User("posted_by"),
    postedAt: p3Time("posted_at"),
    voidedBy: p3User("voided_by"),
    voidedAt: p3Time("voided_at"),
    voidReason: text("void_reason"),
    // The other half of a pair booked together (a drop shipment's
    // receipt and shipment). Voiding one voids both.
    linkedDocumentId: text("linked_document_id").references(
      (): AnyPgColumn => inventoryDocumentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Picking lists: who picks it.
    assigneeId: p3User("assignee_id"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("inventory_document_linkedDocumentId_idx").on(table.linkedDocumentId),
    index("inventory_document_assigneeId_idx").on(table.assigneeId),
    index("inventory_document_picking_idx")
      .on(table.workspaceId, table.status, table.createdAt)
      .where(sql`${table.purpose} = 'picking'`),
    // Each kind counts on its own, and two kinds may share a prefix.
    uniqueIndex("inventory_document_workspace_number_unique").on(
      table.workspaceId,
      table.kind,
      sql`lower(${table.number})`,
    ),
    uniqueIndex("inventory_document_import_unique")
      .on(table.workspaceId, table.importHash)
      .where(
        sql`${table.importHash} is not null and ${table.status} <> 'voided'`,
      ),
    index("inventory_document_workspace_kind_created_idx").on(
      table.workspaceId,
      table.kind,
      table.createdAt,
    ),
    index("inventory_document_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("inventory_document_source_idx").on(
      table.workspaceId,
      table.sourceType,
      table.sourceId,
    ),
    index("inventory_document_siteId_idx").on(table.siteId),
    index("inventory_document_toSiteId_idx").on(table.toSiteId),
    index("inventory_document_taskId_idx").on(table.taskId),
    index("inventory_document_approvalRequestId_idx").on(
      table.approvalRequestId,
    ),
    index("inventory_document_createdBy_idx").on(table.createdBy),
    index("inventory_document_postedBy_idx").on(table.postedBy),
    index("inventory_document_shippedBy_idx").on(table.shippedBy),
    index("inventory_document_voidedBy_idx").on(table.voidedBy),
    check(
      "inventory_document_kind_check",
      sql`${table.kind} in ('receipt', 'shipment', 'transfer', 'adjustment', 'issue')`,
    ),
    check(
      "inventory_document_status_check",
      sql`${table.status} in ('draft', 'in_approval', 'in_transit', 'posted', 'voided')`,
    ),
    check(
      "inventory_document_source_check",
      sql`(${table.sourceType} is null) = (${table.sourceId} is null)`,
    ),
  ],
);

export const INVENTORY_LINE_INSPECTIONS = [
  "pending",
  "passed",
  "failed",
] as const;
export type InventoryLineInspection =
  (typeof INVENTORY_LINE_INSPECTIONS)[number];

export const PICK_LINE_MARKS = ["short", "no_stock"] as const;
export type PickLineMark = (typeof PICK_LINE_MARKS)[number];

export const inventoryDocumentLineTable = pgTable(
  "inventory_document_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    documentId: text("document_id")
      .notNull()
      .references(() => inventoryDocumentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Null only on a receipt line for a service or a typed-in order line.
    itemId: p3Item(),
    description: text("description"),
    // In the item's own unit, always positive; an adjustment says which way
    // in `direction`.
    quantity: p3Quantity("quantity").notNull(),
    // What counts after a correction; null: never corrected, 0: taken back.
    correctedQuantity: p3Quantity("corrected_quantity"),
    direction: text("direction").$type<"in" | "out">(),
    // What the person typed, when it was in another unit.
    enteredQuantity: p3Quantity("entered_quantity"),
    enteredUnitId: p3Unit("entered_unit_id"),
    conversionFactor: p3Factor("conversion_factor").notNull().default("1"),
    fromBinId: p3Bin("from_bin_id"),
    toBinId: p3Bin("to_bin_id"),
    sourceLineId: text("source_line_id"),
    reasonId: text("reason_id").references(() => inventoryReasonTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    note: text("note"),
    inspection: text("inspection").$type<InventoryLineInspection>(),
    inspectionRunId: text("inspection_run_id").references(
      () => inspectionRunTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    qualityIssueId: text("quality_issue_id").references(
      () => qualityIssueTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Picking lists: the picker found less than asked ("short") or none
    // ("no_stock"). A line that moved is picked whatever this says.
    pickStatus: text("pick_status").$type<PickLineMark>(),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("inventory_document_line_document_idx").on(
      table.documentId,
      table.position,
    ),
    index("inventory_document_line_workspaceId_idx").on(table.workspaceId),
    index("inventory_document_line_itemId_idx").on(table.itemId),
    index("inventory_document_line_fromBinId_idx").on(table.fromBinId),
    index("inventory_document_line_toBinId_idx").on(table.toBinId),
    index("inventory_document_line_sourceLineId_idx").on(table.sourceLineId),
    index("inventory_document_line_reasonId_idx").on(table.reasonId),
    index("inventory_document_line_unit_idx").on(table.enteredUnitId),
    index("inventory_document_line_run_idx").on(table.inspectionRunId),
    index("inventory_document_line_issue_idx").on(table.qualityIssueId),
    check(
      "inventory_document_line_quantity_check",
      sql`${table.quantity} > 0 and ${table.conversionFactor} > 0`,
    ),
    check(
      "inventory_document_line_corrected_check",
      sql`${table.correctedQuantity} is null or ${table.correctedQuantity} >= 0`,
    ),
    check(
      "inventory_document_line_direction_check",
      sql`${table.direction} is null or ${table.direction} in ('in', 'out')`,
    ),
    check(
      "inventory_document_line_inspection_check",
      sql`${table.inspection} is null or ${table.inspection} in ('pending', 'passed', 'failed')`,
    ),
    check(
      "inventory_document_line_pick_status_check",
      sql`${table.pickStatus} is null or ${table.pickStatus} in ('short', 'no_stock')`,
    ),
  ],
);

export const INVENTORY_ENTRY_TYPES = [
  "receipt",
  "shipment",
  "move_out",
  "move_in",
  "adjust_in",
  "adjust_out",
  "count_in",
  "count_out",
  "scrap",
  // A work order's material out of stock, what comes back, and what it
  // makes.
  "issue",
  "issue_return",
  "output",
  // A lot split off or merged into another: the same stock, another number.
  "lot_out",
  "lot_in",
] as const;
export type InventoryEntryType = (typeof INVENTORY_ENTRY_TYPES)[number];

// Insert only: on hand is the sum of these rows. A correction or void is a
// new, opposite row that names the one it reverses.
export const inventoryLedgerTable = pgTable(
  "inventory_ledger",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    entryNumber: bigint("entry_number", {
      mode: "number",
    }).generatedAlwaysAsIdentity(),
    postingDate: date("posting_date", { mode: "string" }).notNull(),
    itemId: p3Item().notNull(),
    siteId: p3Site().notNull(),
    // Null: at the site, in no bin.
    binId: p3Bin("bin_id"),
    // Set exactly when the item is tracked by batch or serial.
    lotId: text("lot_id").references((): AnyPgColumn => lotTable.id, {
      onUpdate: "cascade",
    }),
    // Signed, in the item's own unit.
    quantity: p3Quantity("quantity").notNull(),
    entryType: text("entry_type").$type<InventoryEntryType>().notNull(),
    documentId: text("document_id").references(
      () => inventoryDocumentTable.id,
      { onUpdate: "cascade" },
    ),
    documentLineId: text("document_line_id"),
    countId: text("count_id"),
    reasonId: text("reason_id").references(() => inventoryReasonTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reversesId: text("reverses_id"),
    comment: text("comment"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    // Newest first, with entry_number settling rows of one posting.
    index("inventory_ledger_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.entryNumber,
    ),
    index("inventory_ledger_item_created_idx").on(
      table.itemId,
      table.createdAt,
      table.entryNumber,
    ),
    // The movement list limited to a range of posting dates.
    index("inventory_ledger_workspace_posting_idx").on(
      table.workspaceId,
      table.postingDate,
    ),
    // The movement list of one site or bin, newest first.
    index("inventory_ledger_site_created_idx").on(
      table.siteId,
      table.createdAt,
      table.entryNumber,
    ),
    index("inventory_ledger_bin_created_idx").on(
      table.binId,
      table.createdAt,
      table.entryNumber,
    ),
    index("inventory_ledger_lot_created_idx")
      .on(table.lotId, table.createdAt, table.entryNumber)
      .where(sql`${table.lotId} is not null`),
    // Use per item over the last days, for supply and demand next to stock.
    index("inventory_ledger_item_use_idx")
      .on(table.itemId, table.postingDate)
      .where(sql`${table.entryType} in ('issue', 'issue_return', 'shipment')`),
    index("inventory_ledger_documentId_idx").on(table.documentId),
    index("inventory_ledger_countId_idx").on(table.countId),
    index("inventory_ledger_reasonId_idx").on(table.reasonId),
    index("inventory_ledger_createdBy_idx").on(table.createdBy),
    // A row is reversed at most once.
    uniqueIndex("inventory_ledger_reverses_unique").on(table.reversesId),
    foreignKey({
      name: "inventory_ledger_reverses_id_fk",
      columns: [table.reversesId],
      foreignColumns: [table.id],
    }),
    check("inventory_ledger_quantity_check", sql`${table.quantity} <> 0`),
    check(
      "inventory_ledger_entry_type_check",
      sql`${table.entryType} in ('receipt', 'shipment', 'move_out', 'move_in', 'adjust_in', 'adjust_out', 'count_in', 'count_out', 'scrap', 'issue', 'issue_return', 'output', 'lot_out', 'lot_in')`,
    ),
  ],
);

// The ledger summed per item and bin, kept in the same transaction as every
// ledger row and rebuilt nightly as a check.
export const inventoryBalanceTable = pgTable(
  "inventory_balance",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: p3Item().notNull(),
    siteId: p3Site().notNull(),
    binId: p3Bin("bin_id"),
    // `bin_id`, or "" for stock in no bin: the upsert needs a plain key.
    binKey: text("bin_key").notNull().default(""),
    // One row per lot; "" for an item without lots.
    lotId: text("lot_id").references((): AnyPgColumn => lotTable.id, {
      onUpdate: "cascade",
    }),
    lotKey: text("lot_key").notNull().default(""),
    onHand: p3Quantity("on_hand").notNull().default("0"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_balance_item_site_bin_lot_unique").on(
      table.itemId,
      table.siteId,
      table.binKey,
      table.lotKey,
    ),
    index("inventory_balance_lotId_idx")
      .on(table.lotId)
      .where(sql`${table.lotId} is not null`),
    index("inventory_balance_workspace_site_item_idx").on(
      table.workspaceId,
      table.siteId,
      table.itemId,
    ),
    index("inventory_balance_siteId_idx").on(table.siteId),
    index("inventory_balance_binId_idx").on(table.binId),
    // The "Negative" view of the stock list: few rows in a big table.
    index("inventory_balance_negative_idx")
      .on(table.workspaceId, table.itemId)
      .where(sql`${table.onHand} < 0`),
    check(
      "inventory_balance_bin_key_check",
      sql`${table.binKey} = coalesce(${table.binId}, '')`,
    ),
    check(
      "inventory_balance_lot_key_check",
      sql`${table.lotKey} = coalesce(${table.lotId}, '')`,
    ),
  ],
);

export const INVENTORY_COUNT_STATUSES = [
  "draft",
  // Frozen: people enter results against the snapshot.
  "counting",
  // Results confirmed; only posting or reopening is left.
  "confirmed",
  "in_approval",
  "posted",
  "cancelled",
] as const;
export type InventoryCountStatus = (typeof INVENTORY_COUNT_STATUSES)[number];
export type InventoryCountScope = {
  /** Bins with everything below them; empty: the whole site. */
  binIds: string[];
  itemIds: string[];
  categoryIds: string[];
  /** Also list known bins holding nothing. */
  includeZero: boolean;
};

export const inventoryCountTable = pgTable(
  "inventory_count",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    name: text("name"),
    siteId: p3Site().notNull(),
    scope: jsonb("scope").$type<InventoryCountScope>().notNull(),
    // Counters don't see the expected quantity.
    blind: boolean("blind").notNull().default(true),
    status: text("status")
      .$type<InventoryCountStatus>()
      .notNull()
      .default("draft"),
    snapshotAt: p3Time("snapshot_at"),
    taskId: p3Task("task_id"),
    // The approval asked for these results; reopening the count clears it.
    approvalRequestId: text("approval_request_id").references(
      () => taskApprovalRequestTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    notes: text("notes"),
    confirmedBy: p3User("confirmed_by"),
    confirmedAt: p3Time("confirmed_at"),
    postedBy: p3User("posted_by"),
    postedAt: p3Time("posted_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_count_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("inventory_count_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("inventory_count_siteId_idx").on(table.siteId),
    index("inventory_count_taskId_idx").on(table.taskId),
    index("inventory_count_approvalRequestId_idx").on(table.approvalRequestId),
    index("inventory_count_confirmedBy_idx").on(table.confirmedBy),
    index("inventory_count_postedBy_idx").on(table.postedBy),
    index("inventory_count_createdBy_idx").on(table.createdBy),
    check(
      "inventory_count_status_check",
      sql`${table.status} in ('draft', 'counting', 'confirmed', 'in_approval', 'posted', 'cancelled')`,
    ),
  ],
);

export const inventoryCountLineTable = pgTable(
  "inventory_count_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    countId: text("count_id")
      .notNull()
      .references(() => inventoryCountTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: p3Item().notNull(),
    binId: p3Bin("bin_id"),
    binKey: text("bin_key").notNull().default(""),
    lotId: text("lot_id").references((): AnyPgColumn => lotTable.id, {
      onUpdate: "cascade",
    }),
    lotKey: text("lot_key").notNull().default(""),
    // On hand when the count was frozen.
    systemQuantity: p3Quantity("system_quantity").notNull().default("0"),
    // Null is "not counted yet", never zero.
    countedQuantity: p3Quantity("counted_quantity"),
    // On hand in the books at the moment it was counted: the frozen figure
    // plus what moved between the freeze and the count. The difference a
    // count posts is counted minus this, so a movement before the count is
    // never booked twice and one after it is never undone.
    expectedQuantity: p3Quantity("expected_quantity"),
    // Added by a counter: the snapshot did not expect it here.
    found: boolean("found").notNull().default(false),
    note: text("note"),
    countedBy: p3User("counted_by"),
    countedAt: p3Time("counted_at"),
    ledgerEntryId: text("ledger_entry_id"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_count_line_unique").on(
      table.countId,
      table.itemId,
      table.binKey,
      table.lotKey,
    ),
    index("inventory_count_line_workspaceId_idx").on(table.workspaceId),
    index("inventory_count_line_itemId_idx").on(table.itemId),
    index("inventory_count_line_binId_idx").on(table.binId),
    index("inventory_count_line_lotId_idx").on(table.lotId),
    index("inventory_count_line_countedBy_idx").on(table.countedBy),
    check(
      "inventory_count_line_quantity_check",
      sql`${table.countedQuantity} is null or ${table.countedQuantity} >= 0`,
    ),
    check(
      "inventory_count_line_bin_key_check",
      sql`${table.binKey} = coalesce(${table.binId}, '')`,
    ),
    check(
      "inventory_count_line_lot_key_check",
      sql`${table.lotKey} = coalesce(${table.lotId}, '')`,
    ),
  ],
);

export const KANBAN_ACTIONS = ["task", "transfer", "purchase", "make"] as const;
export type KanbanAction = (typeof KANBAN_ACTIONS)[number];

// One printed card, one action: scanning it asks for the same refill.
export const inventoryKanbanTable = pgTable(
  "inventory_kanban",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    siteId: p3Site().notNull(),
    binId: p3OptionalBin("bin_id"),
    fromBinId: p3OptionalBin("from_bin_id"),
    quantity: p3Quantity("quantity").notNull(),
    // Below this much at the bin, the card asks for its refill by itself;
    // null waits for a scan.
    levelQuantity: p3Quantity("level_quantity"),
    action: text("action").$type<KanbanAction>().notNull().default("task"),
    projectId: p3Project("project_id"),
    active: boolean("active").notNull().default(true),
    // The refill still under way; a second scan answers with it.
    openTaskId: p3Task("open_task_id"),
    openDocumentId: text("open_document_id").references(
      () => inventoryDocumentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // A buy card's supplier, and the order a make or buy card started.
    supplierId: text("supplier_id").references(() => supplierTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    openWorkOrderId: text("open_work_order_id").references(
      () => workOrderTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    openPurchaseOrderId: text("open_purchase_order_id").references(
      () => purchaseOrderTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    lastScannedAt: p3Time("last_scanned_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_kanban_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("inventory_kanban_itemId_idx").on(table.itemId),
    index("inventory_kanban_siteId_idx").on(table.siteId),
    index("inventory_kanban_binId_idx").on(table.binId),
    index("inventory_kanban_fromBinId_idx").on(table.fromBinId),
    index("inventory_kanban_projectId_idx").on(table.projectId),
    index("inventory_kanban_openTaskId_idx").on(table.openTaskId),
    index("inventory_kanban_openDocumentId_idx").on(table.openDocumentId),
    index("inventory_kanban_createdBy_idx").on(table.createdBy),
    check("inventory_kanban_quantity_check", sql`${table.quantity} > 0`),
    check(
      "inventory_kanban_level_check",
      sql`${table.levelQuantity} is null or ${table.levelQuantity} >= 0`,
    ),
    check(
      "inventory_kanban_action_check",
      sql`${table.action} in ('task', 'transfer', 'purchase', 'make')`,
    ),
    // Make and buy cards.
    index("inventory_kanban_supplierId_idx").on(table.supplierId),
    index("inventory_kanban_openWorkOrderId_idx").on(table.openWorkOrderId),
    index("inventory_kanban_openPurchaseOrderId_idx").on(
      table.openPurchaseOrderId,
    ),
  ],
);

// Rules people write themselves, checked by the guard-rule engine before a
// posting. Storage rules are the first kind: an item (or a category) may
// only be put in bins that carry one of the storage types.
export const GUARD_RULE_KINDS = ["storage", "sales"] as const;
export type GuardRuleKind = (typeof GUARD_RULE_KINDS)[number];
/** What a sales rule asks of a quote or order line. */
export const SALES_RULE_CONDITIONS = [
  // Not sold to the customers it names (or to anyone).
  "not_sold",
  "min_quantity",
  "max_quantity",
  "quantity_multiple",
  "min_unit_price",
  "max_discount_percent",
] as const;
export type SalesRuleCondition = (typeof SALES_RULE_CONDITIONS)[number];

export const guardRuleTable = pgTable(
  "guard_rule",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    kind: text("kind").$type<GuardRuleKind>().notNull(),
    name: text("name").notNull(),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    categoryId: text("category_id").references(() => itemCategoryTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    storageTypes: text("storage_types").array().notNull().default([]),
    // Sales rules: the condition, its number, and whom it is for. No item
    // and no category means every line; no customer and no type, everyone.
    condition: text("condition").$type<SalesRuleCondition>(),
    value: numeric("value", { precision: 18, scale: 6 }),
    customerId: text("customer_id").references(
      (): AnyPgColumn => customerTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    customerType: text("customer_type"),
    // Shown to the person instead of the standard text.
    message: text("message"),
    severity: text("severity").$type<"warn" | "block">().notNull(),
    active: boolean("active").notNull().default(true),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("guard_rule_workspace_kind_idx").on(table.workspaceId, table.kind),
    index("guard_rule_itemId_idx").on(table.itemId),
    index("guard_rule_categoryId_idx").on(table.categoryId),
    index("guard_rule_customerId_idx").on(table.customerId),
    index("guard_rule_createdBy_idx").on(table.createdBy),
    check("guard_rule_kind_check", sql`${table.kind} in ('storage', 'sales')`),
    check(
      "guard_rule_condition_check",
      sql`(${table.kind} = 'sales') = (${table.condition} is not null) and (${table.condition} is null or ${table.condition} in ('not_sold', 'min_quantity', 'max_quantity', 'quantity_multiple', 'min_unit_price', 'max_discount_percent')) and (${table.condition} is null or ${table.condition} = 'not_sold' or ${table.value} is not null)`,
    ),
    check(
      "guard_rule_severity_check",
      sql`${table.severity} in ('warn', 'block')`,
    ),
    check(
      "guard_rule_target_check",
      sql`num_nonnulls(${table.itemId}, ${table.categoryId}) = 1 or (${table.kind} = 'sales' and num_nonnulls(${table.itemId}, ${table.categoryId}) = 0)`,
    ),
  ],
);

// How the company signs its documents (purchase orders, packing slips).
export const workspaceCompanyProfileTable = pgTable(
  "workspace_company_profile",
  {
    workspaceId: p3Workspace().primaryKey(),
    legalName: text("legal_name"),
    addressLine1: text("address_line1"),
    addressLine2: text("address_line2"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postal_code"),
    country: text("country"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    taxId: text("tax_id"),
    // ISO 4217; the currency new documents start with.
    currency: text("currency").notNull().default("USD"),
    // The paper every PDF prints on: "a4" or "letter". Null follows the
    // workspace's time zone (pdf/paper.ts).
    paperSize: text("paper_size").$type<"a4" | "letter">(),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("workspace_company_profile_updatedBy_idx").on(table.updatedBy),
  ],
);

export const SHARE_LINK_KINDS = [
  "supplier_quote",
  "po_ack",
  // For customers: a quote to answer, an order's or a job's progress, an
  // estimate to approve, and everything open for one customer.
  "sales_quote",
  "order_status",
  "service_status",
  "service_estimate",
  "portal",
  // For suppliers: a corrective action request to answer (Quality).
  "scar",
] as const;
export type ShareLinkKind = (typeof SHARE_LINK_KINDS)[number];

// One link for someone outside the workspace. Only the token's hash is kept;
// the token is shown once, in the link itself.
export const shareLinkTable = pgTable(
  "share_link",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    kind: text("kind").$type<ShareLinkKind>().notNull(),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    // Order status pages and customer portals leave prices out unless set;
    // the other kinds always show their own.
    showPrices: boolean("show_prices").notNull().default(false),
    recipientName: text("recipient_name"),
    recipientEmail: text("recipient_email"),
    expiresAt: p3Time("expires_at").notNull(),
    revokedAt: p3Time("revoked_at"),
    revokedBy: p3User("revoked_by"),
    firstOpenedAt: p3Time("first_opened_at"),
    lastOpenedAt: p3Time("last_opened_at"),
    openCount: integer("open_count").notNull().default(0),
    // Set when the outsider finished (submitted, declined, acknowledged).
    answeredAt: p3Time("answered_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("share_link_token_hash_unique").on(table.tokenHash),
    index("share_link_record_idx").on(
      table.workspaceId,
      table.recordType,
      table.recordId,
    ),
    index("share_link_revokedBy_idx").on(table.revokedBy),
    index("share_link_createdBy_idx").on(table.createdBy),
    check(
      "share_link_kind_check",
      sql`${table.kind} in ('supplier_quote', 'po_ack', 'sales_quote', 'order_status', 'service_status', 'service_estimate', 'portal', 'scar')`,
    ),
  ],
);

export const purchasingSettingsTable = pgTable(
  "purchasing_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    overReceiptTolerancePct: p3Percent("over_receipt_tolerance_pct")
      .notNull()
      .default("0"),
    overReceiptWithinTolerance: text("over_receipt_within_tolerance")
      .$type<WithinToleranceMode>()
      .notNull()
      .default("warn"),
    requirePromisedDate: boolean("require_promised_date")
      .notNull()
      .default(false),
    requireSupplierContact: boolean("require_supplier_contact")
      .notNull()
      .default(false),
    // Refuse releasing to a supplier nobody approved.
    requireApprovedSupplier: boolean("require_approved_supplier")
      .notNull()
      .default(false),
    supplierStages: text("supplier_stages").array().notNull().default([]),
    // Where purchase requests and approval tasks are created.
    requestProjectId: p3Project("request_project_id"),
    approvalProjectId: p3Project("approval_project_id"),
    defaultTerms: text("default_terms"),
    shareLinkDays: integer("share_link_days").notNull().default(30),
    // Ordering a request moves its task to the first done column.
    requestDoneOnOrder: boolean("request_done_on_order")
      .notNull()
      .default(false),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("purchasing_settings_requestProjectId_idx").on(
      table.requestProjectId,
    ),
    index("purchasing_settings_approvalProjectId_idx").on(
      table.approvalProjectId,
    ),
    index("purchasing_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "purchasing_settings_tolerance_check",
      sql`${table.overReceiptTolerancePct} >= 0 and ${table.overReceiptTolerancePct} <= 100 and ${table.overReceiptWithinTolerance} in ('warn', 'silent')`,
    ),
    check(
      "purchasing_settings_link_days_check",
      sql`${table.shareLinkDays} between 1 and 365`,
    ),
  ],
);

export const SUPPLIER_STATUSES = [
  "pending",
  "active",
  "inactive",
  "rejected",
] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

/** Delivery terms a supplier or customer works on, copied onto orders. */
export const INCOTERMS = [
  "EXW",
  "FCA",
  "FAS",
  "FOB",
  "CFR",
  "CIF",
  "CPT",
  "CIP",
  "DAP",
  "DPU",
  "DDP",
] as const;
export type Incoterm = (typeof INCOTERMS)[number];

export const supplierTable = pgTable(
  "supplier",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    name: text("name").notNull(),
    status: text("status").$type<SupplierStatus>().notNull().default("active"),
    stage: text("stage"),
    currency: text("currency").notNull(),
    website: text("website"),
    phone: text("phone"),
    email: text("email"),
    paymentTerms: text("payment_terms"),
    // How goods usually travel; new orders start with these.
    shippingMethod: text("shipping_method"),
    incoterm: text("incoterm").$type<Incoterm>(),
    carrier: text("carrier"),
    leadTimeDays: integer("lead_time_days"),
    // Our account number at the supplier, printed on orders.
    accountNumber: text("account_number"),
    taxId: text("tax_id"),
    notes: text("notes"),
    approvalTaskId: p3Task("approval_task_id"),
    // The request that submit opened; only its decision counts.
    approvalRequestId: text("approval_request_id").references(
      () => taskApprovalRequestTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    approvedBy: p3User("approved_by"),
    approvedAt: p3Time("approved_at"),
    externalRef: text("external_ref"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    uniqueIndex("supplier_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("supplier_approvalTaskId_idx").on(table.approvalTaskId),
    index("supplier_approvalRequestId_idx").on(table.approvalRequestId),
    index("supplier_approvedBy_idx").on(table.approvedBy),
    index("supplier_createdBy_idx").on(table.createdBy),
    index("supplier_updatedBy_idx").on(table.updatedBy),
    check(
      "supplier_status_check",
      sql`${table.status} in ('pending', 'active', 'inactive', 'rejected')`,
    ),
  ],
);

const p3OwnSupplier = () =>
  text("supplier_id")
    .notNull()
    .references(() => supplierTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    });

export const supplierContactTable = pgTable(
  "supplier_contact",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    supplierId: p3OwnSupplier(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    role: text("role"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("supplier_contact_workspaceId_idx").on(table.workspaceId),
    index("supplier_contact_supplierId_idx").on(table.supplierId),
    uniqueIndex("supplier_contact_default_unique")
      .on(table.supplierId)
      .where(sql`${table.isDefault}`),
  ],
);

export const supplierLocationTable = pgTable(
  "supplier_location",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    supplierId: p3OwnSupplier(),
    name: text("name").notNull(),
    addressLine1: text("address_line1"),
    addressLine2: text("address_line2"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postal_code"),
    country: text("country"),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("supplier_location_workspaceId_idx").on(table.workspaceId),
    index("supplier_location_supplierId_idx").on(table.supplierId),
    uniqueIndex("supplier_location_default_unique")
      .on(table.supplierId)
      .where(sql`${table.isDefault}`),
  ],
);

// What a supplier calls our item, and how they sell it.
export const supplierItemTable = pgTable(
  "supplier_item",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    supplierId: p3OwnSupplier(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    supplierPartNumber: text("supplier_part_number"),
    purchaseUnitId: p3Unit("purchase_unit_id"),
    // One purchase unit is this many of the item's own unit.
    conversionFactor: p3Factor("conversion_factor").notNull().default("1"),
    minOrderQuantity: p3Quantity("min_order_quantity"),
    orderMultiple: p3Quantity("order_multiple"),
    leadTimeDays: integer("lead_time_days"),
    preferred: boolean("preferred").notNull().default(false),
    active: boolean("active").notNull().default(true),
    notes: text("notes"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_item_supplier_item_unique").on(
      table.supplierId,
      table.itemId,
    ),
    uniqueIndex("supplier_item_preferred_unique")
      .on(table.itemId)
      .where(sql`${table.preferred}`),
    index("supplier_item_workspaceId_idx").on(table.workspaceId),
    index("supplier_item_itemId_idx").on(table.itemId),
    index("supplier_item_unit_idx").on(table.purchaseUnitId),
    check(
      "supplier_item_quantities_check",
      sql`${table.conversionFactor} > 0 and (${table.minOrderQuantity} is null or ${table.minOrderQuantity} > 0) and (${table.orderMultiple} is null or ${table.orderMultiple} > 0)`,
    ),
  ],
);

export const supplierItemPriceTable = pgTable(
  "supplier_item_price",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    supplierItemId: text("supplier_item_id")
      .notNull()
      .references(() => supplierItemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // In purchase units: the price from this quantity up.
    minQuantity: p3Quantity("min_quantity").notNull().default("1"),
    unitPrice: p3Price("unit_price").notNull(),
    currency: text("currency").notNull(),
    source: text("source")
      .$type<"manual" | "quote" | "order">()
      .notNull()
      .default("manual"),
    sourceId: text("source_id"),
    validFrom: date("valid_from", { mode: "string" }),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_item_price_break_unique").on(
      table.supplierItemId,
      table.currency,
      table.minQuantity,
    ),
    index("supplier_item_price_workspaceId_idx").on(table.workspaceId),
    index("supplier_item_price_createdBy_idx").on(table.createdBy),
    check(
      "supplier_item_price_values_check",
      sql`${table.minQuantity} > 0 and ${table.unitPrice} >= 0`,
    ),
  ],
);

export const PURCHASE_ORDER_STATUSES = [
  "draft",
  "in_approval",
  // Released, nothing received yet. The next two follow the line counters.
  "released",
  "partially_received",
  "received",
  "closed",
  "cancelled",
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const purchaseOrderTable = pgTable(
  "purchase_order",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplierTable.id, { onUpdate: "cascade" }),
    contactId: text("contact_id").references(() => supplierContactTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    locationId: text("location_id").references(() => supplierLocationTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    status: text("status")
      .$type<PurchaseOrderStatus>()
      .notNull()
      .default("draft"),
    currency: text("currency").notNull(),
    orderDate: date("order_date", { mode: "string" }),
    requiredDate: date("required_date", { mode: "string" }),
    promisedDate: date("promised_date", { mode: "string" }),
    supplierReference: text("supplier_reference"),
    // The site goods go to, or a typed address.
    shipToSiteId: p3Site("ship_to_site_id"),
    shipToText: text("ship_to_text"),
    paymentTerms: text("payment_terms"),
    // Copied from the supplier when the order is made.
    shippingMethod: text("shipping_method"),
    incoterm: text("incoterm").$type<Incoterm>(),
    carrier: text("carrier"),
    internalNotes: text("internal_notes"),
    supplierNotes: text("supplier_notes"),
    shippingCost: p3Amount("shipping_cost").notNull().default("0"),
    taxAmount: p3Amount("tax_amount").notNull().default("0"),
    // Lines, setup charges, shipping and tax, kept by the server.
    total: p3Amount("total").notNull().default("0"),
    // The total the last release or approval covered.
    approvedTotal: p3Amount("approved_total"),
    // 0 until the first release; each release or amendment adds one.
    revision: integer("revision").notNull().default(0),
    // A released order being changed; receipts wait until it is settled.
    amending: boolean("amending").notNull().default(false),
    projectId: p3Project("project_id"),
    // The task its approval runs on, and the request it came from.
    approvalTaskId: p3Task("approval_task_id"),
    // The approval request of the last release: only its decision releases
    // the order; requests opened elsewhere on the task never do.
    approvalRequestId: text("approval_request_id").references(
      () => taskApprovalRequestTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Why a released order changes, kept until the next revision records it.
    changeReason: text("change_reason"),
    requestTaskId: p3Task("request_task_id"),
    supplierQuoteId: text("supplier_quote_id"),
    buyerId: p3User("buyer_id"),
    sentAt: p3Time("sent_at"),
    sentTo: text("sent_to"),
    acknowledgedAt: p3Time("acknowledged_at"),
    acknowledgedBy: text("acknowledged_by"),
    acknowledgementNote: text("acknowledgement_note"),
    releasedBy: p3User("released_by"),
    releasedAt: p3Time("released_at"),
    closedBy: p3User("closed_by"),
    closedAt: p3Time("closed_at"),
    closeReason: text("close_reason"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("purchase_order_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("purchase_order_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("purchase_order_supplierId_idx").on(table.supplierId),
    index("purchase_order_contactId_idx").on(table.contactId),
    index("purchase_order_locationId_idx").on(table.locationId),
    index("purchase_order_shipToSiteId_idx").on(table.shipToSiteId),
    index("purchase_order_projectId_idx").on(table.projectId),
    index("purchase_order_approvalTaskId_idx").on(table.approvalTaskId),
    index("purchase_order_approvalRequestId_idx").on(table.approvalRequestId),
    index("purchase_order_requestTaskId_idx").on(table.requestTaskId),
    index("purchase_order_supplierQuoteId_idx").on(table.supplierQuoteId),
    index("purchase_order_buyerId_idx").on(table.buyerId),
    index("purchase_order_releasedBy_idx").on(table.releasedBy),
    index("purchase_order_closedBy_idx").on(table.closedBy),
    index("purchase_order_createdBy_idx").on(table.createdBy),
    index("purchase_order_updatedBy_idx").on(table.updatedBy),
    check(
      "purchase_order_status_check",
      sql`${table.status} in ('draft', 'in_approval', 'released', 'partially_received', 'received', 'closed', 'cancelled')`,
    ),
    check(
      "purchase_order_amounts_check",
      sql`${table.shippingCost} >= 0 and ${table.taxAmount} >= 0`,
    ),
  ],
);

export const purchaseOrderLineTable = pgTable(
  "purchase_order_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    orderId: text("order_id")
      .notNull()
      .references(() => purchaseOrderTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    kind: text("kind")
      .$type<"item" | "service" | "text">()
      .notNull()
      .default("item"),
    itemId: p3Item(),
    description: text("description").notNull().default(""),
    supplierPartNumber: text("supplier_part_number"),
    // In the purchase unit; received_quantity counts in the same unit.
    quantity: p3Quantity("quantity").notNull(),
    unitId: p3Unit("unit_id"),
    conversionFactor: p3Factor("conversion_factor").notNull().default("1"),
    unitPrice: p3Price("unit_price").notNull().default("0"),
    setupPrice: p3Amount("setup_price").notNull().default("0"),
    // The tax code and a copy of its rate.
    taxCodeId: text("tax_code_id").references(() => taxCodeTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    taxRate: p3Percent("tax_rate"),
    requiredDate: date("required_date", { mode: "string" }),
    promisedDate: date("promised_date", { mode: "string" }),
    receivedQuantity: p3Quantity("received_quantity").notNull().default("0"),
    lastReceivedAt: p3Time("last_received_at"),
    // Closed before everything arrived; only a person sets or clears it.
    shortClosedAt: p3Time("short_closed_at"),
    shortClosedBy: p3User("short_closed_by"),
    // The due date the buyer was last told is late, so each is told once.
    overdueNotifiedFor: date("overdue_notified_for", { mode: "string" }),
    taskId: p3Task("task_id"),
    note: text("note"),
    // A drop shipment. The supplier ships this line straight to the
    // customer of that sales order line; receiving it ships that line too.
    dropShipSalesOrderLineId: text("drop_ship_sales_order_line_id").references(
      (): AnyPgColumn => salesOrderLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("purchase_order_line_order_idx").on(table.orderId, table.position),
    index("purchase_order_line_drop_ship_idx").on(
      table.dropShipSalesOrderLineId,
    ),
    index("purchase_order_line_workspaceId_idx").on(table.workspaceId),
    index("purchase_order_line_itemId_idx").on(table.itemId),
    index("purchase_order_line_unitId_idx").on(table.unitId),
    index("purchase_order_line_taskId_idx").on(table.taskId),
    index("purchase_order_line_taxCodeId_idx").on(table.taxCodeId),
    index("purchase_order_line_shortClosedBy_idx").on(table.shortClosedBy),
    check(
      "purchase_order_line_kind_check",
      sql`${table.kind} in ('item', 'service', 'text') and (${table.kind} <> 'item' or ${table.itemId} is not null)`,
    ),
    check(
      "purchase_order_line_values_check",
      sql`${table.quantity} > 0 and ${table.conversionFactor} > 0 and ${table.unitPrice} >= 0 and ${table.setupPrice} >= 0 and ${table.receivedQuantity} >= 0`,
    ),
  ],
);

// What the order said at each release or amendment; never changed.
export const purchaseOrderRevisionTable = pgTable(
  "purchase_order_revision",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    orderId: text("order_id")
      .notNull()
      .references(() => purchaseOrderTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    revision: integer("revision").notNull(),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    total: p3Amount("total").notNull(),
    reason: text("reason"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("purchase_order_revision_unique").on(
      table.orderId,
      table.revision,
    ),
    index("purchase_order_revision_workspaceId_idx").on(table.workspaceId),
    index("purchase_order_revision_createdBy_idx").on(table.createdBy),
  ],
);

export const RFQ_STATUSES = ["draft", "sent", "closed", "cancelled"] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];

// A request for quotes: the same lines, asked of several suppliers.
export const rfqTable = pgTable(
  "rfq",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    title: text("title").notNull(),
    status: text("status").$type<RfqStatus>().notNull().default("draft"),
    dueDate: date("due_date", { mode: "string" }),
    requiredDate: date("required_date", { mode: "string" }),
    supplierNotes: text("supplier_notes"),
    internalNotes: text("internal_notes"),
    projectId: p3Project("project_id"),
    requestTaskId: p3Task("request_task_id"),
    sentAt: p3Time("sent_at"),
    closedAt: p3Time("closed_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("rfq_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("rfq_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("rfq_projectId_idx").on(table.projectId),
    index("rfq_requestTaskId_idx").on(table.requestTaskId),
    index("rfq_createdBy_idx").on(table.createdBy),
    check(
      "rfq_status_check",
      sql`${table.status} in ('draft', 'sent', 'closed', 'cancelled')`,
    ),
  ],
);

export const rfqLineTable = pgTable(
  "rfq_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    rfqId: text("rfq_id")
      .notNull()
      .references(() => rfqTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    itemId: p3Item(),
    description: text("description").notNull().default(""),
    unitId: p3Unit("unit_id"),
    // Up to five quantities the supplier prices, as decimal strings.
    quantities: text("quantities").array().notNull(),
    note: text("note"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("rfq_line_rfq_idx").on(table.rfqId, table.position),
    index("rfq_line_workspaceId_idx").on(table.workspaceId),
    index("rfq_line_itemId_idx").on(table.itemId),
    index("rfq_line_unitId_idx").on(table.unitId),
    check(
      "rfq_line_quantities_check",
      sql`cardinality(${table.quantities}) between 1 and 5`,
    ),
  ],
);

export const SUPPLIER_QUOTE_STATUSES = [
  "draft",
  // Waiting for the supplier.
  "requested",
  "submitted",
  "declined",
  // Someone here settled the numbers: it can become an order.
  "active",
  "ordered",
  "cancelled",
] as const;
export type SupplierQuoteStatus = (typeof SUPPLIER_QUOTE_STATUSES)[number];

// One supplier's answer, to an RFQ or typed in directly.
export const supplierQuoteTable = pgTable(
  "supplier_quote",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    rfqId: text("rfq_id").references(() => rfqTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplierTable.id, { onUpdate: "cascade" }),
    contactId: text("contact_id").references(() => supplierContactTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    status: text("status")
      .$type<SupplierQuoteStatus>()
      .notNull()
      .default("draft"),
    currency: text("currency").notNull(),
    // Rate to the company currency, for comparing quotes only.
    exchangeRate: p3Factor("exchange_rate").notNull().default("1"),
    supplierReference: text("supplier_reference"),
    validUntil: date("valid_until", { mode: "string" }),
    shippingCost: p3Amount("shipping_cost").notNull().default("0"),
    supplierNote: text("supplier_note"),
    internalNotes: text("internal_notes"),
    declineReason: text("decline_reason"),
    submittedAt: p3Time("submitted_at"),
    submittedByName: text("submitted_by_name"),
    purchaseOrderId: text("purchase_order_id").references(
      () => purchaseOrderTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_quote_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    uniqueIndex("supplier_quote_rfq_supplier_unique").on(
      table.rfqId,
      table.supplierId,
    ),
    index("supplier_quote_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("supplier_quote_supplierId_idx").on(table.supplierId),
    index("supplier_quote_contactId_idx").on(table.contactId),
    index("supplier_quote_purchaseOrderId_idx").on(table.purchaseOrderId),
    index("supplier_quote_createdBy_idx").on(table.createdBy),
    check(
      "supplier_quote_status_check",
      sql`${table.status} in ('draft', 'requested', 'submitted', 'declined', 'active', 'ordered', 'cancelled')`,
    ),
    check(
      "supplier_quote_amounts_check",
      sql`${table.shippingCost} >= 0 and ${table.exchangeRate} > 0`,
    ),
  ],
);

export const supplierQuoteLineTable = pgTable(
  "supplier_quote_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    quoteId: text("quote_id")
      .notNull()
      .references(() => supplierQuoteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    rfqLineId: text("rfq_line_id").references(() => rfqLineTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    position: integer("position").notNull().default(0),
    itemId: p3Item(),
    description: text("description").notNull().default(""),
    supplierPartNumber: text("supplier_part_number"),
    unitId: p3Unit("unit_id"),
    // One quoted unit is this many of the item's own unit.
    conversionFactor: p3Factor("conversion_factor").notNull().default("1"),
    noBid: boolean("no_bid").notNull().default(false),
    supplierNote: text("supplier_note"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("supplier_quote_line_quote_idx").on(table.quoteId, table.position),
    index("supplier_quote_line_workspaceId_idx").on(table.workspaceId),
    index("supplier_quote_line_rfqLineId_idx").on(table.rfqLineId),
    index("supplier_quote_line_itemId_idx").on(table.itemId),
    index("supplier_quote_line_unitId_idx").on(table.unitId),
    check(
      "supplier_quote_line_factor_check",
      sql`${table.conversionFactor} > 0`,
    ),
  ],
);

export const supplierQuotePriceTable = pgTable(
  "supplier_quote_price",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    lineId: text("line_id")
      .notNull()
      .references(() => supplierQuoteLineTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    quantity: p3Quantity("quantity").notNull(),
    // Null: not priced yet.
    unitPrice: p3Price("unit_price"),
    setupPrice: p3Amount("setup_price").notNull().default("0"),
    leadTimeDays: integer("lead_time_days"),
    // The tier chosen for the order.
    selected: boolean("selected").notNull().default(false),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_quote_price_tier_unique").on(
      table.lineId,
      table.quantity,
    ),
    index("supplier_quote_price_workspaceId_idx").on(table.workspaceId),
    check(
      "supplier_quote_price_values_check",
      sql`${table.quantity} > 0 and (${table.unitPrice} is null or ${table.unitPrice} >= 0) and ${table.setupPrice} >= 0`,
    ),
  ],
);

export const ITEM_COST_SOURCES = ["manual", "purchase", "production"] as const;
export type ItemCostSource = (typeof ITEM_COST_SOURCES)[number];

// What one unit of an item costs now. One writer: item/costs.ts. Seen only
// with cost:read.
export const itemCostTable = pgTable(
  "item_cost",
  {
    itemId: text("item_id")
      .primaryKey()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    unitCost: p3Price("unit_cost").notNull(),
    currency: text("currency").notNull(),
    source: text("source").$type<ItemCostSource>().notNull(),
    sourceId: text("source_id"),
    // A hand-set cost stays until someone clears it.
    locked: boolean("locked").notNull().default(false),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("item_cost_workspaceId_idx").on(table.workspaceId),
    index("item_cost_updatedBy_idx").on(table.updatedBy),
    check("item_cost_values_check", sql`${table.unitCost} >= 0`),
    check(
      "item_cost_source_check",
      sql`${table.source} in ('manual', 'purchase', 'production')`,
    ),
  ],
);

// The Lots app and the Production app. Same rules as phase 3: quantities are
// numeric(18, 6) in the item's own unit, money is in the company's currency,
// history is append-only, and references history needs use "no action".

// ---- Lots ----
export const LOT_KINDS = ["batch", "serial"] as const;
export type LotKind = (typeof LOT_KINDS)[number];
export const LOT_STATUSES = ["available", "on_hold", "rejected"] as const;
export type LotStatus = (typeof LOT_STATUSES)[number];
export const EXPIRED_POLICIES = ["block", "block_with_reason", "warn"] as const;
export type ExpiredPolicy = (typeof EXPIRED_POLICIES)[number];
export const SHELF_LIFE_MODES = ["none", "fixed", "on_receipt"] as const;
export type ShelfLifeMode = (typeof SHELF_LIFE_MODES)[number];

export const lotSettingsTable = pgTable(
  "lot_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    expiredPolicy: text("expired_policy")
      .$type<ExpiredPolicy>()
      .notNull()
      .default("block"),
    nearExpiryDays: integer("near_expiry_days").notNull().default(30),
    // Where the task of a recall is created unless the recall names another.
    recallProjectId: p3Project("recall_project_id"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("lot_settings_recallProjectId_idx").on(table.recallProjectId),
    index("lot_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "lot_settings_values_check",
      sql`${table.expiredPolicy} in ('block', 'block_with_reason', 'warn') and ${table.nearExpiryDays} between 0 and 3650`,
    ),
  ],
);

// What a batch or serial item adds. No row: the workspace's settings, no
// shelf life, numbers typed or taken from the workspace sequence.
export const itemLotSettingsTable = pgTable(
  "item_lot_settings",
  {
    itemId: text("item_id")
      .primaryKey()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    shelfLifeMode: text("shelf_life_mode")
      .$type<ShelfLifeMode>()
      .notNull()
      .default("none"),
    shelfLifeDays: integer("shelf_life_days"),
    // Null: the workspace's.
    expiredPolicy: text("expired_policy").$type<ExpiredPolicy>(),
    nearExpiryDays: integer("near_expiry_days"),
    // Its own numbers (sequence `lot_item_<item id>`), else the workspace's.
    ownNumbers: boolean("own_numbers").notNull().default(false),
    // A lot a work order makes never outlives the earliest expiry of
    // the lots that went into it.
    expiryFromComponents: boolean("expiry_from_components")
      .notNull()
      .default(false),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("item_lot_settings_workspaceId_idx").on(table.workspaceId),
    index("item_lot_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "item_lot_settings_shelf_check",
      sql`${table.shelfLifeMode} in ('none', 'fixed', 'on_receipt') and (${table.shelfLifeMode} <> 'fixed' or ${table.shelfLifeDays} is not null) and (${table.shelfLifeDays} is null or ${table.shelfLifeDays} > 0)`,
    ),
    check(
      "item_lot_settings_policy_check",
      sql`(${table.expiredPolicy} is null or ${table.expiredPolicy} in ('block', 'block_with_reason', 'warn')) and (${table.nearExpiryDays} is null or ${table.nearExpiryDays} between 0 and 3650)`,
    ),
  ],
);

export const LOT_PROPERTY_TYPES = [
  "text",
  "number",
  "date",
  "select",
  "boolean",
] as const;
export type LotPropertyType = (typeof LOT_PROPERTY_TYPES)[number];
/** Property id to value. */
export type LotPropertyValues = Record<string, string | number | boolean>;

// What people record on each lot of an item: heat number, thickness.
export const lotPropertyTable = pgTable(
  "inventory_lot_property",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    label: text("label").notNull(),
    type: text("type").$type<LotPropertyType>().notNull(),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_lot_property_item_label_unique").on(
      table.itemId,
      sql`lower(${table.label})`,
    ),
    index("inventory_lot_property_workspaceId_idx").on(table.workspaceId),
    check(
      "inventory_lot_property_type_check",
      sql`${table.type} in ('text', 'number', 'date', 'select', 'boolean')`,
    ),
  ],
);

// One row per lot number of an item: a batch, or one serial unit. Where it
// is and how much of it there is come from the balances, never from here.
export const lotTable = pgTable(
  "inventory_lot",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: p3Item().notNull(),
    number: text("number").notNull(),
    kind: text("kind").$type<LotKind>().notNull(),
    // on_hold while any hold is open; rejected until someone releases it.
    // Stock of a lot that is not available is on hand but not available.
    status: text("status").$type<LotStatus>().notNull().default("available"),
    manufacturedOn: date("manufactured_on", { mode: "string" }),
    expiresOn: date("expires_on", { mode: "string" }),
    supplierLot: text("supplier_lot"),
    supplierName: text("supplier_name"),
    properties: jsonb("properties")
      .$type<LotPropertyValues>()
      .notNull()
      .default({}),
    notes: text("notes"),
    // Where it first came from, kept as text ids: history, not a live link.
    sourceDocumentId: text("source_document_id"),
    workOrderId: text("work_order_id"),
    // The day a near-expiry notice went out, so one lot tells once.
    expiryNoticeOn: date("expiry_notice_on", { mode: "string" }),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_lot_item_number_unique").on(
      table.itemId,
      sql`lower(${table.number})`,
    ),
    index("inventory_lot_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    // A scan knows the number, not the item.
    index("inventory_lot_workspace_number_idx").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("inventory_lot_workspace_status_expires_idx").on(
      table.workspaceId,
      table.status,
      table.expiresOn,
    ),
    index("inventory_lot_sourceDocumentId_idx").on(table.sourceDocumentId),
    index("inventory_lot_workOrderId_idx").on(table.workOrderId),
    index("inventory_lot_createdBy_idx").on(table.createdBy),
    check(
      "inventory_lot_kind_check",
      sql`${table.kind} in ('batch', 'serial')`,
    ),
    check(
      "inventory_lot_status_check",
      sql`${table.status} in ('available', 'on_hold', 'rejected')`,
    ),
  ],
);

/** A lot that stock history names: it can't be deleted from under it. */
const p4Lot = (name = "lot_id") =>
  text(name).references(() => lotTable.id, { onUpdate: "cascade" });

export const LOT_HOLD_SOURCES = [
  "manual",
  "recall",
  "quality",
  "inspection",
] as const;
export type LotHoldSource = (typeof LOT_HOLD_SOURCES)[number];

// Why a lot is held. Two holds both have to be released.
export const lotHoldTable = pgTable(
  "inventory_lot_hold",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    lotId: text("lot_id")
      .notNull()
      .references(() => lotTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    source: text("source").$type<LotHoldSource>().notNull().default("manual"),
    // The recall, quality issue or inspection run that holds it.
    sourceId: text("source_id"),
    reason: text("reason").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    releasedBy: p3User("released_by"),
    releasedAt: p3Time("released_at"),
    releaseNote: text("release_note"),
  },
  (table) => [
    index("inventory_lot_hold_lot_idx").on(table.lotId, table.createdAt),
    uniqueIndex("inventory_lot_hold_open_source_unique")
      .on(table.lotId, table.source, table.sourceId)
      .where(
        sql`${table.releasedAt} is null and ${table.sourceId} is not null`,
      ),
    index("inventory_lot_hold_source_idx").on(table.source, table.sourceId),
    index("inventory_lot_hold_workspaceId_idx").on(table.workspaceId),
    index("inventory_lot_hold_createdBy_idx").on(table.createdBy),
    index("inventory_lot_hold_releasedBy_idx").on(table.releasedBy),
    check(
      "inventory_lot_hold_source_check",
      sql`${table.source} in ('manual', 'recall', 'quality', 'inspection')`,
    ),
  ],
);

export const LOT_LINK_KINDS = ["split", "merge", "consumed"] as const;
export type LotLinkKind = (typeof LOT_LINK_KINDS)[number];

// Genealogy people or the floor stated outright: a split, a merge, or a lot
// built into one named unit. What a whole work order used and made is read
// from the stock ledger instead.
export const lotLinkTable = pgTable(
  "inventory_lot_link",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    parentLotId: p4Lot("parent_lot_id").notNull(),
    childLotId: p4Lot("child_lot_id").notNull(),
    kind: text("kind").$type<LotLinkKind>().notNull(),
    // Of the parent, in its item's unit.
    quantity: p3Quantity("quantity").notNull(),
    workOrderId: text("work_order_id"),
    documentId: text("document_id"),
    // Set when it was undone; the row stays as history.
    undoneAt: p3Time("undone_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("inventory_lot_link_parent_idx").on(table.parentLotId),
    index("inventory_lot_link_child_idx").on(table.childLotId),
    index("inventory_lot_link_workOrderId_idx").on(table.workOrderId),
    index("inventory_lot_link_documentId_idx").on(table.documentId),
    index("inventory_lot_link_workspaceId_idx").on(table.workspaceId),
    index("inventory_lot_link_createdBy_idx").on(table.createdBy),
    check(
      "inventory_lot_link_values_check",
      sql`${table.parentLotId} <> ${table.childLotId} and ${table.quantity} > 0 and ${table.kind} in ('split', 'merge', 'consumed')`,
    ),
  ],
);

// Which lots a stock-document line moves. The quantities add up to the
// line's own quantity when it is posted.
export const inventoryDocumentLineLotTable = pgTable(
  "inventory_document_line_lot",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    lineId: text("line_id")
      .notNull()
      .references(() => inventoryDocumentLineTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Null on a draft receipt: the lot is created when it posts.
    lotId: p4Lot(),
    lotNumber: text("lot_number").notNull(),
    quantity: p3Quantity("quantity").notNull(),
    // As on the line: what counts after a correction.
    correctedQuantity: p3Quantity("corrected_quantity"),
    // What a receipt writes on the new lot.
    expiresOn: date("expires_on", { mode: "string" }),
    manufacturedOn: date("manufactured_on", { mode: "string" }),
    supplierLot: text("supplier_lot"),
    properties: jsonb("properties")
      .$type<LotPropertyValues>()
      .notNull()
      .default({}),
    // Why expired stock was used, when the policy asks for a reason.
    overrideReason: text("override_reason"),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("inventory_document_line_lot_unique").on(
      table.lineId,
      sql`lower(${table.lotNumber})`,
    ),
    index("inventory_document_line_lot_lotId_idx").on(table.lotId),
    index("inventory_document_line_lot_workspaceId_idx").on(table.workspaceId),
    check(
      "inventory_document_line_lot_quantity_check",
      sql`${table.quantity} > 0 and (${table.correctedQuantity} is null or ${table.correctedQuantity} >= 0)`,
    ),
  ],
);

export const LOT_RECALL_STATUSES = ["open", "closed"] as const;
export type LotRecallStatus = (typeof LOT_RECALL_STATUSES)[number];

// A recall: the lots it started from and everything made from them, frozen
// as found, with the task that tracks the work.
export const lotRecallTable = pgTable(
  "lot_recall",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    title: text("title").notNull(),
    reason: text("reason").notNull(),
    status: text("status").$type<LotRecallStatus>().notNull().default("open"),
    taskId: p3Task("task_id"),
    closedBy: p3User("closed_by"),
    closedAt: p3Time("closed_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("lot_recall_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("lot_recall_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("lot_recall_taskId_idx").on(table.taskId),
    index("lot_recall_closedBy_idx").on(table.closedBy),
    index("lot_recall_createdBy_idx").on(table.createdBy),
    check(
      "lot_recall_status_check",
      sql`${table.status} in ('open', 'closed')`,
    ),
  ],
);

export const lotRecallLotTable = pgTable(
  "lot_recall_lot",
  {
    recallId: text("recall_id")
      .notNull()
      .references(() => lotRecallTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    lotId: text("lot_id")
      .notNull()
      .references(() => lotTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    // Named by the person who opened the recall; false: found by the trace.
    root: boolean("root").notNull().default(false),
    // Steps from the nearest root.
    depth: integer("depth").notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: "lot_recall_lot_pk",
      columns: [table.recallId, table.lotId],
    }),
    index("lot_recall_lot_lotId_idx").on(table.lotId),
    index("lot_recall_lot_workspaceId_idx").on(table.workspaceId),
  ],
);

// ---- Work instructions ----
export const WORK_INSTRUCTION_VERSION_STATUSES = [
  "draft",
  "published",
  "archived",
] as const;
export type WorkInstructionVersionStatus =
  (typeof WORK_INSTRUCTION_VERSION_STATUSES)[number];

// A step-by-step guide with photos, video and checks. Published versions
// never change: running work keeps the version it started with.
export const workInstructionTable = pgTable(
  "work_instruction",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    // The part it is about, for finding it; optional.
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    archivedAt: p3Time("archived_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("work_instruction_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("work_instruction_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("work_instruction_itemId_idx").on(table.itemId),
    index("work_instruction_createdBy_idx").on(table.createdBy),
  ],
);

export const workInstructionVersionTable = pgTable(
  "work_instruction_version",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    instructionId: text("instruction_id")
      .notNull()
      .references(() => workInstructionTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    version: integer("version").notNull(),
    status: text("status")
      .$type<WorkInstructionVersionStatus>()
      .notNull()
      .default("draft"),
    note: text("note"),
    publishedBy: p3User("published_by"),
    publishedAt: p3Time("published_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("work_instruction_version_unique").on(
      table.instructionId,
      table.version,
    ),
    // One draft and one published version at a time.
    uniqueIndex("work_instruction_version_live_unique")
      .on(table.instructionId, table.status)
      .where(sql`${table.status} <> 'archived'`),
    index("work_instruction_version_workspaceId_idx").on(table.workspaceId),
    index("work_instruction_version_publishedBy_idx").on(table.publishedBy),
    index("work_instruction_version_createdBy_idx").on(table.createdBy),
    check(
      "work_instruction_version_status_check",
      sql`${table.status} in ('draft', 'published', 'archived')`,
    ),
  ],
);

export type WorkInstructionMedia = {
  /** A record file of the instruction. */
  fileId: string;
  kind: "image" | "video" | "file";
  caption?: string;
};

/**
 * A step seen on the 3D model: which parts it is about, what stays
 * see-through or hidden, from where it is seen, and how its parts come in.
 * Part ids are those of the model's parts tree; lengths are millimetres
 * along the file's own axes.
 */
export type WorkInstructionStepModel = {
  /** A 3D file of the instruction. */
  fileId: string;
  /** A picture of this view, for where 3D can't be drawn. */
  stillFileId: string | null;
  /** The parts of this step, drawn marked. */
  shown: string[];
  ghosted: string[];
  hidden: string[];
  camera: {
    position: [number, number, number];
    target: [number, number, number];
  } | null;
  /** The parts start this far along `direction` and move into place. */
  move: {
    partIds: string[];
    direction: [number, number, number];
    distanceMm: number;
  } | null;
};

export const workInstructionStepTable = pgTable(
  "work_instruction_step",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    versionId: text("version_id")
      .notNull()
      .references(() => workInstructionVersionTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    title: text("title").notNull(),
    // Sanitised rich text.
    content: text("content").notNull().default(""),
    media: jsonb("media").$type<WorkInstructionMedia[]>().notNull().default([]),
    videoUrl: text("video_url"),
    // The check to answer, in the kinds of an operation step; null: none.
    checkKind: text("check_kind").$type<ItemOperationStepKind>(),
    checkLabel: text("check_label"),
    required: boolean("required").notNull().default(false),
    min: p3Quantity("min"),
    max: p3Quantity("max"),
    unit: text("unit"),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    // Null: the step has no 3D view.
    model: jsonb("model").$type<WorkInstructionStepModel>(),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("work_instruction_step_version_position_idx").on(
      table.versionId,
      table.position,
    ),
    index("work_instruction_step_workspaceId_idx").on(table.workspaceId),
    check(
      "work_instruction_step_check_check",
      sql`${table.checkKind} is null or ${table.checkKind} in ('pass_fail', 'number', 'text', 'photo', 'list')`,
    ),
    check(
      "work_instruction_step_range_check",
      sql`${table.min} is null or ${table.max} is null or ${table.min} <= ${table.max}`,
    ),
  ],
);

// ---- Production ----
export const FINISH_SHORT_MODES = ["block", "warn"] as const;
export type FinishShortMode = (typeof FINISH_SHORT_MODES)[number];
export const START_GATE_MODES = ["block", "warn"] as const;
export type StartGateMode = (typeof START_GATE_MODES)[number];

export const productionSettingsTable = pgTable(
  "production_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    // Where the task of a new work order goes, and the site it runs at.
    defaultProjectId: p3Project("default_project_id"),
    defaultSiteId: text("default_site_id").references(() => siteTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Finishing an operation below its target.
    finishShort: text("finish_short")
      .$type<FinishShortMode>()
      .notNull()
      .default("block"),
    // Starting an operation before the ones it waits for are done.
    startEarly: text("start_early")
      .$type<StartGateMode>()
      .notNull()
      .default("block"),
    // Making more than ordered: 0 blocks any; above the tolerance is always
    // blocked.
    overCompletionTolerancePct: p3Percent("over_completion_tolerance_pct")
      .notNull()
      .default("0"),
    overCompletionWithin: text("over_completion_within")
      .$type<WithinToleranceMode>()
      .notNull()
      .default("warn"),
    overIssueTolerancePct: p3Percent("over_issue_tolerance_pct")
      .notNull()
      .default("0"),
    overIssueWithin: text("over_issue_within")
      .$type<WithinToleranceMode>()
      .notNull()
      .default("warn"),
    // Finish an operation by itself once its target is reached.
    autoFinish: boolean("auto_finish").notNull().default(false),
    // Tracked material must be scanned in, not picked from a list.
    requireTrackedScan: boolean("require_tracked_scan")
      .notNull()
      .default(false),
    // A production record must be confirmed before the order closes.
    requireRecordReview: boolean("require_record_review")
      .notNull()
      .default(false),
    // Whoever stops work says why. The stop itself never waits for it.
    requireStopReason: boolean("require_stop_reason").notNull().default(false),
    // Backflushed material also leaves for the pieces scrapped, not only
    // for the good ones received.
    backflushScrap: boolean("backflush_scrap").notNull().default(true),
    // When an order of a serial item gets its serial numbers: at
    // release, when work starts, or when its pieces are received.
    serialTiming: text("serial_timing")
      .$type<"release" | "start" | "finish">()
      .notNull()
      .default("release"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("production_settings_defaultProjectId_idx").on(
      table.defaultProjectId,
    ),
    index("production_settings_defaultSiteId_idx").on(table.defaultSiteId),
    index("production_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "production_settings_modes_check",
      sql`${table.finishShort} in ('block', 'warn') and ${table.startEarly} in ('block', 'warn') and ${table.overCompletionWithin} in ('warn', 'silent') and ${table.overIssueWithin} in ('warn', 'silent')`,
    ),
    check(
      "production_settings_tolerance_check",
      sql`${table.overCompletionTolerancePct} between 0 and 100 and ${table.overIssueTolerancePct} between 0 and 100`,
    ),
    check(
      "production_settings_serial_timing_check",
      sql`${table.serialTiming} in ('release', 'start', 'finish')`,
    ),
  ],
);

export const PRODUCTION_REASON_KINDS = ["scrap", "rework", "stop"] as const;
export type ProductionReasonKind = (typeof PRODUCTION_REASON_KINDS)[number];

export const productionReasonTable = pgTable(
  "production_reason",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    kind: text("kind").$type<ProductionReasonKind>().notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("production_reason_workspace_name_unique").on(
      table.workspaceId,
      table.kind,
      sql`lower(${table.name})`,
    ),
    check(
      "production_reason_kind_check",
      sql`${table.kind} in ('scrap', 'rework', 'stop')`,
    ),
  ],
);

export const WORK_ORDER_STATUSES = [
  "draft",
  "released",
  "in_progress",
  "paused",
  "completed",
  "closed",
  "cancelled",
] as const;
export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];
export const WORK_ORDER_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;
export type WorkOrderPriority = (typeof WORK_ORDER_PRIORITIES)[number];
/** soft: a target the plan may move past; hard: the day it must be done. */
export const WORK_ORDER_DEADLINE_TYPES = ["soft", "hard"] as const;
export type WorkOrderDeadlineType = (typeof WORK_ORDER_DEADLINE_TYPES)[number];

// Where the order's task goes when the order's status changes.
export const productionStatusColumnTable = pgTable(
  "production_status_column",
  {
    projectId: text("project_id")
      .notNull()
      .references(() => projectTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    status: text("status").$type<WorkOrderStatus>().notNull(),
    columnId: text("column_id")
      .notNull()
      .references(() => columnTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
  },
  (table) => [
    primaryKey({
      name: "production_status_column_pk",
      columns: [table.projectId, table.status],
    }),
    index("production_status_column_columnId_idx").on(table.columnId),
    index("production_status_column_workspaceId_idx").on(table.workspaceId),
    check(
      "production_status_column_status_check",
      sql`${table.status} in ('draft', 'released', 'in_progress', 'paused', 'completed', 'closed', 'cancelled')`,
    ),
  ],
);

// A work order owns one task. The task gives it a project, and with it who
// may see the order; it never holds the order's facts.
export const workOrderTable = pgTable(
  "work_order",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: p3Item().notNull(),
    status: text("status").$type<WorkOrderStatus>().notNull().default("draft"),
    // What it was before the pause, so resume goes back there.
    pausedFrom: text("paused_from").$type<"released" | "in_progress">(),
    priority: text("priority")
      .$type<WorkOrderPriority>()
      .notNull()
      .default("normal"),
    // What is wanted, and the extra started to allow for loss.
    quantity: p3Quantity("quantity").notNull(),
    scrapAllowance: p3Quantity("scrap_allowance").notNull().default("0"),
    // Kept with the rows they sum, in the same transaction.
    completedQuantity: p3Quantity("completed_quantity").notNull().default("0"),
    scrappedQuantity: p3Quantity("scrapped_quantity").notNull().default("0"),
    receivedQuantity: p3Quantity("received_quantity").notNull().default("0"),
    startDate: date("start_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    siteId: p3Site(),
    // Finished goods go here; null: the item's usual bin.
    outputBinId: p3OptionalBin("output_bin_id"),
    // The order this one makes a part for.
    parentWorkOrderId: text("parent_work_order_id"),
    // The method version copied at creation; the copy never follows it.
    methodId: text("method_id").references(() => itemMethodTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    methodVersion: integer("method_version"),
    methodCopiedAt: p3Time("method_copied_at"),
    reference: text("reference"),
    customerName: text("customer_name"),
    // The customer record the name belongs to; set by orders made for a
    // sales order. Free text keeps working without one.
    customerId: text("customer_id").references(() => customerTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    deadlineType: text("deadline_type")
      .$type<WorkOrderDeadlineType>()
      .notNull()
      .default("soft"),
    notes: text("notes"),
    releasedBy: p3User("released_by"),
    releasedAt: p3Time("released_at"),
    startedAt: p3Time("started_at"),
    completedBy: p3User("completed_by"),
    completedAt: p3Time("completed_at"),
    closedBy: p3User("closed_by"),
    closedAt: p3Time("closed_at"),
    cancelledBy: p3User("cancelled_by"),
    cancelledAt: p3Time("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("work_order_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    uniqueIndex("work_order_taskId_unique").on(table.taskId),
    index("work_order_workspace_status_due_idx").on(
      table.workspaceId,
      table.status,
      table.dueDate,
    ),
    index("work_order_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("work_order_itemId_idx").on(table.itemId),
    index("work_order_siteId_idx").on(table.siteId),
    index("work_order_outputBinId_idx").on(table.outputBinId),
    index("work_order_parentWorkOrderId_idx").on(table.parentWorkOrderId),
    index("work_order_methodId_idx").on(table.methodId),
    index("work_order_customerId_idx").on(table.customerId),
    index("work_order_releasedBy_idx").on(table.releasedBy),
    index("work_order_completedBy_idx").on(table.completedBy),
    index("work_order_closedBy_idx").on(table.closedBy),
    index("work_order_cancelledBy_idx").on(table.cancelledBy),
    index("work_order_createdBy_idx").on(table.createdBy),
    foreignKey({
      name: "work_order_parent_work_order_id_fk",
      columns: [table.parentWorkOrderId],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    check(
      "work_order_status_check",
      sql`${table.status} in ('draft', 'released', 'in_progress', 'paused', 'completed', 'closed', 'cancelled') and (${table.status} = 'paused') = (${table.pausedFrom} is not null)`,
    ),
    check(
      "work_order_priority_check",
      sql`${table.priority} in ('low', 'normal', 'high', 'urgent')`,
    ),
    check(
      "work_order_deadline_type_check",
      sql`${table.deadlineType} in ('soft', 'hard')`,
    ),
    check(
      "work_order_quantity_check",
      sql`${table.quantity} > 0 and ${table.scrapAllowance} >= 0 and ${table.completedQuantity} >= 0 and ${table.scrappedQuantity} >= 0 and ${table.receivedQuantity} >= 0`,
    ),
    check(
      "work_order_dates_check",
      sql`${table.startDate} is null or ${table.dueDate} is null or ${table.startDate} <= ${table.dueDate}`,
    ),
  ],
);

const p4Order = () =>
  text("work_order_id")
    .notNull()
    .references(() => workOrderTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    });

export const WORK_ORDER_OPERATION_STATUSES = [
  // Waits for the operations before it.
  "waiting",
  "ready",
  "in_progress",
  "paused",
  "done",
  "cancelled",
] as const;
export type WorkOrderOperationStatus =
  (typeof WORK_ORDER_OPERATION_STATUSES)[number];

export type WorkOrderOperationTool = {
  itemId: string;
  number: string;
  name: string;
  quantity: string;
  note: string | null;
};
export type WorkOrderOperationParameter = {
  key: string;
  value: string;
  unit: string | null;
};

// The routing copied onto the order, and how far each operation is.
export const workOrderOperationTable = pgTable(
  "work_order_operation",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    position: integer("position").notNull().default(0),
    name: text("name").notNull(),
    type: text("type").$type<ItemOperationType>().notNull().default("process"),
    processId: text("process_id").references(() => processTable.id, {
      onUpdate: "cascade",
    }),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onUpdate: "cascade",
    }),
    workCenterText: text("work_center_text"),
    setupMinutes: numeric("setup_minutes", { precision: 12, scale: 3 })
      .notNull()
      .default("0"),
    runMinutes: numeric("run_minutes", { precision: 12, scale: 4 })
      .notNull()
      .default("0"),
    status: text("status")
      .$type<WorkOrderOperationStatus>()
      .notNull()
      .default("waiting"),
    // Pieces to finish here: the order's quantity with its allowance.
    targetQuantity: p3Quantity("target_quantity").notNull(),
    goodQuantity: p3Quantity("good_quantity").notNull().default("0"),
    scrappedQuantity: p3Quantity("scrapped_quantity").notNull().default("0"),
    reworkedQuantity: p3Quantity("reworked_quantity").notNull().default("0"),
    assigneeId: p3User("assignee_id"),
    // The order people set in a work center's queue; null: by priority and
    // due date. Moving a row writes only its own rank.
    dispatchRank: doublePrecision("dispatch_rank"),
    instruction: text("instruction"),
    tools: jsonb("tools")
      .$type<WorkOrderOperationTool[]>()
      .notNull()
      .default([]),
    parameters: jsonb("parameters")
      .$type<WorkOrderOperationParameter[]>()
      .notNull()
      .default([]),
    inspectionChecklistId: text("inspection_checklist_id").references(
      () => inspectionChecklistTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The published version it runs with.
    instructionVersionId: text("instruction_version_id").references(
      () => workInstructionVersionTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Its steps must be finished before the operation can be.
    instructionRequired: boolean("instruction_required")
      .notNull()
      .default(false),
    // The skill this operation asks for, copied from the routing.
    skillId: text("skill_id").references((): AnyPgColumn => skillTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Work sent back: the operation that has to be done again.
    reworkOfId: text("rework_of_id"),
    // The routing operation it was copied from; history only.
    methodOperationId: text("method_operation_id"),
    startedAt: p3Time("started_at"),
    finishedAt: p3Time("finished_at"),
    finishedBy: p3User("finished_by"),
    // Why it was finished below its target.
    shortReason: text("short_reason"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("work_order_operation_order_position_idx").on(
      table.workOrderId,
      table.position,
    ),
    // A work center's queue.
    index("work_order_operation_queue_idx").on(
      table.workspaceId,
      table.workCenterId,
      table.status,
      table.dispatchRank,
    ),
    index("work_order_operation_assignee_idx").on(
      table.assigneeId,
      table.status,
    ),
    index("work_order_operation_workCenterId_idx").on(table.workCenterId),
    index("work_order_operation_processId_idx").on(table.processId),
    index("work_order_operation_checklist_idx").on(table.inspectionChecklistId),
    index("work_order_operation_instruction_idx").on(
      table.instructionVersionId,
    ),
    index("work_order_operation_reworkOfId_idx").on(table.reworkOfId),
    index("work_order_operation_skillId_idx").on(table.skillId),
    index("work_order_operation_finishedBy_idx").on(table.finishedBy),
    foreignKey({
      name: "work_order_operation_rework_of_id_fk",
      columns: [table.reworkOfId],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    check(
      "work_order_operation_type_check",
      sql`${table.type} in ('process', 'assembly', 'inspection')`,
    ),
    check(
      "work_order_operation_status_check",
      sql`${table.status} in ('waiting', 'ready', 'in_progress', 'paused', 'done', 'cancelled')`,
    ),
    check(
      "work_order_operation_values_check",
      sql`${table.setupMinutes} >= 0 and ${table.runMinutes} >= 0 and ${table.targetQuantity} > 0 and ${table.goodQuantity} >= 0 and ${table.scrappedQuantity} >= 0 and ${table.reworkedQuantity} >= 0`,
    ),
  ],
);

const p4Operation = () =>
  text("operation_id")
    .notNull()
    .references(() => workOrderOperationTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    });

// The operation waits until the one it depends on is done.
export const workOrderDependencyTable = pgTable(
  "work_order_operation_dependency",
  {
    operationId: p4Operation(),
    dependsOnId: text("depends_on_id")
      .notNull()
      .references(() => workOrderOperationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
  },
  (table) => [
    primaryKey({
      name: "work_order_operation_dependency_pk",
      columns: [table.operationId, table.dependsOnId],
    }),
    index("work_order_operation_dependency_dependsOn_idx").on(
      table.dependsOnId,
    ),
    index("work_order_operation_dependency_workspaceId_idx").on(
      table.workspaceId,
    ),
    check(
      "work_order_operation_dependency_self_check",
      sql`${table.operationId} <> ${table.dependsOnId}`,
    ),
  ],
);

// The operation's typed steps, copied from the routing.
export const workOrderStepTable = pgTable(
  "work_order_step",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    operationId: p4Operation(),
    position: integer("position").notNull().default(0),
    kind: text("kind").$type<ItemOperationStepKind>().notNull(),
    label: text("label").notNull(),
    help: text("help"),
    required: boolean("required").notNull().default(false),
    min: p3Quantity("min"),
    max: p3Quantity("max"),
    unit: text("unit"),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("work_order_step_operation_position_idx").on(
      table.operationId,
      table.position,
    ),
    index("work_order_step_workspaceId_idx").on(table.workspaceId),
    check(
      "work_order_step_kind_check",
      sql`${table.kind} in ('pass_fail', 'number', 'text', 'photo', 'list')`,
    ),
  ],
);

export type StepAnswer = {
  value?: string | number | boolean;
  /** A record file of the work order or instruction. */
  fileId?: string;
};

// What was answered. The newest row of a step counts; older ones stay.
export const workOrderStepRecordTable = pgTable(
  "work_order_step_record",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    stepId: text("step_id")
      .notNull()
      .references(() => workOrderStepTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The unit it is about, on a serial order.
    lotId: p4Lot(),
    answer: jsonb("answer").$type<StepAnswer>().notNull(),
    // Null where nothing can fail (text, photo).
    passed: boolean("passed"),
    note: text("note"),
    recordedBy: p3User("recorded_by"),
    recordedAt: p3Time("recorded_at").defaultNow().notNull(),
  },
  (table) => [
    index("work_order_step_record_step_idx").on(table.stepId, table.recordedAt),
    index("work_order_step_record_lotId_idx").on(table.lotId),
    index("work_order_step_record_workspaceId_idx").on(table.workspaceId),
    index("work_order_step_record_recordedBy_idx").on(table.recordedBy),
  ],
);

export const WORK_ORDER_QUANTITY_KINDS = ["good", "scrap", "rework"] as const;
export type WorkOrderQuantityKind = (typeof WORK_ORDER_QUANTITY_KINDS)[number];

// Insert only. A correction is a new row with the opposite sign that names
// the one it takes back.
export const workOrderQuantityTable = pgTable(
  "work_order_quantity",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    operationId: p4Operation(),
    kind: text("kind").$type<WorkOrderQuantityKind>().notNull(),
    quantity: p3Quantity("quantity").notNull(),
    reasonId: text("reason_id").references(() => productionReasonTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // The unit or batch it is about.
    lotId: p4Lot(),
    note: text("note"),
    reversesId: text("reverses_id"),
    recordedBy: p3User("recorded_by"),
    recordedAt: p3Time("recorded_at").defaultNow().notNull(),
  },
  (table) => [
    index("work_order_quantity_operation_idx").on(
      table.operationId,
      table.recordedAt,
    ),
    index("work_order_quantity_order_idx").on(
      table.workOrderId,
      table.recordedAt,
    ),
    // Output and scrap over time, on the dashboard.
    index("work_order_quantity_workspace_recorded_idx").on(
      table.workspaceId,
      table.recordedAt,
    ),
    index("work_order_quantity_reasonId_idx").on(table.reasonId),
    index("work_order_quantity_lotId_idx").on(table.lotId),
    index("work_order_quantity_recordedBy_idx").on(table.recordedBy),
    uniqueIndex("work_order_quantity_reverses_unique").on(table.reversesId),
    foreignKey({
      name: "work_order_quantity_reverses_id_fk",
      columns: [table.reversesId],
      foreignColumns: [table.id],
    }).onDelete("cascade"),
    // A negative row always takes another one back. The link is not checked
    // here: a restored backup fills it in after the rows.
    check(
      "work_order_quantity_values_check",
      sql`${table.quantity} <> 0 and ${table.kind} in ('good', 'scrap', 'rework') and (${table.reversesId} is null or ${table.quantity} < 0)`,
    ),
  ],
);

export const WORK_ORDER_CONSUME_MODES = ["manual", "backflush"] as const;
export type WorkOrderConsumeMode = (typeof WORK_ORDER_CONSUME_MODES)[number];

// What the order needs. `issued` is kept with the stock documents that move
// it (issues less returns).
export const workOrderMaterialTable = pgTable(
  "work_order_material",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    operationId: text("operation_id").references(
      () => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    position: integer("position").notNull().default(0),
    itemId: p3Item().notNull(),
    // For one piece, in the component's own unit, without loss.
    quantityPer: p3Quantity("quantity_per").notNull(),
    scrapPercent: p3Percent("scrap_percent").notNull().default("0"),
    requiredQuantity: p3Quantity("required_quantity").notNull(),
    issuedQuantity: p3Quantity("issued_quantity").notNull().default("0"),
    // Where it is taken from; null: the item's usual bin.
    binId: p3OptionalBin("bin_id"),
    // backflush: taken by itself when pieces are completed.
    consume: text("consume")
      .$type<WorkOrderConsumeMode>()
      .notNull()
      .default("manual"),
    note: text("note"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("work_order_material_order_position_idx").on(
      table.workOrderId,
      table.position,
    ),
    // What is promised to open orders, per item.
    index("work_order_material_itemId_idx").on(table.itemId),
    index("work_order_material_operationId_idx").on(table.operationId),
    index("work_order_material_binId_idx").on(table.binId),
    index("work_order_material_workspaceId_idx").on(table.workspaceId),
    check(
      "work_order_material_values_check",
      sql`${table.quantityPer} > 0 and ${table.scrapPercent} >= 0 and ${table.scrapPercent} < 100 and ${table.requiredQuantity} >= 0 and ${table.issuedQuantity} >= 0`,
    ),
    check(
      "work_order_material_consume_check",
      sql`${table.consume} in ('manual', 'backflush')`,
    ),
  ],
);

export const WORK_ORDER_UNIT_STATUSES = [
  "planned",
  "in_progress",
  "completed",
  "scrapped",
] as const;
export type WorkOrderUnitStatus = (typeof WORK_ORDER_UNIT_STATUSES)[number];

// The serial units or batches an order makes. The lot exists from release,
// before any stock of it does, so a label can go on the part.
export const workOrderUnitTable = pgTable(
  "work_order_unit",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    lotId: p4Lot().notNull(),
    status: text("status")
      .$type<WorkOrderUnitStatus>()
      .notNull()
      .default("planned"),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("work_order_unit_lotId_unique").on(table.lotId),
    index("work_order_unit_order_position_idx").on(
      table.workOrderId,
      table.position,
    ),
    index("work_order_unit_workspaceId_idx").on(table.workspaceId),
    check(
      "work_order_unit_status_check",
      sql`${table.status} in ('planned', 'in_progress', 'completed', 'scrapped')`,
    ),
  ],
);

export const WORK_ORDER_COST_KINDS = [
  "labour",
  "machine",
  "overhead",
  "material",
  "other",
  // Outside work at its purchase line's price, from the receipt line.
  "outside",
  // Finished goods moved to stock, the rest at close, and a cancelled
  // order's leftovers: negative, they take cost out of the order.
  "output",
  "variance",
  "write_off",
] as const;
export type WorkOrderCostKind = (typeof WORK_ORDER_COST_KINDS)[number];
export const WORK_ORDER_COST_SOURCES = [
  "time_entry",
  "document_line",
  "manual",
  "close",
  "cancel",
] as const;
export type WorkOrderCostSource = (typeof WORK_ORDER_COST_SOURCES)[number];

// The order's cost ledger: insert only, read only with cost:read, and in a
// table of its own so no other read can carry money out. One writer:
// work-order-cost/ledger.ts. What the rows add up to is work in progress.
export const workOrderCostTable = pgTable(
  "work_order_cost",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    operationId: text("operation_id").references(
      () => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    kind: text("kind").$type<WorkOrderCostKind>().notNull(),
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    amount: p3Amount("amount").notNull(),
    currency: text("currency").notNull(),
    // Hours, or the item's own unit, and what one of them cost.
    quantity: p3Quantity("quantity"),
    unitCost: p3Price("unit_cost"),
    itemId: p3Item(),
    sourceType: text("source_type").$type<WorkOrderCostSource>().notNull(),
    sourceId: text("source_id"),
    note: text("note"),
    // Time priced with Costing rates kept in another currency: what one unit
    // of that currency was worth in this row's currency (exchange_rate).
    exchangeRate: numeric("exchange_rate", { precision: 20, scale: 10 }),
    reversesId: text("reverses_id"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("work_order_cost_order_idx").on(table.workOrderId, table.createdAt),
    index("work_order_cost_source_idx").on(table.sourceType, table.sourceId),
    index("work_order_cost_workspace_date_idx").on(
      table.workspaceId,
      table.entryDate,
    ),
    index("work_order_cost_operationId_idx").on(table.operationId),
    index("work_order_cost_itemId_idx").on(table.itemId),
    index("work_order_cost_createdBy_idx").on(table.createdBy),
    uniqueIndex("work_order_cost_reverses_unique").on(table.reversesId),
    foreignKey({
      name: "work_order_cost_reverses_id_fk",
      columns: [table.reversesId],
      foreignColumns: [table.id],
    }).onDelete("cascade"),
    check(
      "work_order_cost_kind_check",
      sql`${table.kind} in ('labour', 'machine', 'overhead', 'material', 'other', 'outside', 'output', 'variance', 'write_off')`,
    ),
    check(
      "work_order_cost_source_check",
      sql`${table.sourceType} in ('time_entry', 'document_line', 'manual', 'close', 'cancel')`,
    ),
  ],
);

export type WorkOrderEstimate = {
  operations: {
    operationId: string;
    setupMinutes: string;
    runMinutes: string;
    labour: string | null;
    machine: string | null;
    overhead: string | null;
  }[];
  materials: {
    materialId: string;
    quantity: string;
    /** Null: the item has no cost. */
    unitCost: string | null;
    amount: string | null;
  }[];
};

// What the order should cost, frozen at release. Read only with cost:read.
export const workOrderEstimateTable = pgTable(
  "work_order_estimate",
  {
    workOrderId: text("work_order_id")
      .primaryKey()
      .references(() => workOrderTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    currency: text("currency").notNull(),
    quantity: p3Quantity("quantity").notNull(),
    labour: p3Amount("labour").notNull(),
    machine: p3Amount("machine").notNull(),
    overhead: p3Amount("overhead").notNull(),
    material: p3Amount("material").notNull(),
    // Something had no rate or cost, so the figures are too low.
    incomplete: boolean("incomplete").notNull().default(false),
    detail: jsonb("detail").$type<WorkOrderEstimate>().notNull(),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("work_order_estimate_workspaceId_idx").on(table.workspaceId),
  ],
);

export const WORK_ORDER_RECORD_STATUSES = [
  "draft",
  "reviewed",
  "confirmed",
  "superseded",
] as const;
export type WorkOrderRecordStatus = (typeof WORK_ORDER_RECORD_STATUSES)[number];

// The production record: who made what, from which lots, checked how. A
// frozen copy with no costs in it. A correction is a new version.
export const workOrderRecordTable = pgTable(
  "work_order_record",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    version: integer("version").notNull(),
    status: text("status")
      .$type<WorkOrderRecordStatus>()
      .notNull()
      .default("draft"),
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
    correctionReason: text("correction_reason"),
    reviewedBy: p3User("reviewed_by"),
    reviewedAt: p3Time("reviewed_at"),
    confirmedBy: p3User("confirmed_by"),
    confirmedAt: p3Time("confirmed_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("work_order_record_version_unique").on(
      table.workOrderId,
      table.version,
    ),
    index("work_order_record_workspaceId_idx").on(table.workspaceId),
    index("work_order_record_reviewedBy_idx").on(table.reviewedBy),
    index("work_order_record_confirmedBy_idx").on(table.confirmedBy),
    index("work_order_record_createdBy_idx").on(table.createdBy),
    check(
      "work_order_record_status_check",
      sql`${table.status} in ('draft', 'reviewed', 'confirmed', 'superseded')`,
    ),
  ],
);

// ---- Work instructions in use ----
// A task with no work order can carry an instruction too.
export const workInstructionTaskTable = pgTable(
  "work_instruction_task",
  {
    taskId: text("task_id")
      .primaryKey()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    instructionId: text("instruction_id")
      .notNull()
      .references(() => workInstructionTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Its run must be finished before the task can be completed.
    required: boolean("required").notNull().default(false),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("work_instruction_task_instructionId_idx").on(table.instructionId),
    index("work_instruction_task_workspaceId_idx").on(table.workspaceId),
    index("work_instruction_task_createdBy_idx").on(table.createdBy),
  ],
);

// One time through an instruction, for an operation or a task.
export const workInstructionRunTable = pgTable(
  "work_instruction_run",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    versionId: text("version_id")
      .notNull()
      .references(() => workInstructionVersionTable.id, {
        onUpdate: "cascade",
      }),
    operationId: text("operation_id").references(
      () => workOrderOperationTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    taskId: text("task_id").references(() => taskTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    lotId: p4Lot(),
    startedBy: p3User("started_by"),
    startedAt: p3Time("started_at").defaultNow().notNull(),
    finishedBy: p3User("finished_by"),
    finishedAt: p3Time("finished_at"),
    // Finished with a required check unanswered, and why.
    overrideReason: text("override_reason"),
  },
  (table) => [
    index("work_instruction_run_versionId_idx").on(table.versionId),
    index("work_instruction_run_operationId_idx").on(table.operationId),
    index("work_instruction_run_taskId_idx").on(table.taskId),
    index("work_instruction_run_lotId_idx").on(table.lotId),
    index("work_instruction_run_workspaceId_idx").on(table.workspaceId),
    index("work_instruction_run_startedBy_idx").on(table.startedBy),
    index("work_instruction_run_finishedBy_idx").on(table.finishedBy),
    check(
      "work_instruction_run_target_check",
      sql`(${table.operationId} is null) <> (${table.taskId} is null)`,
    ),
  ],
);

export const workInstructionStepRecordTable = pgTable(
  "work_instruction_step_record",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    runId: text("run_id")
      .notNull()
      .references(() => workInstructionRunTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    stepId: text("step_id")
      .notNull()
      .references(() => workInstructionStepTable.id, { onUpdate: "cascade" }),
    // Null: read and confirmed, nothing to answer.
    answer: jsonb("answer").$type<StepAnswer>(),
    passed: boolean("passed"),
    note: text("note"),
    recordedBy: p3User("recorded_by"),
    recordedAt: p3Time("recorded_at").defaultNow().notNull(),
  },
  (table) => [
    index("work_instruction_step_record_run_idx").on(
      table.runId,
      table.recordedAt,
    ),
    index("work_instruction_step_record_stepId_idx").on(table.stepId),
    index("work_instruction_step_record_workspaceId_idx").on(table.workspaceId),
    index("work_instruction_step_record_recordedBy_idx").on(table.recordedBy),
  ],
);

// Customers, Sales, Service, People, Scheduling and machine signals. Same
// rules as phases 3 and 4: quantities are numeric(18, 6) in the item's own
// unit, prices numeric(18, 6) and totals numeric(18, 4) in one currency per
// document, history is append-only, and references history needs use
// "no action".
const p5Date = (name: string) => date(name, { mode: "string" });

/** A name and postal address, copied onto a document when it is fixed. */
export type PostalAddress = {
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  region: string | null;
  postalCode: string | null;
  country: string | null;
};

// ---- Customers ----
// Shared by Sales and Service: open while either app is on.
export const CUSTOMER_STATUSES = [
  "prospect",
  "active",
  "on_hold",
  "inactive",
] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

// Prices per item, with quantity breaks. A customer uses its own list, else
// the list of its type, else the default list (the items' standard prices).
export const priceListTable = pgTable(
  "price_list",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    currency: text("currency").notNull(),
    // The items' own sale prices; one list per workspace and currency.
    isDefault: boolean("is_default").notNull().default(false),
    customerType: text("customer_type"),
    validFrom: p5Date("valid_from"),
    validTo: p5Date("valid_to"),
    active: boolean("active").notNull().default(true),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("price_list_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    uniqueIndex("price_list_default_unique")
      .on(table.workspaceId, table.currency)
      .where(sql`${table.isDefault}`),
    index("price_list_createdBy_idx").on(table.createdBy),
    check(
      "price_list_dates_check",
      sql`${table.validFrom} is null or ${table.validTo} is null or ${table.validFrom} <= ${table.validTo}`,
    ),
  ],
);

export const priceListItemTable = pgTable(
  "price_list_item",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    priceListId: text("price_list_id")
      .notNull()
      .references(() => priceListTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The price from this quantity up, per item unit.
    minQuantity: p3Quantity("min_quantity").notNull().default("1"),
    unitPrice: p3Price("unit_price").notNull(),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("price_list_item_break_unique").on(
      table.priceListId,
      table.itemId,
      table.minQuantity,
    ),
    index("price_list_item_itemId_idx").on(table.itemId),
    index("price_list_item_workspaceId_idx").on(table.workspaceId),
    index("price_list_item_updatedBy_idx").on(table.updatedBy),
    check(
      "price_list_item_values_check",
      sql`${table.minQuantity} > 0 and ${table.unitPrice} >= 0`,
    ),
  ],
);

export const customerTable = pgTable(
  "customer",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    name: text("name").notNull(),
    status: text("status").$type<CustomerStatus>().notNull().default("active"),
    // A free label price lists and sales rules can name: "Distributor".
    type: text("type"),
    ownerId: p3User("owner_id"),
    currency: text("currency").notNull(),
    paymentTerms: text("payment_terms"),
    // Days until an invoice is due; null: the Sales setting.
    paymentDays: integer("payment_days"),
    // How goods usually travel to this customer.
    shippingMethod: text("shipping_method"),
    incoterm: text("incoterm").$type<Incoterm>(),
    carrier: text("carrier"),
    priceListId: text("price_list_id").references(() => priceListTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    email: text("email"),
    phone: text("phone"),
    website: text("website"),
    taxId: text("tax_id"),
    // Tax put on new documents, in percent; 0 puts none.
    taxPercent: p3Percent("tax_percent").notNull().default("0"),
    notes: text("notes"),
    externalRef: text("external_ref"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("customer_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    uniqueIndex("customer_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("customer_ownerId_idx").on(table.ownerId),
    index("customer_priceListId_idx").on(table.priceListId),
    index("customer_createdBy_idx").on(table.createdBy),
    index("customer_updatedBy_idx").on(table.updatedBy),
    check(
      "customer_status_check",
      sql`${table.status} in ('prospect', 'active', 'on_hold', 'inactive')`,
    ),
    check(
      "customer_values_check",
      sql`${table.taxPercent} between 0 and 100 and (${table.paymentDays} is null or ${table.paymentDays} between 0 and 365)`,
    ),
  ],
);

/** Belongs to the customer and goes with it. */
const p5OwnCustomer = () =>
  text("customer_id")
    .notNull()
    .references(() => customerTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    });
/** Named by a document: a customer with documents can't be deleted. */
const p5Customer = () =>
  text("customer_id").references(() => customerTable.id, {
    onUpdate: "cascade",
  });

export const CUSTOMER_CONTACT_ROLES = [
  "buyer",
  "engineering",
  "accounts",
  "receiving",
  "service",
  "other",
] as const;
export type CustomerContactRole = (typeof CUSTOMER_CONTACT_ROLES)[number];

export const customerContactTable = pgTable(
  "customer_contact",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    customerId: p5OwnCustomer(),
    name: text("name").notNull(),
    email: text("email"),
    phone: text("phone"),
    role: text("role").$type<CustomerContactRole>().notNull().default("buyer"),
    isPrimary: boolean("is_primary").notNull().default(false),
    notes: text("notes"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("customer_contact_customerId_idx").on(table.customerId),
    index("customer_contact_workspaceId_idx").on(table.workspaceId),
    uniqueIndex("customer_contact_primary_unique")
      .on(table.customerId)
      .where(sql`${table.isPrimary}`),
    check(
      "customer_contact_role_check",
      sql`${table.role} in ('buyer', 'engineering', 'accounts', 'receiving', 'service', 'other')`,
    ),
  ],
);
const p5Contact = () =>
  text("contact_id").references(() => customerContactTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });

export const customerSiteTable = pgTable(
  "customer_site",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    customerId: p5OwnCustomer(),
    name: text("name").notNull(),
    line1: text("line1"),
    line2: text("line2"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postal_code"),
    country: text("country"),
    isShipTo: boolean("is_ship_to").notNull().default(false),
    isBillTo: boolean("is_bill_to").notNull().default(false),
    notes: text("notes"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("customer_site_customerId_idx").on(table.customerId),
    index("customer_site_workspaceId_idx").on(table.workspaceId),
    // The address new documents start with.
    uniqueIndex("customer_site_ship_to_unique")
      .on(table.customerId)
      .where(sql`${table.isShipTo}`),
    uniqueIndex("customer_site_bill_to_unique")
      .on(table.customerId)
      .where(sql`${table.isBillTo}`),
  ],
);
const p5CustomerSite = (name: string) =>
  text(name).references(() => customerSiteTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });

// The customer's own number and name for an item, printed on its documents.
export const customerItemTable = pgTable(
  "customer_item",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    customerId: p5OwnCustomer(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    partNumber: text("part_number").notNull(),
    description: text("description"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("customer_item_unique").on(table.customerId, table.itemId),
    index("customer_item_itemId_idx").on(table.itemId),
    index("customer_item_workspaceId_idx").on(table.workspaceId),
  ],
);

export const CUSTOMER_FILE_KINDS = ["task_attachment", "record_file"] as const;
export type CustomerFileKind = (typeof CUSTOMER_FILE_KINDS)[number];

// Files someone marked "share with customer". The customer portal and the
// status pages serve these and no others, and only images and PDFs.
export const customerSharedFileTable = pgTable(
  "customer_shared_file",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    customerId: p5OwnCustomer(),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    fileKind: text("file_kind").$type<CustomerFileKind>().notNull(),
    fileId: text("file_id").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("customer_shared_file_unique").on(
      table.recordType,
      table.recordId,
      table.fileKind,
      table.fileId,
    ),
    index("customer_shared_file_customerId_idx").on(table.customerId),
    index("customer_shared_file_workspaceId_idx").on(table.workspaceId),
    index("customer_shared_file_file_idx").on(table.fileKind, table.fileId),
    index("customer_shared_file_createdBy_idx").on(table.createdBy),
    check(
      "customer_shared_file_kind_check",
      sql`${table.fileKind} in ('task_attachment', 'record_file')`,
    ),
  ],
);

// ---- Sales ----
export const salesSettingsTable = pgTable(
  "sales_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    quoteValidDays: integer("quote_valid_days").notNull().default(30),
    quoteTerms: text("quote_terms"),
    orderTerms: text("order_terms"),
    invoiceTerms: text("invoice_terms"),
    paymentDays: integer("payment_days").notNull().default(30),
    // Customers may accept or decline a quote on its page; off: they only
    // read it, and someone records the answer.
    onlineAnswers: boolean("online_answers").notNull().default(true),
    // Invoicing more than was ordered: as for over-shipment.
    overInvoiceTolerancePct: p3Percent("over_invoice_tolerance_pct")
      .notNull()
      .default("0"),
    overInvoiceWithin: text("over_invoice_within")
      .$type<WithinToleranceMode>()
      .notNull()
      .default("warn"),
    requireCustomerPo: boolean("require_customer_po").notNull().default(false),
    requirePromisedDate: boolean("require_promised_date")
      .notNull()
      .default(false),
    // Where opportunities, work made from order lines, and approval tasks go.
    pipelineProjectId: p3Project("pipeline_project_id"),
    workProjectId: p3Project("work_project_id"),
    approvalProjectId: p3Project("approval_project_id"),
    shareLinkDays: integer("share_link_days").notNull().default(30),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("sales_settings_pipelineProjectId_idx").on(table.pipelineProjectId),
    index("sales_settings_workProjectId_idx").on(table.workProjectId),
    index("sales_settings_approvalProjectId_idx").on(table.approvalProjectId),
    index("sales_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "sales_settings_values_check",
      sql`${table.quoteValidDays} between 1 and 365 and ${table.paymentDays} between 0 and 365 and ${table.shareLinkDays} between 1 and 365 and ${table.overInvoiceTolerancePct} between 0 and 100 and ${table.overInvoiceWithin} in ('warn', 'silent')`,
    ),
  ],
);

export const SALES_REASON_KINDS = ["no_quote", "lost"] as const;
export type SalesReasonKind = (typeof SALES_REASON_KINDS)[number];

export const salesReasonTable = pgTable(
  "sales_reason",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    kind: text("kind").$type<SalesReasonKind>().notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("sales_reason_workspace_name_unique").on(
      table.workspaceId,
      table.kind,
      sql`lower(${table.name})`,
    ),
    check(
      "sales_reason_kind_check",
      sql`${table.kind} in ('no_quote', 'lost')`,
    ),
  ],
);
const p5Reason = (name: string) =>
  text(name).references(() => salesReasonTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });

export const OPPORTUNITY_OUTCOMES = ["open", "won", "lost"] as const;
export type OpportunityOutcome = (typeof OPPORTUNITY_OUTCOMES)[number];

// What a task is when it is a sales opportunity. The task keeps the title,
// owner, stage (its column), dates, comments and files.
export const salesOpportunityTable = pgTable(
  "sales_opportunity",
  {
    taskId: text("task_id")
      .primaryKey()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    customerId: p5Customer(),
    contactId: p5Contact(),
    value: p3Amount("value"),
    currency: text("currency").notNull(),
    expectedCloseOn: p5Date("expected_close_on"),
    outcome: text("outcome")
      .$type<OpportunityOutcome>()
      .notNull()
      .default("open"),
    lostReasonId: p5Reason("lost_reason_id"),
    lostNote: text("lost_note"),
    closedAt: p3Time("closed_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("sales_opportunity_workspace_outcome_idx").on(
      table.workspaceId,
      table.outcome,
      table.expectedCloseOn,
    ),
    index("sales_opportunity_customerId_idx").on(table.customerId),
    index("sales_opportunity_contactId_idx").on(table.contactId),
    index("sales_opportunity_lostReasonId_idx").on(table.lostReasonId),
    index("sales_opportunity_createdBy_idx").on(table.createdBy),
    check(
      "sales_opportunity_outcome_check",
      sql`${table.outcome} in ('open', 'won', 'lost') and (${table.outcome} = 'open') = (${table.closedAt} is null)`,
    ),
  ],
);

export const SALES_LINE_KINDS = ["item", "charge"] as const;
export type SalesLineKind = (typeof SALES_LINE_KINDS)[number];

export const SALES_QUOTE_STATUSES = [
  "draft",
  "sent",
  // Every quoted line was taken, or only some of them.
  "accepted",
  "partly_accepted",
  "lost",
  "expired",
  "cancelled",
  // A newer revision took its place.
  "replaced",
] as const;
export type SalesQuoteStatus = (typeof SALES_QUOTE_STATUSES)[number];

export const salesQuoteTable = pgTable(
  "sales_quote",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    // Every revision keeps the number; the first is revision 0.
    number: text("number").notNull(),
    revision: integer("revision").notNull().default(0),
    customerId: p5Customer().notNull(),
    contactId: p5Contact(),
    shipToId: p5CustomerSite("ship_to_id"),
    billToId: p5CustomerSite("bill_to_id"),
    // The customer's own reference for its request.
    reference: text("reference"),
    ownerId: p3User("owner_id"),
    status: text("status").$type<SalesQuoteStatus>().notNull().default("draft"),
    // Valid through this day, in the workspace's time zone.
    expiresOn: p5Date("expires_on"),
    currency: text("currency").notNull(),
    // One unit of `currency` in the company currency, kept when the
    // document is made or its currency changes; null: the same currency.
    exchangeRate: p3Factor("exchange_rate"),
    taxPercent: p3Percent("tax_percent").notNull().default("0"),
    terms: text("terms"),
    customerNotes: text("customer_notes"),
    internalNotes: text("internal_notes"),
    // The pipeline task, and the request it came from.
    opportunityTaskId: p3Task("opportunity_task_id"),
    requestTaskId: p3Task("request_task_id"),
    // What the customer was sent: later edits elsewhere never change it.
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
    sentBy: p3User("sent_by"),
    sentAt: p3Time("sent_at"),
    answeredAt: p3Time("answered_at"),
    answeredByName: text("answered_by_name"),
    answeredByEmail: text("answered_by_email"),
    // Null when the customer answered by itself on the quote page.
    answerRecordedBy: p3User("answer_recorded_by"),
    answerNote: text("answer_note"),
    customerPo: text("customer_po"),
    lostReasonId: p5Reason("lost_reason_id"),
    lostNote: text("lost_note"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("sales_quote_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
      table.revision,
    ),
    index("sales_quote_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.expiresOn,
    ),
    index("sales_quote_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("sales_quote_customerId_idx").on(table.customerId, table.status),
    index("sales_quote_contactId_idx").on(table.contactId),
    index("sales_quote_shipToId_idx").on(table.shipToId),
    index("sales_quote_billToId_idx").on(table.billToId),
    index("sales_quote_ownerId_idx").on(table.ownerId),
    index("sales_quote_opportunityTaskId_idx").on(table.opportunityTaskId),
    index("sales_quote_requestTaskId_idx").on(table.requestTaskId),
    index("sales_quote_lostReasonId_idx").on(table.lostReasonId),
    index("sales_quote_sentBy_idx").on(table.sentBy),
    index("sales_quote_answerRecordedBy_idx").on(table.answerRecordedBy),
    index("sales_quote_createdBy_idx").on(table.createdBy),
    index("sales_quote_updatedBy_idx").on(table.updatedBy),
    check(
      "sales_quote_status_check",
      sql`${table.status} in ('draft', 'sent', 'accepted', 'partly_accepted', 'lost', 'expired', 'cancelled', 'replaced')`,
    ),
    check(
      "sales_quote_values_check",
      sql`${table.revision} >= 0 and ${table.taxPercent} between 0 and 100`,
    ),
  ],
);

export const salesQuoteLineTable = pgTable(
  "sales_quote_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    quoteId: text("quote_id")
      .notNull()
      .references(() => salesQuoteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    // A charge is a one-off amount: tooling, setup, freight.
    kind: text("kind").$type<SalesLineKind>().notNull().default("item"),
    itemId: p3Item(),
    description: text("description").notNull(),
    customerPartNumber: text("customer_part_number"),
    unitId: p3Unit("unit_id"),
    // Set when we won't quote it.
    noQuote: boolean("no_quote").notNull().default(false),
    noQuoteReasonId: p5Reason("no_quote_reason_id"),
    // What one costs us, typed or taken from the item; needs cost:read.
    unitCost: p3Price("unit_cost"),
    // The line's tax code and a copy of its rate; null: the
    // document's own tax percent.
    taxCodeId: text("tax_code_id").references(() => taxCodeTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    taxRate: p3Percent("tax_rate"),
    note: text("note"),
    internalNote: text("internal_note"),
    // The break the customer took; null with the quote answered: declined.
    acceptedBreakId: text("accepted_break_id"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("sales_quote_line_quote_idx").on(table.quoteId, table.position),
    index("sales_quote_line_workspaceId_idx").on(table.workspaceId),
    index("sales_quote_line_itemId_idx").on(table.itemId),
    index("sales_quote_line_unitId_idx").on(table.unitId),
    index("sales_quote_line_reasonId_idx").on(table.noQuoteReasonId),
    index("sales_quote_line_taxCodeId_idx").on(table.taxCodeId),
    check(
      "sales_quote_line_kind_check",
      sql`${table.kind} in ('item', 'charge')`,
    ),
  ],
);

// A line's price at one quantity. A charge has one, at quantity 1.
export const salesQuoteBreakTable = pgTable(
  "sales_quote_break",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    lineId: text("line_id")
      .notNull()
      .references(() => salesQuoteLineTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    quantity: p3Quantity("quantity").notNull(),
    unitPrice: p3Price("unit_price").notNull(),
    discountPercent: p3Percent("discount_percent").notNull().default("0"),
    leadTimeDays: integer("lead_time_days"),
    // Where the price came from: "manual", or the price list's name.
    priceSource: text("price_source"),
    // The pricing rule that set the price, and its trace in words
    // ("Distributor rule, -8%").
    pricingRuleId: text("pricing_rule_id").references(
      () => pricingRuleTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    priceTrace: text("price_trace"),
    // The cost roll-up at this quantity (needs cost:read) and the
    // markup that gave the price.
    unitCost: p3Price("unit_cost"),
    costBreakdown: jsonb("cost_breakdown").$type<{
      material: string;
      operations: string;
      outside: string;
    }>(),
    markupPercent: p3Percent("markup_percent"),
    // The markup on each part of the cost when they differ; markupPercent
    // then holds what the price comes to over the whole cost.
    markups: jsonb("markups").$type<{
      material: string;
      operations: string;
      outside: string;
    }>(),
  },
  (table) => [
    uniqueIndex("sales_quote_break_quantity_unique").on(
      table.lineId,
      table.quantity,
    ),
    index("sales_quote_break_workspaceId_idx").on(table.workspaceId),
    index("sales_quote_break_pricingRuleId_idx").on(table.pricingRuleId),
    check(
      "sales_quote_break_values_check",
      sql`${table.quantity} > 0 and ${table.unitPrice} >= 0 and ${table.discountPercent} between 0 and 100 and (${table.leadTimeDays} is null or ${table.leadTimeDays} >= 0)`,
    ),
  ],
);

export const SALES_ORDER_STATUSES = [
  "draft",
  "in_approval",
  "open",
  "partly_shipped",
  "shipped",
  "closed",
  "cancelled",
] as const;
export type SalesOrderStatus = (typeof SALES_ORDER_STATUSES)[number];

export const salesOrderTable = pgTable(
  "sales_order",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    customerId: p5Customer().notNull(),
    contactId: p5Contact(),
    shipToId: p5CustomerSite("ship_to_id"),
    billToId: p5CustomerSite("bill_to_id"),
    // Copied when the order is confirmed.
    shipTo: jsonb("ship_to").$type<PostalAddress>(),
    billTo: jsonb("bill_to").$type<PostalAddress>(),
    customerPo: text("customer_po"),
    quoteId: text("quote_id").references(() => salesQuoteTable.id, {
      onUpdate: "cascade",
    }),
    ownerId: p3User("owner_id"),
    // From open on, partly_shipped and shipped follow the lines' counters.
    status: text("status").$type<SalesOrderStatus>().notNull().default("draft"),
    currency: text("currency").notNull(),
    // The rate to the company currency, as on the quote.
    exchangeRate: p3Factor("exchange_rate"),
    taxPercent: p3Percent("tax_percent").notNull().default("0"),
    orderDate: p5Date("order_date"),
    promisedDate: p5Date("promised_date"),
    // The site it ships from.
    siteId: p3Site(),
    terms: text("terms"),
    // How the goods travel; the customer's when the order was made.
    shippingMethod: text("shipping_method"),
    incoterm: text("incoterm").$type<Incoterm>(),
    carrier: text("carrier"),
    customerNotes: text("customer_notes"),
    internalNotes: text("internal_notes"),
    // The task its approval runs on, the request, and the total approved.
    taskId: p3Task("task_id"),
    approvalRequestId: text("approval_request_id").references(
      () => taskApprovalRequestTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    approvedTotal: p3Amount("approved_total"),
    confirmedBy: p3User("confirmed_by"),
    confirmedAt: p3Time("confirmed_at"),
    closedBy: p3User("closed_by"),
    closedAt: p3Time("closed_at"),
    cancelledBy: p3User("cancelled_by"),
    cancelledAt: p3Time("cancelled_at"),
    cancelReason: text("cancel_reason"),
    // The last confirmation emailed to the customer.
    emailedAt: p3Time("emailed_at"),
    emailedTo: text("emailed_to"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("sales_order_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("sales_order_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.promisedDate,
    ),
    index("sales_order_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("sales_order_customerId_idx").on(table.customerId, table.status),
    // One order per quote; an order that was cancelled frees it.
    uniqueIndex("sales_order_quote_unique")
      .on(table.quoteId)
      .where(
        sql`${table.quoteId} is not null and ${table.status} <> 'cancelled'`,
      ),
    index("sales_order_quoteId_idx").on(table.quoteId),
    index("sales_order_contactId_idx").on(table.contactId),
    index("sales_order_shipToId_idx").on(table.shipToId),
    index("sales_order_billToId_idx").on(table.billToId),
    index("sales_order_ownerId_idx").on(table.ownerId),
    index("sales_order_siteId_idx").on(table.siteId),
    index("sales_order_taskId_idx").on(table.taskId),
    index("sales_order_approvalRequestId_idx").on(table.approvalRequestId),
    index("sales_order_confirmedBy_idx").on(table.confirmedBy),
    index("sales_order_closedBy_idx").on(table.closedBy),
    index("sales_order_cancelledBy_idx").on(table.cancelledBy),
    index("sales_order_createdBy_idx").on(table.createdBy),
    index("sales_order_updatedBy_idx").on(table.updatedBy),
    check(
      "sales_order_status_check",
      sql`${table.status} in ('draft', 'in_approval', 'open', 'partly_shipped', 'shipped', 'closed', 'cancelled')`,
    ),
    check(
      "sales_order_values_check",
      sql`${table.taxPercent} between 0 and 100`,
    ),
  ],
);

export const SALES_FULFILMENTS = ["stock", "make", "buy"] as const;
export type SalesFulfilment = (typeof SALES_FULFILMENTS)[number];

export const salesOrderLineTable = pgTable(
  "sales_order_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    orderId: text("order_id")
      .notNull()
      .references(() => salesOrderTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    kind: text("kind").$type<SalesLineKind>().notNull().default("item"),
    itemId: p3Item(),
    description: text("description").notNull(),
    customerPartNumber: text("customer_part_number"),
    unitId: p3Unit("unit_id"),
    quantity: p3Quantity("quantity").notNull(),
    // Kept in the transaction of each shipment and invoice. A charge is
    // never shipped.
    shippedQuantity: p3Quantity("shipped_quantity").notNull().default("0"),
    invoicedQuantity: p3Quantity("invoiced_quantity").notNull().default("0"),
    unitPrice: p3Price("unit_price").notNull(),
    discountPercent: p3Percent("discount_percent").notNull().default("0"),
    priceSource: text("price_source"),
    // Pricing rule trace, and the tax code with a copy of its rate.
    pricingRuleId: text("pricing_rule_id").references(
      () => pricingRuleTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    priceTrace: text("price_trace"),
    taxCodeId: text("tax_code_id").references(() => taxCodeTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    taxRate: p3Percent("tax_rate"),
    promisedDate: p5Date("promised_date"),
    fulfilment: text("fulfilment")
      .$type<SalesFulfilment>()
      .notNull()
      .default("stock"),
    quoteLineId: text("quote_line_id").references(
      () => salesQuoteLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    note: text("note"),
    // Nothing more of it will ship, though less was shipped than ordered.
    closedShortAt: p3Time("closed_short_at"),
    closedShortReason: text("closed_short_reason"),
    // The due date somebody was told was missed; a new date tells again.
    lateNotifiedFor: p5Date("late_notified_for"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("sales_order_line_order_idx").on(table.orderId, table.position),
    index("sales_order_line_workspaceId_idx").on(table.workspaceId),
    index("sales_order_line_itemId_idx").on(table.itemId),
    index("sales_order_line_unitId_idx").on(table.unitId),
    index("sales_order_line_quoteLineId_idx").on(table.quoteLineId),
    index("sales_order_line_pricingRuleId_idx").on(table.pricingRuleId),
    index("sales_order_line_taxCodeId_idx").on(table.taxCodeId),
    check(
      "sales_order_line_values_check",
      sql`${table.kind} in ('item', 'charge') and ${table.fulfilment} in ('stock', 'make', 'buy') and ${table.quantity} > 0 and ${table.shippedQuantity} >= 0 and ${table.invoicedQuantity} >= 0 and ${table.unitPrice} >= 0 and ${table.discountPercent} between 0 and 100`,
    ),
  ],
);

// The tasks and work orders that make an order line.
export const salesOrderWorkTable = pgTable(
  "sales_order_work",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    lineId: text("line_id")
      .notNull()
      .references(() => salesOrderLineTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // A work order's own task, or a plain task.
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workOrderId: text("work_order_id").references(() => workOrderTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    quantity: p3Quantity("quantity").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("sales_order_work_lineId_idx").on(table.lineId),
    uniqueIndex("sales_order_work_taskId_unique").on(table.taskId),
    index("sales_order_work_workOrderId_idx").on(table.workOrderId),
    index("sales_order_work_workspaceId_idx").on(table.workspaceId),
    index("sales_order_work_createdBy_idx").on(table.createdBy),
    check("sales_order_work_quantity_check", sql`${table.quantity} > 0`),
  ],
);

export const SALES_INVOICE_STATUSES = [
  "draft",
  "sent",
  "paid",
  "voided",
] as const;
export type SalesInvoiceStatus = (typeof SALES_INVOICE_STATUSES)[number];

// A plain invoice: no ledger, no payments in parts. Sent and paid are marked
// by hand; a mistake is voided and made again.
export const salesInvoiceTable = pgTable(
  "sales_invoice",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    customerId: p5Customer().notNull(),
    contactId: p5Contact(),
    billToId: p5CustomerSite("bill_to_id"),
    billTo: jsonb("bill_to").$type<PostalAddress>(),
    // What it bills: an order, a service job, or neither.
    orderId: text("order_id").references(() => salesOrderTable.id, {
      onUpdate: "cascade",
    }),
    serviceJobId: text("service_job_id").references(
      (): AnyPgColumn => serviceJobTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    customerPo: text("customer_po"),
    // A credit note gives money back (made from a customer return);
    // its lines carry negative prices, so sums of documents just add up.
    kind: text("kind")
      .$type<"invoice" | "credit_note">()
      .notNull()
      .default("invoice"),
    status: text("status")
      .$type<SalesInvoiceStatus>()
      .notNull()
      .default("draft"),
    currency: text("currency").notNull(),
    // The rate to the company currency, as on the quote.
    exchangeRate: p3Factor("exchange_rate"),
    taxPercent: p3Percent("tax_percent").notNull().default("0"),
    // The one date of the invoice, chosen by a person and never restamped.
    invoiceDate: p5Date("invoice_date").notNull(),
    dueDate: p5Date("due_date").notNull(),
    terms: text("terms"),
    customerNotes: text("customer_notes"),
    sentBy: p3User("sent_by"),
    sentAt: p3Time("sent_at"),
    // What the customer was sent: later edits elsewhere never change it.
    snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
    emailedAt: p3Time("emailed_at"),
    emailedTo: text("emailed_to"),
    // When the daily job told people it is overdue; each invoice once.
    overdueNoticedAt: p3Time("overdue_noticed_at"),
    paidOn: p5Date("paid_on"),
    paidNote: text("paid_note"),
    voidedBy: p3User("voided_by"),
    voidedAt: p3Time("voided_at"),
    voidReason: text("void_reason"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("sales_invoice_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("sales_invoice_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.dueDate,
    ),
    index("sales_invoice_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("sales_invoice_customerId_idx").on(table.customerId, table.status),
    index("sales_invoice_contactId_idx").on(table.contactId),
    index("sales_invoice_billToId_idx").on(table.billToId),
    index("sales_invoice_orderId_idx").on(table.orderId),
    index("sales_invoice_serviceJobId_idx").on(table.serviceJobId),
    index("sales_invoice_sentBy_idx").on(table.sentBy),
    index("sales_invoice_voidedBy_idx").on(table.voidedBy),
    index("sales_invoice_createdBy_idx").on(table.createdBy),
    index("sales_invoice_updatedBy_idx").on(table.updatedBy),
    check(
      "sales_invoice_status_check",
      sql`${table.status} in ('draft', 'sent', 'paid', 'voided') and (${table.status} <> 'paid' or ${table.paidOn} is not null)`,
    ),
    check(
      "sales_invoice_values_check",
      sql`${table.taxPercent} between 0 and 100 and ${table.dueDate} >= ${table.invoiceDate}`,
    ),
    check(
      "sales_invoice_kind_check",
      sql`${table.kind} in ('invoice', 'credit_note')`,
    ),
  ],
);

export const salesInvoiceLineTable = pgTable(
  "sales_invoice_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => salesInvoiceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    // Several invoice lines may bill one order line; they are added up
    // before the line counts as invoiced.
    orderLineId: text("order_line_id").references(
      () => salesOrderLineTable.id,
      { onUpdate: "cascade" },
    ),
    itemId: p3Item(),
    description: text("description").notNull(),
    customerPartNumber: text("customer_part_number"),
    quantity: p3Quantity("quantity").notNull(),
    unitId: p3Unit("unit_id"),
    unitPrice: p3Price("unit_price").notNull(),
    discountPercent: p3Percent("discount_percent").notNull().default("0"),
    // The tax code and a copy of its rate; null: the invoice's own.
    taxCodeId: text("tax_code_id").references(() => taxCodeTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    taxRate: p3Percent("tax_rate"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("sales_invoice_line_invoice_idx").on(table.invoiceId, table.position),
    index("sales_invoice_line_orderLineId_idx").on(table.orderLineId),
    index("sales_invoice_line_taxCodeId_idx").on(table.taxCodeId),
    index("sales_invoice_line_itemId_idx").on(table.itemId),
    index("sales_invoice_line_unitId_idx").on(table.unitId),
    index("sales_invoice_line_workspaceId_idx").on(table.workspaceId),
    check(
      "sales_invoice_line_values_check",
      sql`${table.quantity} > 0 and ${table.discountPercent} between 0 and 100`,
    ),
  ],
);

// A billable cost row (time or an expense) a billing run put on a draft
// invoice. The ledger row itself never changes; deleting or voiding the
// invoice frees the row to be billed again.
export const billedCostTable = pgTable(
  "billed_cost",
  {
    costEntryId: text("cost_entry_id")
      .primaryKey()
      .references(() => costEntryTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => salesInvoiceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("billed_cost_invoiceId_idx").on(table.invoiceId),
    index("billed_cost_workspaceId_idx").on(table.workspaceId),
    index("billed_cost_createdBy_idx").on(table.createdBy),
  ],
);

// ---- Service ----
export const serviceSettingsTable = pgTable(
  "service_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    // Where the task of a new job goes.
    jobProjectId: p3Project("job_project_id"),
    labourWarrantyMonths: integer("labour_warranty_months")
      .notNull()
      .default(12),
    partsWarrantyMonths: integer("parts_warranty_months").notNull().default(12),
    // A shipped serial number becomes a customer unit.
    createUnitsOnShipment: boolean("create_units_on_shipment")
      .notNull()
      .default(true),
    // Per hour; what a job starts with.
    defaultBillRate: p3Price("default_bill_rate"),
    estimateTerms: text("estimate_terms"),
    // One email to the contact when a job starts, waits or is done.
    emailCustomers: boolean("email_customers").notNull().default(false),
    shareLinkDays: integer("share_link_days").notNull().default(90),
    // Stocked parts leave stock when used, or all at once when the
    // job is finished (from the technician's van).
    issuePartsOn: text("issue_parts_on")
      .$type<"use" | "complete">()
      .notNull()
      .default("use"),
    // The reasons a return line offers; free text stays possible.
    returnReasons: text("return_reasons")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // What a new return starts with, in percent of what is credited.
    restockFeePercent: numeric("restock_fee_percent", {
      precision: 5,
      scale: 2,
    })
      .notNull()
      .default("0"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("service_settings_jobProjectId_idx").on(table.jobProjectId),
    check(
      "service_settings_restock_fee_check",
      sql`${table.restockFeePercent} between 0 and 100`,
    ),
    index("service_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "service_settings_values_check",
      sql`${table.labourWarrantyMonths} between 0 and 600 and ${table.partsWarrantyMonths} between 0 and 600 and ${table.shareLinkDays} between 1 and 365 and (${table.defaultBillRate} is null or ${table.defaultBillRate} >= 0)`,
    ),
    check(
      "service_settings_issue_parts_on_check",
      sql`${table.issuePartsOn} in ('use', 'complete')`,
    ),
  ],
);

export const SERVICE_UNIT_STATUSES = [
  "in_service",
  "at_depot",
  "returned",
  "retired",
] as const;
export type ServiceUnitStatus = (typeof SERVICE_UNIT_STATUSES)[number];
export const SERVICE_UNIT_SOURCES = ["manual", "import", "shipment"] as const;
export type ServiceUnitSource = (typeof SERVICE_UNIT_SOURCES)[number];

/** What a unit was before a shipment moved it to another customer. */
export type ServiceUnitBefore = {
  customerId: string;
  customerSiteId: string | null;
  lotId: string | null;
  status: ServiceUnitStatus;
  shippedOn: string | null;
  labourWarrantyEnds: string | null;
  partsWarrantyEnds: string | null;
  documentId: string | null;
  orderLineId: string | null;
  beforeShipment: ServiceUnitBefore | null;
};

// One product at a customer. Whether it is in warranty is worked out from
// the dates and today, never stored.
export const serviceUnitTable = pgTable(
  "service_unit",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    customerId: p5Customer().notNull(),
    customerSiteId: p5CustomerSite("customer_site_id"),
    itemId: p3Item(),
    name: text("name").notNull(),
    serialNumber: text("serial_number"),
    // The serial number in stock history it was shipped as.
    lotId: p4Lot(),
    status: text("status")
      .$type<ServiceUnitStatus>()
      .notNull()
      .default("in_service"),
    source: text("source")
      .$type<ServiceUnitSource>()
      .notNull()
      .default("manual"),
    shippedOn: p5Date("shipped_on"),
    labourWarrantyEnds: p5Date("labour_warranty_ends"),
    partsWarrantyEnds: p5Date("parts_warranty_ends"),
    // History, not live links: the shipment and order line it came from.
    documentId: text("document_id"),
    orderLineId: text("order_line_id"),
    // Where it was before that shipment, for a shipment taken back.
    beforeShipment: jsonb("before_shipment").$type<ServiceUnitBefore>(),
    // Its asset, for a label and "report a problem".
    registerItemId: p3OptionalBin("register_item_id"),
    notes: text("notes"),
    // Its running hours, as last read, for plans "every N hours".
    meterHours: numeric("meter_hours", { precision: 12, scale: 1 }),
    meterReadOn: p5Date("meter_read_on"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    // One unit per serial number of an item, whoever owns it now.
    uniqueIndex("service_unit_item_serial_unique")
      .on(table.workspaceId, table.itemId, sql`lower(${table.serialNumber})`)
      .where(
        sql`${table.serialNumber} is not null and ${table.itemId} is not null`,
      ),
    uniqueIndex("service_unit_registerItemId_unique")
      .on(table.registerItemId)
      .where(sql`${table.registerItemId} is not null`),
    index("service_unit_workspace_serial_idx").on(
      table.workspaceId,
      sql`lower(${table.serialNumber})`,
    ),
    index("service_unit_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
      table.id,
    ),
    index("service_unit_customerId_idx").on(table.customerId),
    index("service_unit_customerSiteId_idx").on(table.customerSiteId),
    index("service_unit_itemId_idx").on(table.itemId),
    index("service_unit_lotId_idx").on(table.lotId),
    index("service_unit_createdBy_idx").on(table.createdBy),
    index("service_unit_updatedBy_idx").on(table.updatedBy),
    check(
      "service_unit_values_check",
      sql`${table.status} in ('in_service', 'at_depot', 'returned', 'retired') and ${table.source} in ('manual', 'import', 'shipment')`,
    ),
  ],
);
const p5Unit = () =>
  text("unit_id").references(() => serviceUnitTable.id, {
    onDelete: "set null",
    onUpdate: "cascade",
  });

export const SERVICE_JOB_STATUSES = [
  "open",
  "in_progress",
  "on_hold",
  "completed",
  "cancelled",
] as const;
export type ServiceJobStatus = (typeof SERVICE_JOB_STATUSES)[number];
export const SERVICE_COVERAGES = ["billable", "warranty", "contract"] as const;
export type ServiceCoverage = (typeof SERVICE_COVERAGES)[number];
export const SERVICE_WORK_SITES = ["depot", "customer_site"] as const;
export type ServiceWorkSite = (typeof SERVICE_WORK_SITES)[number];
export const SERVICE_BILLING_METHODS = ["time_materials", "fixed"] as const;
export type ServiceBillingMethod = (typeof SERVICE_BILLING_METHODS)[number];
export const SERVICE_ESTIMATE_STATUSES = [
  "none",
  "draft",
  "sent",
  "approved",
  "declined",
] as const;
export type ServiceEstimateStatus = (typeof SERVICE_ESTIMATE_STATUSES)[number];

// What a task is when it is a service job. The task keeps the title, people,
// dates, comments, files and time; the job keeps the rest. Its status moves
// the task to a column of the matching kind, never the other way round.
export const serviceJobTable = pgTable(
  "service_job",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    customerId: p5Customer().notNull(),
    contactId: p5Contact(),
    customerSiteId: p5CustomerSite("customer_site_id"),
    unitId: p5Unit(),
    // The service contract that covers it, when its coverage is
    // "contract".
    contractId: text("contract_id").references(
      (): AnyPgColumn => serviceContractTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    status: text("status").$type<ServiceJobStatus>().notNull().default("open"),
    holdReason: text("hold_reason"),
    coverage: text("coverage")
      .$type<ServiceCoverage>()
      .notNull()
      .default("billable"),
    workSite: text("work_site")
      .$type<ServiceWorkSite>()
      .notNull()
      .default("depot"),
    billing: text("billing")
      .$type<ServiceBillingMethod>()
      .notNull()
      .default("time_materials"),
    currency: text("currency").notNull(),
    // Per hour, for time and materials; the one price, for fixed.
    billRate: p3Price("bill_rate"),
    fixedPrice: p3Amount("fixed_price"),
    customerReference: text("customer_reference"),
    problem: text("problem"),
    findings: text("findings"),
    resolution: text("resolution"),
    // The one text the customer's status page shows.
    customerMessage: text("customer_message"),
    estimateStatus: text("estimate_status")
      .$type<ServiceEstimateStatus>()
      .notNull()
      .default("none"),
    // What the customer was sent.
    estimateSnapshot:
      jsonb("estimate_snapshot").$type<Record<string, unknown>>(),
    estimateSentAt: p3Time("estimate_sent_at"),
    estimateAnsweredAt: p3Time("estimate_answered_at"),
    estimateAnsweredByName: text("estimate_answered_by_name"),
    estimateAnsweredByEmail: text("estimate_answered_by_email"),
    estimateAnswerNote: text("estimate_answer_note"),
    // Null when the customer answered by itself.
    estimateRecordedBy: p3User("estimate_recorded_by"),
    startedAt: p3Time("started_at"),
    completedBy: p3User("completed_by"),
    completedAt: p3Time("completed_at"),
    // Who took the finished work over, for the service report.
    signedByName: text("signed_by_name"),
    cancelledAt: p3Time("cancelled_at"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("service_job_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    uniqueIndex("service_job_taskId_unique").on(table.taskId),
    index("service_job_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("service_job_customerId_idx").on(table.customerId, table.status),
    index("service_job_contactId_idx").on(table.contactId),
    index("service_job_customerSiteId_idx").on(table.customerSiteId),
    index("service_job_unitId_idx").on(table.unitId),
    index("service_job_contractId_idx").on(table.contractId),
    index("service_job_estimateRecordedBy_idx").on(table.estimateRecordedBy),
    index("service_job_completedBy_idx").on(table.completedBy),
    index("service_job_createdBy_idx").on(table.createdBy),
    index("service_job_updatedBy_idx").on(table.updatedBy),
    check(
      "service_job_status_check",
      sql`${table.status} in ('open', 'in_progress', 'on_hold', 'completed', 'cancelled')`,
    ),
    check(
      "service_job_values_check",
      sql`${table.coverage} in ('billable', 'warranty', 'contract') and ${table.workSite} in ('depot', 'customer_site') and ${table.billing} in ('time_materials', 'fixed') and ${table.estimateStatus} in ('none', 'draft', 'sent', 'approved', 'declined') and (${table.billRate} is null or ${table.billRate} >= 0) and (${table.fixedPrice} is null or ${table.fixedPrice} >= 0)`,
    ),
  ],
);

export const SERVICE_LINE_KINDS = ["labour", "part", "charge"] as const;
export type ServiceLineKind = (typeof SERVICE_LINE_KINDS)[number];
export const SERVICE_LINE_STAGES = ["estimate", "used"] as const;
export type ServiceLineStage = (typeof SERVICE_LINE_STAGES)[number];

// `estimate`: what the customer is asked to approve; locked while sent or
// approved. `used`: parts and charges that went into the job; a part that
// was brought back keeps its row at 0. Labour that was worked comes from the
// task's time entries.
export const serviceJobLineTable = pgTable(
  "service_job_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    jobId: text("job_id")
      .notNull()
      .references(() => serviceJobTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    stage: text("stage").$type<ServiceLineStage>().notNull(),
    kind: text("kind").$type<ServiceLineKind>().notNull(),
    position: integer("position").notNull().default(0),
    itemId: p3Item(),
    description: text("description").notNull(),
    // Hours for labour.
    quantity: p3Quantity("quantity").notNull(),
    unitPrice: p3Price("unit_price").notNull().default("0"),
    // Used parts: what one cost when it was used, for people with cost:read.
    unitCost: p3Price("unit_cost"),
    // A stocked part that leaves stock when the job is finished: where
    // from, and whether it is still to go (`stockPending`). `stockAtClose`
    // marks parts that left at the finish, so reopening the job puts them
    // back.
    stockSiteId: text("stock_site_id").references(() => siteTable.id, {
      onUpdate: "cascade",
    }),
    stockBinId: p3OptionalBin("stock_bin_id"),
    stockLots:
      jsonb("stock_lots").$type<{ lotId: string; quantity: string }[]>(),
    stockPending: boolean("stock_pending").notNull().default(false),
    stockAtClose: boolean("stock_at_close").notNull().default(false),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("service_job_line_stockSiteId_idx").on(table.stockSiteId),
    index("service_job_line_stockBinId_idx").on(table.stockBinId),
    index("service_job_line_job_idx").on(
      table.jobId,
      table.stage,
      table.position,
    ),
    index("service_job_line_itemId_idx").on(table.itemId),
    index("service_job_line_workspaceId_idx").on(table.workspaceId),
    index("service_job_line_createdBy_idx").on(table.createdBy),
    check(
      "service_job_line_values_check",
      sql`${table.stage} in ('estimate', 'used') and ${table.kind} in ('labour', 'part', 'charge') and (${table.quantity} > 0 or (${table.stage} = 'used' and ${table.quantity} = 0)) and ${table.unitPrice} >= 0`,
    ),
  ],
);

// Who works on a job on which day: the dispatch grid.
export const serviceAssignmentTable = pgTable(
  "service_assignment",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    jobId: text("job_id")
      .notNull()
      .references(() => serviceJobTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    day: p5Date("day").notNull(),
    hours: numeric("hours", { precision: 6, scale: 2 }).notNull().default("1"),
    note: text("note"),
    position: integer("position").notNull().default(0),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("service_assignment_unique").on(
      table.jobId,
      table.userId,
      table.day,
    ),
    index("service_assignment_workspace_day_idx").on(
      table.workspaceId,
      table.day,
    ),
    index("service_assignment_user_day_idx").on(table.userId, table.day),
    index("service_assignment_createdBy_idx").on(table.createdBy),
    check(
      "service_assignment_hours_check",
      sql`${table.hours} > 0 and ${table.hours} <= 24`,
    ),
  ],
);

export const SERVICE_RETURN_STATUSES = [
  "draft",
  "authorized",
  "received",
  "closed",
  "cancelled",
] as const;
export type ServiceReturnStatus = (typeof SERVICE_RETURN_STATUSES)[number];

export const serviceReturnTable = pgTable(
  "service_return",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    customerId: p5Customer().notNull(),
    contactId: p5Contact(),
    status: text("status")
      .$type<ServiceReturnStatus>()
      .notNull()
      .default("draft"),
    reference: text("reference"),
    orderId: text("order_id").references(() => salesOrderTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Where the goods come in.
    siteId: p3Site(),
    customerNotes: text("customer_notes"),
    internalNotes: text("internal_notes"),
    authorizedBy: p3User("authorized_by"),
    authorizedAt: p3Time("authorized_at"),
    receivedBy: p3User("received_by"),
    receivedAt: p3Time("received_at"),
    closedBy: p3User("closed_by"),
    closedAt: p3Time("closed_at"),
    cancelReason: text("cancel_reason"),
    // Kept back from what a credit note gives, in percent.
    restockFeePercent: numeric("restock_fee_percent", {
      precision: 5,
      scale: 2,
    })
      .notNull()
      .default("0"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    check(
      "service_return_restock_fee_check",
      sql`${table.restockFeePercent} between 0 and 100`,
    ),
    uniqueIndex("service_return_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("service_return_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("service_return_customerId_idx").on(table.customerId),
    index("service_return_contactId_idx").on(table.contactId),
    index("service_return_orderId_idx").on(table.orderId),
    index("service_return_siteId_idx").on(table.siteId),
    index("service_return_authorizedBy_idx").on(table.authorizedBy),
    index("service_return_receivedBy_idx").on(table.receivedBy),
    index("service_return_closedBy_idx").on(table.closedBy),
    index("service_return_createdBy_idx").on(table.createdBy),
    index("service_return_updatedBy_idx").on(table.updatedBy),
    check(
      "service_return_status_check",
      sql`${table.status} in ('draft', 'authorized', 'received', 'closed', 'cancelled')`,
    ),
  ],
);

export const SERVICE_DISPOSITIONS = [
  "repair",
  "replace",
  "credit",
  "restock",
  "scrap",
  "no_action",
] as const;
export type ServiceDisposition = (typeof SERVICE_DISPOSITIONS)[number];

export const serviceReturnLineTable = pgTable(
  "service_return_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    returnId: text("return_id")
      .notNull()
      .references(() => serviceReturnTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    unitId: p5Unit(),
    itemId: p3Item(),
    description: text("description").notNull(),
    serialNumber: text("serial_number"),
    quantity: p3Quantity("quantity").notNull(),
    // Never above what was authorized.
    receivedQuantity: p3Quantity("received_quantity").notNull().default("0"),
    reason: text("reason"),
    disposition: text("disposition").$type<ServiceDisposition>(),
    dispositionNote: text("disposition_note"),
    jobId: text("job_id").references(() => serviceJobTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // The credit note and the replacement order a decision made.
    creditInvoiceId: text("credit_invoice_id").references(
      () => salesInvoiceTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    replacementOrderId: text("replacement_order_id").references(
      () => salesOrderTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("service_return_line_creditInvoiceId_idx").on(table.creditInvoiceId),
    index("service_return_line_replacementOrderId_idx").on(
      table.replacementOrderId,
    ),
    index("service_return_line_return_idx").on(table.returnId, table.position),
    index("service_return_line_unitId_idx").on(table.unitId),
    index("service_return_line_itemId_idx").on(table.itemId),
    index("service_return_line_jobId_idx").on(table.jobId),
    index("service_return_line_workspaceId_idx").on(table.workspaceId),
    check(
      "service_return_line_values_check",
      sql`${table.quantity} > 0 and ${table.receivedQuantity} >= 0 and (${table.disposition} is null or ${table.disposition} in ('repair', 'replace', 'credit', 'restock', 'scrap', 'no_action'))`,
    ),
  ],
);

// ---- People ----
export const peopleSettingsTable = pgTable(
  "people_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    weeklyHours: numeric("weekly_hours", { precision: 6, scale: 2 })
      .notNull()
      .default("40"),
    // Clocking in and out; off until someone turns it on.
    attendance: boolean("attendance").notNull().default(false),
    // "Did you forget to clock out?" after this many hours.
    forgotClockOutHours: integer("forgot_clock_out_hours")
      .notNull()
      .default(12),
    // People submit their week and someone approves it.
    weekSignOff: boolean("week_sign_off").notNull().default(false),
    // The week (its Monday) whose "submit your week" reminder went out.
    weekReminderFor: p5Date("week_reminder_for"),
    skillNoticeDays: integer("skill_notice_days").notNull().default(30),
    // Overtime is what a week went past its hours, or the sum of what each
    // day went past its own.
    overtimePer: text("overtime_per")
      .$type<"week" | "day">()
      .notNull()
      .default("week"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("people_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "people_settings_values_check",
      sql`${table.weeklyHours} > 0 and ${table.weeklyHours} <= 168 and ${table.forgotClockOutHours} between 1 and 48 and ${table.skillNoticeDays} between 0 and 365`,
    ),
  ],
);

export const departmentTable = pgTable(
  "department",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    parentId: text("parent_id"),
    managerId: p3User("manager_id"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("department_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("department_parentId_idx").on(table.parentId),
    index("department_managerId_idx").on(table.managerId),
    foreignKey({
      name: "department_parent_id_fk",
      columns: [table.parentId],
      foreignColumns: [table.id],
    })
      .onDelete("set null")
      .onUpdate("cascade"),
    check("department_parent_check", sql`${table.parentId} <> ${table.id}`),
  ],
);

// Hours people work. An end at or before the start is on the next day.
export const shiftTable = pgTable(
  "shift",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    // Null: every site.
    siteId: p3Site(),
    name: text("name").notNull(),
    // HH:MM in the site's time zone.
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    breakMinutes: integer("break_minutes").notNull().default(0),
    // 0 Sunday to 6 Saturday: the days it starts on.
    days: integer("days").array().notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("shift_workspace_site_name_unique").on(
      table.workspaceId,
      sql`coalesce(${table.siteId}, '')`,
      sql`lower(${table.name})`,
    ),
    index("shift_siteId_idx").on(table.siteId),
    check(
      "shift_times_check",
      sql`${table.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${table.endTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${table.breakMinutes} between 0 and 720`,
    ),
  ],
);

// The shifts a work center runs; none means every shift of its site.
export const workCenterShiftTable = pgTable(
  "work_center_shift",
  {
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shiftId: text("shift_id")
      .notNull()
      .references(() => shiftTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
  },
  (table) => [
    primaryKey({
      name: "work_center_shift_pk",
      columns: [table.workCenterId, table.shiftId],
    }),
    index("work_center_shift_shiftId_idx").on(table.shiftId),
    index("work_center_shift_workspaceId_idx").on(table.workspaceId),
  ],
);

export const MEMBER_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "select",
  "boolean",
] as const;
export type MemberFieldType = (typeof MEMBER_FIELD_TYPES)[number];

// Extra facts a workspace keeps about its people.
export const memberFieldTable = pgTable(
  "member_field",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    label: text("label").notNull(),
    type: text("type").$type<MemberFieldType>().notNull(),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    // Only people who manage people see it; else every member does.
    isPrivate: boolean("is_private").notNull().default(false),
    // The person may fill it in.
    selfEditable: boolean("self_editable").notNull().default(false),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("member_field_workspace_label_unique").on(
      table.workspaceId,
      sql`lower(${table.label})`,
    ),
    check(
      "member_field_type_check",
      sql`${table.type} in ('text', 'number', 'date', 'select', 'boolean')`,
    ),
  ],
);

export const memberProfileTable = pgTable(
  "member_profile",
  {
    workspaceId: p3Workspace(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    title: text("title"),
    employeeNumber: text("employee_number"),
    departmentId: text("department_id").references(() => departmentTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    managerId: p3User("manager_id"),
    siteId: p3Site(),
    shiftId: text("shift_id").references(() => shiftTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // The station they usually work at.
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Null: the workspace's.
    weeklyHours: numeric("weekly_hours", { precision: 6, scale: 2 }),
    startedOn: p5Date("started_on"),
    phone: text("phone"),
    // Only for people who manage people.
    privateNotes: text("private_notes"),
    /** Member field id to value. */
    fields: jsonb("fields")
      .$type<Record<string, string | number | boolean>>()
      .notNull()
      .default({}),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    primaryKey({
      name: "member_profile_pk",
      columns: [table.workspaceId, table.userId],
    }),
    uniqueIndex("member_profile_employee_number_unique")
      .on(table.workspaceId, sql`lower(${table.employeeNumber})`)
      .where(sql`${table.employeeNumber} is not null`),
    index("member_profile_userId_idx").on(table.userId),
    index("member_profile_departmentId_idx").on(table.departmentId),
    index("member_profile_managerId_idx").on(table.managerId),
    index("member_profile_siteId_idx").on(table.siteId),
    index("member_profile_shiftId_idx").on(table.shiftId),
    index("member_profile_workCenterId_idx").on(table.workCenterId),
    index("member_profile_updatedBy_idx").on(table.updatedBy),
    check(
      "member_profile_hours_check",
      sql`${table.weeklyHours} is null or (${table.weeklyHours} > 0 and ${table.weeklyHours} <= 168)`,
    ),
  ],
);

const p5Member = () =>
  text("user_id")
    .notNull()
    .references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    });

export const ABSENCE_KINDS = ["vacation", "sick", "training", "other"] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number];

export const memberAbsenceTable = pgTable(
  "member_absence",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    userId: p5Member(),
    // Others see "away"; the kind and the note are for the person, their
    // manager and people who manage people.
    kind: text("kind").$type<AbsenceKind>().notNull().default("vacation"),
    startsOn: p5Date("starts_on").notNull(),
    endsOn: p5Date("ends_on").notNull(),
    // Hours off on each of the days; null: the whole day.
    hours: numeric("hours", { precision: 5, scale: 2 }),
    note: text("note"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("member_absence_workspace_days_idx").on(
      table.workspaceId,
      table.startsOn,
      table.endsOn,
    ),
    index("member_absence_user_idx").on(table.userId, table.startsOn),
    index("member_absence_createdBy_idx").on(table.createdBy),
    check(
      "member_absence_values_check",
      sql`${table.kind} in ('vacation', 'sick', 'training', 'other') and ${table.startsOn} <= ${table.endsOn} and (${table.hours} is null or (${table.hours} > 0 and ${table.hours} <= 24))`,
    ),
  ],
);

// Who stands at which work center on a day. The schedule counts on it.
export const staffingAssignmentTable = pgTable(
  "staffing_assignment",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    userId: p5Member(),
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    day: p5Date("day").notNull(),
    shiftId: text("shift_id").references(() => shiftTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // A part of the day, or more than the shift (overtime); null: all of it.
    hours: numeric("hours", { precision: 5, scale: 2 }),
    overtime: boolean("overtime").notNull().default(false),
    note: text("note"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("staffing_assignment_unique").on(
      table.userId,
      table.workCenterId,
      table.day,
      sql`coalesce(${table.shiftId}, '')`,
    ),
    index("staffing_assignment_workspace_day_idx").on(
      table.workspaceId,
      table.day,
    ),
    index("staffing_assignment_workCenter_day_idx").on(
      table.workCenterId,
      table.day,
    ),
    index("staffing_assignment_shiftId_idx").on(table.shiftId),
    index("staffing_assignment_createdBy_idx").on(table.createdBy),
    check(
      "staffing_assignment_hours_check",
      sql`${table.hours} is null or (${table.hours} > 0 and ${table.hours} <= 24)`,
    ),
  ],
);

export const skillTable = pgTable(
  "skill",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    description: text("description"),
    // Null: not tied to a kind of work ("Forklift", "First aid"). A process
    // that requires a skill asks for any active skill tied to it.
    processId: text("process_id").references(() => processTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // How long it lasts; null: it never runs out.
    validDays: integer("valid_days"),
    active: boolean("active").notNull().default(true),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("skill_workspace_name_unique").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("skill_processId_idx").on(table.processId),
    index("skill_createdBy_idx").on(table.createdBy),
    check(
      "skill_valid_days_check",
      sql`${table.validDays} is null or ${table.validDays} > 0`,
    ),
  ],
);

export const memberSkillTable = pgTable(
  "member_skill",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    skillId: text("skill_id")
      .notNull()
      .references(() => skillTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: p5Member(),
    trainedOn: p5Date("trained_on").notNull(),
    // Held without a gap since this day; a renewal in time keeps it, so work
    // done before the renewal still counts. Null: since trained_on.
    heldSince: p5Date("held_since"),
    // Valid through this day; null: for good.
    expiresOn: p5Date("expires_on"),
    // 1 in training, 2 works alone, 3 can train others. Work that asks for a
    // skill asks for 2, unless the requirement says otherwise.
    level: integer("level").notNull().default(2),
    note: text("note"),
    // The day its "runs out soon" notice went out, so it goes out once.
    noticeOn: p5Date("notice_on"),
    grantedBy: p3User("granted_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("member_skill_unique").on(table.skillId, table.userId),
    index("member_skill_userId_idx").on(table.userId),
    index("member_skill_workspace_expires_idx").on(
      table.workspaceId,
      table.expiresOn,
    ),
    index("member_skill_grantedBy_idx").on(table.grantedBy),
    check(
      "member_skill_dates_check",
      sql`${table.expiresOn} is null or ${table.expiresOn} >= ${table.trainedOn}`,
    ),
    check("member_skill_level_check", sql`${table.level} between 1 and 3`),
  ],
);

// A skill everyone needs at a work center, or for work on an item, whatever
// the operation. Processes ask through process.requires_skill, a single
// operation through its own skill_id.
export const skillRequirementTable = pgTable(
  "skill_requirement",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    skillId: text("skill_id")
      .notNull()
      .references(() => skillTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    minLevel: integer("min_level").notNull().default(2),
    policy: text("policy").$type<"block" | "warn">().notNull().default("block"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("skill_requirement_unique").on(
      table.skillId,
      sql`coalesce(${table.workCenterId}, '')`,
      sql`coalesce(${table.itemId}, '')`,
    ),
    index("skill_requirement_workspaceId_idx").on(table.workspaceId),
    index("skill_requirement_workCenterId_idx").on(table.workCenterId),
    index("skill_requirement_itemId_idx").on(table.itemId),
    index("skill_requirement_createdBy_idx").on(table.createdBy),
    check(
      "skill_requirement_values_check",
      sql`num_nonnulls(${table.workCenterId}, ${table.itemId}) = 1 and ${table.minLevel} between 1 and 3 and ${table.policy} in ('block', 'warn')`,
    ),
  ],
);

// A supervisor let this person work on this operation without the skill.
export const skillPassTable = pgTable(
  "skill_pass",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    userId: p5Member(),
    operationId: p4Operation(),
    reason: text("reason").notNull(),
    grantedBy: p3User("granted_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("skill_pass_unique").on(table.operationId, table.userId),
    index("skill_pass_workspaceId_idx").on(table.workspaceId),
    index("skill_pass_userId_idx").on(table.userId),
    index("skill_pass_grantedBy_idx").on(table.grantedBy),
  ],
);

// Being at work, apart from time on tasks.
export const attendanceEntryTable = pgTable(
  "attendance_entry",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    userId: p5Member(),
    clockIn: p3Time("clock_in").notNull(),
    clockOut: p3Time("clock_out"),
    note: text("note"),
    // Set when someone other than the clock wrote the times. The old times
    // and the reason are in record_event. What a person wrote about
    // themselves waits for someone else's review.
    editedBy: p3User("edited_by"),
    editedAt: p3Time("edited_at"),
    reviewedBy: p3User("reviewed_by"),
    reviewedAt: p3Time("reviewed_at"),
    // Taken out of the hours, with a reason; the row stays to be seen.
    voidedAt: p3Time("voided_at"),
    // Open for longer than the workspace allows: the person was asked, and
    // someone reviews it. The time itself is never guessed.
    forgottenAt: p3Time("forgotten_at"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("attendance_entry_open_unique")
      .on(table.workspaceId, table.userId)
      .where(sql`${table.clockOut} is null and ${table.voidedAt} is null`),
    index("attendance_entry_workspace_in_idx").on(
      table.workspaceId,
      table.clockIn,
    ),
    index("attendance_entry_user_in_idx").on(table.userId, table.clockIn),
    index("attendance_entry_reviewedBy_idx").on(table.reviewedBy),
    index("attendance_entry_editedBy_idx").on(table.editedBy),
    check(
      "attendance_entry_times_check",
      sql`${table.clockOut} is null or ${table.clockOut} >= ${table.clockIn}`,
    ),
  ],
);

export const TIME_WEEK_STATUSES = [
  "submitted",
  "approved",
  "returned",
] as const;
export type TimeWeekStatus = (typeof TIME_WEEK_STATUSES)[number];

// A person's week of time entries, handed in. Submitted and approved weeks
// lock their entries; returned ones open again. No row: not handed in.
export const timeWeekTable = pgTable(
  "time_week",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    userId: p5Member(),
    // The Monday it starts on.
    weekStart: p5Date("week_start").notNull(),
    status: text("status").$type<TimeWeekStatus>().notNull(),
    minutes: integer("minutes").notNull().default(0),
    note: text("note"),
    submittedAt: p3Time("submitted_at").notNull(),
    decidedBy: p3User("decided_by"),
    decidedAt: p3Time("decided_at"),
    reason: text("reason"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("time_week_unique").on(
      table.workspaceId,
      table.userId,
      table.weekStart,
    ),
    index("time_week_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.weekStart,
    ),
    index("time_week_userId_idx").on(table.userId),
    index("time_week_decidedBy_idx").on(table.decidedBy),
    check(
      "time_week_status_check",
      sql`${table.status} in ('submitted', 'approved', 'returned')`,
    ),
  ],
);

// ---- Scheduling ----
// Days off with a name, for the workspace or one site. The workspace's own
// `holidays` list is kept equal to the rows without a site, because repeating
// tasks read it.
export const workspaceHolidayTable = pgTable(
  "workspace_holiday",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    siteId: text("site_id").references(() => siteTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    day: p5Date("day").notNull(),
    name: text("name").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("workspace_holiday_unique").on(
      table.workspaceId,
      sql`coalesce(${table.siteId}, '')`,
      table.day,
    ),
    index("workspace_holiday_siteId_idx").on(table.siteId),
    index("workspace_holiday_createdBy_idx").on(table.createdBy),
  ],
);

export const scheduleSettingsTable = pgTable(
  "schedule_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    // The working day where no shift says otherwise, HH:MM.
    dayStart: text("day_start").notNull().default("08:00"),
    dayEnd: text("day_end").notNull().default("16:00"),
    // Plan only the hours somebody is assigned to the work center for.
    staffingRequired: boolean("staffing_required").notNull().default(false),
    // Count only people with the skill a process asks for.
    skillsRequired: boolean("skills_required").notNull().default(false),
    // Nothing starts before its material should be there. Off: missing
    // material is shown as a reason, and nothing waits for it.
    waitForMaterial: boolean("wait_for_material").notNull().default(false),
    // Plan again by itself after a change.
    autoPlan: boolean("auto_plan").notNull().default(true),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("schedule_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "schedule_settings_times_check",
      sql`${table.dayStart} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${table.dayEnd} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`,
    ),
  ],
);

// A site's own working days and hours; null fields follow the workspace.
export const siteCalendarTable = pgTable(
  "site_calendar",
  {
    siteId: text("site_id")
      .primaryKey()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    workingDays: integer("working_days").array(),
    dayStart: text("day_start"),
    dayEnd: text("day_end"),
    staffingRequired: boolean("staffing_required"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("site_calendar_workspaceId_idx").on(table.workspaceId),
    index("site_calendar_updatedBy_idx").on(table.updatedBy),
    check(
      "site_calendar_times_check",
      sql`(${table.dayStart} is null or ${table.dayStart} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and (${table.dayEnd} is null or ${table.dayEnd} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')`,
    ),
  ],
);

export const SCHEDULE_RUN_OUTCOMES = [
  "running",
  "done",
  "failed",
  // A newer run finished first.
  "superseded",
] as const;
export type ScheduleRunOutcome = (typeof SCHEDULE_RUN_OUTCOMES)[number];

// One plan of one site (or of the orders without a site). The newest run
// that finished is the plan; older ones are kept for a short while.
export const scheduleRunTable = pgTable(
  "schedule_run",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    siteId: text("site_id").references(() => siteTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    outcome: text("outcome")
      .$type<ScheduleRunOutcome>()
      .notNull()
      .default("running"),
    // "person", "change" or "nightly".
    trigger: text("trigger").notNull(),
    orders: integer("orders").notNull().default(0),
    operations: integer("operations").notNull().default(0),
    late: integer("late").notNull().default(0),
    error: text("error"),
    startedBy: p3User("started_by"),
    startedAt: p3Time("started_at").defaultNow().notNull(),
    finishedAt: p3Time("finished_at"),
  },
  (table) => [
    index("schedule_run_workspace_site_idx").on(
      table.workspaceId,
      table.siteId,
      table.startedAt,
    ),
    index("schedule_run_siteId_idx").on(table.siteId),
    index("schedule_run_startedBy_idx").on(table.startedBy),
    check(
      "schedule_run_outcome_check",
      sql`${table.outcome} in ('running', 'done', 'failed', 'superseded')`,
    ),
  ],
);

export const SCHEDULE_DEADLINES = ["none", "asap", "soft", "hard"] as const;
export type ScheduleDeadline = (typeof SCHEDULE_DEADLINES)[number];

// What the schedule says about a work order. The dates people set stay on
// the order itself; nothing here is ever written over them.
export const scheduleOrderTable = pgTable(
  "schedule_order",
  {
    workOrderId: text("work_order_id")
      .primaryKey()
      .references(() => workOrderTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    // Set by people: how much the due date matters.
    deadline: text("deadline")
      .$type<ScheduleDeadline>()
      .notNull()
      .default("soft"),
    projectedStartAt: p3Time("projected_start_at"),
    projectedEndAt: p3Time("projected_end_at"),
    // Set while it is projected to finish after its due date.
    lateSince: p3Time("late_since"),
    // The plan is older than the order.
    staleAt: p3Time("stale_at"),
    staleReason: text("stale_reason"),
    runId: text("run_id").references(() => scheduleRunTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("schedule_order_workspace_late_idx")
      .on(table.workspaceId, table.lateSince)
      .where(sql`${table.lateSince} is not null`),
    index("schedule_order_workspace_stale_idx")
      .on(table.workspaceId, table.staleAt)
      .where(sql`${table.staleAt} is not null`),
    index("schedule_order_workspaceId_idx").on(table.workspaceId),
    index("schedule_order_runId_idx").on(table.runId),
    check(
      "schedule_order_deadline_check",
      sql`${table.deadline} in ('none', 'asap', 'soft', 'hard')`,
    ),
  ],
);

// Why an operation can't start or finish earlier, as a code the app puts
// into words.
export const SCHEDULE_DELAYS = [
  "queued_behind",
  "waits_for_operation",
  "no_operator",
  "closed",
  "maintenance",
  "too_little_time",
  "no_work_center",
  "beyond_horizon",
  // A date or time people gave: the order's start date, a pinned start.
  "start_date",
  "pinned",
  "waits_for_material",
] as const;
export type ScheduleDelay = (typeof SCHEDULE_DELAYS)[number];

export const scheduleOperationTable = pgTable(
  "schedule_operation",
  {
    operationId: text("operation_id")
      .primaryKey()
      .references(() => workOrderOperationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    // The work center the plan uses; the operation's own when it has one.
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    projectedStartAt: p3Time("projected_start_at"),
    projectedEndAt: p3Time("projected_end_at"),
    // A suggestion next to the rank people set, never over it.
    suggestedRank: doublePrecision("suggested_rank"),
    delay: text("delay").$type<ScheduleDelay>(),
    // Ids and times the reason's text needs; never names or costs.
    delayParams: jsonb("delay_params").$type<Record<string, string>>(),
    // When it has to be done for the order to be on time, worked back from
    // the due date; pinned when a person set it.
    needBy: p3Time("need_by"),
    needByPinned: boolean("need_by_pinned").notNull().default(false),
    // A person said it starts then: the plan keeps the place for it.
    pinnedStartAt: p3Time("pinned_start_at"),
    runId: text("run_id").references(() => scheduleRunTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("schedule_operation_workOrderId_idx").on(table.workOrderId),
    index("schedule_operation_workCenter_start_idx").on(
      table.workCenterId,
      table.projectedStartAt,
    ),
    index("schedule_operation_workspaceId_idx").on(table.workspaceId),
    index("schedule_operation_runId_idx").on(table.runId),
    check(
      "schedule_operation_delay_check",
      sql`${table.delay} is null or ${table.delay} in ('queued_behind', 'waits_for_operation', 'no_operator', 'closed', 'maintenance', 'too_little_time', 'no_work_center', 'beyond_horizon', 'start_date', 'pinned', 'waits_for_material')`,
    ),
  ],
);

// The bars of the timeline: one operation's work, cut where the work center
// or the person is not working. Rebuilt by each run.
export const scheduleReservationTable = pgTable(
  "schedule_reservation",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    runId: text("run_id")
      .notNull()
      .references(() => scheduleRunTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    operationId: p4Operation(),
    workOrderId: p4Order(),
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The person the hours come from, when people are planned.
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    startAt: p3Time("start_at").notNull(),
    endAt: p3Time("end_at").notNull(),
    workMinutes: numeric("work_minutes", { precision: 12, scale: 3 }).notNull(),
  },
  (table) => [
    index("schedule_reservation_workCenter_start_idx").on(
      table.workCenterId,
      table.startAt,
    ),
    index("schedule_reservation_workspace_start_idx").on(
      table.workspaceId,
      table.startAt,
    ),
    index("schedule_reservation_runId_idx").on(table.runId),
    index("schedule_reservation_operationId_idx").on(table.operationId),
    index("schedule_reservation_workOrderId_idx").on(table.workOrderId),
    index("schedule_reservation_userId_idx").on(table.userId),
    check(
      "schedule_reservation_times_check",
      sql`${table.startAt} < ${table.endAt} and ${table.workMinutes} >= 0`,
    ),
  ],
);

// ---- Machine signals ----
export const MACHINE_STATES = ["running", "idle", "down", "offline"] as const;
export type MachineState = (typeof MACHINE_STATES)[number];
export type MachineSourceProblem = "clock_ahead" | "too_old";

// A sensor, gateway or script that tells what a work center's machine is
// doing. Only the hash of its key is kept.
export const machineSourceTable = pgTable(
  "machine_source",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    keyHash: text("key_hash").notNull(),
    // Its first characters, to tell keys apart.
    keyPrefix: text("key_prefix").notNull(),
    active: boolean("active").notNull().default(true),
    // Offline after this long without a signal.
    offlineAfterMinutes: integer("offline_after_minutes").notNull().default(15),
    // Give running time to the operation loaded on the work center.
    attributeTime: boolean("attribute_time").notNull().default(false),
    state: text("state").$type<MachineState>().notNull().default("offline"),
    stateSince: p3Time("state_since"),
    lastSignalAt: p3Time("last_signal_at"),
    // Raise a maintenance request once it is down this long; null: never.
    requestAfterMinutes: integer("request_after_minutes"),
    // Why the last signals were refused, until a good one comes.
    lastProblem: text("last_problem").$type<MachineSourceProblem>(),
    lastProblemAt: p3Time("last_problem_at"),
    // Attribution: the operation the machine last ran for, its running time
    // entry, and up to when running time has an owner or a review row. No
    // foreign keys: deleting an entry must not wait for this row's lock.
    loadedOperationId: text("loaded_operation_id"),
    loadedEntryId: text("loaded_entry_id"),
    timeSettledAt: p3Time("time_settled_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("machine_source_key_hash_unique").on(table.keyHash),
    // One voice per work center, or two would contradict each other.
    uniqueIndex("machine_source_work_center_active_unique")
      .on(table.workCenterId)
      .where(sql`${table.active}`),
    index("machine_source_workCenterId_idx").on(table.workCenterId),
    index("machine_source_workspaceId_idx").on(table.workspaceId),
    index("machine_source_createdBy_idx").on(table.createdBy),
    check(
      "machine_source_values_check",
      sql`${table.state} in ('running', 'idle', 'down', 'offline') and ${table.offlineAfterMinutes} between 1 and 1440 and (${table.requestAfterMinutes} is null or ${table.requestAfterMinutes} between 1 and 10080) and (${table.lastProblem} is null or ${table.lastProblem} in ('clock_ahead', 'too_old'))`,
    ),
  ],
);

// The ids of recent signals, so a repeat changes nothing. Kept as long as a
// signal may be late; older ones are refused by their time.
export const machineSignalTable = pgTable(
  "machine_signal",
  {
    sourceId: text("source_id")
      .notNull()
      .references(() => machineSourceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    signalId: text("signal_id").notNull(),
    receivedAt: p3Time("received_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sourceId, table.signalId] }),
    index("machine_signal_receivedAt_idx").on(table.receivedAt),
  ],
);

// One stretch of one state. Append-only: the open stretch gets its end when
// the next one starts.
export const machineStateLogTable = pgTable(
  "machine_state_log",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    sourceId: text("source_id")
      .notNull()
      .references(() => machineSourceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    state: text("state").$type<MachineState>().notNull(),
    startedAt: p3Time("started_at").notNull(),
    endedAt: p3Time("ended_at"),
    note: text("note"),
    // Down for so long that a maintenance request was raised, once.
    requestedAt: p3Time("requested_at"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("machine_state_log_open_unique")
      .on(table.sourceId)
      .where(sql`${table.endedAt} is null`),
    index("machine_state_log_source_start_idx").on(
      table.sourceId,
      table.startedAt,
    ),
    index("machine_state_log_workCenter_start_idx").on(
      table.workCenterId,
      table.startedAt,
    ),
    index("machine_state_log_workspace_start_idx").on(
      table.workspaceId,
      table.startedAt,
    ),
    check(
      "machine_state_log_values_check",
      sql`${table.state} in ('running', 'idle', 'down', 'offline') and (${table.endedAt} is null or ${table.endedAt} >= ${table.startedAt})`,
    ),
  ],
);

export const MACHINE_TIME_STATUSES = [
  "open",
  "assigned",
  "dismissed",
  "expired",
] as const;
export type MachineTimeStatus = (typeof MACHINE_TIME_STATUSES)[number];

// Running time no operation could take: someone says what it was for.
export const machineTimeTable = pgTable(
  "machine_time",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    stateLogId: text("state_log_id")
      .notNull()
      .references(() => machineStateLogTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workCenterId: text("work_center_id")
      .notNull()
      .references(() => workCenterTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    startedAt: p3Time("started_at").notNull(),
    endedAt: p3Time("ended_at").notNull(),
    status: text("status").$type<MachineTimeStatus>().notNull().default("open"),
    operationId: text("operation_id").references(
      () => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The machine time it became.
    timeEntryId: text("time_entry_id").references(() => timeEntryTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    note: text("note"),
    decidedBy: p3User("decided_by"),
    decidedAt: p3Time("decided_at"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("machine_time_state_log_unique").on(
      table.stateLogId,
      table.startedAt,
    ),
    index("machine_time_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.startedAt,
    ),
    index("machine_time_workCenterId_idx").on(table.workCenterId),
    index("machine_time_operationId_idx").on(table.operationId),
    index("machine_time_timeEntryId_idx").on(table.timeEntryId),
    index("machine_time_decidedBy_idx").on(table.decidedBy),
    check(
      "machine_time_values_check",
      sql`${table.status} in ('open', 'assigned', 'dismissed', 'expired') and ${table.startedAt} < ${table.endedAt}`,
    ),
  ],
);

// ---- Production: why work stopped ----
// One row per stop of an operation, with a reason people pick from the
// workspace's list. Stopping never waits for a reason.
export const workOrderStopTable = pgTable(
  "work_order_stop",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    operationId: p4Operation(),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    userId: p3User("user_id"),
    reasonId: text("reason_id").references(() => productionReasonTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Kept as it was then: a reason can be renamed or removed.
    reasonName: text("reason_name"),
    note: text("note"),
    stoppedAt: p3Time("stopped_at").notNull(),
    // Set when somebody starts the operation again or finishes it.
    resumedAt: p3Time("resumed_at"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("work_order_stop_operation_idx").on(
      table.operationId,
      table.stoppedAt,
    ),
    uniqueIndex("work_order_stop_open_unique")
      .on(table.operationId)
      .where(sql`${table.resumedAt} is null`),
    index("work_order_stop_workspace_idx").on(
      table.workspaceId,
      table.stoppedAt,
    ),
    index("work_order_stop_workCenterId_idx").on(table.workCenterId),
    index("work_order_stop_userId_idx").on(table.userId),
    index("work_order_stop_reasonId_idx").on(table.reasonId),
    check(
      "work_order_stop_times_check",
      sql`${table.resumedAt} is null or ${table.resumedAt} >= ${table.stoppedAt}`,
    ),
  ],
);

// The moving average's own history: every receipt that averaged into an
// item's cost, every cost a person set or cleared, and every receipt taken
// back. Voiding a receipt replays it without that receipt, so the
// cost is what it would be had the receipt never happened. Amounts stay
// here; they never leave through events, history, logs or webhooks.
export const ITEM_COST_ENTRY_KINDS = [
  "opening",
  "manual",
  "cleared",
  "purchase",
  "production",
  "takeback",
] as const;
export type ItemCostEntryKind = (typeof ITEM_COST_ENTRY_KINDS)[number];

export const itemCostEntryTable = pgTable(
  "item_cost_entry",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The order entries were written in, under the item's lock.
    entryNumber: bigint("entry_number", {
      mode: "number",
    }).generatedAlwaysAsIdentity(),
    kind: text("kind").$type<ItemCostEntryKind>().notNull(),
    // Which receipt: a stock document (purchase) or document line (output).
    receiptKey: text("receipt_key"),
    // A takeback: the entry_number of the receipt it takes back.
    reversesEntry: bigint("reverses_entry", { mode: "number" }),
    // Receipts and takebacks, in the item's own unit. Null on a receipt: no
    // stock was written, so its cost counted alone.
    quantity: p3Quantity("quantity"),
    unitCost: p3Price("unit_cost"),
    currency: text("currency"),
    // On hand everywhere just before the receipt arrived.
    onHandBefore: p3Quantity("on_hand_before"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("item_cost_entry_item_idx").on(table.itemId, table.entryNumber),
    index("item_cost_entry_receipt_idx").on(table.itemId, table.receiptKey),
    index("item_cost_entry_workspace_idx").on(table.workspaceId),
    index("item_cost_entry_createdBy_idx").on(table.createdBy),
    check(
      "item_cost_entry_kind_check",
      sql`${table.kind} in ('opening', 'manual', 'cleared', 'purchase', 'production', 'takeback')`,
    ),
  ],
);

// Material planning (MRP). Planning only suggests: a run writes planned
// orders and a worklist of actions, and people turn them into real orders.
// Quantities and dates only; no price or cost is stored here.

/** How an item's shortages are sized into orders. */
export const PLANNING_POLICIES = [
  // Exactly what is short.
  "lot_for_lot",
  // The fixed quantity (Inventory's reorder quantity), as often as needed.
  "fixed",
  // Up to the maximum, or the reorder quantity, once below the reorder point.
  "reorder_point",
  // What the next weeks need, in one order.
  "period",
  // Nothing is suggested.
  "manual",
] as const;
export type PlanningPolicy = (typeof PLANNING_POLICIES)[number];

// One row per workspace, written the first time settings are saved.
export const planningSettingsTable = pgTable(
  "planning_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    // How far ahead a run plans, in weeks.
    horizonWeeks: integer("horizon_weeks").notNull().default(26),
    // Lead time of an item that has none of its own.
    defaultLeadTimeDays: integer("default_lead_time_days").notNull().default(7),
    // New needs inside this many days are planned at its end; planned
    // orders due inside it are left alone.
    timeFenceDays: integer("time_fence_days").notNull().default(0),
    // Expedite or defer only when an order is this many days off.
    toleranceDays: integer("tolerance_days").notNull().default(7),
    // A run every night; off until someone turns it on.
    nightlyRun: boolean("nightly_run").notNull().default(false),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("planning_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "planning_settings_ranges_check",
      sql`${table.horizonWeeks} between 4 and 104 and ${table.defaultLeadTimeDays} between 0 and 3650 and ${table.timeFenceDays} between 0 and 365 and ${table.toleranceDays} between 0 and 90`,
    ),
  ],
);

// Planning of one item at one site, next to Inventory's minimum (the reorder
// point), maximum, reorder quantity and lead time, which planning reads.
export const itemPlanningTable = pgTable(
  "item_planning",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    siteId: text("site_id")
      .notNull()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    policy: text("policy")
      .$type<PlanningPolicy>()
      .notNull()
      .default("lot_for_lot"),
    // Kept in stock at all times; planning orders to stay above it.
    safetyStock: p3Quantity("safety_stock"),
    // Applied to every suggested order, after the policy.
    minOrderQuantity: p3Quantity("min_order_quantity"),
    orderMultiple: p3Quantity("order_multiple"),
    // Weeks one order covers, for the "period" policy.
    periodWeeks: integer("period_weeks"),
    // Null follows the workspace setting.
    timeFenceDays: integer("time_fence_days"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    primaryKey({
      name: "item_planning_pk",
      columns: [table.itemId, table.siteId],
    }),
    index("item_planning_workspace_site_idx").on(
      table.workspaceId,
      table.siteId,
    ),
    index("item_planning_siteId_idx").on(table.siteId),
    index("item_planning_updatedBy_idx").on(table.updatedBy),
    check(
      "item_planning_policy_check",
      sql`${table.policy} in ('lot_for_lot', 'fixed', 'reorder_point', 'period', 'manual')`,
    ),
    check(
      "item_planning_numbers_check",
      sql`(${table.safetyStock} is null or ${table.safetyStock} >= 0) and (${table.minOrderQuantity} is null or ${table.minOrderQuantity} > 0) and (${table.orderMultiple} is null or ${table.orderMultiple} > 0) and (${table.periodWeeks} is null or ${table.periodWeeks} between 1 and 52) and (${table.timeFenceDays} is null or ${table.timeFenceDays} between 0 and 365)`,
    ),
  ],
);

export const PLANNING_RUN_STATUSES = [
  "running",
  "done",
  "failed",
  // A newer run saved first; this one wrote nothing.
  "superseded",
] as const;
export type PlanningRunStatus = (typeof PLANNING_RUN_STATUSES)[number];

// One planning run of a whole workspace. Counts only.
export const planningRunTable = pgTable(
  "planning_run",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    status: text("status")
      .$type<PlanningRunStatus>()
      .notNull()
      .default("running"),
    // "person" or "nightly".
    trigger: text("trigger").$type<"person" | "nightly">().notNull(),
    items: integer("items").notNull().default(0),
    plannedOrders: integer("planned_orders").notNull().default(0),
    actions: integer("actions").notNull().default(0),
    error: text("error"),
    startedBy: p3User("started_by"),
    startedAt: p3Time("started_at").defaultNow().notNull(),
    finishedAt: p3Time("finished_at"),
  },
  (table) => [
    index("planning_run_workspace_started_idx").on(
      table.workspaceId,
      table.startedAt,
    ),
    index("planning_run_startedBy_idx").on(table.startedBy),
    check(
      "planning_run_status_check",
      sql`${table.status} in ('running', 'done', 'failed', 'superseded')`,
    ),
    check(
      "planning_run_trigger_check",
      sql`${table.trigger} in ('person', 'nightly')`,
    ),
  ],
);

/** Why planning suggests something: a code and its values, worded by the web. */
export type PlanningReason = {
  code: string;
  params: Record<string, string | number | null>;
};

export const PLANNED_ORDER_KINDS = ["make", "buy"] as const;
export type PlannedOrderKind = (typeof PLANNED_ORDER_KINDS)[number];
export const PLANNED_ORDER_STATUSES = ["planned", "firm", "converted"] as const;
export type PlannedOrderStatus = (typeof PLANNED_ORDER_STATUSES)[number];

// A suggested work order (make) or purchase (buy). "planned" rows are
// rewritten by every run; "firm" ones stay as people left them; "converted"
// ones point at the real order made from them.
export const plannedOrderTable = pgTable(
  "planned_order",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    siteId: text("site_id")
      .notNull()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind").$type<PlannedOrderKind>().notNull(),
    status: text("status")
      .$type<PlannedOrderStatus>()
      .notNull()
      .default("planned"),
    // Which suggestion of a run this is (kind, item, site, week, index), so
    // the next run updates the same row instead of making a new one.
    planKey: text("plan_key"),
    quantity: p3Quantity("quantity").notNull(),
    // When it must be there, and the latest day to order or start it.
    dueDate: p5Date("due_date").notNull(),
    releaseDate: p5Date("release_date").notNull(),
    // Who to buy from; the item's preferred supplier by default.
    supplierId: text("supplier_id").references(() => supplierTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    reason: jsonb("reason").$type<PlanningReason>(),
    firmedBy: p3User("firmed_by"),
    firmedAt: p3Time("firmed_at"),
    workOrderId: text("work_order_id").references(() => workOrderTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    purchaseOrderLineId: text("purchase_order_line_id").references(
      () => purchaseOrderLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    convertedBy: p3User("converted_by"),
    convertedAt: p3Time("converted_at"),
    runId: text("run_id").references(() => planningRunTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("planned_order_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.dueDate,
    ),
    index("planned_order_item_site_idx").on(table.itemId, table.siteId),
    index("planned_order_siteId_idx").on(table.siteId),
    index("planned_order_supplierId_idx").on(table.supplierId),
    index("planned_order_workOrderId_idx").on(table.workOrderId),
    index("planned_order_purchaseOrderLineId_idx").on(
      table.purchaseOrderLineId,
    ),
    index("planned_order_runId_idx").on(table.runId),
    index("planned_order_firmedBy_idx").on(table.firmedBy),
    index("planned_order_convertedBy_idx").on(table.convertedBy),
    check("planned_order_kind_check", sql`${table.kind} in ('make', 'buy')`),
    check(
      "planned_order_status_check",
      sql`${table.status} in ('planned', 'firm', 'converted')`,
    ),
    check(
      "planned_order_numbers_check",
      sql`${table.quantity} > 0 and ${table.releaseDate} <= ${table.dueDate}`,
    ),
  ],
);

export const PLANNING_ACTION_KINDS = [
  "order",
  "make",
  "expedite",
  "defer",
  "cancel",
] as const;
export type PlanningActionKind = (typeof PLANNING_ACTION_KINDS)[number];
export const PLANNING_ACTION_STATUSES = [
  "open",
  "applied",
  "dismissed",
] as const;
export type PlanningActionStatus = (typeof PLANNING_ACTION_STATUSES)[number];

// The planner's worklist. Each run rewrites the open actions as a diff:
// one `key` is one suggestion across runs, so a dismissal holds while the
// suggestion stays the same, and comes back when it changes.
export const planningActionTable = pgTable(
  "planning_action",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    siteId: text("site_id")
      .notNull()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind").$type<PlanningActionKind>().notNull(),
    status: text("status")
      .$type<PlanningActionStatus>()
      .notNull()
      .default("open"),
    key: text("key").notNull(),
    // What it acts on: a planned order, a work order or a purchase line.
    plannedOrderId: text("planned_order_id").references(
      () => plannedOrderTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    workOrderId: text("work_order_id").references(() => workOrderTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    purchaseOrderLineId: text("purchase_order_line_id").references(
      () => purchaseOrderLineTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    quantity: p3Quantity("quantity"),
    currentDate: p5Date("current_due"),
    suggestedDate: p5Date("suggested_date"),
    reason: jsonb("reason").$type<PlanningReason>().notNull(),
    runId: text("run_id").references(() => planningRunTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    decidedBy: p3User("decided_by"),
    decidedAt: p3Time("decided_at"),
    // A dismissal holds while the suggestion stays like this.
    dismissedQuantity: p3Quantity("dismissed_quantity"),
    dismissedDate: p5Date("dismissed_date"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("planning_action_workspace_key_unique").on(
      table.workspaceId,
      table.key,
    ),
    index("planning_action_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.suggestedDate,
    ),
    index("planning_action_item_site_idx").on(table.itemId, table.siteId),
    index("planning_action_siteId_idx").on(table.siteId),
    index("planning_action_plannedOrderId_idx").on(table.plannedOrderId),
    index("planning_action_workOrderId_idx").on(table.workOrderId),
    index("planning_action_purchaseOrderLineId_idx").on(
      table.purchaseOrderLineId,
    ),
    index("planning_action_runId_idx").on(table.runId),
    index("planning_action_decidedBy_idx").on(table.decidedBy),
    check(
      "planning_action_kind_check",
      sql`${table.kind} in ('order', 'make', 'expedite', 'defer', 'cancel')`,
    ),
    check(
      "planning_action_status_check",
      sql`${table.status} in ('open', 'applied', 'dismissed')`,
    ),
  ],
);

// Expected demand: what people expect to sell of an item at a site in a
// week (starting on Monday). Actual sales orders of the same week use it up.
export const demandForecastTable = pgTable(
  "demand_forecast",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    siteId: text("site_id")
      .notNull()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    week: p5Date("week").notNull(),
    workspaceId: p3Workspace(),
    quantity: p3Quantity("quantity").notNull(),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    primaryKey({
      name: "demand_forecast_pk",
      columns: [table.itemId, table.siteId, table.week],
    }),
    index("demand_forecast_workspace_week_idx").on(
      table.workspaceId,
      table.week,
    ),
    index("demand_forecast_siteId_idx").on(table.siteId),
    index("demand_forecast_updatedBy_idx").on(table.updatedBy),
    check("demand_forecast_quantity_check", sql`${table.quantity} > 0`),
    check(
      "demand_forecast_monday_check",
      sql`extract(isodow from ${table.week}) = 1`,
    ),
  ],
);

// Bills, valuation and pricing (no general ledger). Money is kept as
// decimals in the document's currency, like purchasing and sales; amounts
// never leave through events, hints, webhooks, logs or MCP.

export const COSTING_METHODS = ["average", "fifo"] as const;
export type CostingMethod = (typeof COSTING_METHODS)[number];
export const BUDGET_CONTROLS = ["off", "warn", "block"] as const;
export type BudgetControl = (typeof BUDGET_CONTROLS)[number];

// One row per workspace; defaults until someone saves. Switching the
// costing method counts only for movements after `costingMethodSince`.
export const financeSettingsTable = pgTable(
  "finance_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    costingMethod: text("costing_method")
      .$type<CostingMethod>()
      .notNull()
      .default("average"),
    costingMethodSince: p3Time("costing_method_since"),
    // Three-way match: how far a bill may differ from the order and receipt.
    billPriceTolerancePct: p3Percent("bill_price_tolerance_pct")
      .notNull()
      .default("0"),
    billQuantityTolerancePct: p3Percent("bill_quantity_tolerance_pct")
      .notNull()
      .default("0"),
    // What a purchase order or expense over its project's budget does.
    // Nothing until an admin turns it on.
    budgetControl: text("budget_control")
      .$type<BudgetControl>()
      .notNull()
      .default("off"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("finance_settings_updatedBy_idx").on(table.updatedBy),
    check(
      "finance_settings_values_check",
      sql`${table.costingMethod} in ('average', 'fifo') and ${table.budgetControl} in ('off', 'warn', 'block') and ${table.billPriceTolerancePct} between 0 and 100 and ${table.billQuantityTolerancePct} between 0 and 100`,
    ),
  ],
);

export const TAX_CODE_USES = ["sales", "purchase", "both"] as const;
export type TaxCodeUse = (typeof TAX_CODE_USES)[number];

// A tax code and its rate. Document lines keep the code and a copy of the
// rate, so changing a rate never changes a document already written.
export const taxCodeTable = pgTable(
  "tax_code",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    ratePercent: p3Percent("rate_percent").notNull(),
    appliesTo: text("applies_to").$type<TaxCodeUse>().notNull().default("both"),
    active: boolean("active").notNull().default(true),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("tax_code_workspace_code_unique").on(
      table.workspaceId,
      sql`lower(${table.code})`,
    ),
    index("tax_code_createdBy_idx").on(table.createdBy),
    index("tax_code_updatedBy_idx").on(table.updatedBy),
    check(
      "tax_code_values_check",
      sql`${table.ratePercent} between 0 and 100 and ${table.appliesTo} in ('sales', 'purchase', 'both')`,
    ),
  ],
);

export const SUPPLIER_BILL_STATUSES = [
  "draft",
  "matched",
  "approved",
  "void",
] as const;
export type SupplierBillStatus = (typeof SUPPLIER_BILL_STATUSES)[number];

export const SUPPLIER_BILL_KINDS = ["bill", "credit"] as const;
export type SupplierBillKind = (typeof SUPPLIER_BILL_KINDS)[number];

// What a line of a supplier's credit is for. returned: goods sent back.
// not_received: billed, but the goods never came. price: a lower price or a
// discount. fee: what the supplier keeps, the only one that takes away from
// the credit.
export const SUPPLIER_CREDIT_REASONS = [
  "returned",
  "not_received",
  "price",
  "fee",
] as const;
export type SupplierCreditReason = (typeof SUPPLIER_CREDIT_REASONS)[number];

// A supplier's bill against one or more purchase orders and receipts, or a
// credit from the supplier (kind credit): the same document the other way
// round, with positive lines, that takes its total off what is owed.
// Payment is out of scope: `paidOn` is a date a person sets, nothing more.
export const supplierBillTable = pgTable(
  "supplier_bill",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    kind: text("kind").$type<SupplierBillKind>().notNull().default("bill"),
    // Of a credit: the bill it corrects and the return it answers.
    creditedBillId: text("credited_bill_id").references(
      (): AnyPgColumn => supplierBillTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    supplierReturnId: text("supplier_return_id").references(
      (): AnyPgColumn => supplierReturnTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplierTable.id, { onUpdate: "cascade" }),
    // The supplier's own invoice number.
    supplierReference: text("supplier_reference"),
    status: text("status")
      .$type<SupplierBillStatus>()
      .notNull()
      .default("draft"),
    billDate: date("bill_date", { mode: "string" }).notNull(),
    dueDate: date("due_date", { mode: "string" }),
    currency: text("currency").notNull(),
    // One unit of `currency` in the company currency, kept when set.
    exchangeRate: p3Factor("exchange_rate"),
    subtotal: p3Amount("subtotal").notNull().default("0"),
    taxTotal: p3Amount("tax_total").notNull().default("0"),
    total: p3Amount("total").notNull().default("0"),
    // The last three-way match: null until matched, then ok or mismatch.
    matchResult: text("match_result").$type<"ok" | "mismatch">(),
    matchedAt: p3Time("matched_at"),
    // A mismatch approved anyway, by someone with supplier_bill:approve.
    overrideReason: text("override_reason"),
    overrideBy: p3User("override_by"),
    approvedBy: p3User("approved_by"),
    approvedAt: p3Time("approved_at"),
    paidOn: date("paid_on", { mode: "string" }),
    paidMarkedBy: p3User("paid_marked_by"),
    voidedBy: p3User("voided_by"),
    voidedAt: p3Time("voided_at"),
    voidReason: text("void_reason"),
    notes: text("notes"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_bill_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("supplier_bill_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("supplier_bill_supplierId_idx").on(table.supplierId),
    index("supplier_bill_creditedBillId_idx").on(table.creditedBillId),
    index("supplier_bill_supplierReturnId_idx").on(table.supplierReturnId),
    index("supplier_bill_overrideBy_idx").on(table.overrideBy),
    index("supplier_bill_approvedBy_idx").on(table.approvedBy),
    index("supplier_bill_paidMarkedBy_idx").on(table.paidMarkedBy),
    index("supplier_bill_voidedBy_idx").on(table.voidedBy),
    index("supplier_bill_createdBy_idx").on(table.createdBy),
    index("supplier_bill_updatedBy_idx").on(table.updatedBy),
    check(
      "supplier_bill_status_check",
      sql`${table.status} in ('draft', 'matched', 'approved', 'void') and (${table.matchResult} is null or ${table.matchResult} in ('ok', 'mismatch'))`,
    ),
    check(
      "supplier_bill_kind_check",
      sql`${table.kind} in ('bill', 'credit') and (${table.kind} = 'credit' or (${table.creditedBillId} is null and ${table.supplierReturnId} is null))`,
    ),
  ],
);

export type SupplierBillLineProblem = {
  code: string;
  values?: Record<string, string>;
};

export const supplierBillLineTable = pgTable(
  "supplier_bill_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    billId: text("bill_id")
      .notNull()
      .references(() => supplierBillTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    // Null: a charge with no order line (freight, a fee).
    orderLineId: text("order_line_id").references(
      () => purchaseOrderLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    orderId: text("order_id").references(() => purchaseOrderTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // The receipt it bills, when the person picked one.
    receiptId: text("receipt_id").references(() => inventoryDocumentTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    itemId: p3Item(),
    description: text("description").notNull().default(""),
    // In the order line's purchase unit.
    quantity: p3Quantity("quantity").notNull(),
    unitPrice: p3Price("unit_price").notNull().default("0"),
    taxCodeId: text("tax_code_id").references(() => taxCodeTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    taxRate: p3Percent("tax_rate"),
    amount: p3Amount("amount").notNull().default("0"),
    // Only on a credit's lines.
    creditReason: text("credit_reason").$type<SupplierCreditReason>(),
    // The price the goods were received at, per purchase unit, in the
    // bill's currency, and the variance on the received units: kept by
    // the last match.
    receiptPrice: p3Price("receipt_price"),
    priceVariance: p3Amount("price_variance"),
    matchProblems: jsonb("match_problems").$type<SupplierBillLineProblem[]>(),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("supplier_bill_line_bill_idx").on(table.billId, table.position),
    index("supplier_bill_line_workspaceId_idx").on(table.workspaceId),
    index("supplier_bill_line_orderLineId_idx").on(table.orderLineId),
    index("supplier_bill_line_orderId_idx").on(table.orderId),
    index("supplier_bill_line_receiptId_idx").on(table.receiptId),
    index("supplier_bill_line_itemId_idx").on(table.itemId),
    index("supplier_bill_line_taxCodeId_idx").on(table.taxCodeId),
    check(
      "supplier_bill_line_values_check",
      sql`${table.quantity} > 0 and ${table.unitPrice} >= 0 and (${table.taxRate} is null or ${table.taxRate} between 0 and 100)`,
    ),
    check(
      "supplier_bill_line_credit_reason_check",
      sql`${table.creditReason} is null or ${table.creditReason} in ('returned', 'not_received', 'price', 'fee')`,
    ),
  ],
);

// The price a receipt line came in at, per purchase unit and in the
// order's currency, written when the receipt posts. Bills compare with it.
export const purchaseReceiptPriceTable = pgTable(
  "purchase_receipt_price",
  {
    documentLineId: text("document_line_id")
      .primaryKey()
      .references(() => inventoryDocumentLineTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    documentId: text("document_id")
      .notNull()
      .references(() => inventoryDocumentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    orderLineId: text("order_line_id")
      .notNull()
      .references(() => purchaseOrderLineTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    unitPrice: p3Price("unit_price").notNull(),
    conversionFactor: p3Factor("conversion_factor").notNull().default("1"),
    currency: text("currency").notNull(),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("purchase_receipt_price_workspaceId_idx").on(table.workspaceId),
    index("purchase_receipt_price_documentId_idx").on(table.documentId),
    index("purchase_receipt_price_orderLineId_idx").on(table.orderLineId),
  ],
);

// First-in-first-out cost layers, per item and site, in the company
// currency and the item's own unit. A receipt (any movement in) opens one;
// movements out use the oldest first. Rows are only added: a reversal is a
// use row of the opposite sign.
export const costLayerTable = pgTable(
  "cost_layer",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: p3Item().notNull(),
    siteId: p3Site().notNull(),
    // The movement in that opened it.
    ledgerEntryId: text("ledger_entry_id")
      .notNull()
      .references(() => inventoryLedgerTable.id, { onUpdate: "cascade" }),
    receivedOn: date("received_on", { mode: "string" }).notNull(),
    entryNumber: bigint("entry_number", { mode: "number" }).notNull(),
    quantity: p3Quantity("quantity").notNull(),
    remaining: p3Quantity("remaining").notNull(),
    // Null: the item had no cost then. It counts at the item's cost now.
    unitCost: p3Price("unit_cost"),
    // When the row was written, not when its transaction began: only layers
    // since the switch to first in, first out count.
    createdAt: p3Time("created_at").default(sql`clock_timestamp()`).notNull(),
  },
  (table) => [
    index("cost_layer_ledgerEntryId_idx").on(table.ledgerEntryId),
    index("cost_layer_item_site_idx").on(table.itemId, table.siteId),
    // Opening layers (entry number 0) only name the movement they were
    // written at, which can have a layer of its own.
    uniqueIndex("cost_layer_ledger_entry_unique")
      .on(table.ledgerEntryId)
      .where(sql`${table.entryNumber} > 0`),
    index("cost_layer_open_idx")
      .on(table.itemId, table.siteId, table.receivedOn, table.entryNumber)
      .where(sql`${table.remaining} > 0`),
    index("cost_layer_workspace_item_idx").on(table.workspaceId, table.itemId),
    index("cost_layer_siteId_idx").on(table.siteId),
    check(
      "cost_layer_values_check",
      sql`${table.quantity} > 0 and ${table.remaining} >= 0 and ${table.remaining} <= ${table.quantity} and ${table.unitCost} >= 0`,
    ),
  ],
);

export const costLayerUseTable = pgTable(
  "cost_layer_use",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    layerId: text("layer_id")
      .notNull()
      .references(() => costLayerTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The movement out (or the reversal) that used it.
    ledgerEntryId: text("ledger_entry_id")
      .notNull()
      .references(() => inventoryLedgerTable.id, { onUpdate: "cascade" }),
    postingDate: date("posting_date", { mode: "string" }).notNull(),
    // Positive: taken from the layer; negative: given back by a reversal.
    quantity: p3Quantity("quantity").notNull(),
    // Null: nobody knew a cost when it left.
    unitCost: p3Price("unit_cost"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("cost_layer_use_layer_idx").on(table.layerId, table.postingDate),
    index("cost_layer_use_ledgerEntryId_idx").on(table.ledgerEntryId),
    index("cost_layer_use_workspaceId_idx").on(table.workspaceId),
  ],
);

export const PRICING_RULE_KINDS = ["price", "discount"] as const;
export type PricingRuleKind = (typeof PRICING_RULE_KINDS)[number];

// A rule that sets a sales price or a discount. Every condition left empty
// matches anything. Lines keep the rule they took and a trace in words.
export const pricingRuleTable = pgTable(
  "pricing_rule",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    // Higher first; among equals the most specific rule wins.
    priority: integer("priority").notNull().default(0),
    customerId: text("customer_id").references(() => customerTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    customerType: text("customer_type"),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    itemCategoryId: text("item_category_id").references(
      () => itemCategoryTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    minQuantity: p3Quantity("min_quantity"),
    validFrom: date("valid_from", { mode: "string" }),
    validTo: date("valid_to", { mode: "string" }),
    kind: text("kind").$type<PricingRuleKind>().notNull(),
    // A price rule: the unit price in `currency`.
    unitPrice: p3Price("unit_price"),
    currency: text("currency"),
    // A discount rule: off the list price.
    discountPercent: p3Percent("discount_percent"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("pricing_rule_workspace_idx").on(
      table.workspaceId,
      table.active,
      table.priority,
    ),
    index("pricing_rule_customerId_idx").on(table.customerId),
    index("pricing_rule_itemId_idx").on(table.itemId),
    index("pricing_rule_itemCategoryId_idx").on(table.itemCategoryId),
    index("pricing_rule_createdBy_idx").on(table.createdBy),
    index("pricing_rule_updatedBy_idx").on(table.updatedBy),
    check(
      "pricing_rule_values_check",
      sql`(${table.kind} = 'price' and ${table.unitPrice} is not null and ${table.unitPrice} >= 0 and ${table.currency} is not null) or (${table.kind} = 'discount' and ${table.discountPercent} is not null and ${table.discountPercent} between 0 and 100)`,
    ),
    check(
      "pricing_rule_dates_check",
      sql`${table.validFrom} is null or ${table.validTo} is null or ${table.validFrom} <= ${table.validTo}`,
    ),
  ],
);

// -- Q-inspection (plans, sampling, lots, measurements) --

// An inspection plan: what to check on an item, an item's operation or what
// a supplier sends, and how many to sample. Revisions share a family; only
// a draft is edited, one revision of a family is active at a time, and an
// active revision is frozen (lots read its characteristics).
export const INSPECTION_PLAN_STATUSES = [
  "draft",
  "active",
  "archived",
] as const;
export const INSPECTION_PLAN_USAGES = [
  "receipt",
  "operation",
  "final",
] as const;
export const INSPECTION_SAMPLING_RULES = [
  "all",
  "first_n",
  "percent",
  "aql",
] as const;

export type InspectionPlanParameter = { name: string; value: string };

export const inspectionPlanTable = pgTable(
  "inspection_plan",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    // The first revision's id; every revision of the plan carries it.
    familyId: text("family_id").notNull(),
    revision: integer("revision").notNull().default(1),
    status: text("status")
      .$type<(typeof INSPECTION_PLAN_STATUSES)[number]>()
      .notNull()
      .default("draft"),
    // The family's readable number (inspection_plan sequence).
    number: text("number").notNull(),
    name: text("name").notNull(),
    // Instructions for the inspector, in Markdown.
    description: text("description"),
    // Fixed settings the inspection runs with (name and value), in order,
    // such as a CMM program or a test temperature.
    parameters: jsonb("parameters")
      .$type<InspectionPlanParameter[]>()
      .notNull()
      .default([]),
    usage: text("usage")
      .$type<(typeof INSPECTION_PLAN_USAGES)[number]>()
      .notNull(),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    // An operation of one of the item's make methods (usage operation); it
    // moves to the version that becomes active. No action: deleting a draft
    // version never takes a plan with it.
    operationId: text("operation_id").references(
      () => itemMethodOperationTable.id,
      { onUpdate: "cascade" },
    ),
    supplierId: text("supplier_id").references(() => supplierTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    samplingRule: text("sampling_rule")
      .$type<(typeof INSPECTION_SAMPLING_RULES)[number]>()
      .notNull()
      .default("all"),
    // first_n: how many; percent: what share of the lot.
    sampleCount: integer("sample_count"),
    samplePercent: doublePrecision("sample_percent"),
    // aql: the inspection level (I, II, III, S1-S4) and the AQL value.
    aqlLevel: text("aql_level"),
    aqlValue: doublePrecision("aql_value"),
    // Results need a second person's approval before they count.
    reviewRequired: boolean("review_required").notNull().default(false),
    activatedAt: p3Time("activated_at"),
    activatedBy: p3User("activated_by"),
    archivedAt: p3Time("archived_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inspection_plan_family_revision_unique").on(
      table.familyId,
      table.revision,
    ),
    uniqueIndex("inspection_plan_family_active_unique")
      .on(table.familyId)
      .where(sql`${table.status} = 'active'`),
    uniqueIndex("inspection_plan_family_draft_unique")
      .on(table.familyId)
      .where(sql`${table.status} = 'draft'`),
    // One active plan per target, so a receipt or an operation never has
    // to choose between two.
    uniqueIndex("inspection_plan_active_target_unique")
      .on(
        table.workspaceId,
        table.usage,
        sql`coalesce(${table.itemId}, '')`,
        sql`coalesce(${table.operationId}, '')`,
        sql`coalesce(${table.supplierId}, '')`,
      )
      .where(sql`${table.status} = 'active'`),
    index("inspection_plan_workspace_number_idx").on(
      table.workspaceId,
      table.number,
    ),
    index("inspection_plan_itemId_idx").on(table.itemId),
    index("inspection_plan_operationId_idx").on(table.operationId),
    index("inspection_plan_supplierId_idx").on(table.supplierId),
    index("inspection_plan_activatedBy_idx").on(table.activatedBy),
    index("inspection_plan_createdBy_idx").on(table.createdBy),
    check(
      "inspection_plan_status_check",
      sql`${table.status} in ('draft', 'active', 'archived')`,
    ),
    check(
      "inspection_plan_usage_check",
      sql`(${table.usage} = 'receipt' and (${table.itemId} is not null or ${table.supplierId} is not null) and ${table.operationId} is null)
        or (${table.usage} = 'operation' and ${table.itemId} is not null and ${table.operationId} is not null and ${table.supplierId} is null)
        or (${table.usage} = 'final' and ${table.itemId} is not null and ${table.operationId} is null and ${table.supplierId} is null)`,
    ),
    check(
      "inspection_plan_sampling_check",
      sql`${table.samplingRule} in ('all', 'first_n', 'percent', 'aql')
        and (${table.samplingRule} <> 'first_n' or ${table.sampleCount} between 1 and 100000)
        and (${table.samplingRule} <> 'percent' or (${table.samplePercent} > 0 and ${table.samplePercent} <= 100))
        and (${table.samplingRule} <> 'aql' or (${table.aqlLevel} in ('I', 'II', 'III', 'S1', 'S2', 'S3', 'S4') and ${table.aqlValue} is not null))`,
    ),
  ],
);

export const INSPECTION_CHARACTERISTIC_KINDS = [
  "number",
  "pass_fail",
  "choice",
] as const;
export const INSPECTION_FREQUENCIES = [
  "every_lot",
  "every_nth_lot",
  "first_piece",
] as const;

// One thing to check. `key` stays the same across revisions, so results of
// "the same" characteristic line up (SPC, history).
export const inspectionPlanCharacteristicTable = pgTable(
  "inspection_plan_characteristic",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    planId: text("plan_id")
      .notNull()
      .references(() => inspectionPlanTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    key: text("key").notNull(),
    position: integer("position").notNull().default(0),
    name: text("name").notNull(),
    kind: text("kind")
      .$type<(typeof INSPECTION_CHARACTERISTIC_KINDS)[number]>()
      .notNull(),
    // number: limits are inclusive; nominal is shown, not checked.
    nominal: doublePrecision("nominal"),
    lowerLimit: doublePrecision("lower_limit"),
    upperLimit: doublePrecision("upper_limit"),
    unit: text("unit"),
    // choice: what may be picked, and which of those pass.
    choices: jsonb("choices").$type<string[]>().notNull().default([]),
    acceptedChoices: jsonb("accepted_choices")
      .$type<string[]>()
      .notNull()
      .default([]),
    method: text("method"),
    // The kind of gauge to use, or one named gauge (a register item).
    gaugeKind: text("gauge_kind"),
    gaugeId: text("gauge_id").references(() => registerItemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    frequency: text("frequency")
      .$type<(typeof INSPECTION_FREQUENCIES)[number]>()
      .notNull()
      .default("every_lot"),
    frequencyN: integer("frequency_n"),
    // A failed critical characteristic rejects the lot whatever the sample.
    critical: boolean("critical").notNull().default(false),
    reactionPlan: text("reaction_plan"),
    // The balloon it came from: its number, and the drawing revision whose
    // balloon carries the same key.
    balloonNumber: integer("balloon_number"),
    drawingId: text("drawing_id").references(
      (): AnyPgColumn => drawingTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("inspection_plan_characteristic_drawingId_idx").on(table.drawingId),
    uniqueIndex("inspection_plan_characteristic_plan_key_unique").on(
      table.planId,
      table.key,
    ),
    index("inspection_plan_characteristic_workspace_key_idx").on(
      table.workspaceId,
      table.key,
    ),
    index("inspection_plan_characteristic_gaugeId_idx").on(table.gaugeId),
    check(
      "inspection_plan_characteristic_kind_check",
      sql`${table.kind} in ('number', 'pass_fail', 'choice')`,
    ),
    check(
      "inspection_plan_characteristic_frequency_check",
      sql`${table.frequency} in ('every_lot', 'every_nth_lot', 'first_piece')
        and (${table.frequency} <> 'every_nth_lot' or ${table.frequencyN} between 2 and 1000)`,
    ),
    check(
      "inspection_plan_characteristic_limits_check",
      sql`${table.lowerLimit} is null or ${table.upperLimit} is null or ${table.lowerLimit} <= ${table.upperLimit}`,
    ),
  ],
);

export const INSPECTION_LOT_SOURCES = [
  "receipt",
  "operation",
  "final",
  "manual",
] as const;
export const INSPECTION_LOT_STATUSES = [
  "pending",
  "in_progress",
  "in_review",
  "accepted",
  "rejected",
  "cancelled",
] as const;

// What is inspected at one time: a receipt line, a work order operation, a
// finished work order, or a lot made by hand. Samples are columns of the
// measurement grid; the sampling numbers are frozen when the lot opens.
export const inspectionLotTable = pgTable(
  "inspection_lot",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    planId: text("plan_id")
      .notNull()
      .references(() => inspectionPlanTable.id, { onUpdate: "cascade" }),
    familyId: text("family_id").notNull(),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    supplierId: text("supplier_id").references(() => supplierTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    source: text("source")
      .$type<(typeof INSPECTION_LOT_SOURCES)[number]>()
      .notNull(),
    receiptLineId: text("receipt_line_id").references(
      () => inventoryDocumentLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    documentId: text("document_id").references(
      () => inventoryDocumentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    workOrderId: text("work_order_id").references(() => workOrderTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    operationId: text("operation_id").references(
      () => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The batch or serial number inspected, as text, when one is known.
    reference: text("reference"),
    lotSize: p3Quantity("lot_size").notNull(),
    sampleSize: integer("sample_size").notNull(),
    severity: text("severity")
      .$type<"normal" | "tightened" | "reduced">()
      .notNull()
      .default("normal"),
    codeLetter: text("code_letter"),
    acceptNumber: integer("accept_number").notNull().default(0),
    rejectNumber: integer("reject_number").notNull().default(1),
    // Characteristic id to its own sample size; characteristics not listed
    // are not checked in this lot (frequency).
    characteristicSamples: jsonb("characteristic_samples")
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    status: text("status")
      .$type<(typeof INSPECTION_LOT_STATUSES)[number]>()
      .notNull()
      .default("pending"),
    reviewRequired: boolean("review_required").notNull().default(false),
    // While in review: the decision waiting for approval.
    proposedResult: text("proposed_result").$type<"accepted" | "rejected">(),
    // A partial acceptance: how much of the lot is accepted (the rest is
    // rejected). Null: the whole lot follows its result.
    acceptedQuantity: p3Quantity("accepted_quantity"),
    // The piece each sample is: sample number (as text) to the serial or
    // label scanned for it. A sample without one has no entry.
    sampleLabels: jsonb("sample_labels")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    decidedBy: p3User("decided_by"),
    decidedAt: p3Time("decided_at"),
    decisionNote: text("decision_note"),
    reviewedBy: p3User("reviewed_by"),
    reviewedAt: p3Time("reviewed_at"),
    reviewNote: text("review_note"),
    qualityIssueId: text("quality_issue_id").references(
      () => qualityIssueTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("inspection_lot_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    // One live lot per source.
    uniqueIndex("inspection_lot_receipt_line_unique")
      .on(table.receiptLineId)
      .where(sql`${table.status} <> 'cancelled'`),
    uniqueIndex("inspection_lot_operation_unique")
      .on(table.operationId)
      .where(
        sql`${table.source} = 'operation' and ${table.status} <> 'cancelled'`,
      ),
    uniqueIndex("inspection_lot_final_unique")
      .on(table.workOrderId)
      .where(sql`${table.source} = 'final' and ${table.status} <> 'cancelled'`),
    index("inspection_lot_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt.desc(),
    ),
    index("inspection_lot_family_supplier_idx").on(
      table.familyId,
      table.supplierId,
      table.decidedAt,
    ),
    index("inspection_lot_planId_idx").on(table.planId),
    index("inspection_lot_receiptLineId_idx").on(table.receiptLineId),
    index("inspection_lot_operationId_idx").on(table.operationId),
    index("inspection_lot_itemId_idx").on(table.itemId),
    index("inspection_lot_supplierId_idx").on(table.supplierId),
    index("inspection_lot_documentId_idx").on(table.documentId),
    index("inspection_lot_workOrderId_idx").on(table.workOrderId),
    index("inspection_lot_qualityIssueId_idx").on(table.qualityIssueId),
    index("inspection_lot_decidedBy_idx").on(table.decidedBy),
    index("inspection_lot_reviewedBy_idx").on(table.reviewedBy),
    index("inspection_lot_createdBy_idx").on(table.createdBy),
    check(
      "inspection_lot_status_check",
      sql`${table.status} in ('pending', 'in_progress', 'in_review', 'accepted', 'rejected', 'cancelled')`,
    ),
    check(
      "inspection_lot_source_check",
      sql`${table.source} in ('receipt', 'operation', 'final', 'manual')`,
    ),
    check(
      "inspection_lot_severity_check",
      sql`${table.severity} in ('normal', 'tightened', 'reduced')`,
    ),
    check(
      "inspection_lot_sizes_check",
      sql`${table.lotSize} > 0 and ${table.sampleSize} >= 1 and ${table.acceptNumber} >= 0 and ${table.rejectNumber} > ${table.acceptNumber}`,
    ),
  ],
);

// One reading: a sample (1-based column) of one characteristic in a lot.
// Its result is derived from the reading and the characteristic, never
// typed. The gauge and its calibration status at the time are kept for
// out-of-calibration look-backs.
export const inspectionMeasurementTable = pgTable(
  "inspection_measurement",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    lotId: text("lot_id")
      .notNull()
      .references(() => inspectionLotTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    characteristicId: text("characteristic_id")
      .notNull()
      .references(() => inspectionPlanCharacteristicTable.id, {
        onUpdate: "cascade",
      }),
    sampleIndex: integer("sample_index").notNull(),
    numberValue: doublePrecision("number_value"),
    result: text("result").$type<"pass" | "fail">(),
    choiceValue: text("choice_value"),
    gaugeId: text("gauge_id").references(() => registerItemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    gaugeStatus: text("gauge_status"),
    note: text("note"),
    recordedBy: p3User("recorded_by"),
    recordedAt: p3Time("recorded_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("inspection_measurement_cell_unique").on(
      table.lotId,
      table.characteristicId,
      table.sampleIndex,
    ),
    index("inspection_measurement_characteristic_idx").on(
      table.characteristicId,
      table.recordedAt,
    ),
    index("inspection_measurement_gauge_idx")
      .on(table.gaugeId, table.recordedAt)
      .where(sql`${table.gaugeId} is not null`),
    index("inspection_measurement_recordedBy_idx").on(table.recordedBy),
    index("inspection_measurement_workspaceId_idx").on(table.workspaceId),
    check(
      "inspection_measurement_result_check",
      sql`${table.result} is null or ${table.result} in ('pass', 'fail')`,
    ),
    check(
      "inspection_measurement_sample_check",
      sql`${table.sampleIndex} >= 1`,
    ),
  ],
);
// -- Q-inspection end --
// -- Q-documents (controlled documents, risks, FMEA) --
// Controlled documents (controlled-document/): a numbered document whose
// revisions go draft -> in review -> approved -> effective -> retired. Only
// one revision of a document is effective; the next one retires it when it
// takes effect (on approval, or on its effective date by the daily job).
export const CONTROLLED_DOCUMENT_KINDS = [
  "procedure",
  "work_instruction",
  "form",
  "specification",
  "policy",
  "other",
] as const;
export type ControlledDocumentKind = (typeof CONTROLLED_DOCUMENT_KINDS)[number];

export const controlledDocumentTable = pgTable(
  "controlled_document",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    title: text("title").notNull(),
    kind: text("kind")
      .$type<ControlledDocumentKind>()
      .notNull()
      .default("procedure"),
    ownerId: p3User("owner_id"),
    // Periodic review: every so many months after the revision in force took
    // effect or was last reviewed, the document is due for review. Null: no
    // periodic review.
    reviewIntervalMonths: integer("review_interval_months"),
    lastReviewedAt: p3Time("last_reviewed_at"),
    lastReviewedBy: p3User("last_reviewed_by"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("controlled_document_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    index("controlled_document_ownerId_idx").on(table.ownerId),
    index("controlled_document_createdBy_idx").on(table.createdBy),
    index("controlled_document_lastReviewedBy_idx").on(table.lastReviewedBy),
    check(
      "controlled_document_kind_check",
      sql`${table.kind} in ('procedure', 'work_instruction', 'form', 'specification', 'policy', 'other')`,
    ),
    check(
      "controlled_document_review_interval_check",
      sql`${table.reviewIntervalMonths} is null or ${table.reviewIntervalMonths} between 1 and 120`,
    ),
  ],
);

export const CONTROLLED_REVISION_STATUSES = [
  "draft",
  "in_review",
  "approved",
  "effective",
  "retired",
] as const;
export type ControlledRevisionStatus =
  (typeof CONTROLLED_REVISION_STATUSES)[number];

// One revision (1, 2, 3 ...). Its body is a Margaya page or one of the
// document's record files; editable only while draft.
export const controlledDocumentRevisionTable = pgTable(
  "controlled_document_revision",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    documentId: text("document_id")
      .notNull()
      .references(() => controlledDocumentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    revision: integer("revision").notNull(),
    status: text("status")
      .$type<ControlledRevisionStatus>()
      .notNull()
      .default("draft"),
    changeSummary: text("change_summary"),
    bodyPageId: text("body_page_id").references(() => pageTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    bodyFileId: text("body_file_id").references(
      () => recordAttachmentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // Kept on approval: the page's title and text as approved, the project
    // whose readers may see them, and a hash of the text or of the file.
    bodyTitle: text("body_title"),
    bodyMarkdown: text("body_markdown"),
    bodyProjectId: text("body_project_id").references(() => projectTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Whether that project is restricted, kept for when it is gone.
    bodyRestricted: boolean("body_restricted").notNull().default(false),
    bodyHash: text("body_hash"),
    // The day it takes effect (the workspace's calendar day); set on approval.
    effectiveFrom: date("effective_from"),
    submittedBy: p3User("submitted_by"),
    submittedAt: p3Time("submitted_at"),
    // Why a reviewer sent it back to draft, the last time.
    reviewNote: text("review_note"),
    approvedBy: p3User("approved_by"),
    approvedAt: p3Time("approved_at"),
    effectiveAt: p3Time("effective_at"),
    retiredAt: p3Time("retired_at"),
    retiredBy: p3User("retired_by"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("controlled_document_revision_unique").on(
      table.documentId,
      table.revision,
    ),
    // At most one effective revision per document.
    uniqueIndex("controlled_document_revision_effective_unique")
      .on(table.documentId)
      .where(sql`${table.status} = 'effective'`),
    index("controlled_document_revision_workspace_status_idx").on(
      table.workspaceId,
      table.status,
    ),
    index("controlled_document_revision_bodyPageId_idx").on(table.bodyPageId),
    index("controlled_document_revision_bodyFileId_idx").on(table.bodyFileId),
    index("controlled_document_revision_bodyProjectId_idx").on(
      table.bodyProjectId,
    ),
    index("controlled_document_revision_submittedBy_idx").on(table.submittedBy),
    index("controlled_document_revision_approvedBy_idx").on(table.approvedBy),
    index("controlled_document_revision_retiredBy_idx").on(table.retiredBy),
    index("controlled_document_revision_createdBy_idx").on(table.createdBy),
    check(
      "controlled_document_revision_status_check",
      sql`${table.status} in ('draft', 'in_review', 'approved', 'effective', 'retired')`,
    ),
  ],
);

// People who must read the effective revision. Each new effective revision
// asks them again (an acknowledgement belongs to one revision).
export const controlledDocumentAssigneeTable = pgTable(
  "controlled_document_assignee",
  {
    documentId: text("document_id")
      .notNull()
      .references(() => controlledDocumentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    primaryKey({ columns: [table.documentId, table.userId] }),
    index("controlled_document_assignee_userId_idx").on(table.userId),
    index("controlled_document_assignee_workspaceId_idx").on(table.workspaceId),
    index("controlled_document_assignee_createdBy_idx").on(table.createdBy),
  ],
);

export const controlledDocumentAckTable = pgTable(
  "controlled_document_ack",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    revisionId: text("revision_id")
      .notNull()
      .references(() => controlledDocumentRevisionTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Who read it: the name stays when the account goes.
    userId: p3User("user_id"),
    userName: text("user_name").notNull().default(""),
    acknowledgedAt: p3Time("acknowledged_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("controlled_document_ack_unique").on(
      table.revisionId,
      table.userId,
    ),
    index("controlled_document_ack_userId_idx").on(table.userId),
    index("controlled_document_ack_workspaceId_idx").on(table.workspaceId),
  ],
);

// Where a document applies: an item, an operation of an item's method, or
// a work instruction.
export const controlledDocumentLinkTable = pgTable(
  "controlled_document_link",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    documentId: text("document_id")
      .notNull()
      .references(() => controlledDocumentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    targetType: text("target_type")
      .$type<"item" | "operation" | "work_instruction">()
      .notNull(),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    operationId: text("operation_id").references(
      () => itemMethodOperationTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    workInstructionId: text("work_instruction_id").references(
      () => workInstructionTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("controlled_document_link_target_unique").on(
      table.documentId,
      table.targetType,
      sql`coalesce(${table.itemId}, ${table.operationId}, ${table.workInstructionId})`,
    ),
    index("controlled_document_link_itemId_idx")
      .on(table.itemId)
      .where(sql`${table.itemId} is not null`),
    index("controlled_document_link_operationId_idx")
      .on(table.operationId)
      .where(sql`${table.operationId} is not null`),
    index("controlled_document_link_workInstructionId_idx")
      .on(table.workInstructionId)
      .where(sql`${table.workInstructionId} is not null`),
    index("controlled_document_link_workspaceId_idx").on(table.workspaceId),
    index("controlled_document_link_createdBy_idx").on(table.createdBy),
    check(
      "controlled_document_link_target_check",
      sql`(${table.targetType} = 'item' and ${table.itemId} is not null and ${table.operationId} is null and ${table.workInstructionId} is null)
        or (${table.targetType} = 'operation' and ${table.operationId} is not null and ${table.itemId} is null and ${table.workInstructionId} is null)
        or (${table.targetType} = 'work_instruction' and ${table.workInstructionId} is not null and ${table.itemId} is null and ${table.operationId} is null)`,
    ),
  ],
);

// The risk register (risk/): likelihood x severity (1-5 each) gives the
// score, worked out on read. Actions are tasks linked to the risk (record
// links). A risk linked to a project is hidden from who can't see it.
export const RISK_STATUSES = [
  "open",
  "mitigating",
  "accepted",
  "closed",
] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];
export const RISK_TARGET_TYPES = [
  "none",
  "item",
  "supplier",
  "work_center",
  "project",
] as const;
export type RiskTargetType = (typeof RISK_TARGET_TYPES)[number];
// An opportunity is scored the same way: likelihood x benefit.
export const RISK_KINDS = ["risk", "opportunity"] as const;
export type RiskKind = (typeof RISK_KINDS)[number];

export const riskTable = pgTable(
  "risk",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    kind: text("kind").$type<RiskKind>().notNull().default("risk"),
    likelihood: integer("likelihood").notNull().default(3),
    severity: integer("severity").notNull().default(3),
    status: text("status").$type<RiskStatus>().notNull().default("open"),
    ownerId: p3User("owner_id"),
    reviewDate: date("review_date"),
    // The review date the daily job last told the owner about.
    alertedReviewDate: date("alerted_review_date"),
    targetType: text("target_type")
      .$type<RiskTargetType>()
      .notNull()
      .default("none"),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    supplierId: text("supplier_id").references(() => supplierTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    projectId: p3Project("project_id"),
    closedAt: p3Time("closed_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("risk_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    index("risk_workspace_review_idx").on(table.workspaceId, table.reviewDate),
    index("risk_ownerId_idx").on(table.ownerId),
    index("risk_itemId_idx").on(table.itemId),
    index("risk_supplierId_idx").on(table.supplierId),
    index("risk_workCenterId_idx").on(table.workCenterId),
    index("risk_projectId_idx").on(table.projectId),
    index("risk_createdBy_idx").on(table.createdBy),
    check("risk_kind_check", sql`${table.kind} in ('risk', 'opportunity')`),
    check("risk_likelihood_check", sql`${table.likelihood} between 1 and 5`),
    check("risk_severity_check", sql`${table.severity} between 1 and 5`),
    check(
      "risk_status_check",
      sql`${table.status} in ('open', 'mitigating', 'accepted', 'closed')`,
    ),
    check(
      "risk_target_type_check",
      sql`${table.targetType} in ('none', 'item', 'supplier', 'work_center', 'project')`,
    ),
  ],
);

// FMEA (risk/fmea*.ts): one analysis of an item, or of one operation of
// its method, with rows scored 1-10; RPN = S x O x D, worked out on read.
export const fmeaTable = pgTable(
  "fmea",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    title: text("title").notNull(),
    kind: text("kind")
      .$type<"design" | "process">()
      .notNull()
      .default("process"),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    operationId: text("operation_id").references(
      () => itemMethodOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    ownerId: p3User("owner_id"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("fmea_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    index("fmea_itemId_idx").on(table.itemId),
    index("fmea_operationId_idx").on(table.operationId),
    index("fmea_ownerId_idx").on(table.ownerId),
    index("fmea_createdBy_idx").on(table.createdBy),
    check("fmea_kind_check", sql`${table.kind} in ('design', 'process')`),
  ],
);

export const fmeaRowTable = pgTable(
  "fmea_row",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    fmeaId: text("fmea_id")
      .notNull()
      .references(() => fmeaTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    failureMode: text("failure_mode").notNull(),
    effect: text("effect"),
    cause: text("cause"),
    currentControls: text("current_controls"),
    severity: integer("severity").notNull().default(5),
    occurrence: integer("occurrence").notNull().default(5),
    detection: integer("detection").notNull().default(5),
    recommendedAction: text("recommended_action"),
    // Scores again once the actions are done; null until someone rates them.
    revisedSeverity: integer("revised_severity"),
    revisedOccurrence: integer("revised_occurrence"),
    revisedDetection: integer("revised_detection"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("fmea_row_fmea_position_idx").on(table.fmeaId, table.position),
    index("fmea_row_workspaceId_idx").on(table.workspaceId),
    index("fmea_row_createdBy_idx").on(table.createdBy),
    check(
      "fmea_row_scores_check",
      sql`${table.severity} between 1 and 10 and ${table.occurrence} between 1 and 10 and ${table.detection} between 1 and 10`,
    ),
    check(
      "fmea_row_revised_check",
      sql`(${table.revisedSeverity} is null or ${table.revisedSeverity} between 1 and 10) and (${table.revisedOccurrence} is null or ${table.revisedOccurrence} between 1 and 10) and (${table.revisedDetection} is null or ${table.revisedDetection} between 1 and 10)`,
    ),
  ],
);
// -- Q-documents end --
// -- Q-suppliers (SCARs, scorecard) --
// A supplier corrective action request (SCAR) on a supplier NCR. The
// supplier answers it through a share link of kind "scar": once per send.
// draft -> sent -> responded -> accepted | rejected (sent back: status sent
// again) -> closed. Only one open SCAR per NCR and supplier.
export const SCAR_STATUSES = [
  "draft",
  "sent",
  "responded",
  "accepted",
  "rejected",
  "closed",
] as const;
export type ScarStatus = (typeof SCAR_STATUSES)[number];
export const SCAR_SECTIONS = [
  "containment",
  "root_cause",
  "corrective_action",
  "preventive_action",
  "verification",
] as const;
export type ScarSection = (typeof SCAR_SECTIONS)[number];

export const supplierCarTable = pgTable(
  "supplier_car",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    issueId: text("issue_id")
      .notNull()
      .references(() => qualityIssueTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    supplierId: text("supplier_id")
      .notNull()
      // No action: a supplier with requests is turned off, not deleted.
      .references(() => supplierTable.id, { onUpdate: "cascade" }),
    status: text("status").$type<ScarStatus>().notNull().default("draft"),
    // The sections the supplier must answer, in order.
    sections: jsonb("sections").$type<ScarSection[]>().notNull().default([]),
    // What we tell the supplier: the problem and what we expect.
    request: text("request"),
    dueDate: date("due_date", { mode: "string" }),
    // Counts each change of what the supplier reads once it was sent; their
    // answer names the one it answers.
    revision: integer("revision").notNull().default(1),
    // The supplier's answer per section; replaced by each new answer.
    responses: jsonb("responses")
      .$type<Partial<Record<ScarSection, string>>>()
      .notNull()
      .default({}),
    responderName: text("responder_name"),
    respondedAt: p3Time("responded_at"),
    responseCount: integer("response_count").notNull().default(0),
    sentAt: p3Time("sent_at"),
    sentBy: p3User("sent_by"),
    // Why an answer was sent back; the supplier reads it.
    decisionNote: text("decision_note"),
    decidedAt: p3Time("decided_at"),
    decidedBy: p3User("decided_by"),
    closedAt: p3Time("closed_at"),
    closedBy: p3User("closed_by"),
    createdBy: p3User("created_by"),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_car_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    uniqueIndex("supplier_car_issue_open_unique")
      .on(table.issueId, table.supplierId)
      .where(sql`${table.status} <> 'closed'`),
    index("supplier_car_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
    ),
    index("supplier_car_supplierId_idx").on(table.supplierId),
    index("supplier_car_issueId_idx").on(table.issueId),
    index("supplier_car_sentBy_idx").on(table.sentBy),
    index("supplier_car_decidedBy_idx").on(table.decidedBy),
    index("supplier_car_closedBy_idx").on(table.closedBy),
    index("supplier_car_createdBy_idx").on(table.createdBy),
    check(
      "supplier_car_status_check",
      sql`${table.status} in ('draft', 'sent', 'responded', 'accepted', 'rejected', 'closed')`,
    ),
    check(
      "supplier_car_response_count_check",
      sql`${table.responseCount} >= 0`,
    ),
  ],
);
// -- Q-suppliers end --
// -- Q-analysis (SPC, calibration impact) --
// -- Q-analysis end --

// Electronic signatures (signature/): who signed which record, when, with
// what meaning, and a SHA-256 of the record's content at that moment. Rows
// are never changed or deleted by the app; the signer's name and email are
// copied so the record still reads right after the person leaves.
export const SIGNATURE_MEANINGS = ["approved", "reviewed", "released"] as const;
export type SignatureMeaning = (typeof SIGNATURE_MEANINGS)[number];

export const recordSignatureTable = pgTable(
  "record_signature",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    // The setting that asked for it (signature/kinds.ts).
    kind: text("kind").notNull(),
    recordType: text("record_type").notNull(),
    recordId: text("record_id").notNull(),
    meaning: text("meaning").$type<SignatureMeaning>().notNull(),
    userId: p3User("user_id"),
    signerName: text("signer_name").notNull(),
    signerEmail: text("signer_email"),
    method: text("method")
      .$type<"password" | "passkey">()
      .notNull()
      .default("password"),
    contentHash: text("content_hash").notNull(),
    comment: text("comment"),
    signedAt: p3Time("signed_at").defaultNow().notNull(),
  },
  (table) => [
    index("record_signature_record_idx").on(
      table.workspaceId,
      table.recordType,
      table.recordId,
      table.signedAt,
    ),
    index("record_signature_userId_idx").on(table.userId),
    check(
      "record_signature_meaning_check",
      sql`${table.meaning} in ('approved', 'reviewed', 'released')`,
    ),
    check(
      "record_signature_method_check",
      sql`${table.method} in ('password', 'passkey')`,
    ),
  ],
);

// Which record kinds need a signature. No row, or an empty list: none.
export const workspaceSignatureSettingsTable = pgTable(
  "workspace_signature_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    kinds: text("kinds").array().notNull().default([]),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("workspace_signature_settings_updatedBy_idx").on(table.updatedBy),
  ],
);

// A person's own signature picture (PNG or JPEG), printed beside their
// signatures on PDFs. One per person, across workspaces, like the avatar.
export const userSignatureImageTable = pgTable("user_signature_image", {
  id: p3Id(),
  userId: text("user_id")
    .notNull()
    .unique("user_signature_image_user_id_unique")
    .references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  data: bytea("data").notNull(),
  createdAt: p3CreatedAt(),
  updatedAt: p3UpdatedAt(),
});

// PDF layouts (printing/pdf-templates.ts): data the one renderer reads,
// never code or HTML. `document` is "default" (every document) or a
// document's key; a document without its own row uses the default. The
// logo is kept on the default row only.
export type PdfTemplateSettings = {
  accent?: string;
  font?: string;
  showLogo?: boolean;
  showWatermark?: boolean;
  headerText?: string | null;
  footerText?: string | null;
  hiddenSections?: string[];
  hiddenColumns?: string[];
  sectionTitles?: Record<string, string>;
  sectionOrder?: string[];
};

export const pdfTemplateTable = pgTable(
  "pdf_template",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    document: text("document").notNull(),
    settings: jsonb("settings")
      .$type<PdfTemplateSettings>()
      .notNull()
      .default({}),
    logoMimeType: text("logo_mime_type"),
    logoData: bytea("logo_data"),
    // A faint picture behind every page (the default row only, like the logo).
    watermarkMimeType: text("watermark_mime_type"),
    watermarkData: bytea("watermark_data"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("pdf_template_workspace_document_unique").on(
      table.workspaceId,
      table.document,
    ),
    index("pdf_template_updatedBy_idx").on(table.updatedBy),
  ],
);

// Label designs (printing/labels.ts), drawn in millimetres. One default per
// kind is what "Print label" picks first.
export const LABEL_KINDS = [
  "item",
  "lot",
  "serial",
  "bin",
  "handling_unit",
  "shipping",
  "work_order",
  "operation",
  "asset",
  "gauge",
  "tool",
] as const;
export type LabelKind = (typeof LABEL_KINDS)[number];

// What a printer prints by itself, each with the label kind it prints:
// a posted receipt's batch and serial labels, a released work order's
// traveler label, a posted shipment's shipping label, a new handling unit's.
export const PRINT_TRIGGERS = [
  "receipt_posted",
  "work_order_released",
  "shipment_posted",
  "handling_unit_created",
] as const;
export type PrintTrigger = (typeof PRINT_TRIGGERS)[number];

export type LabelElement = {
  id: string;
  type: "text" | "field" | "barcode" | "qr" | "datamatrix" | "line" | "box";
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  field?: string;
  size?: number;
  bold?: boolean;
  align?: "left" | "center" | "right";
  thickness?: number;
};

export const labelTemplateTable = pgTable(
  "label_template",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    kind: text("kind").$type<LabelKind>().notNull(),
    widthMm: doublePrecision("width_mm").notNull(),
    heightMm: doublePrecision("height_mm").notNull(),
    elements: jsonb("elements").$type<LabelElement[]>().notNull().default([]),
    isDefault: boolean("is_default").notNull().default(false),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("label_template_workspace_kind_idx").on(
      table.workspaceId,
      table.kind,
    ),
    uniqueIndex("label_template_default_unique")
      .on(table.workspaceId, table.kind)
      .where(sql`${table.isDefault}`),
    index("label_template_createdBy_idx").on(table.createdBy),
    index("label_template_updatedBy_idx").on(table.updatedBy),
    check(
      "label_template_kind_check",
      sql`${table.kind} in ('item', 'lot', 'serial', 'bin', 'handling_unit', 'shipping', 'work_order', 'operation', 'asset', 'gauge', 'tool')`,
    ),
    check(
      "label_template_size_check",
      sql`${table.widthMm} > 0 and ${table.widthMm} <= 300 and ${table.heightMm} > 0 and ${table.heightMm} <= 300`,
    ),
  ],
);

// The GTINs (GS1 trade item numbers) an item goes by, one per pack level,
// stored as 14 digits. A scanned GS1 code finds its item by them.
export const itemGtinTable = pgTable(
  "item_gtin",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    gtin: text("gtin").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("item_gtin_workspace_gtin_unique").on(
      table.workspaceId,
      table.gtin,
    ),
    index("item_gtin_itemId_idx").on(table.itemId),
    index("item_gtin_createdBy_idx").on(table.createdBy),
    check("item_gtin_gtin_check", sql`${table.gtin} ~ '^[0-9]{14}$'`),
  ],
);

// Network label printers that take ZPL on a raw TCP port. A printer is the
// default for the label kinds it lists, at its work center, else its site,
// else the whole workspace. Its host must be on the allow-list.
export const printerTable = pgTable(
  "printer",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    host: text("host").notNull(),
    port: integer("port").notNull().default(9100),
    dpi: integer("dpi").notNull().default(203),
    siteId: text("site_id").references(() => siteTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    labelKinds: text("label_kinds")
      .array()
      .$type<LabelKind[]>()
      .notNull()
      .default([]),
    // What it prints by itself; empty: only what someone sends it.
    printOn: text("print_on")
      .array()
      .$type<PrintTrigger[]>()
      .notNull()
      .default([]),
    active: boolean("active").notNull().default(true),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("printer_workspace_idx").on(table.workspaceId),
    index("printer_siteId_idx").on(table.siteId),
    index("printer_workCenterId_idx").on(table.workCenterId),
    index("printer_createdBy_idx").on(table.createdBy),
    check("printer_port_check", sql`${table.port} between 1 and 65535`),
    check("printer_dpi_check", sql`${table.dpi} in (203, 300, 600)`),
  ],
);

// The hosts (and host:port pairs) an admin allows printers to reach. Empty:
// no network printing, only PDF downloads.
export const printingSettingsTable = pgTable(
  "printing_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    allowedHosts: text("allowed_hosts").array().notNull().default([]),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [index("printing_settings_updatedBy_idx").on(table.updatedBy)],
);

// The print queue: what was sent where, and whether it arrived. `payload`
// is the ZPL as sent, so a retry prints exactly the same label.
export const PRINT_JOB_STATUSES = [
  "queued",
  "sending",
  "printed",
  "failed",
] as const;
export type PrintJobStatus = (typeof PRINT_JOB_STATUSES)[number];

export const printJobTable = pgTable(
  "print_job",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    printerId: text("printer_id").references(() => printerTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    printerName: text("printer_name").notNull(),
    labelTemplateId: text("label_template_id").references(
      () => labelTemplateTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    labelKind: text("label_kind").$type<LabelKind>().notNull(),
    recordId: text("record_id").notNull(),
    recordLabel: text("record_label"),
    copies: integer("copies").notNull().default(1),
    status: text("status").$type<PrintJobStatus>().notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    payload: text("payload").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
    finishedAt: p3Time("finished_at"),
    // A print the server made by itself: trigger, record and printer. Unique,
    // so an event heard twice never prints twice.
    autoKey: text("auto_key"),
  },
  (table) => [
    uniqueIndex("print_job_auto_key_unique")
      .on(table.workspaceId, table.autoKey)
      .where(sql`${table.autoKey} is not null`),
    index("print_job_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("print_job_printerId_idx").on(table.printerId),
    index("print_job_labelTemplateId_idx").on(table.labelTemplateId),
    index("print_job_createdBy_idx").on(table.createdBy),
    check(
      "print_job_status_check",
      sql`${table.status} in ('queued', 'sending', 'printed', 'failed')`,
    ),
    check("print_job_copies_check", sql`${table.copies} between 1 and 500`),
  ],
);

// Production II: rework routings, outside processing, operation batches,
// material requests to the line and parts scrapped at an operation. Same
// rules as phases 3 and 4: quantities numeric(18, 6) in the item's own unit,
// prices numeric(18, 6), history insert-only where it counts.

/** One operation of a rework routing, as it is copied onto an order. */
export type ReworkOperation = {
  name: string;
  processId: string | null;
  workCenterId: string | null;
  setupMinutes: string;
  runMinutes: string;
  instruction: string | null;
};

// A correction on a method: the operations that redo the work when an
// operation (or any, when `operation_id` is null) fails. Written on a draft
// method like the rest of it; an order reads the version it copied, which
// never changes once active.
export const itemMethodReworkTable = pgTable(
  "item_method_rework",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    methodId: text("method_id")
      .notNull()
      .references(() => itemMethodTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    operationId: text("operation_id").references(
      () => itemMethodOperationTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    name: text("name").notNull(),
    operations: jsonb("operations")
      .$type<ReworkOperation[]>()
      .notNull()
      .default([]),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("item_method_rework_method_idx").on(table.methodId, table.position),
    index("item_method_rework_operationId_idx").on(table.operationId),
    index("item_method_rework_workspaceId_idx").on(table.workspaceId),
  ],
);

// What a supplier does for us as outside work (plating, heat treatment),
// with its price and lead time. Prices show with cost:read or
// purchase_order:update only.
export const supplierProcessTable = pgTable(
  "supplier_process",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplierTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    processId: text("process_id")
      .notNull()
      .references(() => processTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Per piece, in the supplier's currency; the minimum is per order line.
    unitPrice: p3Price("unit_price").notNull().default("0"),
    minimumPrice: p3Amount("minimum_price").notNull().default("0"),
    currency: text("currency").notNull(),
    leadDays: integer("lead_days").notNull().default(0),
    note: text("note"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_process_supplier_process_unique").on(
      table.supplierId,
      table.processId,
    ),
    index("supplier_process_processId_idx").on(table.processId),
    index("supplier_process_workspaceId_idx").on(table.workspaceId),
    index("supplier_process_createdBy_idx").on(table.createdBy),
    check(
      "supplier_process_values_check",
      sql`${table.unitPrice} >= 0 and ${table.minimumPrice} >= 0 and ${table.leadDays} between 0 and 3650`,
    ),
  ],
);

export const OUTSIDE_ORDER_STATUSES = [
  // Its purchase order line is written; the pieces are out or about to be.
  "ordered",
  "received",
  "cancelled",
] as const;
export type OutsideOrderStatus = (typeof OUTSIDE_ORDER_STATUSES)[number];

// An operation done by a supplier: the purchase order line for the service,
// and how much came back. The receipt reports the pieces at the operation
// and finishes it. Money stays on the purchase order line.
export const workOrderOutsideTable = pgTable(
  "work_order_outside",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    operationId: text("operation_id")
      .notNull()
      .references(() => workOrderOperationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplierTable.id, { onUpdate: "cascade" }),
    supplierProcessId: text("supplier_process_id").references(
      () => supplierProcessTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    status: text("status")
      .$type<OutsideOrderStatus>()
      .notNull()
      .default("ordered"),
    quantity: p3Quantity("quantity").notNull(),
    receivedQuantity: p3Quantity("received_quantity").notNull().default("0"),
    purchaseOrderId: text("purchase_order_id").references(
      () => purchaseOrderTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    purchaseOrderLineId: text("purchase_order_line_id").references(
      () => purchaseOrderLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    dueDate: date("due_date", { mode: "string" }),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("work_order_outside_operation_unique").on(table.operationId),
    index("work_order_outside_order_idx").on(table.workOrderId),
    index("work_order_outside_supplierId_idx").on(table.supplierId),
    index("work_order_outside_supplierProcessId_idx").on(
      table.supplierProcessId,
    ),
    index("work_order_outside_purchaseOrderId_idx").on(table.purchaseOrderId),
    index("work_order_outside_line_idx").on(table.purchaseOrderLineId),
    index("work_order_outside_workspace_status_idx").on(
      table.workspaceId,
      table.status,
    ),
    index("work_order_outside_createdBy_idx").on(table.createdBy),
    check(
      "work_order_outside_values_check",
      sql`${table.status} in ('ordered', 'received', 'cancelled') and ${table.quantity} > 0 and ${table.receivedQuantity} >= 0`,
    ),
  ],
);

export const OPERATION_BATCH_STATUSES = [
  "planned",
  "running",
  "done",
  "cancelled",
] as const;
export type OperationBatchStatus = (typeof OPERATION_BATCH_STATUSES)[number];

// The same operation of several orders run together: one setup, one timer.
// Finishing splits the batch's time back to each order by its pieces.
export const operationBatchTable = pgTable(
  "operation_batch",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    status: text("status")
      .$type<OperationBatchStatus>()
      .notNull()
      .default("planned"),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    note: text("note"),
    startedBy: p3User("started_by"),
    startedAt: p3Time("started_at"),
    finishedBy: p3User("finished_by"),
    finishedAt: p3Time("finished_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("operation_batch_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("operation_batch_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("operation_batch_workCenterId_idx").on(table.workCenterId),
    index("operation_batch_startedBy_idx").on(table.startedBy),
    index("operation_batch_finishedBy_idx").on(table.finishedBy),
    index("operation_batch_createdBy_idx").on(table.createdBy),
    check(
      "operation_batch_status_check",
      sql`${table.status} in ('planned', 'running', 'done', 'cancelled')`,
    ),
  ],
);

// One order's operation in a batch. An operation is in one batch at most;
// cancelling a batch frees its operations.
export const operationBatchMemberTable = pgTable(
  "operation_batch_member",
  {
    batchId: text("batch_id")
      .notNull()
      .references(() => operationBatchTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    operationId: text("operation_id")
      .notNull()
      .references(() => workOrderOperationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    // The time entry the batch's time went to on finishing.
    timeEntryId: text("time_entry_id"),
  },
  (table) => [
    primaryKey({
      name: "operation_batch_member_pk",
      columns: [table.batchId, table.operationId],
    }),
    uniqueIndex("operation_batch_member_operation_unique").on(
      table.operationId,
    ),
    index("operation_batch_member_workspaceId_idx").on(table.workspaceId),
  ],
);

export const MATERIAL_REQUEST_STATUSES = [
  "open",
  "delivered",
  "cancelled",
] as const;
export type MaterialRequestStatus = (typeof MATERIAL_REQUEST_STATUSES)[number];

// The floor asks the warehouse for material at the line. Delivering posts a
// stock move to the line's bin; nothing is used up until it is issued.
export const materialRequestTable = pgTable(
  "material_request",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    status: text("status")
      .$type<MaterialRequestStatus>()
      .notNull()
      .default("open"),
    workOrderId: text("work_order_id").references(() => workOrderTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    operationId: text("operation_id").references(
      () => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    workCenterId: text("work_center_id").references(() => workCenterTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    siteId: p3Site().notNull(),
    itemId: p3Item().notNull(),
    quantity: p3Quantity("quantity").notNull(),
    // The bin at the line; null: the work center's staging bin when it is
    // delivered.
    toBinId: p3OptionalBin("to_bin_id"),
    note: text("note"),
    requestedBy: p3User("requested_by"),
    requestedAt: p3Time("requested_at").defaultNow().notNull(),
    handledBy: p3User("handled_by"),
    handledAt: p3Time("handled_at"),
    cancelReason: text("cancel_reason"),
    // The transfer that brought it.
    documentId: text("document_id").references(
      () => inventoryDocumentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    deliveredQuantity: p3Quantity("delivered_quantity"),
  },
  (table) => [
    uniqueIndex("material_request_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    // The warehouse's queue.
    index("material_request_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.requestedAt,
    ),
    index("material_request_workOrderId_idx").on(table.workOrderId),
    index("material_request_operationId_idx").on(table.operationId),
    index("material_request_workCenterId_idx").on(table.workCenterId),
    index("material_request_siteId_idx").on(table.siteId),
    index("material_request_itemId_idx").on(table.itemId),
    index("material_request_toBinId_idx").on(table.toBinId),
    index("material_request_documentId_idx").on(table.documentId),
    index("material_request_requestedBy_idx").on(table.requestedBy),
    index("material_request_handledBy_idx").on(table.handledBy),
    check(
      "material_request_values_check",
      sql`${table.status} in ('open', 'delivered', 'cancelled') and ${table.quantity} > 0 and (${table.deliveredQuantity} is null or ${table.deliveredQuantity} > 0)`,
    ),
  ],
);

// A part that broke at an operation: the material line needs that much more,
// and why is kept. Taking it back is a row of its own (reverses_id).
export const workOrderPartScrapTable = pgTable(
  "work_order_part_scrap",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: p4Order(),
    operationId: text("operation_id").references(
      () => workOrderOperationTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    materialId: text("material_id")
      .notNull()
      .references(() => workOrderMaterialTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    quantity: p3Quantity("quantity").notNull(),
    reasonId: text("reason_id").references(() => productionReasonTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    note: text("note"),
    reversesId: text("reverses_id"),
    recordedBy: p3User("recorded_by"),
    recordedAt: p3Time("recorded_at").defaultNow().notNull(),
  },
  (table) => [
    index("work_order_part_scrap_workspaceId_idx").on(table.workspaceId),
    index("work_order_part_scrap_order_idx").on(
      table.workOrderId,
      table.recordedAt,
    ),
    index("work_order_part_scrap_operationId_idx").on(table.operationId),
    index("work_order_part_scrap_materialId_idx").on(table.materialId),
    index("work_order_part_scrap_reasonId_idx").on(table.reasonId),
    index("work_order_part_scrap_recordedBy_idx").on(table.recordedBy),
    uniqueIndex("work_order_part_scrap_reverses_unique").on(table.reversesId),
    check(
      "work_order_part_scrap_values_check",
      sql`${table.quantity} <> 0 and (${table.reversesId} is null or ${table.quantity} < 0)`,
    ),
  ],
);

// Configurator and engineering (configurator/). A configurable item has
// questions (parameters) and rules; rules are expression trees of the safe
// engine in custom-field/formula.ts, never code. A configuration is the
// frozen result of one set of answers: its BOM, routing and price, reused
// when the same answers come again. Prices stay behind sales_price:read and
// never leave through events, hints or webhooks.
export const CONFIGURATOR_PARAMETER_TYPES = [
  "number",
  "choice",
  "boolean",
] as const;
export type ConfiguratorParameterType =
  (typeof CONFIGURATOR_PARAMETER_TYPES)[number];

export const CONFIGURATOR_RULE_KINDS = [
  "line",
  "operation",
  "price",
  "allowed",
] as const;
export type ConfiguratorRuleKind = (typeof CONFIGURATOR_RULE_KINDS)[number];

/** One expression of a rule: what was typed, and the checked tree. */
export type ConfiguratorExpression = {
  text: string;
  tree: Record<string, unknown>;
};
export type ConfiguratorRuleExpressions = Partial<
  Record<
    "when" | "quantity" | "amount" | "setup" | "run" | "min" | "max",
    ConfiguratorExpression
  >
>;

export const configuratorFamilyTable = pgTable(
  "configurator_family",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Goes up with every change to a question or rule, so a saved
    // configuration is reused only for the rules it was made with.
    revision: integer("revision").notNull().default(1),
    // The currency price rules add in; documents in another currency are
    // configured without a price change (never converted).
    currency: text("currency").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("configurator_family_item_unique").on(table.itemId),
    index("configurator_family_workspaceId_idx").on(table.workspaceId),
    index("configurator_family_createdBy_idx").on(table.createdBy),
  ],
);

export const configuratorGroupTable = pgTable(
  "configurator_group",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("configurator_group_item_idx").on(table.itemId, table.position),
    index("configurator_group_workspaceId_idx").on(table.workspaceId),
  ],
);

export const configuratorParameterTable = pgTable(
  "configurator_parameter",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Null: ungrouped. Deleting a group leaves its questions ungrouped.
    groupId: text("group_id").references(() => configuratorGroupTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // What rules call it: lower case letters, digits and underscores.
    key: text("key").notNull(),
    label: text("label").notNull(),
    type: text("type").$type<ConfiguratorParameterType>().notNull(),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    unit: text("unit"),
    min: numeric("min", { precision: 18, scale: 6 }),
    max: numeric("max", { precision: 18, scale: 6 }),
    defaultValue: text("default_value"),
    required: boolean("required").notNull().default(true),
    help: text("help"),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("configurator_parameter_item_key_unique").on(
      table.itemId,
      sql`lower(${table.key})`,
    ),
    index("configurator_parameter_workspaceId_idx").on(table.workspaceId),
    index("configurator_parameter_groupId_idx").on(table.groupId),
    check(
      "configurator_parameter_type_check",
      sql`${table.type} in ('number', 'choice', 'boolean')`,
    ),
    check(
      "configurator_parameter_range_check",
      sql`${table.min} is null or ${table.max} is null or ${table.min} <= ${table.max}`,
    ),
  ],
);

// line: a BOM line of the item's method (matched by component), kept only
// when `when` holds, with `quantity` per piece. operation: a routing step
// (matched by name), kept when `when` holds, with `setup` and `run` minutes.
// price: `amount` per piece added when `when` holds. allowed: the range
// (`min`, `max`) or choices (`options`) a question allows when `when` holds.
export const configuratorRuleTable = pgTable(
  "configurator_rule",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind").$type<ConfiguratorRuleKind>().notNull(),
    label: text("label"),
    componentItemId: text("component_item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    operationName: text("operation_name"),
    parameterId: text("parameter_id").references(
      () => configuratorParameterTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    expressions: jsonb("expressions")
      .$type<ConfiguratorRuleExpressions>()
      .notNull()
      .default({}),
    options: jsonb("options").$type<string[]>().notNull().default([]),
    message: text("message"),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("configurator_rule_item_idx").on(table.itemId, table.position),
    index("configurator_rule_workspaceId_idx").on(table.workspaceId),
    index("configurator_rule_componentItemId_idx").on(table.componentItemId),
    index("configurator_rule_parameterId_idx").on(table.parameterId),
    check(
      "configurator_rule_kind_check",
      sql`${table.kind} in ('line', 'operation', 'price', 'allowed')`,
    ),
  ],
);

export type ConfiguredBomLine = {
  componentItemId: string;
  number: string;
  name: string;
  quantity: string;
  unitCode: string | null;
  lineType: string;
  operationName: string | null;
};
export type ConfiguredOperation = {
  methodOperationId: string;
  name: string;
  setupMinutes: string;
  runMinutes: string;
};
export type ConfiguredMaterial = {
  itemId: string;
  quantityPer: string;
  scrapPercent: string;
  consume: "manual" | "backflush";
  methodOperationId: string | null;
  note: string | null;
};
export type ConfiguredPriceLine = { label: string; amount: string };

export const itemConfigurationTable = pgTable(
  "item_configuration",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The method version it was worked out from; its rows stay (archived
    // versions are kept), so a work order made later copies the same steps.
    methodId: text("method_id").references(() => itemMethodTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    methodVersion: integer("method_version"),
    familyRevision: integer("family_revision").notNull(),
    // Same answers, rules and method: same hash, same configuration.
    answersHash: text("answers_hash").notNull(),
    answers: jsonb("answers")
      .$type<Record<string, string | number | boolean>>()
      .notNull(),
    summary: text("summary").notNull(),
    bom: jsonb("bom").$type<ConfiguredBomLine[]>().notNull().default([]),
    routing: jsonb("routing")
      .$type<ConfiguredOperation[]>()
      .notNull()
      .default([]),
    materials: jsonb("materials")
      .$type<ConfiguredMaterial[]>()
      .notNull()
      .default([]),
    // Money: read only with sales_price:read.
    priceAdjustment: p3Price("price_adjustment").notNull().default("0"),
    currency: text("currency").notNull(),
    priceLines: jsonb("price_lines")
      .$type<ConfiguredPriceLine[]>()
      .notNull()
      .default([]),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("item_configuration_item_hash_unique").on(
      table.itemId,
      table.answersHash,
    ),
    index("item_configuration_workspaceId_idx").on(table.workspaceId),
    index("item_configuration_methodId_idx").on(table.methodId),
    index("item_configuration_createdBy_idx").on(table.createdBy),
  ],
);

export const CONFIGURED_RECORD_TYPES = [
  "sales_quote_line",
  "sales_order_line",
  "work_order",
] as const;
export type ConfiguredRecordType = (typeof CONFIGURED_RECORD_TYPES)[number];

// Which quote line, order line or work order carries which configuration;
// one each.
export const itemConfigurationUseTable = pgTable(
  "item_configuration_use",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    configurationId: text("configuration_id")
      .notNull()
      .references(() => itemConfigurationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    recordType: text("record_type").$type<ConfiguredRecordType>().notNull(),
    recordId: text("record_id").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("item_configuration_use_record_unique").on(
      table.recordType,
      table.recordId,
    ),
    index("item_configuration_use_configurationId_idx").on(
      table.configurationId,
    ),
    index("item_configuration_use_workspaceId_idx").on(table.workspaceId),
    index("item_configuration_use_createdBy_idx").on(table.createdBy),
    check(
      "item_configuration_use_type_check",
      sql`${table.recordType} in ('sales_quote_line', 'sales_order_line', 'work_order')`,
    ),
  ],
);

// Material properties: substance, form, grade and finish (per substance)
// and dimension (per form). Lookups for material items and their numbers.
export const MATERIAL_PROPERTY_KINDS = [
  "substance",
  "form",
  "grade",
  "finish",
  "dimension",
] as const;
export type MaterialPropertyKind = (typeof MATERIAL_PROPERTY_KINDS)[number];

export const materialPropertyTable = pgTable(
  "material_property",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    kind: text("kind").$type<MaterialPropertyKind>().notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    // grade and finish: their substance; dimension: its form.
    parentId: text("parent_id").references(
      (): AnyPgColumn => materialPropertyTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    position: integer("position").notNull().default(0),
    archivedAt: p3Time("archived_at"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("material_property_code_unique").on(
      table.workspaceId,
      table.kind,
      sql`coalesce(${table.parentId}, '')`,
      sql`lower(${table.code})`,
    ),
    index("material_property_parentId_idx").on(table.parentId),
    check(
      "material_property_kind_check",
      sql`${table.kind} in ('substance', 'form', 'grade', 'finish', 'dimension')`,
    ),
    check(
      "material_property_parent_check",
      sql`(${table.kind} in ('substance', 'form')) = (${table.parentId} is null)`,
    ),
  ],
);

const w8cProperty = (name: string) =>
  text(name).references(() => materialPropertyTable.id, {
    onDelete: "restrict",
    onUpdate: "cascade",
  });

export const itemMaterialTable = pgTable(
  "item_material",
  {
    itemId: text("item_id")
      .primaryKey()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    substanceId: w8cProperty("substance_id"),
    formId: w8cProperty("form_id"),
    gradeId: w8cProperty("grade_id"),
    finishId: w8cProperty("finish_id"),
    dimensionId: w8cProperty("dimension_id"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("item_material_workspaceId_idx").on(table.workspaceId),
    index("item_material_substanceId_idx").on(table.substanceId),
    index("item_material_formId_idx").on(table.formId),
    index("item_material_gradeId_idx").on(table.gradeId),
    index("item_material_finishId_idx").on(table.finishId),
    index("item_material_dimensionId_idx").on(table.dimensionId),
    index("item_material_updatedBy_idx").on(table.updatedBy),
  ],
);

// No row: no material number pattern (new material items take the item
// sequence).
export const engineeringSettingsTable = pgTable(
  "engineering_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Tokens {substance} {form} {grade} {finish} {dimension} (their codes).
    materialNumberPattern: text("material_number_pattern"),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [index("engineering_settings_updatedBy_idx").on(table.updatedBy)],
);

// The engineering BOM: what the design is made of, kept apart from the make
// methods (the manufacturing BOM). Each line says how the manufacturing BOM
// takes it: as it is, as a phantom (its own EBOM lines instead) or not at
// all, with an optional line type (make or buy).
export const engineeringBomTable = pgTable(
  "engineering_bom",
  {
    itemId: text("item_id")
      .primaryKey()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    changedAt: p3Time("changed_at").defaultNow().notNull(),
    changedBy: p3User("changed_by"),
    // The make method version last built from it.
    mbomMethodId: text("mbom_method_id").references(() => itemMethodTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    mbomBuiltAt: p3Time("mbom_built_at"),
    // Set when the EBOM changes after a manufacturing BOM was built.
    reviewNeeded: boolean("review_needed").notNull().default(false),
    reviewedAt: p3Time("reviewed_at"),
    reviewedBy: p3User("reviewed_by"),
  },
  (table) => [
    index("engineering_bom_workspaceId_idx").on(table.workspaceId),
    index("engineering_bom_mbomMethodId_idx").on(table.mbomMethodId),
    index("engineering_bom_changedBy_idx").on(table.changedBy),
    index("engineering_bom_reviewedBy_idx").on(table.reviewedBy),
  ],
);

export const ENGINEERING_BOM_ACTIONS = [
  "keep",
  "phantom",
  "leave_out",
] as const;
export type EngineeringBomAction = (typeof ENGINEERING_BOM_ACTIONS)[number];

export const engineeringBomLineTable = pgTable(
  "engineering_bom_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => engineeringBomTable.itemId, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    componentItemId: text("component_item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    // In the component's own unit, per one parent.
    quantity: p3Quantity("quantity").notNull(),
    // Reference designators or find numbers from the drawing.
    reference: text("reference"),
    note: text("note"),
    mbomAction: text("mbom_action")
      .$type<EngineeringBomAction>()
      .notNull()
      .default("keep"),
    // Null: the component's supply decides.
    lineType: text("line_type").$type<ItemMethodLineType>(),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("engineering_bom_line_item_idx").on(table.itemId, table.position),
    index("engineering_bom_line_componentItemId_idx").on(table.componentItemId),
    index("engineering_bom_line_workspaceId_idx").on(table.workspaceId),
    check(
      "engineering_bom_line_values_check",
      sql`${table.quantity} > 0 and ${table.componentItemId} <> ${table.itemId} and ${table.mbomAction} in ('keep', 'phantom', 'leave_out') and (${table.lineType} is null or ${table.lineType} in ('sub_assembly', 'kit', 'bought', 'stock'))`,
    ),
  ],
);

// Compliance: substances of concern and declarations per item, supplier or
// supplier and item, for RoHS, REACH and conflict minerals.
export const COMPLIANCE_REGULATIONS = [
  "rohs",
  "reach",
  "conflict_minerals",
] as const;
export type ComplianceRegulation = (typeof COMPLIANCE_REGULATIONS)[number];
export const COMPLIANCE_STATUSES = [
  "compliant",
  "exempt",
  "not_compliant",
  "unknown",
] as const;
export type ComplianceStatus = (typeof COMPLIANCE_STATUSES)[number];

export const complianceSubstanceTable = pgTable(
  "compliance_substance",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    regulation: text("regulation").$type<ComplianceRegulation>().notNull(),
    name: text("name").notNull(),
    casNumber: text("cas_number"),
    note: text("note"),
    archivedAt: p3Time("archived_at"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("compliance_substance_name_unique").on(
      table.workspaceId,
      table.regulation,
      sql`lower(${table.name})`,
    ),
    check(
      "compliance_substance_regulation_check",
      sql`${table.regulation} in ('rohs', 'reach', 'conflict_minerals')`,
    ),
  ],
);

export const complianceDeclarationTable = pgTable(
  "compliance_declaration",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    regulation: text("regulation").$type<ComplianceRegulation>().notNull(),
    // An item alone, a supplier alone (everything it supplies), or both.
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    supplierId: text("supplier_id").references(() => supplierTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    status: text("status").$type<ComplianceStatus>().notNull(),
    exemption: text("exemption"),
    validUntil: date("valid_until", { mode: "string" }),
    documentUrl: text("document_url"),
    note: text("note"),
    declaredBy: p3User("declared_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("compliance_declaration_subject_unique").on(
      table.workspaceId,
      table.regulation,
      sql`coalesce(${table.itemId}, '')`,
      sql`coalesce(${table.supplierId}, '')`,
    ),
    index("compliance_declaration_itemId_idx").on(table.itemId),
    index("compliance_declaration_supplierId_idx").on(table.supplierId),
    index("compliance_declaration_declaredBy_idx").on(table.declaredBy),
    check(
      "compliance_declaration_values_check",
      sql`(${table.itemId} is not null or ${table.supplierId} is not null) and ${table.regulation} in ('rohs', 'reach', 'conflict_minerals') and ${table.status} in ('compliant', 'exempt', 'not_compliant', 'unknown')`,
    ),
  ],
);

// The substances a declaration says the part contains.
export const complianceDeclarationSubstanceTable = pgTable(
  "compliance_declaration_substance",
  {
    declarationId: text("declaration_id")
      .notNull()
      .references(() => complianceDeclarationTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    substanceId: text("substance_id")
      .notNull()
      .references(() => complianceSubstanceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    // Parts per million by weight, when the supplier gives it.
    ppm: numeric("ppm", { precision: 12, scale: 3 }),
  },
  (table) => [
    primaryKey({
      name: "compliance_declaration_substance_pk",
      columns: [table.declarationId, table.substanceId],
    }),
    index("compliance_declaration_substance_substanceId_idx").on(
      table.substanceId,
    ),
    index("compliance_declaration_substance_workspaceId_idx").on(
      table.workspaceId,
    ),
    check(
      "compliance_declaration_substance_ppm_check",
      sql`${table.ppm} is null or ${table.ppm} >= 0`,
    ),
  ],
);

// Process manufacturing: a formula item makes in batches. Its make method's
// lines stay per one unit (so planning and costs read them as usual); the
// batch size only shows and scales them per batch.
export const itemFormulaTable = pgTable(
  "item_formula",
  {
    itemId: text("item_id")
      .primaryKey()
      .references(() => itemTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    batchSize: p3Quantity("batch_size").notNull(),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("item_formula_workspaceId_idx").on(table.workspaceId),
    index("item_formula_updatedBy_idx").on(table.updatedBy),
    check("item_formula_batch_check", sql`${table.batchSize} > 0`),
  ],
);

export const PROCESS_OUTPUT_KINDS = ["co_product", "by_product"] as const;
export type ProcessOutputKind = (typeof PROCESS_OUTPUT_KINDS)[number];

// What else a batch gives, per batch of the formula.
export const itemFormulaOutputTable = pgTable(
  "item_formula_output",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    itemId: text("item_id")
      .notNull()
      .references(() => itemFormulaTable.itemId, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    outputItemId: text("output_item_id")
      .notNull()
      .references(() => itemTable.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    kind: text("kind").$type<ProcessOutputKind>().notNull(),
    quantity: p3Quantity("quantity").notNull(),
    position: integer("position").notNull().default(0),
  },
  (table) => [
    uniqueIndex("item_formula_output_unique").on(
      table.itemId,
      table.outputItemId,
    ),
    index("item_formula_output_outputItemId_idx").on(table.outputItemId),
    index("item_formula_output_workspaceId_idx").on(table.workspaceId),
    check(
      "item_formula_output_values_check",
      sql`${table.quantity} > 0 and ${table.kind} in ('co_product', 'by_product') and ${table.outputItemId} <> ${table.itemId}`,
    ),
  ],
);

// The co-products and by-products a work order gives besides its item,
// copied from the formula and received into stock on their own.
export const workOrderOutputTable = pgTable(
  "work_order_output",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    workOrderId: text("work_order_id")
      .notNull()
      .references(() => workOrderTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: p3Item().notNull(),
    kind: text("kind").$type<ProcessOutputKind>().notNull(),
    // Per one piece of the order's item.
    quantityPer: p3Factor("quantity_per").notNull(),
    // Kept with the receipts that post it, in their transaction.
    receivedQuantity: p3Quantity("received_quantity").notNull().default("0"),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("work_order_output_order_item_unique").on(
      table.workOrderId,
      table.itemId,
    ),
    index("work_order_output_itemId_idx").on(table.itemId),
    index("work_order_output_workspaceId_idx").on(table.workspaceId),
    check(
      "work_order_output_values_check",
      sql`${table.quantityPer} > 0 and ${table.receivedQuantity} >= 0 and ${table.kind} in ('co_product', 'by_product')`,
    ),
  ],
);

// Spare parts of a maintenance plan or order (exactly one of the two). A
// plan's parts are copied onto each order it creates. On an order,
// `issuedQuantity` is what stock documents of kind "issue" with the order as
// source took out, less what came back; the rest of an open order's parts
// counts as reserved. Quantities in the item's own unit; no prices here.
export const maintenancePartTable = pgTable(
  "maintenance_part",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    planId: text("plan_id").references(() => maintenancePlanTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    orderId: text("order_id").references(() => maintenanceOrderTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    itemId: p3Item().notNull(),
    quantity: p3Quantity("quantity").notNull(),
    issuedQuantity: p3Quantity("issued_quantity").notNull().default("0"),
    // Where it usually comes from; the person issuing may choose another.
    siteId: p3Site(),
    binId: p3OptionalBin("bin_id"),
    note: text("note"),
    position: integer("position").notNull().default(0),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("maintenance_part_plan_idx").on(table.planId, table.position),
    index("maintenance_part_order_idx").on(table.orderId, table.position),
    index("maintenance_part_workspace_item_idx").on(
      table.workspaceId,
      table.itemId,
    ),
    index("maintenance_part_itemId_idx").on(table.itemId),
    index("maintenance_part_siteId_idx").on(table.siteId),
    index("maintenance_part_binId_idx").on(table.binId),
    index("maintenance_part_createdBy_idx").on(table.createdBy),
    check(
      "maintenance_part_owner_check",
      sql`(${table.planId} is null) <> (${table.orderId} is null)`,
    ),
    check(
      "maintenance_part_quantity_check",
      sql`${table.quantity} > 0 and ${table.issuedQuantity} >= 0`,
    ),
  ],
);
// -- L-portal (supplier portal accounts) --
// Whether supplier contacts may sign in to the supplier portal. No row: off.
export const supplierPortalSettingsTable = pgTable(
  "supplier_portal_settings",
  {
    workspaceId: p3Workspace().primaryKey(),
    enabled: boolean("enabled").notNull().default(false),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("supplier_portal_settings_updatedBy_idx").on(table.updatedBy),
  ],
);

export const SUPPLIER_PORTAL_ACCOUNT_STATUSES = [
  "invited",
  "active",
  "disabled",
] as const;
export type SupplierPortalAccountStatus =
  (typeof SUPPLIER_PORTAL_ACCOUNT_STATUSES)[number];

// A supplier contact's own sign-in to the supplier portal. It is not a
// person of the workspace: no user, no member row, no cookie. Only hashes are
// stored: the password (password-hash.ts) and the invite token (SHA-256).
// Deleting the contact or the supplier deletes the account and its sessions.
export const supplierPortalAccountTable = pgTable(
  "supplier_portal_account",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    supplierId: p3OwnSupplier(),
    contactId: text("contact_id")
      .notNull()
      .references(() => supplierContactTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The sign-in name, lowercased; copied from the contact when invited.
    email: text("email").notNull(),
    // Null until the contact accepts the invite and chooses a password.
    passwordHash: text("password_hash"),
    status: text("status")
      .$type<SupplierPortalAccountStatus>()
      .notNull()
      .default("invited"),
    // The last invite's token, while it can still be used.
    inviteTokenHash: text("invite_token_hash"),
    inviteExpiresAt: p3Time("invite_expires_at"),
    invitedAt: p3Time("invited_at"),
    invitedBy: p3User("invited_by"),
    activatedAt: p3Time("activated_at"),
    // Wrong passwords since `failedSince`; enough of them within a while lock
    // the account for a while.
    failedAttempts: integer("failed_attempts").notNull().default(0),
    failedSince: p3Time("failed_since"),
    lockedUntil: p3Time("locked_until"),
    lastSignInAt: p3Time("last_sign_in_at"),
    disabledAt: p3Time("disabled_at"),
    disabledBy: p3User("disabled_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_portal_account_email_unique").on(
      table.workspaceId,
      sql`lower(${table.email})`,
    ),
    uniqueIndex("supplier_portal_account_contact_unique").on(table.contactId),
    uniqueIndex("supplier_portal_account_invite_unique")
      .on(table.inviteTokenHash)
      .where(sql`${table.inviteTokenHash} is not null`),
    index("supplier_portal_account_login_idx").on(sql`lower(${table.email})`),
    index("supplier_portal_account_supplierId_idx").on(table.supplierId),
    index("supplier_portal_account_invitedBy_idx").on(table.invitedBy),
    index("supplier_portal_account_disabledBy_idx").on(table.disabledBy),
    check(
      "supplier_portal_account_status_check",
      sql`${table.status} in ('invited', 'active', 'disabled')`,
    ),
    check(
      "supplier_portal_account_attempts_check",
      sql`${table.failedAttempts} >= 0`,
    ),
  ],
);

// One signed-in browser of a portal account. Only the token's SHA-256 is
// stored. A session ends at `expiresAt`, or sooner when unused for a while
// (supplier-portal/session.ts).
export const supplierPortalSessionTable = pgTable(
  "supplier_portal_session",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    accountId: text("account_id")
      .notNull()
      .references(() => supplierPortalAccountTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    tokenHash: text("token_hash").notNull(),
    createdAt: p3CreatedAt(),
    lastSeenAt: p3Time("last_seen_at").defaultNow().notNull(),
    expiresAt: p3Time("expires_at").notNull(),
  },
  (table) => [
    uniqueIndex("supplier_portal_session_token_unique").on(table.tokenHash),
    index("supplier_portal_session_accountId_idx").on(table.accountId),
    index("supplier_portal_session_workspaceId_idx").on(table.workspaceId),
    index("supplier_portal_session_expires_idx").on(table.expiresAt),
  ],
);
// -- L-portal end --
// -- L-returns (supplier returns) --
// Received goods sent back to their supplier. draft -> shipped (a posted
// shipment through Inventory, source "supplier_return") -> back to draft
// when that shipment is voided; draft -> cancelled. A line taken from a
// receipt line may return at most what that line received, less what other
// returns not cancelled take of it; checked again under lock when shipping.
export const SUPPLIER_RETURN_STATUSES = [
  "draft",
  "shipped",
  "cancelled",
] as const;
export type SupplierReturnStatus = (typeof SUPPLIER_RETURN_STATUSES)[number];

export const supplierReturnTable = pgTable(
  "supplier_return",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    // No cascade: what went back keeps its supplier, like orders and bills.
    supplierId: text("supplier_id")
      .notNull()
      .references(() => supplierTable.id, { onUpdate: "cascade" }),
    purchaseOrderId: text("purchase_order_id").references(
      () => purchaseOrderTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    siteId: p3Site().notNull(),
    status: text("status")
      .$type<SupplierReturnStatus>()
      .notNull()
      .default("draft"),
    reason: text("reason"),
    // The supplier's own return authorisation number.
    supplierRma: text("supplier_rma"),
    qualityIssueId: text("quality_issue_id").references(
      () => qualityIssueTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    supplierCarId: text("supplier_car_id").references(
      () => supplierCarTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    notes: text("notes"),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    // What the supplier keeps for taking the goods back, in the order's
    // currency (the supplier's without an order). Shown with price rights.
    restockingFee: p3Amount("restocking_fee"),
    // The order that buys the goods again.
    replacementOrderId: text("replacement_order_id").references(
      () => purchaseOrderTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The posted shipment; cleared again when it is voided.
    documentId: text("document_id").references(
      () => inventoryDocumentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    shippedBy: p3User("shipped_by"),
    shippedAt: p3Time("shipped_at"),
    cancelledBy: p3User("cancelled_by"),
    cancelledAt: p3Time("cancelled_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("supplier_return_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("supplier_return_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("supplier_return_supplierId_idx").on(table.supplierId),
    index("supplier_return_purchaseOrderId_idx").on(table.purchaseOrderId),
    index("supplier_return_siteId_idx").on(table.siteId),
    index("supplier_return_qualityIssueId_idx").on(table.qualityIssueId),
    index("supplier_return_supplierCarId_idx").on(table.supplierCarId),
    index("supplier_return_documentId_idx").on(table.documentId),
    index("supplier_return_replacementOrderId_idx").on(
      table.replacementOrderId,
    ),
    index("supplier_return_shippedBy_idx").on(table.shippedBy),
    index("supplier_return_cancelledBy_idx").on(table.cancelledBy),
    index("supplier_return_createdBy_idx").on(table.createdBy),
    check(
      "supplier_return_status_check",
      sql`${table.status} in ('draft', 'shipped', 'cancelled')`,
    ),
  ],
);

export const supplierReturnLineTable = pgTable(
  "supplier_return_line",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    returnId: text("return_id")
      .notNull()
      .references(() => supplierReturnTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The receipt line it sends back; null for a line typed in.
    receiptLineId: text("receipt_line_id").references(
      () => inventoryDocumentLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    purchaseOrderLineId: text("purchase_order_line_id").references(
      () => purchaseOrderLineTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    itemId: p3Item().notNull(),
    // In the item's own unit.
    quantity: p3Quantity("quantity").notNull(),
    // Where it leaves from; null: the item's usual bin at the site.
    binId: p3OptionalBin("bin_id"),
    // Batch and serial items: which lots, adding up to the quantity.
    lots: jsonb("lots")
      .$type<{ lotId: string; quantity: string }[]>()
      .notNull()
      .default([]),
    reason: text("reason").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("supplier_return_line_return_idx").on(table.returnId, table.position),
    index("supplier_return_line_workspaceId_idx").on(table.workspaceId),
    index("supplier_return_line_receiptLineId_idx").on(table.receiptLineId),
    index("supplier_return_line_purchaseOrderLineId_idx").on(
      table.purchaseOrderLineId,
    ),
    index("supplier_return_line_itemId_idx").on(table.itemId),
    index("supplier_return_line_binId_idx").on(table.binId),
    check("supplier_return_line_quantity_check", sql`${table.quantity} > 0`),
  ],
);
// -- L-returns end --
// -- L-units (handling units) --
// A box or pallet that goods are packed into; units nest (a pallet holds
// boxes). The number is an 18-digit SSCC-style code: extension digit 0, the
// workspace's company prefix, a serial and a check digit. Contents are a
// view over the stock in the unit's bin, so packing moves nothing; moving a
// unit moves its contents and every nested unit's as one transfer.
// Shipped is read from the shipment it is on, never stored.
export const HANDLING_UNIT_KINDS = ["box", "pallet", "other"] as const;
export type HandlingUnitKind = (typeof HANDLING_UNIT_KINDS)[number];
export const HANDLING_UNIT_STATUSES = ["open", "closed"] as const;
export type HandlingUnitStatus = (typeof HANDLING_UNIT_STATUSES)[number];

export const handlingUnitSettingsTable = pgTable(
  "handling_unit_settings",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The GS1 company prefix, 6 to 12 digits; null: seven zeros.
    companyPrefix: text("company_prefix"),
    // The serial the next unit takes.
    nextSerial: bigint("next_serial", { mode: "number" }).notNull().default(1),
    updatedBy: p3User("updated_by"),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("handling_unit_settings_updatedBy_idx").on(table.updatedBy),
  ],
);

export const handlingUnitTable = pgTable(
  "handling_unit",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    kind: text("kind").$type<HandlingUnitKind>().notNull().default("box"),
    parentId: text("parent_id").references(
      (): AnyPgColumn => handlingUnitTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    siteId: p3Site().notNull(),
    binId: p3OptionalBin("bin_id"),
    status: text("status")
      .$type<HandlingUnitStatus>()
      .notNull()
      .default("open"),
    // The shipment it goes out on; shipped once that is posted.
    shipmentDocumentId: text("shipment_document_id").references(
      () => inventoryDocumentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    note: text("note"),
    closedBy: p3User("closed_by"),
    closedAt: p3Time("closed_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("handling_unit_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    index("handling_unit_workspace_created_idx").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("handling_unit_parentId_idx").on(table.parentId),
    index("handling_unit_siteId_idx").on(table.siteId),
    index("handling_unit_binId_idx").on(table.binId),
    index("handling_unit_shipmentDocumentId_idx").on(table.shipmentDocumentId),
    index("handling_unit_closedBy_idx").on(table.closedBy),
    index("handling_unit_createdBy_idx").on(table.createdBy),
    check(
      "handling_unit_kind_check",
      sql`${table.kind} in ('box', 'pallet', 'other')`,
    ),
    check(
      "handling_unit_status_check",
      sql`${table.status} in ('open', 'closed')`,
    ),
    check(
      "handling_unit_not_own_parent_check",
      sql`${table.parentId} <> ${table.id}`,
    ),
  ],
);

export const handlingUnitContentTable = pgTable(
  "handling_unit_content",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    unitId: text("unit_id")
      .notNull()
      .references(() => handlingUnitTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    itemId: p3Item().notNull(),
    lotId: text("lot_id").references(() => lotTable.id, {
      onUpdate: "cascade",
    }),
    // In the item's own unit.
    quantity: p3Quantity("quantity").notNull(),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("handling_unit_content_unit_item_lot_unique").on(
      table.unitId,
      table.itemId,
      sql`coalesce(${table.lotId}, '')`,
    ),
    index("handling_unit_content_workspaceId_idx").on(table.workspaceId),
    index("handling_unit_content_itemId_idx").on(table.itemId),
    index("handling_unit_content_lotId_idx").on(table.lotId),
    check("handling_unit_content_quantity_check", sql`${table.quantity} > 0`),
  ],
);
// -- L-units end --

// The Training app. A course is Margaya pages to read, then an optional
// quiz. Assignments name a person, a department or the holders of a skill;
// who that is gets worked out when asked, so people who join later are in.
// Scores stay here: never in events, notices, hints or webhooks.
export const TRAINING_COURSE_STATUSES = [
  "draft",
  "active",
  "archived",
] as const;
export type TrainingCourseStatus = (typeof TRAINING_COURSE_STATUSES)[number];
export const TRAINING_QUESTION_KINDS = [
  "single",
  "multiple",
  "true_false",
] as const;
export type TrainingQuestionKind = (typeof TRAINING_QUESTION_KINDS)[number];
export const TRAINING_TARGET_KINDS = ["person", "department", "skill"] as const;
export type TrainingTargetKind = (typeof TRAINING_TARGET_KINDS)[number];
export const TRAINING_COMPLETION_METHODS = ["quiz", "read", "manual"] as const;
export type TrainingCompletionMethod =
  (typeof TRAINING_COMPLETION_METHODS)[number];

export const trainingCourseTable = pgTable(
  "training_course",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    title: text("title").notNull(),
    description: text("description"),
    // Only active courses can be assigned and taken; archived ones keep
    // their records.
    status: text("status")
      .$type<TrainingCourseStatus>()
      .notNull()
      .default("draft"),
    // Pages to read, in order. People taking the course read them through
    // it, whatever the page's own sharing says.
    pageIds: jsonb("page_ids").$type<string[]>().notNull().default([]),
    // Percent of the questions to get right; unused without questions.
    passMark: integer("pass_mark").notNull().default(80),
    // Tries per assignment; null: as many as wanted.
    maxAttempts: integer("max_attempts"),
    // Passing grants this skill (People app), valid for skill_valid_days or,
    // when null, the skill's own length.
    grantSkillId: text("grant_skill_id").references(() => skillTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    skillValidDays: integer("skill_valid_days"),
    estimatedMinutes: integer("estimated_minutes"),
    // A new revision of a controlled document the course reads asks the
    // people who completed it to take it again.
    retrainOnRevision: boolean("retrain_on_revision").notNull().default(true),
    ownerId: p3User("owner_id"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("training_course_workspace_title_unique").on(
      table.workspaceId,
      sql`lower(${table.title})`,
    ),
    index("training_course_grantSkillId_idx").on(table.grantSkillId),
    index("training_course_ownerId_idx").on(table.ownerId),
    index("training_course_createdBy_idx").on(table.createdBy),
    check(
      "training_course_values_check",
      sql`${table.status} in ('draft', 'active', 'archived') and ${table.passMark} between 1 and 100 and (${table.maxAttempts} is null or ${table.maxAttempts} between 1 and 100) and (${table.skillValidDays} is null or ${table.skillValidDays} between 1 and 36500) and (${table.estimatedMinutes} is null or ${table.estimatedMinutes} between 1 and 10000)`,
    ),
  ],
);

// A quiz question. Options carry their own ids; `correct` holds the right
// option ids ("true" or "false" for true/false) and never leaves the server
// to someone taking the course.
export const trainingQuestionTable = pgTable(
  "training_question",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    courseId: text("course_id")
      .notNull()
      .references(() => trainingCourseTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    position: integer("position").notNull().default(0),
    kind: text("kind").$type<TrainingQuestionKind>().notNull(),
    prompt: text("prompt").notNull(),
    options: jsonb("options")
      .$type<{ id: string; text: string }[]>()
      .notNull()
      .default([]),
    correct: jsonb("correct").$type<string[]>().notNull().default([]),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("training_question_course_idx").on(table.courseId, table.position),
    index("training_question_workspaceId_idx").on(table.workspaceId),
    check(
      "training_question_kind_check",
      sql`${table.kind} in ('single', 'multiple', 'true_false')`,
    ),
  ],
);

// Who must take a course, and by when. Exactly one target column is set.
export const trainingAssignmentTable = pgTable(
  "training_assignment",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    courseId: text("course_id")
      .notNull()
      .references(() => trainingCourseTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    targetKind: text("target_kind").$type<TrainingTargetKind>().notNull(),
    userId: text("user_id").references(() => userTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    departmentId: text("department_id").references(() => departmentTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    skillId: text("skill_id").references(() => skillTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    dueOn: p5Date("due_on"),
    note: text("note"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("training_assignment_course_idx").on(table.courseId),
    index("training_assignment_workspace_due_idx").on(
      table.workspaceId,
      table.dueOn,
    ),
    index("training_assignment_userId_idx").on(table.userId),
    index("training_assignment_departmentId_idx").on(table.departmentId),
    index("training_assignment_skillId_idx").on(table.skillId),
    index("training_assignment_createdBy_idx").on(table.createdBy),
    check(
      "training_assignment_target_check",
      sql`(${table.targetKind} = 'person' and ${table.userId} is not null and ${table.departmentId} is null and ${table.skillId} is null) or (${table.targetKind} = 'department' and ${table.departmentId} is not null and ${table.userId} is null and ${table.skillId} is null) or (${table.targetKind} = 'skill' and ${table.skillId} is not null and ${table.userId} is null and ${table.departmentId} is null)`,
    ),
  ],
);

// One try at a course's quiz. Kept so retries can be counted and results
// shown to people with training:assign; the score never leaves through an
// event.
export const trainingAttemptTable = pgTable(
  "training_attempt",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    courseId: text("course_id")
      .notNull()
      .references(() => trainingCourseTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Null once the assignment is removed; the try stays in the history.
    assignmentId: text("assignment_id").references(
      () => trainingAssignmentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    userId: p5Member(),
    /** Question id to the option ids picked. */
    answers: jsonb("answers")
      .$type<Record<string, string[]>>()
      .notNull()
      .default({}),
    score: integer("score").notNull(),
    passed: boolean("passed").notNull(),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("training_attempt_assignment_user_idx").on(
      table.assignmentId,
      table.userId,
    ),
    index("training_attempt_course_user_idx").on(table.courseId, table.userId),
    index("training_attempt_userId_idx").on(table.userId),
    index("training_attempt_workspaceId_idx").on(table.workspaceId),
    check(
      "training_attempt_score_check",
      sql`${table.score} between 0 and 100`,
    ),
  ],
);

// A person finished an assignment: by passing the quiz, by reading a course
// without one, or recorded by someone with training:assign. One per person
// and assignment. A granted skill is remembered, so removing the completion
// takes back only a skill it gave.
export const trainingCompletionTable = pgTable(
  "training_completion",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    courseId: text("course_id")
      .notNull()
      .references(() => trainingCourseTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    assignmentId: text("assignment_id").references(
      () => trainingAssignmentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    userId: p5Member(),
    completedOn: p5Date("completed_on").notNull(),
    method: text("method").$type<TrainingCompletionMethod>().notNull(),
    // The passing score; null when read or recorded by hand.
    score: integer("score"),
    note: text("note"),
    memberSkillId: text("member_skill_id").references(
      () => memberSkillTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    // The skill did not exist before this completion granted it.
    skillCreated: boolean("skill_created").notNull().default(false),
    recordedBy: p3User("recorded_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("training_completion_assignment_user_unique")
      .on(table.assignmentId, table.userId)
      .where(sql`${table.assignmentId} is not null`),
    index("training_completion_course_user_idx").on(
      table.courseId,
      table.userId,
    ),
    index("training_completion_userId_idx").on(table.userId),
    index("training_completion_workspaceId_idx").on(table.workspaceId),
    index("training_completion_memberSkillId_idx").on(table.memberSkillId),
    index("training_completion_recordedBy_idx").on(table.recordedBy),
    check(
      "training_completion_values_check",
      sql`${table.method} in ('quiz', 'read', 'manual') and (${table.score} is null or ${table.score} between 0 and 100)`,
    ),
  ],
);

// Notices sent per person and assignment, so each kind goes out once:
// assigned, due soon and overdue.
export const trainingNoticeTable = pgTable(
  "training_notice",
  {
    workspaceId: p3Workspace(),
    assignmentId: text("assignment_id")
      .notNull()
      .references(() => trainingAssignmentTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: p5Member(),
    kind: text("kind").$type<"assigned" | "due_soon" | "overdue">().notNull(),
    sentAt: p3Time("sent_at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      name: "training_notice_pk",
      columns: [table.assignmentId, table.userId, table.kind],
    }),
    index("training_notice_userId_idx").on(table.userId),
    index("training_notice_workspaceId_idx").on(table.workspaceId),
    check(
      "training_notice_kind_check",
      sql`${table.kind} in ('assigned', 'due_soon', 'overdue')`,
    ),
  ],
);

// Contractors and partners (People app): people who work here without
// being members. They hold skills like members do, may be on site between
// two days, and can be put on maintenance orders and service jobs (tasks).
export const contractorTable = pgTable(
  "contractor",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    company: text("company"),
    kind: text("kind")
      .$type<"contractor" | "partner">()
      .notNull()
      .default("contractor"),
    email: text("email"),
    phone: text("phone"),
    // Null: any site.
    siteId: text("site_id").references(() => siteTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // On-site access, both days included; null: open on that side.
    accessFrom: p5Date("access_from"),
    accessUntil: p5Date("access_until"),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("contractor_workspace_name_idx").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("contractor_siteId_idx").on(table.siteId),
    index("contractor_createdBy_idx").on(table.createdBy),
    check(
      "contractor_values_check",
      sql`${table.kind} in ('contractor', 'partner') and (${table.accessFrom} is null or ${table.accessUntil} is null or ${table.accessUntil} >= ${table.accessFrom})`,
    ),
  ],
);

export const contractorSkillTable = pgTable(
  "contractor_skill",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    contractorId: text("contractor_id")
      .notNull()
      .references(() => contractorTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    skillId: text("skill_id")
      .notNull()
      .references(() => skillTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Valid through this day; null: for good.
    expiresOn: p5Date("expires_on"),
    note: text("note"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("contractor_skill_unique").on(
      table.contractorId,
      table.skillId,
    ),
    index("contractor_skill_skillId_idx").on(table.skillId),
    index("contractor_skill_workspaceId_idx").on(table.workspaceId),
  ],
);

// A contractor on a task: a maintenance order or a service job.
export const contractorTaskTable = pgTable(
  "contractor_task",
  {
    workspaceId: p3Workspace(),
    contractorId: text("contractor_id")
      .notNull()
      .references(() => contractorTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    taskId: text("task_id")
      .notNull()
      .references(() => taskTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    addedBy: p3User("added_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    primaryKey({
      name: "contractor_task_pk",
      columns: [table.contractorId, table.taskId],
    }),
    index("contractor_task_taskId_idx").on(table.taskId),
    index("contractor_task_workspaceId_idx").on(table.workspaceId),
    index("contractor_task_addedBy_idx").on(table.addedBy),
  ],
);

// The suggestion box. An anonymous idea keeps its author only so the author
// can see it among their own; reviewers, events, history and the audit log
// never learn who sent it.
export const suggestionTable = pgTable(
  "suggestion",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    title: text("title").notNull(),
    body: text("body"),
    anonymous: boolean("anonymous").notNull().default(false),
    createdBy: p3User("created_by"),
    status: text("status").$type<"open" | "closed">().notNull().default("open"),
    answer: text("answer"),
    answeredBy: p3User("answered_by"),
    answeredAt: p3Time("answered_at"),
    closedAt: p3Time("closed_at"),
    // The task it became, when a reviewer turned it into one.
    taskId: p3Task("task_id"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("suggestion_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.createdAt,
    ),
    index("suggestion_createdBy_idx").on(table.createdBy),
    index("suggestion_answeredBy_idx").on(table.answeredBy),
    index("suggestion_taskId_idx").on(table.taskId),
    check(
      "suggestion_status_check",
      sql`${table.status} in ('open', 'closed')`,
    ),
  ],
);

// The tool crib (Maintenance app): tools with a number and serial, handed
// out to a person, a contractor or a work order and taken back. A tool that
// is also a gauge reads its calibration from the gauge.
export const toolTable = pgTable(
  "tool",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    name: text("name").notNull(),
    serialNumber: text("serial_number"),
    // The kind of tool as an item, so operations that name it find it.
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    gaugeId: text("gauge_id").references(() => gaugeTable.registerItemId, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    siteId: text("site_id").references(() => siteTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Where it lives when it is in: "Crib A, drawer 3".
    location: text("location"),
    status: text("status")
      .$type<"active" | "lost" | "retired">()
      .notNull()
      .default("active"),
    notes: text("notes"),
    // Tool life: uses (cycles, pieces) counted since it was new or last
    // reground. Null limit: no limit. At 90 % of the limit a notice goes out
    // once (life_noticed_at); at the limit it can't go out again until it
    // is reset, or someone who manages tools allows it past with a reason.
    lifeLimit: integer("life_limit"),
    lifeUsed: integer("life_used").notNull().default(0),
    lifeNoticedAt: p3Time("life_noticed_at"),
    lifeOverrideReason: text("life_override_reason"),
    lifeOverrideBy: p3User("life_override_by"),
    lifeOverrideAt: p3Time("life_override_at"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("tool_workspace_number_unique").on(
      table.workspaceId,
      table.number,
    ),
    uniqueIndex("tool_workspace_serial_unique")
      .on(table.workspaceId, sql`lower(${table.serialNumber})`)
      .where(sql`${table.serialNumber} is not null`),
    index("tool_workspace_name_idx").on(
      table.workspaceId,
      sql`lower(${table.name})`,
    ),
    index("tool_itemId_idx").on(table.itemId),
    index("tool_gaugeId_idx").on(table.gaugeId),
    index("tool_siteId_idx").on(table.siteId),
    index("tool_createdBy_idx").on(table.createdBy),
    check(
      "tool_status_check",
      sql`${table.status} in ('active', 'lost', 'retired')`,
    ),
    check(
      "tool_life_check",
      sql`${table.lifeUsed} >= 0 and (${table.lifeLimit} is null or ${table.lifeLimit} > 0)`,
    ),
    index("tool_lifeOverrideBy_idx").on(table.lifeOverrideBy),
  ],
);

export const TOOL_LIFE_ENTRY_KINDS = ["use", "reset", "override"] as const;
export type ToolLifeEntryKind = (typeof TOOL_LIFE_ENTRY_KINDS)[number];

// A tool's life log: uses counted by hand or from an operation's reported
// pieces (a correction counts back), resets (reground or replaced, with the
// count before) and allowing it past its limit (with the reason).
export const toolLifeEntryTable = pgTable(
  "tool_life_entry",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    toolId: text("tool_id")
      .notNull()
      .references(() => toolTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    kind: text("kind").$type<ToolLifeEntryKind>().notNull(),
    // use: the uses added (negative: a correction); reset: the count before.
    quantity: integer("quantity").notNull().default(0),
    usedAfter: integer("used_after").notNull(),
    workOrderId: text("work_order_id").references(() => workOrderTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    operationId: text("operation_id"),
    note: text("note"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("tool_life_entry_tool_idx").on(table.toolId, table.createdAt),
    index("tool_life_entry_workspaceId_idx").on(table.workspaceId),
    index("tool_life_entry_workOrderId_idx").on(table.workOrderId),
    index("tool_life_entry_createdBy_idx").on(table.createdBy),
    check(
      "tool_life_entry_kind_check",
      sql`${table.kind} in ('use', 'reset', 'override')`,
    ),
  ],
);

// Who has a tool: one open row per tool at most.
export const toolCheckoutTable = pgTable(
  "tool_checkout",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    toolId: text("tool_id")
      .notNull()
      .references(() => toolTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: p3User("user_id"),
    contractorId: text("contractor_id").references(() => contractorTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    workOrderId: text("work_order_id").references(() => workOrderTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    checkedOutAt: p3Time("checked_out_at").notNull(),
    checkedOutBy: p3User("checked_out_by"),
    dueBackAt: p3Time("due_back_at"),
    note: text("note"),
    returnedAt: p3Time("returned_at"),
    returnedBy: p3User("returned_by"),
    returnNote: text("return_note"),
    // The "not back yet" notice went out for this due time.
    overdueNoticeAt: p3Time("overdue_notice_at"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("tool_checkout_open_unique")
      .on(table.toolId)
      .where(sql`${table.returnedAt} is null`),
    index("tool_checkout_tool_idx").on(table.toolId, table.checkedOutAt),
    index("tool_checkout_workspace_open_idx").on(
      table.workspaceId,
      table.returnedAt,
    ),
    index("tool_checkout_userId_idx").on(table.userId),
    index("tool_checkout_contractorId_idx").on(table.contractorId),
    index("tool_checkout_workOrderId_idx").on(table.workOrderId),
    index("tool_checkout_checkedOutBy_idx").on(table.checkedOutBy),
    index("tool_checkout_returnedBy_idx").on(table.returnedBy),
  ],
);

export const SERVICE_CONTRACT_STATUSES = ["active", "cancelled"] as const;
export type ServiceContractStatus = (typeof SERVICE_CONTRACT_STATUSES)[number];
export const SERVICE_CONTRACT_BILLING = ["included", "contract_rate"] as const;
export type ServiceContractBilling = (typeof SERVICE_CONTRACT_BILLING)[number];
export const CONTRACT_FEE_FREQUENCIES = [
  "monthly",
  "quarterly",
  "yearly",
] as const;
export type ContractFeeFrequency = (typeof CONTRACT_FEE_FREQUENCIES)[number];

// A service or project contract with one customer. It covers the units and
// sites listed in service_contract_cover, or all of the customer's units
// when none are listed. Visits and hours used are counted from the jobs
// linked to it (and the time on its project, for a project contract) within
// its dates, never stored. "Expired" is worked out from `endsOn`.
export const serviceContractTable = pgTable(
  "service_contract",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    number: text("number").notNull(),
    customerId: p5Customer().notNull(),
    name: text("name").notNull(),
    // A project contract: hours on this project's tasks count as well.
    projectId: p3Project("project_id"),
    status: text("status")
      .$type<ServiceContractStatus>()
      .notNull()
      .default("active"),
    startsOn: p5Date("starts_on").notNull(),
    endsOn: p5Date("ends_on"),
    // Renewed before its end: the day the next term starts and use counts
    // from zero. Until then the term that runs goes on covering work.
    nextTermStartsOn: p5Date("next_term_starts_on"),
    // How soon someone answers a call, in hours.
    responseHours: integer("response_hours"),
    // Null: no limit.
    includedVisits: integer("included_visits"),
    includedHours: numeric("included_hours", { precision: 10, scale: 2 }),
    // included: covered work is not billed; contract_rate: labour at the
    // contract's hourly rate.
    billing: text("billing")
      .$type<ServiceContractBilling>()
      .notNull()
      .default("included"),
    contractRate: p3Price("contract_rate"),
    // A fee billed every period, in the customer's currency, on a draft
    // invoice dated the period's first day. Null: no recurring fee.
    feeAmount: p3Price("fee_amount"),
    feeFrequency: text("fee_frequency").$type<ContractFeeFrequency>(),
    // The first day of the next period to bill; moves on when it is billed.
    nextBillingOn: p5Date("next_billing_on"),
    renewalNoticeDays: integer("renewal_notice_days").notNull().default(30),
    // The end date whose renewal reminder went out; each end date once.
    renewalNoticedFor: p5Date("renewal_noticed_for"),
    notes: text("notes"),
    cancelledAt: p3Time("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("service_contract_workspace_number_unique").on(
      table.workspaceId,
      sql`lower(${table.number})`,
    ),
    index("service_contract_workspace_status_idx").on(
      table.workspaceId,
      table.status,
      table.endsOn,
    ),
    index("service_contract_customerId_idx").on(table.customerId),
    index("service_contract_projectId_idx").on(table.projectId),
    index("service_contract_createdBy_idx").on(table.createdBy),
    index("service_contract_updatedBy_idx").on(table.updatedBy),
    check(
      "service_contract_values_check",
      sql`${table.status} in ('active', 'cancelled') and ${table.billing} in ('included', 'contract_rate') and (${table.endsOn} is null or ${table.endsOn} >= ${table.startsOn}) and (${table.responseHours} is null or ${table.responseHours} > 0) and (${table.includedVisits} is null or ${table.includedVisits} >= 0) and (${table.includedHours} is null or ${table.includedHours} >= 0) and (${table.contractRate} is null or ${table.contractRate} >= 0) and ${table.renewalNoticeDays} between 0 and 365`,
    ),
    check(
      "service_contract_fee_check",
      sql`(${table.feeAmount} is null and ${table.feeFrequency} is null and ${table.nextBillingOn} is null) or (${table.feeAmount} > 0 and ${table.feeFrequency} in ('monthly', 'quarterly', 'yearly') and ${table.nextBillingOn} is not null)`,
    ),
    index("service_contract_next_billing_idx")
      .on(table.nextBillingOn)
      .where(sql`${table.nextBillingOn} is not null`),
  ],
);

// One period of a contract's fee and the draft invoice that bills it.
// Deleting the invoice removes the row; a voided invoice stays and counts
// for nothing in what was invoiced.
export const serviceContractBillTable = pgTable(
  "service_contract_bill",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    contractId: text("contract_id")
      .notNull()
      .references(() => serviceContractTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => salesInvoiceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    periodStart: p5Date("period_start").notNull(),
    periodEnd: p5Date("period_end").notNull(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    index("service_contract_bill_contract_idx").on(
      table.contractId,
      table.periodStart,
    ),
    index("service_contract_bill_invoiceId_idx").on(table.invoiceId),
    index("service_contract_bill_workspaceId_idx").on(table.workspaceId),
    index("service_contract_bill_createdBy_idx").on(table.createdBy),
  ],
);

// One unit or one customer site a contract covers.
export const serviceContractCoverTable = pgTable(
  "service_contract_cover",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    contractId: text("contract_id")
      .notNull()
      .references(() => serviceContractTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    unitId: text("unit_id").references(() => serviceUnitTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    customerSiteId: text("customer_site_id").references(
      () => customerSiteTable.id,
      { onDelete: "cascade", onUpdate: "cascade" },
    ),
    createdAt: p3CreatedAt(),
  },
  (table) => [
    uniqueIndex("service_contract_cover_unique").on(
      table.contractId,
      sql`coalesce(${table.unitId}, '')`,
      sql`coalesce(${table.customerSiteId}, '')`,
    ),
    index("service_contract_cover_unitId_idx").on(table.unitId),
    index("service_contract_cover_customerSiteId_idx").on(table.customerSiteId),
    index("service_contract_cover_workspaceId_idx").on(table.workspaceId),
    check(
      "service_contract_cover_one_check",
      sql`(${table.unitId} is null) <> (${table.customerSiteId} is null)`,
    ),
  ],
);

// Preventive service on a customer unit: every N months (from `nextDueOn`)
// or every N running hours (from the unit's meter). A job is made when one
// is due, and the next one only once that job is finished.
export const servicePlanTable = pgTable(
  "service_plan",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    unitId: text("unit_id")
      .notNull()
      .references(() => serviceUnitTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    // What to do; it becomes the job's problem text.
    instructions: text("instructions"),
    // Where the jobs go; the Service settings' project when null.
    projectId: p3Project("project_id"),
    everyMonths: integer("every_months"),
    everyHours: integer("every_hours"),
    // A job is made this many days before the due day.
    leadDays: integer("lead_days").notNull().default(14),
    nextDueOn: p5Date("next_due_on"),
    // The day of the month the plan is wanted on (1 to 31): due on 28
    // February, a plan of the 31st goes on to 31 March. Null (a plan from
    // before this was kept): the day of `next_due_on`.
    dueDay: integer("due_day"),
    // The unit's hours when the last job was made.
    lastServiceHours: numeric("last_service_hours", {
      precision: 12,
      scale: 1,
    }),
    active: boolean("active").notNull().default(true),
    lastJobId: text("last_job_id").references(() => serviceJobTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("service_plan_workspace_due_idx").on(
      table.workspaceId,
      table.active,
      table.nextDueOn,
    ),
    index("service_plan_unitId_idx").on(table.unitId),
    index("service_plan_projectId_idx").on(table.projectId),
    index("service_plan_lastJobId_idx").on(table.lastJobId),
    index("service_plan_createdBy_idx").on(table.createdBy),
    index("service_plan_updatedBy_idx").on(table.updatedBy),
    check(
      "service_plan_values_check",
      sql`(${table.everyMonths} is not null or ${table.everyHours} is not null) and (${table.everyMonths} is null or ${table.everyMonths} between 1 and 120) and (${table.everyHours} is null or ${table.everyHours} between 1 and 1000000) and ${table.leadDays} between 0 and 365`,
    ),
  ],
);

// How long after shipment, and how many, a customer may send back. A row
// with neither customer nor item is the workspace's default; the most
// specific row wins (customer and item, item, customer, default).
export const serviceReturnLimitTable = pgTable(
  "service_return_limit",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    customerId: text("customer_id").references(() => customerTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "cascade",
      onUpdate: "cascade",
    }),
    days: integer("days"),
    // The most of the item one return may ask for.
    maxQuantity: p3Quantity("max_quantity"),
    createdBy: p3User("created_by"),
    updatedBy: p3User("updated_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("service_return_limit_unique").on(
      table.workspaceId,
      sql`coalesce(${table.customerId}, '')`,
      sql`coalesce(${table.itemId}, '')`,
    ),
    index("service_return_limit_customerId_idx").on(table.customerId),
    index("service_return_limit_itemId_idx").on(table.itemId),
    index("service_return_limit_createdBy_idx").on(table.createdBy),
    index("service_return_limit_updatedBy_idx").on(table.updatedBy),
    check(
      "service_return_limit_values_check",
      sql`(${table.days} is not null or ${table.maxQuantity} is not null) and (${table.days} is null or ${table.days} between 0 and 3650) and (${table.maxQuantity} is null or ${table.maxQuantity} > 0)`,
    ),
  ],
);

// The stock a technician carries: parts used on their jobs leave this site
// (and bin) when the job is finished.
export const serviceVanTable = pgTable(
  "service_van",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    siteId: text("site_id")
      .notNull()
      .references(() => siteTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    binId: p3OptionalBin("bin_id"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("service_van_workspace_user_unique").on(
      table.workspaceId,
      table.userId,
    ),
    index("service_van_userId_idx").on(table.userId),
    index("service_van_siteId_idx").on(table.siteId),
    index("service_van_binId_idx").on(table.binId),
    index("service_van_createdBy_idx").on(table.createdBy),
  ],
);

// The customer's signature on a job, drawn on screen or on the job's link.
// `contentHash` is a hash of what the job said when it was signed.
export const serviceJobSignatureTable = pgTable(
  "service_job_signature",
  {
    jobId: text("job_id")
      .primaryKey()
      .references(() => serviceJobTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    workspaceId: p3Workspace(),
    name: text("name").notNull(),
    // A PNG, small: it is checked on the way in.
    image: bytea("image").notNull(),
    via: text("via").$type<"screen" | "link">().notNull(),
    contentHash: text("content_hash").notNull(),
    capturedBy: p3User("captured_by"),
    signedAt: p3Time("signed_at").defaultNow().notNull(),
  },
  (table) => [
    index("service_job_signature_workspaceId_idx").on(table.workspaceId),
    index("service_job_signature_capturedBy_idx").on(table.capturedBy),
    check(
      "service_job_signature_via_check",
      sql`${table.via} in ('screen', 'link')`,
    ),
  ],
);

// -- X-auto (automation) --
// A workspace rule run paused at a wait step of its canvas. The scheduler
// claims due rows (FOR UPDATE SKIP LOCKED) and walks on from node_id, so a
// pause survives restarts and runs once across instances. The run row holds
// the record's ids; nothing here names a field.
export const workspaceAutomationWaitTable = pgTable(
  "workspace_automation_wait",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    ruleId: text("rule_id")
      .notNull()
      .references(() => workspaceAutomationRuleTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    runId: text("run_id")
      .notNull()
      .references(() => workspaceAutomationRunTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // The step to go on with.
    nodeId: text("node_id").notNull(),
    depth: integer("depth").notNull().default(0),
    // An agent's change started the chain: no rule after it runs an agent.
    causedByAgent: boolean("caused_by_agent").notNull().default(false),
    resumeAt: timestamp("resume_at", {
      mode: "date",
      withTimezone: true,
    }).notNull(),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("workspace_automation_wait_resume_idx").on(table.resumeAt),
    index("workspace_automation_wait_rule_idx").on(table.ruleId),
    index("workspace_automation_wait_run_idx").on(table.runId),
    index("workspace_automation_wait_workspace_idx").on(table.workspaceId),
  ],
);
// -- X-sec (sign-in and apps) --
// Passkeys, read and written by Better Auth's passkey plugin (auth.ts; same
// note on the property names as the other auth tables). publicKey is the
// public half of the credential; nothing secret is stored.
export const passkeyTable = pgTable(
  "passkey",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow(),
    aaguid: text("aaguid"),
  },
  (table) => [
    index("passkey_user_id_idx").on(table.userId),
    uniqueIndex("passkey_credential_id_unique").on(table.credentialID),
  ],
);

// Sign-in security of one workspace (workspace-security/). No row: the
// defaults (no idle lock).
export const workspaceSecuritySettingTable = pgTable(
  "workspace_security_setting",
  {
    workspaceId: text("workspace_id")
      .primaryKey()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Minutes without activity before the screen locks; null: never.
    idleLockMinutes: integer("idle_lock_minutes"),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check(
      "workspace_security_setting_idle_check",
      sql`${table.idleLockMinutes} IS NULL OR (${table.idleLockMinutes} >= 1 AND ${table.idleLockMinutes} <= 1440)`,
    ),
    index("workspace_security_setting_updated_by_idx").on(table.updatedBy),
  ],
);

// An email domain a workspace claims (workspace-security/domains.ts). It is
// proven with a DNS TXT record holding `token`; only then may it auto-join
// people, and a verified domain belongs to one workspace only.
export const workspaceDomainTable = pgTable(
  "workspace_domain",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Lower case, no trailing dot.
    domain: text("domain").notNull(),
    token: text("token").notNull(),
    verifiedAt: timestamp("verified_at", { mode: "date", withTimezone: true }),
    lastCheckedAt: timestamp("last_checked_at", {
      mode: "date",
      withTimezone: true,
    }),
    // NOT_FOUND, MISMATCH or DNS_ERROR from the last failed check.
    lastCheckError: text("last_check_error"),
    // Since when a verified domain's record is gone (domain-recheck.ts).
    missingSince: timestamp("missing_since", {
      mode: "date",
      withTimezone: true,
    }),
    autoJoin: boolean("auto_join").notNull().default(false),
    joinRole: text("join_role")
      .$type<"member" | "viewer">()
      .notNull()
      .default("member"),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    unique("workspace_domain_workspace_domain_unique").on(
      table.workspaceId,
      table.domain,
    ),
    check(
      "workspace_domain_join_role_check",
      sql`${table.joinRole} IN ('member', 'viewer')`,
    ),
    check(
      "workspace_domain_auto_join_check",
      sql`NOT ${table.autoJoin} OR ${table.verifiedAt} IS NOT NULL`,
    ),
    uniqueIndex("workspace_domain_verified_unique")
      .on(table.domain)
      .where(sql`${table.verifiedAt} IS NOT NULL`),
    index("workspace_domain_auto_join_idx")
      .on(table.domain)
      .where(sql`${table.autoJoin}`),
    index("workspace_domain_created_by_idx").on(table.createdBy),
  ],
);

// Who joined a workspace through a verified domain, and from which. A person
// joins this way once: someone an admin removes is not added back on their
// next sign-in.
export const workspaceDomainJoinTable = pgTable(
  "workspace_domain_join",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    userId: text("user_id")
      .notNull()
      .references(() => userTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    domain: text("domain").notNull(),
    joinedAt: timestamp("joined_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index("workspace_domain_join_user_idx").on(table.userId),
  ],
);

// An OAuth app a workspace admin registered (workspace-security/oauth-apps.ts):
// an outside app that signs people in and calls the API for them, inside this
// workspace only. Its grants and tokens are mcp_oauth_grant rows with the
// resource "app". Only a hash of the secret is stored.
export const oauthAppTable = pgTable(
  "oauth_app",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    clientId: text("client_id").notNull().unique("oauth_app_client_id_unique"),
    secretHash: text("secret_hash").notNull(),
    // The secret's last characters, to tell secrets apart.
    secretPreview: text("secret_preview").notNull(),
    redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
    // Whether the app may ask for changes; people still choose on consent.
    allowWrite: boolean("allow_write").notNull().default(false),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    disabledAt: timestamp("disabled_at", { mode: "date", withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { mode: "date", withTimezone: true }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("oauth_app_workspace_idx").on(table.workspaceId),
    index("oauth_app_created_by_idx").on(table.createdBy),
  ],
);
// -- X-nav (groups, hub, extensions, MCP) --
// Implementation hub (implementation/): the set-up steps someone ticked by
// hand (training, go-live). Steps with a signal from real data are never
// stored; they are worked out when the hub is read.
export const implementationStepCheckTable = pgTable(
  "implementation_step_check",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    stepKey: text("step_key").notNull(),
    checkedBy: text("checked_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    checkedAt: timestamp("checked_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("implementation_step_check_workspace_step_unique").on(
      table.workspaceId,
      table.stepKey,
    ),
    index("implementation_step_check_checkedBy_idx").on(table.checkedBy),
  ],
);

// Who looks after a hub step and by when (implementation/plan.ts). Any step
// may have one, module steps included; a step without either has no row.
export const implementationStepPlanTable = pgTable(
  "implementation_step_plan",
  {
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    sectionKey: text("section_key").notNull(),
    stepKey: text("step_key").notNull(),
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    dueOn: date("due_on", { mode: "string" }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.workspaceId, table.sectionKey, table.stepKey],
    }),
    index("implementation_step_plan_ownerId_idx").on(table.ownerId),
    index("implementation_step_plan_updatedBy_idx").on(table.updatedBy),
  ],
);

// Extensions (workspace-extension/): a workspace's own small apps, shown as
// a project tab or a task button that opens `url` in a sandboxed frame.
// The frame gets a short-lived context token signed with `secret` (sealed
// with the secret box, purpose "extension-secret"; shown once). Who sees it:
// workspace members, or only those whose role grants `permission`
// ("resource:action").
export const workspaceExtensionTable = pgTable(
  "workspace_extension",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    name: text("name").notNull(),
    url: text("url").notNull(),
    placement: text("placement")
      .$type<"project_tab" | "task_button">()
      .notNull(),
    permission: text("permission"),
    enabled: boolean("enabled").notNull().default(true),
    secretCiphertext: text("secret_ciphertext").notNull(),
    secretLast4: text("secret_last4").notNull(),
    createdBy: text("created_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    updatedBy: text("updated_by").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("workspace_extension_workspace_idx").on(
      table.workspaceId,
      table.placement,
    ),
    index("workspace_extension_createdBy_idx").on(table.createdBy),
    index("workspace_extension_updatedBy_idx").on(table.updatedBy),
    check(
      "workspace_extension_placement_check",
      sql`${table.placement} in ('project_tab', 'task_button')`,
    ),
  ],
);

// A supplier's or customer's document read into fields for a person to check
// (ai-extract/). Private to the person who gave it. The file and the answer
// go a while after the draft is made; the row stays, so the same file twice
// is noticed.
export const DOCUMENT_READING_KINDS = [
  "supplier_bill",
  "supplier_quote",
  "customer_request",
  "customer_order",
  "certificate",
  "packing_slip",
] as const;
export type DocumentReadingKind = (typeof DOCUMENT_READING_KINDS)[number];
export const DOCUMENT_READING_STATUSES = [
  "uploaded",
  "read",
  "drafting",
  "done",
] as const;
export type DocumentReadingStatus = (typeof DOCUMENT_READING_STATUSES)[number];

export const documentReadingTable = pgTable(
  "document_reading",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    kind: text("kind").$type<DocumentReadingKind>().notNull(),
    status: text("status")
      .$type<DocumentReadingStatus>()
      .notNull()
      .default("uploaded"),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    objectKey: text("object_key"),
    // The record's file it was read from, when it wasn't uploaded for this.
    sourceFileId: text("source_file_id").references(
      () => recordAttachmentTable.id,
      { onDelete: "set null", onUpdate: "cascade" },
    ),
    pageCount: integer("page_count"),
    // Page sizes, for the review's picture. The type lives with the feature.
    pages: jsonb("pages").$type<unknown>(),
    answer: jsonb("answer").$type<unknown>(),
    resultRecordType: text("result_record_type"),
    resultRecordId: text("result_record_id"),
    // Empty once the person is gone: nobody sees it, and the clean-up takes
    // its file away.
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    index("document_reading_workspace_sha_idx").on(
      table.workspaceId,
      table.sha256,
    ),
    index("document_reading_creator_idx").on(
      table.createdBy,
      table.workspaceId,
      table.updatedAt,
    ),
    index("document_reading_source_file_idx").on(table.sourceFileId),
    index("document_reading_updated_idx").on(table.updatedAt),
    check(
      "document_reading_kind_check",
      sql`${table.kind} in ('supplier_bill', 'supplier_quote', 'customer_request', 'customer_order', 'certificate', 'packing_slip')`,
    ),
    check(
      "document_reading_status_check",
      sql`${table.status} in ('uploaded', 'read', 'drafting', 'done')`,
    ),
  ],
);

// Drawings to inspect by (drawing/): a sheet or a 3D model with numbered
// balloons, each one characteristic to check. Revisions share a family and
// keep the numbers that still match; only the newest is edited. The file is
// one of the drawing's own record files, so inspectors open it with
// inspection_plan:read whatever record it was copied from.
export const DRAWING_UNITS = ["mm", "in"] as const;

export type DrawingPage = { width: number; height: number };

export const drawingTable = pgTable(
  "drawing",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    // The first revision's id; every revision of the drawing carries it.
    familyId: text("family_id").notNull(),
    revision: integer("revision").notNull().default(1),
    // The family's readable number (drawing sequence).
    number: text("number").notNull(),
    title: text("title").notNull(),
    // The revision printed on the sheet ("B").
    revisionLabel: text("revision_label"),
    itemId: text("item_id").references(() => itemTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    fileId: text("file_id").references(() => recordAttachmentTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    // Page sizes as shown, for the balloons' proportions; empty for a model.
    pages: jsonb("pages").$type<DrawingPage[]>().notNull().default([]),
    // What a bare number on the sheet is measured in.
    unit: text("unit")
      .$type<(typeof DRAWING_UNITS)[number]>()
      .notNull()
      .default("mm"),
    // ISO 2768-1 class for sizes without a tolerance: f, m, c or v.
    toleranceClass: text("tolerance_class").$type<"f" | "m" | "c" | "v">(),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("drawing_family_revision_unique").on(
      table.familyId,
      table.revision,
    ),
    index("drawing_workspace_number_idx").on(table.workspaceId, table.number),
    index("drawing_itemId_idx").on(table.itemId),
    index("drawing_fileId_idx").on(table.fileId),
    index("drawing_createdBy_idx").on(table.createdBy),
    check("drawing_unit_check", sql`${table.unit} in ('mm', 'in')`),
    check(
      "drawing_tolerance_class_check",
      sql`${table.toleranceClass} is null or ${table.toleranceClass} in ('f', 'm', 'c', 'v')`,
    ),
  ],
);

export const DRAWING_FEATURES = [
  "linear",
  "diameter",
  "radius",
  "angle",
  "chamfer",
  "thread",
  "roughness",
  "geometric",
  "note",
  "other",
] as const;
export const DRAWING_BALLOON_STATES = ["proposed", "kept", "removed"] as const;
export const DRAWING_BALLOON_SOURCES = ["hand", "text", "ai", "model"] as const;
export const DRAWING_BALLOON_KINDS = ["number", "pass_fail"] as const;
export const DRAWING_BALLOON_CHANGES = [
  "added",
  "changed",
  "removed",
  "check",
] as const;

/** A callout's box, as shares (0 to 1) of its page. */
export type DrawingBox = {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** What a changed balloon said before; `restored` once a person put it back. */
export type DrawingBalloonPrevious = {
  text: string;
  feature: (typeof DRAWING_FEATURES)[number];
  kind: (typeof DRAWING_BALLOON_KINDS)[number];
  quantity: number;
  nominal: number | null;
  lowerLimit: number | null;
  upperLimit: number | null;
  unit: string | null;
  restored?: boolean;
};

// One balloon. `key` stays the same across revisions and becomes the key of
// the inspection characteristic made from it, so results line up. "proposed"
// waits for a person; "removed" keeps the number from being given again.
export const drawingBalloonTable = pgTable(
  "drawing_balloon",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    drawingId: text("drawing_id")
      .notNull()
      .references(() => drawingTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    key: text("key").notNull(),
    number: integer("number").notNull(),
    state: text("state")
      .$type<(typeof DRAWING_BALLOON_STATES)[number]>()
      .notNull()
      .default("kept"),
    // Who found it: a person, the file's own text, a model of the AI, or the
    // tolerances stored in a 3D model.
    source: text("source")
      .$type<(typeof DRAWING_BALLOON_SOURCES)[number]>()
      .notNull()
      .default("hand"),
    // 0 to 1, for what nobody typed.
    confidence: doublePrecision("confidence"),
    // Page (from 1) and the balloon's middle as shares of it; all three
    // empty for a characteristic without a place on a sheet.
    page: integer("page"),
    x: doublePrecision("x"),
    y: doublePrecision("y"),
    boxes: jsonb("boxes").$type<DrawingBox[]>().notNull().default([]),
    // The callout as written ("Ø12 ±0.05"), and a name when one was given.
    text: text("text").notNull().default(""),
    name: text("name"),
    feature: text("feature")
      .$type<(typeof DRAWING_FEATURES)[number]>()
      .notNull()
      .default("linear"),
    kind: text("kind")
      .$type<(typeof DRAWING_BALLOON_KINDS)[number]>()
      .notNull()
      .default("number"),
    quantity: integer("quantity").notNull().default(1),
    nominal: doublePrecision("nominal"),
    lowerLimit: doublePrecision("lower_limit"),
    upperLimit: doublePrecision("upper_limit"),
    unit: text("unit"),
    note: text("note"),
    // Against the revision before: added, changed, removed, or "check" when
    // the new sheet could not be read and nothing was compared.
    change: text("change").$type<(typeof DRAWING_BALLOON_CHANGES)[number]>(),
    previous: jsonb("previous").$type<DrawingBalloonPrevious>(),
    // The finder's own id of what it found, so finding again adds nothing.
    sourceRef: text("source_ref"),
    createdBy: p3User("created_by"),
    createdAt: p3CreatedAt(),
    updatedAt: p3UpdatedAt(),
  },
  (table) => [
    uniqueIndex("drawing_balloon_drawing_key_unique").on(
      table.drawingId,
      table.key,
    ),
    index("drawing_balloon_drawing_number_idx").on(
      table.drawingId,
      table.number,
    ),
    index("drawing_balloon_workspaceId_idx").on(table.workspaceId),
    index("drawing_balloon_createdBy_idx").on(table.createdBy),
    check(
      "drawing_balloon_state_check",
      sql`${table.state} in ('proposed', 'kept', 'removed')`,
    ),
    check(
      "drawing_balloon_source_check",
      sql`${table.source} in ('hand', 'text', 'ai', 'model')`,
    ),
    check(
      "drawing_balloon_kind_check",
      sql`${table.kind} in ('number', 'pass_fail')`,
    ),
    check(
      "drawing_balloon_change_check",
      sql`${table.change} is null or ${table.change} in ('added', 'changed', 'removed', 'check')`,
    ),
    check(
      "drawing_balloon_place_check",
      sql`num_nonnulls(${table.page}, ${table.x}, ${table.y}) in (0, 3)`,
    ),
    check(
      "drawing_balloon_limits_check",
      sql`${table.lowerLimit} is null or ${table.upperLimit} is null or ${table.lowerLimit} <= ${table.upperLimit}`,
    ),
  ],
);

// What the geometry service made of a 3D or CAD file: a web model, a
// picture, the parts tree and the dimensions written in the model. The row
// is also its place in the queue (geometry/runner.ts). The source is a
// record file or a task attachment; when it is deleted the row stays with
// neither, so the stored files are removed before the row goes. Rows of two
// revisions may share one folder. `summary` is GeometrySummary
// (geometry/types.ts). Rebuildable from the file, so backups leave it out.
export const geometryModelTable = pgTable(
  "geometry_model",
  {
    id: p3Id(),
    workspaceId: p3Workspace(),
    fileId: text("file_id").references(() => recordAttachmentTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    assetId: text("asset_id").references(() => assetTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    status: text("status").$type<GeometryStatus>().notNull().default("queued"),
    // A code, never server detail.
    reason: text("reason").$type<GeometryFailure>(),
    attempts: integer("attempts").notNull().default(0),
    // The claim of the instance running it, held until `lockedUntil`.
    runId: text("run_id"),
    lockedUntil: p3Time("locked_until"),
    // Not before this moment: a retry waits longer each time.
    availableAt: p3Time("available_at").defaultNow().notNull(),
    requestedAt: p3Time("requested_at").defaultNow().notNull(),
    finishedAt: p3Time("finished_at"),
    // The folder of the stored files; a size is null when there is no such
    // file (geometry/files.ts).
    folderKey: text("folder_key"),
    webBytes: bigint("web_bytes", { mode: "number" }),
    posterBytes: bigint("poster_bytes", { mode: "number" }),
    treeBytes: bigint("tree_bytes", { mode: "number" }),
    pmiBytes: bigint("pmi_bytes", { mode: "number" }),
    summary: jsonb("summary").$type<GeometrySummary>(),
  },
  (table) => [
    uniqueIndex("geometry_model_file_id_unique").on(table.fileId),
    uniqueIndex("geometry_model_asset_id_unique").on(table.assetId),
    index("geometry_model_workspace_idx").on(table.workspaceId),
    index("geometry_model_folder_idx").on(table.folderKey),
    index("geometry_model_queue_idx")
      .on(table.availableAt)
      .where(sql`${table.status} in ('queued', 'running')`),
    index("geometry_model_orphan_idx")
      .on(table.requestedAt)
      .where(sql`${table.fileId} is null and ${table.assetId} is null`),
    check(
      "geometry_model_status_check",
      sql`${table.status} in ('queued', 'running', 'ready', 'failed')`,
    ),
    check(
      "geometry_model_source_check",
      sql`num_nonnulls(${table.fileId}, ${table.assetId}) <= 1`,
    ),
  ],
);

// Saved views of the app lists (items, purchase orders, sales orders, ...):
// a named set of the list's address filters, its sort and the columns shown.
// Private to the owner unless shared with the workspace. `list` is one of
// LIST_KEYS in list-view/lists.ts; `filters` holds the list's own address
// values (short text), so applying a view just writes them to the address.
export const listViewTable = pgTable(
  "list_view",
  {
    id: text("id")
      .$defaultFn(() => createId())
      .primaryKey(),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspaceTable.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    // Null once the owner's account is gone: a shared view stays.
    ownerId: text("owner_id").references(() => userTable.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    list: text("list").notNull(),
    name: text("name").notNull(),
    filters: jsonb("filters")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    // Columns hidden by the view; null keeps the viewer's own choice.
    hiddenColumns: jsonb("hidden_columns").$type<string[]>(),
    shared: boolean("shared").notNull().default(false),
    createdAt: timestamp("created_at", { mode: "date" }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("list_view_workspace_list_idx").on(table.workspaceId, table.list),
    index("list_view_owner_idx").on(table.ownerId),
  ],
);
