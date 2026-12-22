import { relations } from "drizzle-orm";
import {
  accountTable,
  activityTable,
  agentTable,
  aiApprovalTable,
  aiRunStepTable,
  aiRunTable,
  analyticsReportTable,
  apikeyTable,
  assetTable,
  automationRuleTable,
  automationRunTable,
  calendarFeedTable,
  calibrationRecordTable,
  columnTable,
  commentTable,
  commentThreadTable,
  costEntryTable,
  costExportTable,
  costingSettingsTable,
  costRateTable,
  customFieldDefinitionTable,
  customFieldValueTable,
  cycleTable,
  cycleTaskTable,
  estimatePointTable,
  estimateTable,
  expenseTable,
  externalLinkTable,
  failureModeTable,
  favoriteTable,
  feedbackTable,
  floorOperatorTable,
  flowAlertTable,
  gaugeTable,
  githubIntegrationTable,
  homePreferenceTable,
  importRunTable,
  inspectionAnswerTable,
  inspectionChecklistTable,
  instanceSettingTable,
  intakeEmailMessageTable,
  intakeEmailSettingsTable,
  intakeFormPresetTable,
  intakeFormTable,
  intakeItemTable,
  integrationTable,
  invitationTable,
  itemTable,
  labelTable,
  maintenanceOrderTable,
  maintenanceOrderWorkCenterTable,
  maintenancePlanTable,
  maintenanceSettingsTable,
  mcpOauthGrantTable,
  mcpOauthTokenTable,
  moduleLinkTable,
  moduleMemberTable,
  moduleTable,
  moduleTaskTable,
  notificationTable,
  numberSequenceTable,
  pageCollectionTable,
  pageCommentTable,
  pageReferenceTable,
  pageSubscriberTable,
  pageTable,
  pageTagTable,
  pageTemplateTable,
  pageVersionTable,
  pageViewPreferenceTable,
  postingKeyTable,
  processTable,
  processWorkCenterTable,
  projectAutomationTable,
  projectBudgetTable,
  projectMemberTable,
  projectPublicationTable,
  projectTable,
  projectTemplateApplicationTable,
  publicBoardBlockTable,
  pushSubscriptionTable,
  qualityActionTable,
  qualityIssueLineTable,
  qualityIssueLinkTable,
  qualityIssueTable,
  qualityIssueTypeTable,
  qualitySettingsTable,
  quickLinkTable,
  reactionTable,
  recentVisitTable,
  recordEventTable,
  recordTaskLinkTable,
  registerItemTable,
  savedViewTable,
  sessionTable,
  siteTable,
  stickyTable,
  taskApprovalApproverTable,
  taskApprovalRequestTable,
  taskAssigneeTable,
  taskDraftTable,
  taskExportFileTable,
  taskExportTable,
  taskLinkTable,
  taskMentionTable,
  taskRegisterItemTable,
  taskRelationTable,
  taskReminderSentTable,
  taskSubscriberTable,
  taskTable,
  taskTemplateTable,
  taskVoteTable,
  teamMemberTable,
  teamTable,
  threadCommentReactionTable,
  threadCommentTable,
  timeEntryCostTable,
  timeEntryTable,
  unitConversionTable,
  unitTable,
  userNotificationPreferenceTable,
  userNotificationWorkspaceProjectTable,
  userNotificationWorkspaceRuleTable,
  userTable,
  verificationTable,
  wallboardTable,
  wallboardTileTable,
  webhookDeliveryTable,
  whiteboardActivityTable,
  whiteboardAssetTable,
  whiteboardTable,
  whiteboardTaskLinkTable,
  whiteboardVersionTable,
  workCenterTable,
  workflowRuleTable,
  workspaceAppTable,
  workspaceRoleTable,
  workspaceTable,
  workspaceUserTable,
  workspaceWebhookTable,
} from "./schema";

export const userTableRelations = relations(userTable, ({ many, one }) => ({
  sessions: many(sessionTable),
  accounts: many(accountTable),
  teamMembers: many(teamMemberTable),
  workspaceMemberships: many(workspaceUserTable),
  // Tasks whose first assignee (the task.assignee_id mirror) is this user.
  assignedTasks: many(taskTable),
  taskAssignments: many(taskAssigneeTable),
  timeEntries: many(timeEntryTable),
  activities: many(activityTable),
  comments: many(commentTable),
  assets: many(assetTable),
  notifications: many(notificationTable, { relationName: "notificationUser" }),
  actedNotifications: many(notificationTable, {
    relationName: "notificationActor",
  }),
  notificationPreference: one(userNotificationPreferenceTable),
  notificationWorkspaceRules: many(userNotificationWorkspaceRuleTable),
  pushSubscriptions: many(pushSubscriptionTable),
  sentInvitations: many(invitationTable),
  apikeys: many(apikeyTable),
  taskSubscriptions: many(taskSubscriberTable),
  taskMentions: many(taskMentionTable),
  reactions: many(reactionTable),
}));

export const sessionTableRelations = relations(sessionTable, ({ one }) => ({
  user: one(userTable, {
    fields: [sessionTable.userId],
    references: [userTable.id],
  }),
}));

export const accountTableRelations = relations(accountTable, ({ one }) => ({
  user: one(userTable, {
    fields: [accountTable.userId],
    references: [userTable.id],
  }),
}));

export const verificationTableRelations = relations(
  verificationTable,
  () => ({}),
);

export const workspaceTableRelations = relations(
  workspaceTable,
  ({ many }) => ({
    teams: many(teamTable),
    members: many(workspaceUserTable),
    projects: many(projectTable),
    assets: many(assetTable),
    invitations: many(invitationTable),
    notificationWorkspaceRules: many(userNotificationWorkspaceRuleTable),
  }),
);

export const workspaceUserTableRelations = relations(
  workspaceUserTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [workspaceUserTable.workspaceId],
      references: [workspaceTable.id],
    }),
    user: one(userTable, {
      fields: [workspaceUserTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const projectTableRelations = relations(
  projectTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [projectTable.workspaceId],
      references: [workspaceTable.id],
    }),
    tasks: many(taskTable),
    assets: many(assetTable),
    columns: many(columnTable),
    workflowRules: many(workflowRuleTable),
    githubIntegration: many(githubIntegrationTable),
    integrations: many(integrationTable),
    notificationWorkspaceProjects: many(userNotificationWorkspaceProjectTable),
    members: many(projectMemberTable),
    heldByUser: one(userTable, {
      fields: [projectTable.heldBy],
      references: [userTable.id],
    }),
  }),
);

export const projectMemberTableRelations = relations(
  projectMemberTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [projectMemberTable.projectId],
      references: [projectTable.id],
    }),
    user: one(userTable, {
      fields: [projectMemberTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const columnTableRelations = relations(columnTable, ({ one, many }) => ({
  project: one(projectTable, {
    fields: [columnTable.projectId],
    references: [projectTable.id],
  }),
  tasks: many(taskTable),
  workflowRules: many(workflowRuleTable),
}));

export const workflowRuleTableRelations = relations(
  workflowRuleTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [workflowRuleTable.projectId],
      references: [projectTable.id],
    }),
    column: one(columnTable, {
      fields: [workflowRuleTable.columnId],
      references: [columnTable.id],
    }),
  }),
);

export const taskTableRelations = relations(taskTable, ({ one, many }) => ({
  project: one(projectTable, {
    fields: [taskTable.projectId],
    references: [projectTable.id],
  }),
  // The first assignee (the mirror); every assignee is in `assignees`.
  assignee: one(userTable, {
    fields: [taskTable.userId],
    references: [userTable.id],
  }),
  assignees: many(taskAssigneeTable),
  column: one(columnTable, {
    fields: [taskTable.columnId],
    references: [columnTable.id],
  }),
  estimatePoint: one(estimatePointTable, {
    fields: [taskTable.estimatePointId],
    references: [estimatePointTable.id],
  }),
  timeEntries: many(timeEntryTable),
  activities: many(activityTable),
  comments: many(commentTable),
  assets: many(assetTable),
  labels: many(labelTable),
  externalLinks: many(externalLinkTable),
  sourceRelations: many(taskRelationTable, { relationName: "sourceTask" }),
  targetRelations: many(taskRelationTable, { relationName: "targetTask" }),
  remindersSent: many(taskReminderSentTable),
  customFieldValues: many(customFieldValueTable),
  subscribers: many(taskSubscriberTable),
  mentions: many(taskMentionTable),
  reactions: many(reactionTable),
}));

export const timeEntryTableRelations = relations(timeEntryTable, ({ one }) => ({
  task: one(taskTable, {
    fields: [timeEntryTable.taskId],
    references: [taskTable.id],
  }),
  user: one(userTable, {
    fields: [timeEntryTable.userId],
    references: [userTable.id],
  }),
}));

export const activityTableRelations = relations(
  activityTable,
  ({ one, many }) => ({
    task: one(taskTable, {
      fields: [activityTable.taskId],
      references: [taskTable.id],
    }),
    user: one(userTable, {
      fields: [activityTable.userId],
      references: [userTable.id],
    }),
    // A reply's top-level comment, and a comment's replies.
    parent: one(activityTable, {
      fields: [activityTable.parentId],
      references: [activityTable.id],
      relationName: "comment_thread",
    }),
    replies: many(activityTable, { relationName: "comment_thread" }),
  }),
);

export const assetTableRelations = relations(assetTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [assetTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [assetTable.projectId],
    references: [projectTable.id],
  }),
  task: one(taskTable, {
    fields: [assetTable.taskId],
    references: [taskTable.id],
  }),
  activity: one(activityTable, {
    fields: [assetTable.activityId],
    references: [activityTable.id],
  }),
  creator: one(userTable, {
    fields: [assetTable.createdBy],
    references: [userTable.id],
  }),
  page: one(pageTable, {
    fields: [assetTable.pageId],
    references: [pageTable.id],
  }),
}));

export const labelTableRelations = relations(labelTable, ({ one }) => ({
  task: one(taskTable, {
    fields: [labelTable.taskId],
    references: [taskTable.id],
  }),
}));

export const notificationTableRelations = relations(
  notificationTable,
  ({ one }) => ({
    user: one(userTable, {
      fields: [notificationTable.userId],
      references: [userTable.id],
      relationName: "notificationUser",
    }),
    actor: one(userTable, {
      fields: [notificationTable.actorId],
      references: [userTable.id],
      relationName: "notificationActor",
    }),
    workspace: one(workspaceTable, {
      fields: [notificationTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const userNotificationPreferenceTableRelations = relations(
  userNotificationPreferenceTable,
  ({ one }) => ({
    user: one(userTable, {
      fields: [userNotificationPreferenceTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const pushSubscriptionTableRelations = relations(
  pushSubscriptionTable,
  ({ one }) => ({
    user: one(userTable, {
      fields: [pushSubscriptionTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const userNotificationWorkspaceRuleTableRelations = relations(
  userNotificationWorkspaceRuleTable,
  ({ one, many }) => ({
    user: one(userTable, {
      fields: [userNotificationWorkspaceRuleTable.userId],
      references: [userTable.id],
    }),
    workspace: one(workspaceTable, {
      fields: [userNotificationWorkspaceRuleTable.workspaceId],
      references: [workspaceTable.id],
    }),
    selectedProjects: many(userNotificationWorkspaceProjectTable),
  }),
);

export const userNotificationWorkspaceProjectTableRelations = relations(
  userNotificationWorkspaceProjectTable,
  ({ one }) => ({
    workspaceRule: one(userNotificationWorkspaceRuleTable, {
      fields: [
        userNotificationWorkspaceProjectTable.workspaceId,
        userNotificationWorkspaceProjectTable.workspaceRuleId,
      ],
      references: [
        userNotificationWorkspaceRuleTable.workspaceId,
        userNotificationWorkspaceRuleTable.id,
      ],
    }),
    project: one(projectTable, {
      fields: [
        userNotificationWorkspaceProjectTable.workspaceId,
        userNotificationWorkspaceProjectTable.projectId,
      ],
      references: [projectTable.workspaceId, projectTable.id],
    }),
  }),
);

export const githubIntegrationTableRelations = relations(
  githubIntegrationTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [githubIntegrationTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

export const teamTableRelations = relations(teamTable, ({ one, many }) => ({
  workspace: one(workspaceTable, {
    fields: [teamTable.workspaceId],
    references: [workspaceTable.id],
  }),
  teamMembers: many(teamMemberTable),
}));

export const teamMemberTableRelations = relations(
  teamMemberTable,
  ({ one }) => ({
    team: one(teamTable, {
      fields: [teamMemberTable.teamId],
      references: [teamTable.id],
    }),
    user: one(userTable, {
      fields: [teamMemberTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const invitationTableRelations = relations(
  invitationTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [invitationTable.workspaceId],
      references: [workspaceTable.id],
    }),
    inviter: one(userTable, {
      fields: [invitationTable.inviterId],
      references: [userTable.id],
    }),
  }),
);

export const workspaceRoleTableRelations = relations(
  workspaceRoleTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [workspaceRoleTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const apikeyTableRelations = relations(apikeyTable, ({ one }) => ({
  user: one(userTable, {
    fields: [apikeyTable.referenceId],
    references: [userTable.id],
  }),
}));

export const calendarFeedTableRelations = relations(
  calendarFeedTable,
  ({ one }) => ({
    user: one(userTable, {
      fields: [calendarFeedTable.userId],
      references: [userTable.id],
    }),
    workspace: one(workspaceTable, {
      fields: [calendarFeedTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [calendarFeedTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

export const integrationTableRelations = relations(
  integrationTable,
  ({ one, many }) => ({
    project: one(projectTable, {
      fields: [integrationTable.projectId],
      references: [projectTable.id],
    }),
    externalLinks: many(externalLinkTable),
  }),
);

export const taskRelationTableRelations = relations(
  taskRelationTable,
  ({ one }) => ({
    sourceTask: one(taskTable, {
      fields: [taskRelationTable.sourceTaskId],
      references: [taskTable.id],
      relationName: "sourceTask",
    }),
    targetTask: one(taskTable, {
      fields: [taskRelationTable.targetTaskId],
      references: [taskTable.id],
      relationName: "targetTask",
    }),
  }),
);

export const externalLinkTableRelations = relations(
  externalLinkTable,
  ({ one }) => ({
    task: one(taskTable, {
      fields: [externalLinkTable.taskId],
      references: [taskTable.id],
    }),
    integration: one(integrationTable, {
      fields: [externalLinkTable.integrationId],
      references: [integrationTable.id],
    }),
  }),
);

export const taskLinkTableRelations = relations(taskLinkTable, ({ one }) => ({
  task: one(taskTable, {
    fields: [taskLinkTable.taskId],
    references: [taskTable.id],
  }),
  creator: one(userTable, {
    fields: [taskLinkTable.createdBy],
    references: [userTable.id],
    relationName: "taskLinkCreator",
  }),
}));

export const taskReminderSentTableRelations = relations(
  taskReminderSentTable,
  ({ one }) => ({
    task: one(taskTable, {
      fields: [taskReminderSentTable.taskId],
      references: [taskTable.id],
    }),
  }),
);

export const commentTableRelations = relations(commentTable, ({ one }) => ({
  task: one(taskTable, {
    fields: [commentTable.taskId],
    references: [taskTable.id],
  }),
  user: one(userTable, {
    fields: [commentTable.userId],
    references: [userTable.id],
  }),
}));

export const customFieldDefinitionTableRelations = relations(
  customFieldDefinitionTable,
  ({ one, many }) => ({
    project: one(projectTable, {
      fields: [customFieldDefinitionTable.projectId],
      references: [projectTable.id],
    }),
    values: many(customFieldValueTable),
  }),
);

export const customFieldValueTableRelations = relations(
  customFieldValueTable,
  ({ one }) => ({
    field: one(customFieldDefinitionTable, {
      fields: [customFieldValueTable.fieldId],
      references: [customFieldDefinitionTable.id],
    }),
    task: one(taskTable, {
      fields: [customFieldValueTable.taskId],
      references: [taskTable.id],
    }),
  }),
);

export const favoriteTableRelations = relations(favoriteTable, ({ one }) => ({
  user: one(userTable, {
    fields: [favoriteTable.userId],
    references: [userTable.id],
  }),
  workspace: one(workspaceTable, {
    fields: [favoriteTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [favoriteTable.projectId],
    references: [projectTable.id],
  }),
}));

export const recentVisitTableRelations = relations(
  recentVisitTable,
  ({ one }) => ({
    user: one(userTable, {
      fields: [recentVisitTable.userId],
      references: [userTable.id],
    }),
    workspace: one(workspaceTable, {
      fields: [recentVisitTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [recentVisitTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

export const stickyTableRelations = relations(stickyTable, ({ one }) => ({
  user: one(userTable, {
    fields: [stickyTable.userId],
    references: [userTable.id],
  }),
  workspace: one(workspaceTable, {
    fields: [stickyTable.workspaceId],
    references: [workspaceTable.id],
  }),
}));

export const quickLinkTableRelations = relations(quickLinkTable, ({ one }) => ({
  user: one(userTable, {
    fields: [quickLinkTable.userId],
    references: [userTable.id],
  }),
  workspace: one(workspaceTable, {
    fields: [quickLinkTable.workspaceId],
    references: [workspaceTable.id],
  }),
}));

export const homePreferenceTableRelations = relations(
  homePreferenceTable,
  ({ one }) => ({
    user: one(userTable, {
      fields: [homePreferenceTable.userId],
      references: [userTable.id],
    }),
    workspace: one(workspaceTable, {
      fields: [homePreferenceTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const cycleTableRelations = relations(cycleTable, ({ one, many }) => ({
  project: one(projectTable, {
    fields: [cycleTable.projectId],
    references: [projectTable.id],
  }),
  owner: one(userTable, {
    fields: [cycleTable.ownerId],
    references: [userTable.id],
  }),
  createdByUser: one(userTable, {
    fields: [cycleTable.createdBy],
    references: [userTable.id],
  }),
  cycleTasks: many(cycleTaskTable),
}));

export const cycleTaskTableRelations = relations(cycleTaskTable, ({ one }) => ({
  cycle: one(cycleTable, {
    fields: [cycleTaskTable.cycleId],
    references: [cycleTable.id],
  }),
  task: one(taskTable, {
    fields: [cycleTaskTable.taskId],
    references: [taskTable.id],
  }),
  addedByUser: one(userTable, {
    fields: [cycleTaskTable.addedBy],
    references: [userTable.id],
  }),
}));

export const moduleTableRelations = relations(moduleTable, ({ one, many }) => ({
  project: one(projectTable, {
    fields: [moduleTable.projectId],
    references: [projectTable.id],
  }),
  lead: one(userTable, {
    fields: [moduleTable.leadId],
    references: [userTable.id],
  }),
  createdByUser: one(userTable, {
    fields: [moduleTable.createdBy],
    references: [userTable.id],
  }),
  moduleTasks: many(moduleTaskTable),
  members: many(moduleMemberTable),
  links: many(moduleLinkTable),
}));

export const moduleTaskTableRelations = relations(
  moduleTaskTable,
  ({ one }) => ({
    module: one(moduleTable, {
      fields: [moduleTaskTable.moduleId],
      references: [moduleTable.id],
    }),
    task: one(taskTable, {
      fields: [moduleTaskTable.taskId],
      references: [taskTable.id],
    }),
    createdByUser: one(userTable, {
      fields: [moduleTaskTable.createdBy],
      references: [userTable.id],
    }),
  }),
);

export const moduleMemberTableRelations = relations(
  moduleMemberTable,
  ({ one }) => ({
    module: one(moduleTable, {
      fields: [moduleMemberTable.moduleId],
      references: [moduleTable.id],
    }),
    user: one(userTable, {
      fields: [moduleMemberTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const moduleLinkTableRelations = relations(
  moduleLinkTable,
  ({ one }) => ({
    module: one(moduleTable, {
      fields: [moduleLinkTable.moduleId],
      references: [moduleTable.id],
    }),
    createdByUser: one(userTable, {
      fields: [moduleLinkTable.createdBy],
      references: [userTable.id],
    }),
  }),
);

export const estimateTableRelations = relations(
  estimateTable,
  ({ one, many }) => ({
    project: one(projectTable, {
      fields: [estimateTable.projectId],
      references: [projectTable.id],
    }),
    createdByUser: one(userTable, {
      fields: [estimateTable.createdBy],
      references: [userTable.id],
    }),
    points: many(estimatePointTable),
  }),
);

export const estimatePointTableRelations = relations(
  estimatePointTable,
  ({ one, many }) => ({
    estimate: one(estimateTable, {
      fields: [estimatePointTable.estimateId],
      references: [estimateTable.id],
    }),
    tasks: many(taskTable),
  }),
);

export const taskAssigneeTableRelations = relations(
  taskAssigneeTable,
  ({ one }) => ({
    task: one(taskTable, {
      fields: [taskAssigneeTable.taskId],
      references: [taskTable.id],
    }),
    user: one(userTable, {
      fields: [taskAssigneeTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const taskSubscriberTableRelations = relations(
  taskSubscriberTable,
  ({ one }) => ({
    task: one(taskTable, {
      fields: [taskSubscriberTable.taskId],
      references: [taskTable.id],
    }),
    user: one(userTable, {
      fields: [taskSubscriberTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const taskApprovalRequestTableRelations = relations(
  taskApprovalRequestTable,
  ({ one, many }) => ({
    task: one(taskTable, {
      fields: [taskApprovalRequestTable.taskId],
      references: [taskTable.id],
    }),
    requester: one(userTable, {
      fields: [taskApprovalRequestTable.requestedBy],
      references: [userTable.id],
    }),
    approvers: many(taskApprovalApproverTable),
  }),
);

export const taskApprovalApproverTableRelations = relations(
  taskApprovalApproverTable,
  ({ one }) => ({
    request: one(taskApprovalRequestTable, {
      fields: [taskApprovalApproverTable.requestId],
      references: [taskApprovalRequestTable.id],
    }),
    user: one(userTable, {
      fields: [taskApprovalApproverTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const taskMentionTableRelations = relations(
  taskMentionTable,
  ({ one }) => ({
    task: one(taskTable, {
      fields: [taskMentionTable.taskId],
      references: [taskTable.id],
    }),
    user: one(userTable, {
      fields: [taskMentionTable.userId],
      references: [userTable.id],
    }),
    comment: one(activityTable, {
      fields: [taskMentionTable.commentId],
      references: [activityTable.id],
    }),
  }),
);

export const reactionTableRelations = relations(reactionTable, ({ one }) => ({
  task: one(taskTable, {
    fields: [reactionTable.taskId],
    references: [taskTable.id],
  }),
  user: one(userTable, {
    fields: [reactionTable.userId],
    references: [userTable.id],
  }),
  comment: one(activityTable, {
    fields: [reactionTable.commentId],
    references: [activityTable.id],
  }),
}));

export const savedViewTableRelations = relations(savedViewTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [savedViewTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [savedViewTable.projectId],
    references: [projectTable.id],
  }),
  owner: one(userTable, {
    fields: [savedViewTable.ownerId],
    references: [userTable.id],
  }),
  locker: one(userTable, {
    fields: [savedViewTable.lockedBy],
    references: [userTable.id],
  }),
}));

export const intakeEmailSettingsTableRelations = relations(
  intakeEmailSettingsTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [intakeEmailSettingsTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

export const intakeEmailMessageTableRelations = relations(
  intakeEmailMessageTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [intakeEmailMessageTable.projectId],
      references: [projectTable.id],
    }),
    intakeItem: one(intakeItemTable, {
      fields: [intakeEmailMessageTable.intakeItemId],
      references: [intakeItemTable.id],
    }),
  }),
);

export const intakeFormTableRelations = relations(
  intakeFormTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [intakeFormTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

export const intakeFormPresetTableRelations = relations(
  intakeFormPresetTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [intakeFormPresetTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

export const intakeItemTableRelations = relations(
  intakeItemTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [intakeItemTable.projectId],
      references: [projectTable.id],
    }),
    task: one(taskTable, {
      fields: [intakeItemTable.taskId],
      references: [taskTable.id],
    }),
    duplicateOf: one(taskTable, {
      fields: [intakeItemTable.duplicateOfTaskId],
      references: [taskTable.id],
    }),
    submitter: one(userTable, {
      fields: [intakeItemTable.submittedBy],
      references: [userTable.id],
    }),
    triager: one(userTable, {
      fields: [intakeItemTable.triagedBy],
      references: [userTable.id],
    }),
  }),
);

export const taskDraftTableRelations = relations(taskDraftTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [taskDraftTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [taskDraftTable.projectId],
    references: [projectTable.id],
  }),
  owner: one(userTable, {
    fields: [taskDraftTable.createdBy],
    references: [userTable.id],
  }),
  parentTask: one(taskTable, {
    fields: [taskDraftTable.parentTaskId],
    references: [taskTable.id],
  }),
}));

export const projectAutomationTableRelations = relations(
  projectAutomationTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [projectAutomationTable.projectId],
      references: [projectTable.id],
    }),
    closeColumn: one(columnTable, {
      fields: [projectAutomationTable.autoCloseColumnId],
      references: [columnTable.id],
    }),
    updatedByUser: one(userTable, {
      fields: [projectAutomationTable.updatedBy],
      references: [userTable.id],
    }),
  }),
);

export const taskTemplateTableRelations = relations(
  taskTemplateTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [taskTemplateTable.projectId],
      references: [projectTable.id],
    }),
    column: one(columnTable, {
      fields: [taskTemplateTable.columnId],
      references: [columnTable.id],
    }),
    estimatePoint: one(estimatePointTable, {
      fields: [taskTemplateTable.estimatePointId],
      references: [estimatePointTable.id],
    }),
    creator: one(userTable, {
      fields: [taskTemplateTable.createdBy],
      references: [userTable.id],
    }),
  }),
);

export const analyticsReportTableRelations = relations(
  analyticsReportTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [analyticsReportTable.workspaceId],
      references: [workspaceTable.id],
    }),
    owner: one(userTable, {
      fields: [analyticsReportTable.ownerId],
      references: [userTable.id],
    }),
  }),
);

export const pageTableRelations = relations(pageTable, ({ one, many }) => ({
  workspace: one(workspaceTable, {
    fields: [pageTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [pageTable.projectId],
    references: [projectTable.id],
  }),
  parent: one(pageTable, {
    fields: [pageTable.parentId],
    references: [pageTable.id],
    relationName: "page_parent",
  }),
  children: many(pageTable, { relationName: "page_parent" }),
  owner: one(userTable, {
    fields: [pageTable.ownerId],
    references: [userTable.id],
  }),
  versions: many(pageVersionTable),
  references: many(pageReferenceTable),
  assets: many(assetTable),
  comments: many(pageCommentTable),
  subscribers: many(pageSubscriberTable),
}));

export const pageCommentTableRelations = relations(
  pageCommentTable,
  ({ one }) => ({
    page: one(pageTable, {
      fields: [pageCommentTable.pageId],
      references: [pageTable.id],
    }),
    user: one(userTable, {
      fields: [pageCommentTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const commentThreadTableRelations = relations(
  commentThreadTable,
  ({ one, many }) => ({
    page: one(pageTable, {
      fields: [commentThreadTable.pageId],
      references: [pageTable.id],
    }),
    whiteboard: one(whiteboardTable, {
      fields: [commentThreadTable.whiteboardId],
      references: [whiteboardTable.id],
    }),
    createdBy: one(userTable, {
      fields: [commentThreadTable.createdById],
      references: [userTable.id],
    }),
    comments: many(threadCommentTable),
  }),
);

export const threadCommentTableRelations = relations(
  threadCommentTable,
  ({ one, many }) => ({
    thread: one(commentThreadTable, {
      fields: [threadCommentTable.threadId],
      references: [commentThreadTable.id],
    }),
    user: one(userTable, {
      fields: [threadCommentTable.userId],
      references: [userTable.id],
    }),
    reactions: many(threadCommentReactionTable),
  }),
);

export const threadCommentReactionTableRelations = relations(
  threadCommentReactionTable,
  ({ one }) => ({
    comment: one(threadCommentTable, {
      fields: [threadCommentReactionTable.commentId],
      references: [threadCommentTable.id],
    }),
    user: one(userTable, {
      fields: [threadCommentReactionTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const pageSubscriberTableRelations = relations(
  pageSubscriberTable,
  ({ one }) => ({
    page: one(pageTable, {
      fields: [pageSubscriberTable.pageId],
      references: [pageTable.id],
    }),
    user: one(userTable, {
      fields: [pageSubscriberTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const pageTemplateTableRelations = relations(
  pageTemplateTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [pageTemplateTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [pageTemplateTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

export const pageVersionTableRelations = relations(
  pageVersionTable,
  ({ one }) => ({
    page: one(pageTable, {
      fields: [pageVersionTable.pageId],
      references: [pageTable.id],
    }),
    owner: one(userTable, {
      fields: [pageVersionTable.ownerId],
      references: [userTable.id],
    }),
  }),
);

export const pageReferenceTableRelations = relations(
  pageReferenceTable,
  ({ one }) => ({
    page: one(pageTable, {
      fields: [pageReferenceTable.pageId],
      references: [pageTable.id],
    }),
  }),
);

export const pageTagTableRelations = relations(pageTagTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [pageTagTable.workspaceId],
    references: [workspaceTable.id],
  }),
  createdBy: one(userTable, {
    fields: [pageTagTable.createdById],
    references: [userTable.id],
  }),
}));

export const pageCollectionTableRelations = relations(
  pageCollectionTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [pageCollectionTable.workspaceId],
      references: [workspaceTable.id],
    }),
    owner: one(userTable, {
      fields: [pageCollectionTable.ownerId],
      references: [userTable.id],
    }),
  }),
);

export const taskExportTableRelations = relations(
  taskExportTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [taskExportTable.workspaceId],
      references: [workspaceTable.id],
    }),
    requester: one(userTable, {
      fields: [taskExportTable.requestedBy],
      references: [userTable.id],
    }),
    file: one(taskExportFileTable, {
      fields: [taskExportTable.id],
      references: [taskExportFileTable.exportId],
    }),
  }),
);

export const importRunTableRelations = relations(importRunTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [importRunTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [importRunTable.projectId],
    references: [projectTable.id],
  }),
  requester: one(userTable, {
    fields: [importRunTable.requestedBy],
    references: [userTable.id],
  }),
}));

export const taskExportFileTableRelations = relations(
  taskExportFileTable,
  ({ one }) => ({
    export: one(taskExportTable, {
      fields: [taskExportFileTable.exportId],
      references: [taskExportTable.id],
    }),
  }),
);

export const workspaceWebhookTableRelations = relations(
  workspaceWebhookTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [workspaceWebhookTable.workspaceId],
      references: [workspaceTable.id],
    }),
    creator: one(userTable, {
      fields: [workspaceWebhookTable.createdBy],
      references: [userTable.id],
    }),
    deliveries: many(webhookDeliveryTable),
  }),
);

export const webhookDeliveryTableRelations = relations(
  webhookDeliveryTable,
  ({ one }) => ({
    webhook: one(workspaceWebhookTable, {
      fields: [webhookDeliveryTable.webhookId],
      references: [workspaceWebhookTable.id],
    }),
  }),
);

// B12 publication tables. Project, task and user keep their own relations;
// these are only read through the query builder.
export const projectPublicationTableRelations = relations(
  projectPublicationTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [projectPublicationTable.projectId],
      references: [projectTable.id],
    }),
    publicationPublisher: one(userTable, {
      fields: [projectPublicationTable.publishedBy],
      references: [userTable.id],
    }),
  }),
);

export const publicBoardBlockTableRelations = relations(
  publicBoardBlockTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [publicBoardBlockTable.projectId],
      references: [projectTable.id],
    }),
    blockedUser: one(userTable, {
      fields: [publicBoardBlockTable.userId],
      references: [userTable.id],
    }),
    blockedByUser: one(userTable, {
      fields: [publicBoardBlockTable.blockedBy],
      references: [userTable.id],
    }),
  }),
);

export const taskVoteTableRelations = relations(taskVoteTable, ({ one }) => ({
  task: one(taskTable, {
    fields: [taskVoteTable.taskId],
    references: [taskTable.id],
  }),
  user: one(userTable, {
    fields: [taskVoteTable.userId],
    references: [userTable.id],
  }),
}));

export const instanceSettingTableRelations = relations(
  instanceSettingTable,
  ({ one }) => ({
    updatedByUser: one(userTable, {
      fields: [instanceSettingTable.updatedBy],
      references: [userTable.id],
    }),
  }),
);

export const agentTableRelations = relations(agentTable, ({ one, many }) => ({
  user: one(userTable, {
    fields: [agentTable.userId],
    references: [userTable.id],
    relationName: "agentUser",
  }),
  workspace: one(workspaceTable, {
    fields: [agentTable.workspaceId],
    references: [workspaceTable.id],
  }),
  owner: one(userTable, {
    fields: [agentTable.ownerId],
    references: [userTable.id],
    relationName: "agentOwner",
  }),
  runs: many(aiRunTable),
}));

export const aiRunTableRelations = relations(aiRunTable, ({ one, many }) => ({
  agent: one(agentTable, {
    fields: [aiRunTable.agentId],
    references: [agentTable.id],
  }),
  workspace: one(workspaceTable, {
    fields: [aiRunTable.workspaceId],
    references: [workspaceTable.id],
  }),
  task: one(taskTable, {
    fields: [aiRunTable.taskId],
    references: [taskTable.id],
  }),
  principal: one(userTable, {
    fields: [aiRunTable.principalUserId],
    references: [userTable.id],
  }),
  steps: many(aiRunStepTable),
  approvals: many(aiApprovalTable),
}));

export const aiRunStepTableRelations = relations(aiRunStepTable, ({ one }) => ({
  run: one(aiRunTable, {
    fields: [aiRunStepTable.runId],
    references: [aiRunTable.id],
  }),
}));

export const aiApprovalTableRelations = relations(
  aiApprovalTable,
  ({ one }) => ({
    run: one(aiRunTable, {
      fields: [aiApprovalTable.runId],
      references: [aiRunTable.id],
    }),
    step: one(aiRunStepTable, {
      fields: [aiApprovalTable.stepId],
      references: [aiRunStepTable.id],
    }),
    requestedFor: one(userTable, {
      fields: [aiApprovalTable.requestedForUserId],
      references: [userTable.id],
    }),
  }),
);

export const flowAlertTableRelations = relations(flowAlertTable, ({ one }) => ({
  project: one(projectTable, {
    fields: [flowAlertTable.projectId],
    references: [projectTable.id],
  }),
  notifiedUser: one(userTable, {
    fields: [flowAlertTable.notifiedUserId],
    references: [userTable.id],
  }),
}));

export const automationRuleTableRelations = relations(
  automationRuleTable,
  ({ one, many }) => ({
    project: one(projectTable, {
      fields: [automationRuleTable.projectId],
      references: [projectTable.id],
    }),
    creator: one(userTable, {
      fields: [automationRuleTable.createdBy],
      references: [userTable.id],
    }),
    runs: many(automationRunTable),
  }),
);

export const feedbackTableRelations = relations(feedbackTable, ({ one }) => ({
  user: one(userTable, {
    fields: [feedbackTable.userId],
    references: [userTable.id],
  }),
}));

export const automationRunTableRelations = relations(
  automationRunTable,
  ({ one }) => ({
    rule: one(automationRuleTable, {
      fields: [automationRunTable.ruleId],
      references: [automationRuleTable.id],
    }),
    task: one(taskTable, {
      fields: [automationRunTable.taskId],
      references: [taskTable.id],
    }),
  }),
);

export const whiteboardTableRelations = relations(
  whiteboardTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [whiteboardTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [whiteboardTable.projectId],
      references: [projectTable.id],
    }),
    createdBy: one(userTable, {
      fields: [whiteboardTable.createdById],
      references: [userTable.id],
    }),
    assets: many(whiteboardAssetTable),
    taskLinks: many(whiteboardTaskLinkTable),
    activity: many(whiteboardActivityTable),
    versions: many(whiteboardVersionTable),
  }),
);

export const whiteboardActivityTableRelations = relations(
  whiteboardActivityTable,
  ({ one }) => ({
    whiteboard: one(whiteboardTable, {
      fields: [whiteboardActivityTable.whiteboardId],
      references: [whiteboardTable.id],
    }),
    actor: one(userTable, {
      fields: [whiteboardActivityTable.actorId],
      references: [userTable.id],
    }),
  }),
);

export const whiteboardVersionTableRelations = relations(
  whiteboardVersionTable,
  ({ one }) => ({
    whiteboard: one(whiteboardTable, {
      fields: [whiteboardVersionTable.whiteboardId],
      references: [whiteboardTable.id],
    }),
    createdBy: one(userTable, {
      fields: [whiteboardVersionTable.createdById],
      references: [userTable.id],
    }),
  }),
);

export const whiteboardAssetTableRelations = relations(
  whiteboardAssetTable,
  ({ one }) => ({
    whiteboard: one(whiteboardTable, {
      fields: [whiteboardAssetTable.whiteboardId],
      references: [whiteboardTable.id],
    }),
  }),
);

export const whiteboardTaskLinkTableRelations = relations(
  whiteboardTaskLinkTable,
  ({ one }) => ({
    whiteboard: one(whiteboardTable, {
      fields: [whiteboardTaskLinkTable.whiteboardId],
      references: [whiteboardTable.id],
    }),
    task: one(taskTable, {
      fields: [whiteboardTaskLinkTable.taskId],
      references: [taskTable.id],
    }),
  }),
);

export const projectTemplateApplicationTableRelations = relations(
  projectTemplateApplicationTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [projectTemplateApplicationTable.projectId],
      references: [projectTable.id],
    }),
    appliedByUser: one(userTable, {
      fields: [projectTemplateApplicationTable.appliedBy],
      references: [userTable.id],
    }),
  }),
);

// A page's canvas (page-canvas/). Kept apart from pageTableRelations;
// drizzle merges relations declared for the same table.
export const pageCanvasRelations = relations(pageTable, ({ one }) => ({
  canvasWhiteboard: one(whiteboardTable, {
    fields: [pageTable.canvasWhiteboardId],
    references: [whiteboardTable.id],
  }),
}));

export const pageViewPreferenceTableRelations = relations(
  pageViewPreferenceTable,
  ({ one }) => ({
    page: one(pageTable, {
      fields: [pageViewPreferenceTable.pageId],
      references: [pageTable.id],
    }),
    user: one(userTable, {
      fields: [pageViewPreferenceTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const mcpOauthGrantTableRelations = relations(
  mcpOauthGrantTable,
  ({ one, many }) => ({
    user: one(userTable, {
      fields: [mcpOauthGrantTable.userId],
      references: [userTable.id],
    }),
    tokens: many(mcpOauthTokenTable),
  }),
);

export const mcpOauthTokenTableRelations = relations(
  mcpOauthTokenTable,
  ({ one }) => ({
    grant: one(mcpOauthGrantTable, {
      fields: [mcpOauthTokenTable.grantId],
      references: [mcpOauthGrantTable.id],
    }),
  }),
);

export const wallboardTableRelations = relations(
  wallboardTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [wallboardTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [wallboardTable.projectId],
      references: [projectTable.id],
    }),
    owner: one(userTable, {
      fields: [wallboardTable.ownerId],
      references: [userTable.id],
    }),
    tiles: many(wallboardTileTable),
  }),
);

export const wallboardTileTableRelations = relations(
  wallboardTileTable,
  ({ one }) => ({
    wallboard: one(wallboardTable, {
      fields: [wallboardTileTable.wallboardId],
      references: [wallboardTable.id],
    }),
    column: one(columnTable, {
      fields: [wallboardTileTable.columnId],
      references: [columnTable.id],
    }),
  }),
);

export const registerItemTableRelations = relations(
  registerItemTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [registerItemTable.workspaceId],
      references: [workspaceTable.id],
    }),
    parent: one(registerItemTable, {
      fields: [registerItemTable.parentId],
      references: [registerItemTable.id],
      relationName: "register_item_parent",
    }),
    children: many(registerItemTable, { relationName: "register_item_parent" }),
    taskLinks: many(taskRegisterItemTable),
  }),
);

export const taskRegisterItemTableRelations = relations(
  taskRegisterItemTable,
  ({ one }) => ({
    task: one(taskTable, {
      fields: [taskRegisterItemTable.taskId],
      references: [taskTable.id],
    }),
    item: one(registerItemTable, {
      fields: [taskRegisterItemTable.registerItemId],
      references: [registerItemTable.id],
    }),
  }),
);

export const workspaceAppTableRelations = relations(
  workspaceAppTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [workspaceAppTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const siteTableRelations = relations(siteTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [siteTable.workspaceId],
    references: [workspaceTable.id],
  }),
  registerItem: one(registerItemTable, {
    fields: [siteTable.registerItemId],
    references: [registerItemTable.id],
  }),
}));

export const unitTableRelations = relations(unitTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [unitTable.workspaceId],
    references: [workspaceTable.id],
  }),
}));

export const unitConversionTableRelations = relations(
  unitConversionTable,
  ({ one }) => ({
    fromUnit: one(unitTable, {
      fields: [unitConversionTable.fromUnitId],
      references: [unitTable.id],
      relationName: "unit_conversion_from",
    }),
    toUnit: one(unitTable, {
      fields: [unitConversionTable.toUnitId],
      references: [unitTable.id],
      relationName: "unit_conversion_to",
    }),
  }),
);

export const floorOperatorTableRelations = relations(
  floorOperatorTable,
  ({ one }) => ({
    user: one(userTable, {
      fields: [floorOperatorTable.userId],
      references: [userTable.id],
    }),
    workspace: one(workspaceTable, {
      fields: [floorOperatorTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const qualityIssueTableRelations = relations(
  qualityIssueTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [qualityIssueTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [qualityIssueTable.projectId],
      references: [projectTable.id],
    }),
    task: one(taskTable, {
      fields: [qualityIssueTable.taskId],
      references: [taskTable.id],
    }),
    issueType: one(qualityIssueTypeTable, {
      fields: [qualityIssueTable.issueTypeId],
      references: [qualityIssueTypeTable.id],
    }),
    lines: many(qualityIssueLineTable),
    links: many(qualityIssueLinkTable),
    actions: many(qualityActionTable),
  }),
);

export const qualityIssueTypeTableRelations = relations(
  qualityIssueTypeTable,
  ({ many }) => ({ issues: many(qualityIssueTable) }),
);

export const qualityIssueLineTableRelations = relations(
  qualityIssueLineTable,
  ({ one }) => ({
    issue: one(qualityIssueTable, {
      fields: [qualityIssueLineTable.issueId],
      references: [qualityIssueTable.id],
    }),
    item: one(itemTable, {
      fields: [qualityIssueLineTable.itemId],
      references: [itemTable.id],
    }),
  }),
);

export const qualityIssueLinkTableRelations = relations(
  qualityIssueLinkTable,
  ({ one }) => ({
    issue: one(qualityIssueTable, {
      fields: [qualityIssueLinkTable.issueId],
      references: [qualityIssueTable.id],
    }),
  }),
);

export const qualityActionTableRelations = relations(
  qualityActionTable,
  ({ one }) => ({
    issue: one(qualityIssueTable, {
      fields: [qualityActionTable.issueId],
      references: [qualityIssueTable.id],
    }),
    task: one(taskTable, {
      fields: [qualityActionTable.taskId],
      references: [taskTable.id],
    }),
  }),
);

export const gaugeTableRelations = relations(gaugeTable, ({ one }) => ({
  registerItem: one(registerItemTable, {
    fields: [gaugeTable.registerItemId],
    references: [registerItemTable.id],
  }),
  owner: one(userTable, {
    fields: [gaugeTable.ownerId],
    references: [userTable.id],
  }),
  // The open calibration task the daily job made for the gauge.
  dueTask: one(taskTable, {
    fields: [gaugeTable.dueTaskId],
    references: [taskTable.id],
  }),
}));

export const calibrationRecordTableRelations = relations(
  calibrationRecordTable,
  ({ one }) => ({
    registerItem: one(registerItemTable, {
      fields: [calibrationRecordTable.registerItemId],
      references: [registerItemTable.id],
    }),
    performedByUser: one(userTable, {
      fields: [calibrationRecordTable.performedBy],
      references: [userTable.id],
    }),
    task: one(taskTable, {
      fields: [calibrationRecordTable.taskId],
      references: [taskTable.id],
    }),
    certificate: one(assetTable, {
      fields: [calibrationRecordTable.certificateAttachmentId],
      references: [assetTable.id],
    }),
  }),
);

export const qualitySettingsTableRelations = relations(
  qualitySettingsTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [qualitySettingsTable.workspaceId],
      references: [workspaceTable.id],
    }),
    calibrationProject: one(projectTable, {
      fields: [qualitySettingsTable.calibrationProjectId],
      references: [projectTable.id],
    }),
    updatedByUser: one(userTable, {
      fields: [qualitySettingsTable.updatedBy],
      references: [userTable.id],
    }),
  }),
);

// The gauge that measured an answer: its register item (gauge rows share
// that id).
export const inspectionAnswerTableRelations = relations(
  inspectionAnswerTable,
  ({ one }) => ({
    gauge: one(registerItemTable, {
      fields: [inspectionAnswerTable.gaugeId],
      references: [registerItemTable.id],
    }),
  }),
);

export const workCenterTableRelations = relations(
  workCenterTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [workCenterTable.workspaceId],
      references: [workspaceTable.id],
    }),
    site: one(siteTable, {
      fields: [workCenterTable.siteId],
      references: [siteTable.id],
    }),
    asset: one(registerItemTable, {
      fields: [workCenterTable.registerItemId],
      references: [registerItemTable.id],
    }),
    processes: many(processWorkCenterTable),
    orders: many(maintenanceOrderTable),
  }),
);

export const processTableRelations = relations(
  processTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [processTable.workspaceId],
      references: [workspaceTable.id],
    }),
    workCenters: many(processWorkCenterTable),
  }),
);

export const processWorkCenterTableRelations = relations(
  processWorkCenterTable,
  ({ one }) => ({
    process: one(processTable, {
      fields: [processWorkCenterTable.processId],
      references: [processTable.id],
    }),
    workCenter: one(workCenterTable, {
      fields: [processWorkCenterTable.workCenterId],
      references: [workCenterTable.id],
    }),
  }),
);

export const failureModeTableRelations = relations(
  failureModeTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [failureModeTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const maintenancePlanTableRelations = relations(
  maintenancePlanTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [maintenancePlanTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [maintenancePlanTable.projectId],
      references: [projectTable.id],
    }),
    workCenter: one(workCenterTable, {
      fields: [maintenancePlanTable.workCenterId],
      references: [workCenterTable.id],
    }),
    asset: one(registerItemTable, {
      fields: [maintenancePlanTable.registerItemId],
      references: [registerItemTable.id],
    }),
    checklist: one(inspectionChecklistTable, {
      fields: [maintenancePlanTable.checklistId],
      references: [inspectionChecklistTable.id],
    }),
    assignee: one(userTable, {
      fields: [maintenancePlanTable.assigneeId],
      references: [userTable.id],
    }),
    orders: many(maintenanceOrderTable),
  }),
);

export const maintenanceOrderTableRelations = relations(
  maintenanceOrderTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [maintenanceOrderTable.workspaceId],
      references: [workspaceTable.id],
    }),
    task: one(taskTable, {
      fields: [maintenanceOrderTable.taskId],
      references: [taskTable.id],
    }),
    workCenter: one(workCenterTable, {
      fields: [maintenanceOrderTable.workCenterId],
      references: [workCenterTable.id],
    }),
    asset: one(registerItemTable, {
      fields: [maintenanceOrderTable.registerItemId],
      references: [registerItemTable.id],
    }),
    plan: one(maintenancePlanTable, {
      fields: [maintenanceOrderTable.planId],
      references: [maintenancePlanTable.id],
    }),
    suspectedFailureMode: one(failureModeTable, {
      fields: [maintenanceOrderTable.suspectedFailureModeId],
      references: [failureModeTable.id],
      relationName: "maintenance_order_suspected_failure_mode",
    }),
    actualFailureMode: one(failureModeTable, {
      fields: [maintenanceOrderTable.actualFailureModeId],
      references: [failureModeTable.id],
      relationName: "maintenance_order_actual_failure_mode",
    }),
    extraWorkCenters: many(maintenanceOrderWorkCenterTable),
  }),
);

export const maintenanceOrderWorkCenterTableRelations = relations(
  maintenanceOrderWorkCenterTable,
  ({ one }) => ({
    order: one(maintenanceOrderTable, {
      fields: [maintenanceOrderWorkCenterTable.orderId],
      references: [maintenanceOrderTable.id],
    }),
    workCenter: one(workCenterTable, {
      fields: [maintenanceOrderWorkCenterTable.workCenterId],
      references: [workCenterTable.id],
    }),
  }),
);

export const maintenanceSettingsTableRelations = relations(
  maintenanceSettingsTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [maintenanceSettingsTable.workspaceId],
      references: [workspaceTable.id],
    }),
    requestProject: one(projectTable, {
      fields: [maintenanceSettingsTable.requestProjectId],
      references: [projectTable.id],
    }),
  }),
);

export const numberSequenceTableRelations = relations(
  numberSequenceTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [numberSequenceTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const recordTaskLinkTableRelations = relations(
  recordTaskLinkTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [recordTaskLinkTable.workspaceId],
      references: [workspaceTable.id],
    }),
    task: one(taskTable, {
      fields: [recordTaskLinkTable.taskId],
      references: [taskTable.id],
    }),
    createdByUser: one(userTable, {
      fields: [recordTaskLinkTable.createdBy],
      references: [userTable.id],
    }),
  }),
);

export const recordEventTableRelations = relations(
  recordEventTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [recordEventTable.workspaceId],
      references: [workspaceTable.id],
    }),
    actor: one(userTable, {
      fields: [recordEventTable.actorId],
      references: [userTable.id],
    }),
  }),
);

export const postingKeyTableRelations = relations(
  postingKeyTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [postingKeyTable.workspaceId],
      references: [workspaceTable.id],
    }),
    user: one(userTable, {
      fields: [postingKeyTable.userId],
      references: [userTable.id],
    }),
  }),
);

export const costingSettingsTableRelations = relations(
  costingSettingsTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [costingSettingsTable.workspaceId],
      references: [workspaceTable.id],
    }),
    updatedByUser: one(userTable, {
      fields: [costingSettingsTable.updatedBy],
      references: [userTable.id],
    }),
  }),
);

export const costRateTableRelations = relations(
  costRateTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [costRateTable.workspaceId],
      references: [workspaceTable.id],
    }),
    createdByUser: one(userTable, {
      fields: [costRateTable.createdBy],
      references: [userTable.id],
    }),
    costEntries: many(costEntryTable, { relationName: "cost_entry_rate" }),
    billedEntries: many(costEntryTable, {
      relationName: "cost_entry_bill_rate",
    }),
  }),
);

export const costEntryTableRelations = relations(costEntryTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [costEntryTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [costEntryTable.projectId],
    references: [projectTable.id],
  }),
  task: one(taskTable, {
    fields: [costEntryTable.taskId],
    references: [taskTable.id],
  }),
  user: one(userTable, {
    fields: [costEntryTable.userId],
    references: [userTable.id],
    relationName: "cost_entry_user",
  }),
  rate: one(costRateTable, {
    fields: [costEntryTable.rateId],
    references: [costRateTable.id],
    relationName: "cost_entry_rate",
  }),
  billRate: one(costRateTable, {
    fields: [costEntryTable.billRateId],
    references: [costRateTable.id],
    relationName: "cost_entry_bill_rate",
  }),
  // The row this one reverses (a correction).
  reverses: one(costEntryTable, {
    fields: [costEntryTable.reversesId],
    references: [costEntryTable.id],
    relationName: "cost_entry_reversal",
  }),
  createdByUser: one(userTable, {
    fields: [costEntryTable.createdBy],
    references: [userTable.id],
    relationName: "cost_entry_creator",
  }),
}));

export const timeEntryCostTableRelations = relations(
  timeEntryCostTable,
  ({ one }) => ({
    timeEntry: one(timeEntryTable, {
      fields: [timeEntryCostTable.timeEntryId],
      references: [timeEntryTable.id],
    }),
    workspace: one(workspaceTable, {
      fields: [timeEntryCostTable.workspaceId],
      references: [workspaceTable.id],
    }),
    costEntry: one(costEntryTable, {
      fields: [timeEntryCostTable.costEntryId],
      references: [costEntryTable.id],
    }),
  }),
);

export const projectBudgetTableRelations = relations(
  projectBudgetTable,
  ({ one }) => ({
    project: one(projectTable, {
      fields: [projectBudgetTable.projectId],
      references: [projectTable.id],
    }),
    workspace: one(workspaceTable, {
      fields: [projectBudgetTable.workspaceId],
      references: [workspaceTable.id],
    }),
    updatedByUser: one(userTable, {
      fields: [projectBudgetTable.updatedBy],
      references: [userTable.id],
    }),
  }),
);

export const expenseTableRelations = relations(expenseTable, ({ one }) => ({
  workspace: one(workspaceTable, {
    fields: [expenseTable.workspaceId],
    references: [workspaceTable.id],
  }),
  project: one(projectTable, {
    fields: [expenseTable.projectId],
    references: [projectTable.id],
  }),
  task: one(taskTable, {
    fields: [expenseTable.taskId],
    references: [taskTable.id],
  }),
  submittedByUser: one(userTable, {
    fields: [expenseTable.submittedBy],
    references: [userTable.id],
    relationName: "expense_submitter",
  }),
  decidedByUser: one(userTable, {
    fields: [expenseTable.decidedBy],
    references: [userTable.id],
    relationName: "expense_decider",
  }),
  costEntry: one(costEntryTable, {
    fields: [expenseTable.costEntryId],
    references: [costEntryTable.id],
  }),
}));

export const costExportTableRelations = relations(
  costExportTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [costExportTable.workspaceId],
      references: [workspaceTable.id],
    }),
    createdByUser: one(userTable, {
      fields: [costExportTable.createdBy],
      references: [userTable.id],
    }),
  }),
);

// ---- wave2-G: start ----
// The Items lane keeps its own import so parallel lanes never edit one list.
import {
  itemCategoryTable as wave2GItemCategoryTable,
  itemSettingsTable as wave2GItemSettingsTable,
  itemSupersessionTable as wave2GItemSupersessionTable,
  itemTable as wave2GItemTable,
  taskItemTable as wave2GTaskItemTable,
} from "./schema";

export const itemCategoryTableRelations = relations(
  wave2GItemCategoryTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [wave2GItemCategoryTable.workspaceId],
      references: [workspaceTable.id],
    }),
    defaultUnit: one(unitTable, {
      fields: [wave2GItemCategoryTable.defaultUnitId],
      references: [unitTable.id],
    }),
    items: many(wave2GItemTable),
  }),
);

export const itemTableRelations = relations(
  wave2GItemTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [wave2GItemTable.workspaceId],
      references: [workspaceTable.id],
    }),
    category: one(wave2GItemCategoryTable, {
      fields: [wave2GItemTable.categoryId],
      references: [wave2GItemCategoryTable.id],
    }),
    unit: one(unitTable, {
      fields: [wave2GItemTable.unitId],
      references: [unitTable.id],
    }),
    taskLinks: many(wave2GTaskItemTable),
  }),
);

export const itemSettingsTableRelations = relations(
  wave2GItemSettingsTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [wave2GItemSettingsTable.workspaceId],
      references: [workspaceTable.id],
    }),
  }),
);

export const taskItemTableRelations = relations(
  wave2GTaskItemTable,
  ({ one }) => ({
    task: one(taskTable, {
      fields: [wave2GTaskItemTable.taskId],
      references: [taskTable.id],
    }),
    item: one(wave2GItemTable, {
      fields: [wave2GTaskItemTable.itemId],
      references: [wave2GItemTable.id],
    }),
    unit: one(unitTable, {
      fields: [wave2GTaskItemTable.unitId],
      references: [unitTable.id],
    }),
  }),
);

export const itemSupersessionTableRelations = relations(
  wave2GItemSupersessionTable,
  ({ one }) => ({
    predecessor: one(wave2GItemTable, {
      fields: [wave2GItemSupersessionTable.predecessorItemId],
      references: [wave2GItemTable.id],
      relationName: "item_supersession_predecessor",
    }),
    successor: one(wave2GItemTable, {
      fields: [wave2GItemSupersessionTable.successorItemId],
      references: [wave2GItemTable.id],
      relationName: "item_supersession_successor",
    }),
  }),
);

// ---- wave2-G: end ----

// ---- wave2-M: start ----
// Make methods keep their own import so parallel lanes never edit one list.
import {
  inspectionChecklistTable as wave2MInspectionChecklistTable,
  itemCostRollupTable as wave2MItemCostRollupTable,
  itemMethodLineTable as wave2MItemMethodLineTable,
  itemMethodOperationTable as wave2MItemMethodOperationTable,
  itemMethodTable as wave2MItemMethodTable,
  itemOperationParameterTable as wave2MItemOperationParameterTable,
  itemOperationStepTable as wave2MItemOperationStepTable,
  itemOperationToolTable as wave2MItemOperationToolTable,
  itemTable as wave2MItemTable,
  processTable as wave2MProcessTable,
  workCenterTable as wave2MWorkCenterTable,
} from "./schema";

export const itemMethodTableRelations = relations(
  wave2MItemMethodTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [wave2MItemMethodTable.workspaceId],
      references: [workspaceTable.id],
    }),
    item: one(wave2MItemTable, {
      fields: [wave2MItemMethodTable.itemId],
      references: [wave2MItemTable.id],
    }),
    lines: many(wave2MItemMethodLineTable, {
      relationName: "item_method_line_method",
    }),
    operations: many(wave2MItemMethodOperationTable),
  }),
);

export const itemMethodLineTableRelations = relations(
  wave2MItemMethodLineTable,
  ({ one }) => ({
    method: one(wave2MItemMethodTable, {
      fields: [wave2MItemMethodLineTable.methodId],
      references: [wave2MItemMethodTable.id],
      relationName: "item_method_line_method",
    }),
    component: one(wave2MItemTable, {
      fields: [wave2MItemMethodLineTable.componentItemId],
      references: [wave2MItemTable.id],
      relationName: "item_method_line_component",
    }),
    componentMethod: one(wave2MItemMethodTable, {
      fields: [wave2MItemMethodLineTable.componentMethodId],
      references: [wave2MItemMethodTable.id],
      relationName: "item_method_line_component_method",
    }),
    operation: one(wave2MItemMethodOperationTable, {
      fields: [wave2MItemMethodLineTable.operationId],
      references: [wave2MItemMethodOperationTable.id],
    }),
    unit: one(unitTable, {
      fields: [wave2MItemMethodLineTable.unitId],
      references: [unitTable.id],
    }),
  }),
);

export const itemMethodOperationTableRelations = relations(
  wave2MItemMethodOperationTable,
  ({ one, many }) => ({
    method: one(wave2MItemMethodTable, {
      fields: [wave2MItemMethodOperationTable.methodId],
      references: [wave2MItemMethodTable.id],
    }),
    process: one(wave2MProcessTable, {
      fields: [wave2MItemMethodOperationTable.processId],
      references: [wave2MProcessTable.id],
    }),
    workCenter: one(wave2MWorkCenterTable, {
      fields: [wave2MItemMethodOperationTable.workCenterId],
      references: [wave2MWorkCenterTable.id],
    }),
    inspectionChecklist: one(wave2MInspectionChecklistTable, {
      fields: [wave2MItemMethodOperationTable.inspectionChecklistId],
      references: [wave2MInspectionChecklistTable.id],
    }),
    steps: many(wave2MItemOperationStepTable),
    tools: many(wave2MItemOperationToolTable),
    parameters: many(wave2MItemOperationParameterTable),
  }),
);

export const itemOperationStepTableRelations = relations(
  wave2MItemOperationStepTable,
  ({ one }) => ({
    operation: one(wave2MItemMethodOperationTable, {
      fields: [wave2MItemOperationStepTable.operationId],
      references: [wave2MItemMethodOperationTable.id],
    }),
  }),
);

export const itemOperationToolTableRelations = relations(
  wave2MItemOperationToolTable,
  ({ one }) => ({
    operation: one(wave2MItemMethodOperationTable, {
      fields: [wave2MItemOperationToolTable.operationId],
      references: [wave2MItemMethodOperationTable.id],
    }),
    tool: one(wave2MItemTable, {
      fields: [wave2MItemOperationToolTable.toolItemId],
      references: [wave2MItemTable.id],
    }),
  }),
);

export const itemOperationParameterTableRelations = relations(
  wave2MItemOperationParameterTable,
  ({ one }) => ({
    operation: one(wave2MItemMethodOperationTable, {
      fields: [wave2MItemOperationParameterTable.operationId],
      references: [wave2MItemMethodOperationTable.id],
    }),
  }),
);

export const itemCostRollupTableRelations = relations(
  wave2MItemCostRollupTable,
  ({ one }) => ({
    item: one(wave2MItemTable, {
      fields: [wave2MItemCostRollupTable.itemId],
      references: [wave2MItemTable.id],
    }),
    method: one(wave2MItemMethodTable, {
      fields: [wave2MItemCostRollupTable.methodId],
      references: [wave2MItemMethodTable.id],
    }),
  }),
);

// ---- wave2-M: end ----

// ---- wave2-J: start ----
// Change requests keep their own import so parallel lanes never edit one list.
import {
  changeRequestCategoryTable as wave2JChangeRequestCategoryTable,
  changeRequestItemTable as wave2JChangeRequestItemTable,
  changeRequestSettingsTable as wave2JChangeRequestSettingsTable,
  changeRequestTable as wave2JChangeRequestTable,
  itemMethodTable as wave2JItemMethodTable,
  itemTable as wave2JItemTable,
} from "./schema";

export const changeRequestTableRelations = relations(
  wave2JChangeRequestTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [wave2JChangeRequestTable.workspaceId],
      references: [workspaceTable.id],
    }),
    task: one(taskTable, {
      fields: [wave2JChangeRequestTable.taskId],
      references: [taskTable.id],
    }),
    category: one(wave2JChangeRequestCategoryTable, {
      fields: [wave2JChangeRequestTable.categoryId],
      references: [wave2JChangeRequestCategoryTable.id],
    }),
    releasedByUser: one(userTable, {
      fields: [wave2JChangeRequestTable.releasedBy],
      references: [userTable.id],
      relationName: "change_request_released_by",
    }),
    createdByUser: one(userTable, {
      fields: [wave2JChangeRequestTable.createdBy],
      references: [userTable.id],
      relationName: "change_request_created_by",
    }),
    items: many(wave2JChangeRequestItemTable),
  }),
);

export const changeRequestCategoryTableRelations = relations(
  wave2JChangeRequestCategoryTable,
  ({ one, many }) => ({
    workspace: one(workspaceTable, {
      fields: [wave2JChangeRequestCategoryTable.workspaceId],
      references: [workspaceTable.id],
    }),
    changeRequests: many(wave2JChangeRequestTable),
  }),
);

export const changeRequestItemTableRelations = relations(
  wave2JChangeRequestItemTable,
  ({ one }) => ({
    changeRequest: one(wave2JChangeRequestTable, {
      fields: [wave2JChangeRequestItemTable.changeRequestId],
      references: [wave2JChangeRequestTable.id],
    }),
    item: one(wave2JItemTable, {
      fields: [wave2JChangeRequestItemTable.itemId],
      references: [wave2JItemTable.id],
      relationName: "change_request_item_item",
    }),
    newItem: one(wave2JItemTable, {
      fields: [wave2JChangeRequestItemTable.newItemId],
      references: [wave2JItemTable.id],
      relationName: "change_request_item_new_item",
    }),
    draftMethod: one(wave2JItemMethodTable, {
      fields: [wave2JChangeRequestItemTable.draftMethodId],
      references: [wave2JItemMethodTable.id],
      relationName: "change_request_item_draft_method",
    }),
    baseMethod: one(wave2JItemMethodTable, {
      fields: [wave2JChangeRequestItemTable.baseMethodId],
      references: [wave2JItemMethodTable.id],
      relationName: "change_request_item_base_method",
    }),
  }),
);

export const changeRequestSettingsTableRelations = relations(
  wave2JChangeRequestSettingsTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [wave2JChangeRequestSettingsTable.workspaceId],
      references: [workspaceTable.id],
    }),
    project: one(projectTable, {
      fields: [wave2JChangeRequestSettingsTable.projectId],
      references: [projectTable.id],
    }),
  }),
);

// ---- wave2-J: end ----

// ---- wave2-I: start ----
import {
  approvalPolicyTable as wave2IApprovalPolicyTable,
  userTable as wave2IUserTable,
  workspaceTable as wave2IWorkspaceTable,
} from "./schema";

export const approvalPolicyTableRelations = relations(
  wave2IApprovalPolicyTable,
  ({ one }) => ({
    workspace: one(wave2IWorkspaceTable, {
      fields: [wave2IApprovalPolicyTable.workspaceId],
      references: [wave2IWorkspaceTable.id],
    }),
    creator: one(wave2IUserTable, {
      fields: [wave2IApprovalPolicyTable.createdBy],
      references: [wave2IUserTable.id],
    }),
  }),
);

// ---- wave2-I: end ----

// ---- wave2-L: start ----
import {
  userTable as wave2LUserTable,
  workspaceAutomationRuleTable as wave2LWorkspaceAutomationRuleTable,
  workspaceAutomationRunTable as wave2LWorkspaceAutomationRunTable,
  workspaceRestoreTable as wave2LWorkspaceRestoreTable,
  workspaceTable as wave2LWorkspaceTable,
} from "./schema";

export const workspaceRestoreTableRelations = relations(
  wave2LWorkspaceRestoreTable,
  ({ one }) => ({
    requester: one(wave2LUserTable, {
      fields: [wave2LWorkspaceRestoreTable.requestedBy],
      references: [wave2LUserTable.id],
    }),
    workspace: one(wave2LWorkspaceTable, {
      fields: [wave2LWorkspaceRestoreTable.workspaceId],
      references: [wave2LWorkspaceTable.id],
    }),
  }),
);

export const workspaceAutomationRuleTableRelations = relations(
  wave2LWorkspaceAutomationRuleTable,
  ({ one, many }) => ({
    workspace: one(wave2LWorkspaceTable, {
      fields: [wave2LWorkspaceAutomationRuleTable.workspaceId],
      references: [wave2LWorkspaceTable.id],
    }),
    runs: many(wave2LWorkspaceAutomationRunTable),
  }),
);

export const workspaceAutomationRunTableRelations = relations(
  wave2LWorkspaceAutomationRunTable,
  ({ one }) => ({
    rule: one(wave2LWorkspaceAutomationRuleTable, {
      fields: [wave2LWorkspaceAutomationRunTable.ruleId],
      references: [wave2LWorkspaceAutomationRuleTable.id],
    }),
  }),
);

// ---- wave2-L: end ----

// ---- wave2-H: start ----
import {
  itemFileMetaTable as wave2HItemFileMetaTable,
  recordAttachmentTable as wave2HRecordAttachmentTable,
  recordCommentTable as wave2HRecordCommentTable,
  recordFieldDefinitionTable as wave2HRecordFieldDefinitionTable,
  recordFieldValueTable as wave2HRecordFieldValueTable,
  userTable as wave2HUserTable,
  workspaceTable as wave2HWorkspaceTable,
  recordFileModelTable as wave3PRecordFileModelTable,
} from "./schema";

export const recordAttachmentTableRelations = relations(
  wave2HRecordAttachmentTable,
  ({ one }) => ({
    workspace: one(wave2HWorkspaceTable, {
      fields: [wave2HRecordAttachmentTable.workspaceId],
      references: [wave2HWorkspaceTable.id],
    }),
    creator: one(wave2HUserTable, {
      fields: [wave2HRecordAttachmentTable.createdBy],
      references: [wave2HUserTable.id],
    }),
    meta: one(wave2HItemFileMetaTable, {
      fields: [wave2HRecordAttachmentTable.id],
      references: [wave2HItemFileMetaTable.fileId],
    }),
  }),
);

export const itemFileMetaTableRelations = relations(
  wave2HItemFileMetaTable,
  ({ one }) => ({
    file: one(wave2HRecordAttachmentTable, {
      fields: [wave2HItemFileMetaTable.fileId],
      references: [wave2HRecordAttachmentTable.id],
    }),
  }),
);

export const recordFileModelTableRelations = relations(
  wave3PRecordFileModelTable,
  ({ one }) => ({
    file: one(wave2HRecordAttachmentTable, {
      fields: [wave3PRecordFileModelTable.fileId],
      references: [wave2HRecordAttachmentTable.id],
    }),
  }),
);

export const recordFieldDefinitionTableRelations = relations(
  wave2HRecordFieldDefinitionTable,
  ({ many }) => ({
    values: many(wave2HRecordFieldValueTable),
  }),
);

export const recordFieldValueTableRelations = relations(
  wave2HRecordFieldValueTable,
  ({ one }) => ({
    definition: one(wave2HRecordFieldDefinitionTable, {
      fields: [wave2HRecordFieldValueTable.definitionId],
      references: [wave2HRecordFieldDefinitionTable.id],
    }),
  }),
);

export const recordCommentTableRelations = relations(
  wave2HRecordCommentTable,
  ({ one }) => ({
    author: one(wave2HUserTable, {
      fields: [wave2HRecordCommentTable.userId],
      references: [wave2HUserTable.id],
    }),
  }),
);

// ---- wave2-H: end ----

import {
  costLayerTable as w8FCostLayerTable,
  costLayerUseTable as w8FCostLayerUseTable,
  supplierBillLineTable as w8FSupplierBillLineTable,
  supplierBillTable as w8FSupplierBillTable,
  supplierTable as w8FSupplierTable,
} from "./schema";

export const supplierBillTableRelations = relations(
  w8FSupplierBillTable,
  ({ one, many }) => ({
    supplier: one(w8FSupplierTable, {
      fields: [w8FSupplierBillTable.supplierId],
      references: [w8FSupplierTable.id],
    }),
    lines: many(w8FSupplierBillLineTable),
  }),
);

export const supplierBillLineTableRelations = relations(
  w8FSupplierBillLineTable,
  ({ one }) => ({
    bill: one(w8FSupplierBillTable, {
      fields: [w8FSupplierBillLineTable.billId],
      references: [w8FSupplierBillTable.id],
    }),
  }),
);

export const costLayerTableRelations = relations(
  w8FCostLayerTable,
  ({ many }) => ({
    uses: many(w8FCostLayerUseTable),
  }),
);

export const costLayerUseTableRelations = relations(
  w8FCostLayerUseTable,
  ({ one }) => ({
    layer: one(w8FCostLayerTable, {
      fields: [w8FCostLayerUseTable.layerId],
      references: [w8FCostLayerTable.id],
    }),
  }),
);

// -- Q-inspection --
import {
  inspectionLotTable as w8QInspectionLotTable,
  inspectionMeasurementTable as w8QInspectionMeasurementTable,
  inspectionPlanCharacteristicTable as w8QInspectionPlanCharacteristicTable,
  inspectionPlanTable as w8QInspectionPlanTable,
} from "./schema";

export const inspectionPlanTableRelations = relations(
  w8QInspectionPlanTable,
  ({ many }) => ({
    characteristics: many(w8QInspectionPlanCharacteristicTable),
    lots: many(w8QInspectionLotTable),
  }),
);

export const inspectionPlanCharacteristicTableRelations = relations(
  w8QInspectionPlanCharacteristicTable,
  ({ one }) => ({
    plan: one(w8QInspectionPlanTable, {
      fields: [w8QInspectionPlanCharacteristicTable.planId],
      references: [w8QInspectionPlanTable.id],
    }),
  }),
);

export const inspectionLotTableRelations = relations(
  w8QInspectionLotTable,
  ({ one, many }) => ({
    plan: one(w8QInspectionPlanTable, {
      fields: [w8QInspectionLotTable.planId],
      references: [w8QInspectionPlanTable.id],
    }),
    measurements: many(w8QInspectionMeasurementTable),
  }),
);

export const inspectionMeasurementTableRelations = relations(
  w8QInspectionMeasurementTable,
  ({ one }) => ({
    lot: one(w8QInspectionLotTable, {
      fields: [w8QInspectionMeasurementTable.lotId],
      references: [w8QInspectionLotTable.id],
    }),
  }),
);

// -- Q-inspection end --
// -- Q-documents --
import * as w8QDocs from "./schema";

export const controlledDocumentRelations = relations(
  w8QDocs.controlledDocumentTable,
  ({ many }) => ({
    revisions: many(w8QDocs.controlledDocumentRevisionTable),
    assignees: many(w8QDocs.controlledDocumentAssigneeTable),
    links: many(w8QDocs.controlledDocumentLinkTable),
  }),
);
export const controlledDocumentRevisionRelations = relations(
  w8QDocs.controlledDocumentRevisionTable,
  ({ one, many }) => ({
    document: one(w8QDocs.controlledDocumentTable, {
      fields: [w8QDocs.controlledDocumentRevisionTable.documentId],
      references: [w8QDocs.controlledDocumentTable.id],
    }),
    acks: many(w8QDocs.controlledDocumentAckTable),
  }),
);
export const controlledDocumentAssigneeRelations = relations(
  w8QDocs.controlledDocumentAssigneeTable,
  ({ one }) => ({
    document: one(w8QDocs.controlledDocumentTable, {
      fields: [w8QDocs.controlledDocumentAssigneeTable.documentId],
      references: [w8QDocs.controlledDocumentTable.id],
    }),
  }),
);
export const controlledDocumentAckRelations = relations(
  w8QDocs.controlledDocumentAckTable,
  ({ one }) => ({
    revision: one(w8QDocs.controlledDocumentRevisionTable, {
      fields: [w8QDocs.controlledDocumentAckTable.revisionId],
      references: [w8QDocs.controlledDocumentRevisionTable.id],
    }),
  }),
);
export const controlledDocumentLinkRelations = relations(
  w8QDocs.controlledDocumentLinkTable,
  ({ one }) => ({
    document: one(w8QDocs.controlledDocumentTable, {
      fields: [w8QDocs.controlledDocumentLinkTable.documentId],
      references: [w8QDocs.controlledDocumentTable.id],
    }),
  }),
);
export const fmeaRelations = relations(w8QDocs.fmeaTable, ({ many }) => ({
  rows: many(w8QDocs.fmeaRowTable),
}));
export const fmeaRowRelations = relations(w8QDocs.fmeaRowTable, ({ one }) => ({
  fmea: one(w8QDocs.fmeaTable, {
    fields: [w8QDocs.fmeaRowTable.fmeaId],
    references: [w8QDocs.fmeaTable.id],
  }),
}));

// -- Q-documents end --
// -- Q-suppliers --
import {
  qualityIssueTable as w8QQualityIssueTable,
  supplierCarTable as w8QSupplierCarTable,
  supplierTable as w8QSupplierTable,
} from "./schema";

export const supplierCarTableRelations = relations(
  w8QSupplierCarTable,
  ({ one }) => ({
    issue: one(w8QQualityIssueTable, {
      fields: [w8QSupplierCarTable.issueId],
      references: [w8QQualityIssueTable.id],
    }),
    supplier: one(w8QSupplierTable, {
      fields: [w8QSupplierCarTable.supplierId],
      references: [w8QSupplierTable.id],
    }),
  }),
);

// -- Q-suppliers end --

// -- L-portal (supplier portal accounts) --
import {
  supplierPortalAccountTable as w8LPortalAccountTable,
  supplierContactTable as w8LPortalContactTable,
  supplierPortalSessionTable as w8LPortalSessionTable,
  supplierTable as w8LPortalSupplierTable,
} from "./schema";

export const supplierPortalAccountTableRelations = relations(
  w8LPortalAccountTable,
  ({ one, many }) => ({
    supplier: one(w8LPortalSupplierTable, {
      fields: [w8LPortalAccountTable.supplierId],
      references: [w8LPortalSupplierTable.id],
    }),
    contact: one(w8LPortalContactTable, {
      fields: [w8LPortalAccountTable.contactId],
      references: [w8LPortalContactTable.id],
    }),
    sessions: many(w8LPortalSessionTable),
  }),
);

export const supplierPortalSessionTableRelations = relations(
  w8LPortalSessionTable,
  ({ one }) => ({
    account: one(w8LPortalAccountTable, {
      fields: [w8LPortalSessionTable.accountId],
      references: [w8LPortalAccountTable.id],
    }),
  }),
);

// -- L-portal end --
// -- L-returns and L-units --
import {
  supplierReturnLineTable as w8LReturnLineTable,
  supplierReturnTable as w8LReturnTable,
  handlingUnitContentTable as w8LUnitContentTable,
  handlingUnitTable as w8LUnitTable,
} from "./schema";

export const supplierReturnTableRelations = relations(
  w8LReturnTable,
  ({ many }) => ({ lines: many(w8LReturnLineTable) }),
);

export const supplierReturnLineTableRelations = relations(
  w8LReturnLineTable,
  ({ one }) => ({
    supplierReturn: one(w8LReturnTable, {
      fields: [w8LReturnLineTable.returnId],
      references: [w8LReturnTable.id],
    }),
  }),
);

export const handlingUnitTableRelations = relations(
  w8LUnitTable,
  ({ many }) => ({ contents: many(w8LUnitContentTable) }),
);

export const handlingUnitContentTableRelations = relations(
  w8LUnitContentTable,
  ({ one }) => ({
    unit: one(w8LUnitTable, {
      fields: [w8LUnitContentTable.unitId],
      references: [w8LUnitTable.id],
    }),
  }),
);

// -- L-returns and L-units end --

// -- X-auto (automation) --
import {
  workspaceAutomationRuleTable as w8XAutoRuleTable,
  workspaceAutomationRunTable as w8XAutoRunTable,
  workspaceAutomationWaitTable as w8XAutoWaitTable,
} from "./schema";

export const workspaceAutomationWaitTableRelations = relations(
  w8XAutoWaitTable,
  ({ one }) => ({
    rule: one(w8XAutoRuleTable, {
      fields: [w8XAutoWaitTable.ruleId],
      references: [w8XAutoRuleTable.id],
    }),
    run: one(w8XAutoRunTable, {
      fields: [w8XAutoWaitTable.runId],
      references: [w8XAutoRunTable.id],
    }),
  }),
);

// -- X-sec (sign-in and apps) --
// -- X-nav (groups, hub, extensions, MCP) --
import {
  implementationStepCheckTable as xNavImplementationStepCheckTable,
  userTable as xNavUserTable,
  workspaceExtensionTable as xNavWorkspaceExtensionTable,
  workspaceTable as xNavWorkspaceTable,
} from "./schema";

export const implementationStepCheckTableRelations = relations(
  xNavImplementationStepCheckTable,
  ({ one }) => ({
    workspace: one(xNavWorkspaceTable, {
      fields: [xNavImplementationStepCheckTable.workspaceId],
      references: [xNavWorkspaceTable.id],
    }),
    checker: one(xNavUserTable, {
      fields: [xNavImplementationStepCheckTable.checkedBy],
      references: [xNavUserTable.id],
    }),
  }),
);

export const workspaceExtensionTableRelations = relations(
  xNavWorkspaceExtensionTable,
  ({ one }) => ({
    workspace: one(xNavWorkspaceTable, {
      fields: [xNavWorkspaceExtensionTable.workspaceId],
      references: [xNavWorkspaceTable.id],
    }),
    creator: one(xNavUserTable, {
      fields: [xNavWorkspaceExtensionTable.createdBy],
      references: [xNavUserTable.id],
    }),
  }),
);

// ---- w9-a: start ----
// ---- w9-a: end ----

// ---- w9-b: start ----
import { documentReadingTable } from "./schema";

export const documentReadingTableRelations = relations(
  documentReadingTable,
  ({ one }) => ({
    workspace: one(workspaceTable, {
      fields: [documentReadingTable.workspaceId],
      references: [workspaceTable.id],
    }),
    sourceFile: one(wave2HRecordAttachmentTable, {
      fields: [documentReadingTable.sourceFileId],
      references: [wave2HRecordAttachmentTable.id],
    }),
    creator: one(userTable, {
      fields: [documentReadingTable.createdBy],
      references: [userTable.id],
    }),
  }),
);

// ---- w9-b: end ----

// ---- w9-b2: start ----
import {
  drawingBalloonTable as w9B2DrawingBalloonTable,
  drawingTable as w9B2DrawingTable,
} from "./schema";

export const drawingTableRelations = relations(
  w9B2DrawingTable,
  ({ many }) => ({ balloons: many(w9B2DrawingBalloonTable) }),
);

export const drawingBalloonTableRelations = relations(
  w9B2DrawingBalloonTable,
  ({ one }) => ({
    drawing: one(w9B2DrawingTable, {
      fields: [w9B2DrawingBalloonTable.drawingId],
      references: [w9B2DrawingTable.id],
    }),
  }),
);

// ---- w9-b2: end ----

// ---- w9-c: start ----
// ---- w9-c: end ----

// ---- w9-d: start ----
// ---- w9-d: end ----

// ---- w9-e: start ----
// ---- w9-e: end ----

// ---- w9-g2: start ----
import { geometryModelTable } from "./schema";

export const geometryModelTableRelations = relations(
  geometryModelTable,
  ({ one }) => ({
    file: one(wave2HRecordAttachmentTable, {
      fields: [geometryModelTable.fileId],
      references: [wave2HRecordAttachmentTable.id],
    }),
    asset: one(assetTable, {
      fields: [geometryModelTable.assetId],
      references: [assetTable.id],
    }),
  }),
);
// ---- w9-g2: end ----

// ---- w9-g3: start ----
// ---- w9-g3: end ----

// ---- w9-h: start ----
// ---- w9-h: end ----
