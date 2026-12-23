// Static i18n keys for every audit action and category. The API's action
// names are stable; an action this build does not know reads as its name.

export const AUDIT_ACTION_KEYS = {
  "member.invited": "settings:workspaceAuditLog.actions.memberInvited",
  "member.invitation_revoked":
    "settings:workspaceAuditLog.actions.memberInvitationRevoked",
  "member.invitation_accepted":
    "settings:workspaceAuditLog.actions.memberInvitationAccepted",
  "member.invitation_declined":
    "settings:workspaceAuditLog.actions.memberInvitationDeclined",
  "member.invitation_role_changed":
    "settings:workspaceAuditLog.actions.memberInvitationRoleChanged",
  "member.invitation_projects_changed":
    "settings:workspaceAuditLog.actions.memberInvitationProjectsChanged",
  "member.provisioned": "settings:workspaceAuditLog.actions.memberProvisioned",
  "member.removed": "settings:workspaceAuditLog.actions.memberRemoved",
  "member.left": "settings:workspaceAuditLog.actions.memberLeft",
  "member.role_changed": "settings:workspaceAuditLog.actions.memberRoleChanged",
  "role.created": "settings:workspaceAuditLog.actions.roleCreated",
  "role.updated": "settings:workspaceAuditLog.actions.roleUpdated",
  "role.deleted": "settings:workspaceAuditLog.actions.roleDeleted",
  "api_key.created": "settings:workspaceAuditLog.actions.apiKeyCreated",
  "api_key.revoked": "settings:workspaceAuditLog.actions.apiKeyRevoked",
  "shared_device.enrolled":
    "settings:workspaceAuditLog.actions.sharedDeviceEnrolled",
  "shared_device.relinked":
    "settings:workspaceAuditLog.actions.sharedDeviceRelinked",
  "shared_device.updated":
    "settings:workspaceAuditLog.actions.sharedDeviceUpdated",
  "shared_device.revoked":
    "settings:workspaceAuditLog.actions.sharedDeviceRevoked",
  "shared_device.settings_changed":
    "settings:workspaceAuditLog.actions.sharedDeviceSettingsChanged",
  "shared_device.unlocked":
    "settings:workspaceAuditLog.actions.sharedDeviceUnlocked",
  "shared_device.locked_out":
    "settings:workspaceAuditLog.actions.sharedDeviceLockedOut",
  "shared_device.operator_created":
    "settings:workspaceAuditLog.actions.sharedDeviceOperatorCreated",
  "shared_device.operator_updated":
    "settings:workspaceAuditLog.actions.sharedDeviceOperatorUpdated",
  "shared_device.operator_pin_reset":
    "settings:workspaceAuditLog.actions.sharedDeviceOperatorPinReset",
  "shared_device.operator_deactivated":
    "settings:workspaceAuditLog.actions.sharedDeviceOperatorDeactivated",
  "shared_device.operator_reactivated":
    "settings:workspaceAuditLog.actions.sharedDeviceOperatorReactivated",
  "shared_device.operator_removed":
    "settings:workspaceAuditLog.actions.sharedDeviceOperatorRemoved",
  "webhook.created": "settings:workspaceAuditLog.actions.webhookCreated",
  "webhook.updated": "settings:workspaceAuditLog.actions.webhookUpdated",
  "webhook.deleted": "settings:workspaceAuditLog.actions.webhookDeleted",
  "webhook.secret_rotated":
    "settings:workspaceAuditLog.actions.webhookSecretRotated",
  "integration.connected":
    "settings:workspaceAuditLog.actions.integrationConnected",
  "integration.updated":
    "settings:workspaceAuditLog.actions.integrationUpdated",
  "integration.disconnected":
    "settings:workspaceAuditLog.actions.integrationDisconnected",
  "workspace.created": "settings:workspaceAuditLog.actions.workspaceCreated",
  "workspace.updated": "settings:workspaceAuditLog.actions.workspaceUpdated",
  "workspace.ownership_transferred":
    "settings:workspaceAuditLog.actions.workspaceOwnershipTransferred",
  "workspace.deletion_scheduled":
    "settings:workspaceAuditLog.actions.workspaceDeletionScheduled",
  "workspace.deletion_cancelled":
    "settings:workspaceAuditLog.actions.workspaceDeletionCancelled",
  "workspace.public_pages_changed":
    "settings:workspaceAuditLog.actions.workspacePublicPagesChanged",
  // The workspace's optional apps.
  "workspace.app_enabled": "apps:auditLog.appEnabled",
  "workspace.app_disabled": "apps:auditLog.appDisabled",
  "workspace.app_settings_changed": "apps:auditLog.appSettingsChanged",
  "project.created": "settings:workspaceAuditLog.actions.projectCreated",
  "project.trashed": "settings:workspaceAuditLog.actions.projectTrashed",
  "project.restored": "settings:workspaceAuditLog.actions.projectRestored",
  "project.purged": "settings:workspaceAuditLog.actions.projectPurged",
  "project.archived": "settings:workspaceAuditLog.actions.projectArchived",
  "project.held": "settings:workspaceAuditLog.actions.projectHeld",
  "project.resumed": "settings:workspaceAuditLog.actions.projectResumed",
  "project.unarchived": "settings:workspaceAuditLog.actions.projectUnarchived",
  "project.feature_toggled":
    "settings:workspaceAuditLog.actions.projectFeatureToggled",
  "project.settings_changed":
    "settings:workspaceAuditLog.actions.projectSettingsChanged",
  "public_board.published":
    "settings:workspaceAuditLog.actions.publicBoardPublished",
  "public_board.unpublished":
    "settings:workspaceAuditLog.actions.publicBoardUnpublished",
  "public_board.link_rotated":
    "settings:workspaceAuditLog.actions.publicBoardLinkRotated",
  "public_board.settings_changed":
    "settings:workspaceAuditLog.actions.publicBoardSettingsChanged",
  "page.published": "settings:workspaceAuditLog.actions.pagePublished",
  "page.unpublished": "settings:workspaceAuditLog.actions.pageUnpublished",
  "whiteboard.created": "settings:workspaceAuditLog.actions.whiteboardCreated",
  "whiteboard.renamed": "settings:workspaceAuditLog.actions.whiteboardRenamed",
  "whiteboard.icon_changed":
    "settings:workspaceAuditLog.actions.whiteboardIconChanged",
  "whiteboard.locked": "settings:workspaceAuditLog.actions.whiteboardLocked",
  "whiteboard.unlocked":
    "settings:workspaceAuditLog.actions.whiteboardUnlocked",
  "whiteboard.archived":
    "settings:workspaceAuditLog.actions.whiteboardArchived",
  "whiteboard.unarchived":
    "settings:workspaceAuditLog.actions.whiteboardUnarchived",
  "whiteboard.published":
    "settings:workspaceAuditLog.actions.whiteboardPublished",
  "whiteboard.unpublished":
    "settings:workspaceAuditLog.actions.whiteboardUnpublished",
  "whiteboard.trashed": "settings:workspaceAuditLog.actions.whiteboardTrashed",
  "whiteboard.restored":
    "settings:workspaceAuditLog.actions.whiteboardRestored",
  "whiteboard.purged": "settings:workspaceAuditLog.actions.whiteboardPurged",
  "export.created": "settings:workspaceAuditLog.actions.exportCreated",
  "export.downloaded": "settings:workspaceAuditLog.actions.exportDownloaded",
  "import.run": "settings:workspaceAuditLog.actions.importRun",
  "trash.purged": "settings:workspaceAuditLog.actions.trashPurged",
  "trash.emptied": "settings:workspaceAuditLog.actions.trashEmptied",
  "ai.settings_updated": "settings:workspaceAuditLog.actions.aiSettingsUpdated",
  "ai.triage_labels_applied":
    "settings:workspaceAuditLog.actions.aiTriageLabelsApplied",
  "agent.created": "settings:workspaceAuditLog.actions.agentCreated",
  "agent.updated": "settings:workspaceAuditLog.actions.agentUpdated",
  "agent.deleted": "settings:workspaceAuditLog.actions.agentDeleted",
  "agent.change_applied":
    "settings:workspaceAuditLog.actions.agentChangeApplied",
  "agent.change_approved":
    "settings:workspaceAuditLog.actions.agentChangeApproved",
  "agent.change_rejected":
    "settings:workspaceAuditLog.actions.agentChangeRejected",
  "agent.change_reverted":
    "settings:workspaceAuditLog.actions.agentChangeReverted",
  "agent.schedule_created":
    "settings:workspaceAuditLog.actions.agentScheduleCreated",
  "agent.schedule_updated":
    "settings:workspaceAuditLog.actions.agentScheduleUpdated",
  "agent.schedule_deleted":
    "settings:workspaceAuditLog.actions.agentScheduleDeleted",
  "agent.schedule_disabled":
    "settings:workspaceAuditLog.actions.agentScheduleDisabled",
  "agent.intake_trigger_updated":
    "settings:workspaceAuditLog.actions.agentIntakeTriggerUpdated",
  "agent.intake_trigger_disabled":
    "settings:workspaceAuditLog.actions.agentIntakeTriggerDisabled",
  "ai.connector_created":
    "settings:workspaceAuditLog.actions.aiConnectorCreated",
  "ai.connector_updated":
    "settings:workspaceAuditLog.actions.aiConnectorUpdated",
  "ai.connector_deleted":
    "settings:workspaceAuditLog.actions.aiConnectorDeleted",
  "coding_agent.handoff_sent":
    "settings:workspaceAuditLog.actions.codingAgentHandoffSent",
  "coding_agent.profile_created":
    "settings:workspaceAuditLog.actions.codingAgentProfileCreated",
  "coding_agent.profile_updated":
    "settings:workspaceAuditLog.actions.codingAgentProfileUpdated",
  "coding_agent.profile_deleted":
    "settings:workspaceAuditLog.actions.codingAgentProfileDeleted",
  "a2a.task_received": "settings:workspaceAuditLog.actions.a2aTaskReceived",
  "automation.rule_created":
    "settings:workspaceAuditLog.actions.automationRuleCreated",
  "automation.rule_updated":
    "settings:workspaceAuditLog.actions.automationRuleUpdated",
  "automation.rule_deleted":
    "settings:workspaceAuditLog.actions.automationRuleDeleted",
  "automation.rule_ran": "settings:workspaceAuditLog.actions.automationRuleRan",
  "automation.rule_turned_off":
    "settings:workspaceAuditLog.actions.automationRuleTurnedOff",
  "automation.run_retried":
    "settings:workspaceAuditLog.actions.automationRunRetried",
  // Inspections and the Quality app.
  "inspection.completed": "quality:audit.actions.inspectionCompleted",
  "inspection.amended": "quality:audit.actions.inspectionAmended",
  "quality.issue_created": "quality:audit.actions.issueCreated",
  "quality.issue_deleted": "quality:audit.actions.issueDeleted",
  "quality.issue_closed": "quality:audit.actions.issueClosed",
  "quality.issue_reopened": "quality:audit.actions.issueReopened",
  "quality.disposition_set": "quality:audit.actions.dispositionSet",
  "quality.calibration_recorded": "quality:audit.actions.calibrationRecorded",
  "quality.settings_changed": "quality:audit.actions.settingsChanged",
  "quality.inspection_plan_changed":
    "quality:audit.actions.inspectionPlanChanged",
  "quality.inspection_lot_decided":
    "quality:audit.actions.inspectionLotDecided",
  "quality.inspection_lot_reviewed":
    "quality:audit.actions.inspectionLotReviewed",
  "quality.inspection_lot_cancelled":
    "quality:audit.actions.inspectionLotCancelled",
  // Supplier corrective action requests.
  "quality.scar_sent": "quality:audit.actions.scarSent",
  "quality.scar_accepted": "quality:audit.actions.scarAccepted",
  "quality.scar_rejected": "quality:audit.actions.scarRejected",
  "quality.scar_closed": "quality:audit.actions.scarClosed",
  "quality.scar_deleted": "quality:audit.actions.scarDeleted",
  // Controlled documents, risks and FMEAs.
  "quality.document_revision_approved":
    "quality:audit.actions.documentRevisionApproved",
  "quality.document_retired": "quality:audit.actions.documentRetired",
  "quality.document_deleted": "quality:audit.actions.documentDeleted",
  "quality.risk_deleted": "quality:audit.actions.riskDeleted",
  "quality.fmea_deleted": "quality:audit.actions.fmeaDeleted",
  "quality.drawing_deleted": "quality:audit.actions.drawingDeleted",
  // Platform frame: sites, units, numbering and app record lists.
  "site.created": "settings:workspaceAuditLog.actions.siteCreated",
  "site.updated": "settings:workspaceAuditLog.actions.siteUpdated",
  "site.deleted": "settings:workspaceAuditLog.actions.siteDeleted",
  "unit.changed": "settings:workspaceAuditLog.actions.unitChanged",
  "numbering.sequence_updated":
    "settings:workspaceAuditLog.actions.numberingSequenceUpdated",
  "record.list_exported":
    "settings:workspaceAuditLog.actions.recordListExported",
  // Costing.
  "costing.rate_created":
    "settings:workspaceAuditLog.actions.costingRateCreated",
  "costing.rate_updated":
    "settings:workspaceAuditLog.actions.costingRateUpdated",
  "costing.rate_deleted":
    "settings:workspaceAuditLog.actions.costingRateDeleted",
  "costing.settings_changed":
    "settings:workspaceAuditLog.actions.costingSettingsChanged",
  "costing.exported": "settings:workspaceAuditLog.actions.costingExported",
  "costing.expense_approved":
    "settings:workspaceAuditLog.actions.costingExpenseApproved",
  "costing.expense_rejected":
    "settings:workspaceAuditLog.actions.costingExpenseRejected",
  "costing.expense_voided":
    "settings:workspaceAuditLog.actions.costingExpenseVoided",
  // A module's sample data (its intro card).
  "workspace.sample_data_loaded": "setupChecklist:audit.sampleLoaded",
  "workspace.sample_data_removed": "setupChecklist:audit.sampleRemoved",
  // Maintenance orders.
  "maintenance.order_created": "maintenance:audit.actions.orderCreated",
  "maintenance.order_updated": "maintenance:audit.actions.orderUpdated",
  "maintenance.order_status_changed":
    "maintenance:audit.actions.orderStatusChanged",
  "maintenance.order_deleted": "maintenance:audit.actions.orderDeleted",
  "machine.source_created": "maintenance:machines.audit.sourceCreated",
  "machine.source_updated": "maintenance:machines.audit.sourceUpdated",
  "machine.source_key_replaced": "maintenance:machines.audit.keyReplaced",
  "machine.source_deleted": "maintenance:machines.audit.sourceDeleted",
  "machine.time_decided": "maintenance:machines.audit.timeDecided",
  // wave2-I: approval policies.
  "approval_policy.created": "approvalPolicies:audit.created",
  "approval_policy.updated": "approvalPolicies:audit.updated",
  "approval_policy.deleted": "approvalPolicies:audit.deleted",
  "approval_policy.self_approved": "approvalPolicies:audit.selfApproved",
  "approval_policy.self_voided": "approvalPolicies:audit.selfVoided",
  // wave2-J: engineering change requests.
  "change_request.created": "changeRequests:audit.created",
  "change_request.stage_changed": "changeRequests:audit.stageChanged",
  "change_request.released": "changeRequests:audit.released",
  "change_request.deleted": "changeRequests:audit.deleted",
  "purchase_order.status_changed": "purchasing:orders.audit.statusChanged",
  "purchase_order.sent": "purchasing:orders.audit.sent",
  "purchase_order.deleted": "purchasing:orders.audit.deleted",
  // Suppliers, the Purchasing settings and the company details.
  "supplier.created": "purchasing:suppliers.audit.created",
  "supplier.status_changed": "purchasing:suppliers.audit.statusChanged",
  "supplier.approval_removed": "purchasing:suppliers.audit.approvalRemoved",
  "supplier.deleted": "purchasing:suppliers.audit.deleted",
  "supplier.imported": "purchasing:suppliers.audit.imported",
  "purchasing.settings_changed": "purchasing:settings.auditAction",
  // Supplier portal accounts and the portal switch.
  "supplier_portal.invited": "purchasing:portal.audit.invited",
  "supplier_portal.activated": "purchasing:portal.audit.activated",
  "supplier_portal.disabled": "purchasing:portal.audit.disabled",
  "supplier_portal.enabled": "purchasing:portal.audit.enabled",
  "supplier_portal.signed_out": "purchasing:portal.audit.signedOut",
  "supplier_portal.settings_changed": "purchasing:portal.audit.settingsChanged",
  // Goods sent back to a supplier, and packed boxes and pallets.
  "supplier_return.shipped": "purchasing:returns.audit.shipped",
  "supplier_return.unshipped": "purchasing:returns.audit.unshipped",
  "supplier_return.cancelled": "purchasing:returns.audit.cancelled",
  "supplier_return.reopened": "purchasing:returns.audit.reopened",
  "handling_unit.moved": "inventory:units.audit.moved",
  "handling_unit.settings_changed": "inventory:units.audit.settingsChanged",
  "workspace.company_profile_changed": "companyProfile:auditAction",
  "inventory.count_posted": "inventory:counts.audit.posted",
  "inventory.count_cancelled": "inventory:counts.audit.cancelled",
  // Stock documents and the Inventory settings.
  "inventory.document_posted": "inventory:documents.audit.posted",
  "inventory.transfer_shipped": "inventory:documents.audit.shipped",
  "inventory.document_voided": "inventory:documents.audit.voided",
  "inventory.document_corrected": "inventory:documents.audit.corrected",
  "inventory.settings_changed": "inventory:documents.audit.settingsChanged",
  "lot.status_changed": "lots:list.audit.statusChanged",
  "lot.recall_opened": "lots:recalls.audit.opened",
  "lot.recall_closed": "lots:recalls.audit.closed",
  "lot.settings_changed": "lots:settings.auditAction",
  "work_order.created": "production:orders.audit.created",
  "work_order.status_changed": "production:orders.audit.statusChanged",
  "work_order.deleted": "production:orders.audit.deleted",
  "work_instruction.created": "production:instructions.audit.created",
  "work_instruction.published": "production:instructions.audit.published",
  "work_instruction.archived": "production:instructions.audit.archived",
  "work_instruction.restored": "production:instructions.audit.restored",
  "work_instruction.deleted": "production:instructions.audit.deleted",
  "work_instruction.run_overridden":
    "production:instructions.audit.runOverridden",
  "production.settings_changed": "production:settings.audit.changed",
  "customer.created": "customers:audit.created",
  "customer.status_changed": "customers:audit.statusChanged",
  "customer.deleted": "customers:audit.deleted",
  "customer.imported": "customers:audit.imported",
  "price_list.changed": "sales:prices.audit.changed",
  "sales.settings_changed": "sales:settings.audit.changed",
  "sales_quote.sent": "sales:quotes.audit.sent",
  "sales_quote.answered": "sales:quotes.audit.answered",
  "sales_order.confirmed": "sales:orders.audit.confirmed",
  "sales_order.status_changed": "sales:orders.audit.statusChanged",
  "sales_order.deleted": "sales:orders.audit.deleted",
  "sales_invoice.sent": "sales:invoices.audit.sent",
  "sales_invoice.paid": "sales:invoices.audit.paid",
  "sales_invoice.voided": "sales:invoices.audit.voided",
  "service_unit.changed": "service:units.audit.changed",
  "service_return.status_changed": "service:returns.audit.statusChanged",
  "service_job.created": "service:jobs.audit.created",
  "service_job.status_changed": "service:jobs.audit.statusChanged",
  "service_job.estimate_answered": "service:jobs.audit.estimateAnswered",
  "service_job.deleted": "service:jobs.audit.deleted",
  "service_job.signed": "service:jobs.audit.signed",
  "service_contract.created": "service:contracts.audit.created",
  "service_contract.changed": "service:contracts.audit.changed",
  "service.settings_changed": "service:settings.auditAction",
  "schedule.settings_changed": "scheduling:settings.audit.settingsChanged",
  "schedule.calendar_changed": "scheduling:settings.audit.calendarChanged",
  "schedule.published": "scheduling:settings.audit.published",
  "planning.settings_changed": "planning:audit.settingsChanged",
  "planning.actions_decided": "planning:audit.actionsDecided",
  "attendance.corrected": "people:attendance.audit.corrected",
  "attendance.exported": "people:attendance.audit.exported",
  "time_entry.ended_without_owner":
    "settings:workspaceAuditLog.actions.timeEntryEndedWithoutOwner",
  "time_entry.ended_without_owner":
    "settings:workspaceAuditLog.actions.timeEntryEndedWithoutOwner",
  "time_week.submitted": "people:weeks.audit.submitted",
  "time_week.withdrawn": "people:weeks.audit.withdrawn",
  "time_week.approved": "people:weeks.audit.approved",
  "time_week.returned": "people:weeks.audit.returned",
  "time_week.reopened": "people:weeks.audit.reopened",
  "time_week.corrected": "people:weeks.audit.corrected",
  "person.updated": "people:people.audit.personUpdated",
  "person.imported": "people:people.audit.personImported",
  "department.changed": "people:people.audit.departmentChanged",
  "shift.changed": "people:people.audit.shiftChanged",
  "people.settings_changed": "people:people.audit.settingsChanged",
  "member_absence.created": "people:people.audit.absenceCreated",
  "member_absence.updated": "people:people.audit.absenceUpdated",
  "member_absence.deleted": "people:people.audit.absenceDeleted",
  "skill.changed": "people:people.audit.skillChanged",
  "member_skill.granted": "people:people.audit.skillGranted",
  "member_skill.updated": "people:people.audit.skillUpdated",
  "member_skill.removed": "people:people.audit.skillRemoved",
  "skill_pass.granted": "people:people.audit.passGranted",
  "contractor.created": "people:contractors.audit.created",
  "contractor.updated": "people:contractors.audit.updated",
  "contractor.deleted": "people:contractors.audit.deleted",
  "contractor.skill_changed": "people:contractors.audit.skillChanged",
  "tool.created": "maintenance:tools.audit.created",
  "tool.updated": "maintenance:tools.audit.updated",
  "tool.status_changed": "maintenance:tools.audit.statusChanged",
  "tool.deleted": "maintenance:tools.audit.deleted",
  "tool.life_reset": "maintenance:tools.audit.lifeReset",
  "tool.life_overridden": "maintenance:tools.audit.lifeOverridden",
  "training_course.created": "training:audit.courseCreated",
  "training_course.status_changed": "training:audit.courseStatusChanged",
  "training_course.deleted": "training:audit.courseDeleted",
  "training.assigned": "training:audit.assigned",
  "training.unassigned": "training:audit.unassigned",
  "training.completion_removed": "training:audit.completionRemoved",
  "signature.signed": "signatures:audit.signed",
  "signature.settings_changed": "signatures:audit.settingsChanged",
  "printing.printer_created": "printing:audit.printerCreated",
  "printing.printer_updated": "printing:audit.printerUpdated",
  "printing.printer_deleted": "printing:audit.printerDeleted",
  "printing.settings_changed": "printing:audit.settingsChanged",
  "printing.label_template_changed": "printing:audit.labelTemplateChanged",
  "printing.pdf_template_changed": "printing:audit.pdfTemplateChanged",
  "finance.settings_changed": "costing:audit.settingsChanged",
  "finance.tax_codes_changed": "costing:audit.taxCodesChanged",
  "supplier_bill.approved": "purchasing:bills.audit.approved",
  "supplier_bill.override_approved": "purchasing:bills.audit.overrideApproved",
  "supplier_bill.paid": "purchasing:bills.audit.paid",
  "supplier_bill.voided": "purchasing:bills.audit.voided",
  "pricing_rule.created": "sales:pricingRules.audit.created",
  "pricing_rule.updated": "sales:pricingRules.audit.updated",
  "pricing_rule.deleted": "sales:pricingRules.audit.deleted",
  "engineering.settings_changed": "configurator:audit.settingsChanged",
  "engineering.data_imported": "configurator:audit.dataImported",
  "compliance.declaration_changed": "configurator:audit.declarationChanged",
  "work_order.outside_ordered": "production:orders.audit.outsideOrdered",
  "group.created": "settings:groups.audit.created",
  "group.renamed": "settings:groups.audit.renamed",
  "group.members_changed": "settings:groups.audit.membersChanged",
  "group.deleted": "settings:groups.audit.deleted",
  "extension.created": "settings:extensions.audit.created",
  "extension.updated": "settings:extensions.audit.updated",
  "extension.secret_rotated": "settings:extensions.audit.secretRotated",
  "extension.deleted": "settings:extensions.audit.deleted",
  "workspace.idle_lock_changed":
    "settings:signInSecurity.audit.idleLockChanged",
  "workspace.domain_added": "settings:signInSecurity.audit.domainAdded",
  "workspace.domain_verified": "settings:signInSecurity.audit.domainVerified",
  "workspace.domain_settings_changed":
    "settings:signInSecurity.audit.domainSettingsChanged",
  "workspace.domain_removed": "settings:signInSecurity.audit.domainRemoved",
  "member.domain_joined": "settings:signInSecurity.audit.memberDomainJoined",
  "oauth_app.created": "settings:oauthApps.audit.created",
  "oauth_app.updated": "settings:oauthApps.audit.updated",
  "oauth_app.enabled": "settings:oauthApps.audit.enabled",
  "oauth_app.disabled": "settings:oauthApps.audit.disabled",
  "oauth_app.secret_rotated": "settings:oauthApps.audit.secretRotated",
  "oauth_app.deleted": "settings:oauthApps.audit.deleted",
  "oauth_app.authorized": "settings:oauthApps.audit.authorized",
} as const;

export type KnownAuditAction = keyof typeof AUDIT_ACTION_KEYS;

export const UNKNOWN_ACTION_KEY = "settings:workspaceAuditLog.actions.unknown";

export const AUDIT_CATEGORY_KEYS = {
  member: "settings:workspaceAuditLog.categories.member",
  role: "settings:workspaceAuditLog.categories.role",
  api_key: "settings:workspaceAuditLog.categories.apiKey",
  shared_device: "settings:workspaceAuditLog.categories.sharedDevice",
  webhook: "settings:workspaceAuditLog.categories.webhook",
  integration: "settings:workspaceAuditLog.categories.integration",
  workspace: "settings:workspaceAuditLog.categories.workspace",
  project: "settings:workspaceAuditLog.categories.project",
  public_board: "settings:workspaceAuditLog.categories.publicBoard",
  // Reuses the roles screen's "Pages" label.
  page: "settings:workspaceRoles.resources.page",
  // Reuses the roles screen's "Whiteboards" label.
  whiteboard: "settings:workspaceRoles.resources.whiteboard",
  export: "settings:workspaceAuditLog.categories.export",
  import: "settings:workspaceAuditLog.categories.import",
  trash: "settings:workspaceAuditLog.categories.trash",
  // Reuses the roles screen's "AI" label.
  ai: "settings:workspaceRoles.resources.ai",
  agent: "settings:workspaceAuditLog.categories.agent",
  coding_agent: "settings:workspaceAuditLog.categories.codingAgent",
  a2a: "settings:workspaceAuditLog.categories.a2a",
  automation: "settings:workspaceAuditLog.categories.automation",
  inspection: "quality:audit.categories.inspection",
  quality: "quality:audit.categories.quality",
  site: "settings:workspaceAuditLog.categories.site",
  unit: "settings:workspaceAuditLog.categories.unit",
  numbering: "settings:workspaceAuditLog.categories.numbering",
  record: "settings:workspaceAuditLog.categories.record",
  costing: "settings:workspaceAuditLog.categories.costing",
  maintenance: "maintenance:audit.categories.maintenance",
  machine: "maintenance:machines.audit.category",
  approval_policy: "approvalPolicies:audit.category",
  change_request: "changeRequests:audit.category",
  purchase_order: "purchasing:orders.audit.category",
  supplier: "purchasing:suppliers.audit.category",
  finance: "costing:audit.category",
  supplier_bill: "purchasing:bills.audit.category",
  pricing_rule: "sales:pricingRules.audit.category",
  purchasing: "purchasing:settings.auditCategory",
  supplier_portal: "purchasing:portal.audit.category",
  supplier_return: "purchasing:returns.audit.category",
  handling_unit: "inventory:units.audit.category",
  inventory: "inventory:documents.audit.category",
  lot: "lots:list.audit.category",
  work_order: "production:orders.audit.category",
  work_instruction: "production:instructions.audit.category",
  production: "production:settings.audit.category",
  customer: "customers:audit.category",
  price_list: "sales:prices.audit.category",
  sales: "sales:settings.audit.category",
  sales_quote: "sales:quotes.audit.category",
  sales_order: "sales:orders.audit.category",
  sales_invoice: "sales:invoices.audit.category",
  service_unit: "service:units.audit.category",
  service_return: "service:returns.audit.category",
  service_job: "service:jobs.audit.category",
  service_contract: "service:contracts.audit.category",
  service: "service:title",
  schedule: "scheduling:title",
  planning: "planning:title",
  attendance: "people:tabs.attendance",
  time_entry: "settings:workspaceAuditLog.categories.timeEntry",
  time_entry: "settings:workspaceAuditLog.categories.timeEntry",
  time_week: "people:tabs.weeks",
  person: "people:people.audit.categories.person",
  department: "people:settings.departments.title",
  shift: "people:settings.shifts.title",
  people: "people:title",
  member_absence: "people:tabs.absences",
  skill: "people:tabs.skills",
  member_skill: "people:people.audit.categories.heldSkill",
  skill_pass: "people:people.audit.categories.pass",
  contractor: "people:tabs.contractors",
  tool: "maintenance:tabs.tools",
  training: "training:title",
  training_course: "training:tabs.courses",
  signature: "signatures:title",
  printing: "printing:title",
  engineering: "configurator:tabs.engineering",
  compliance: "configurator:compliance.title",
  group: "settings:groups.title",
  extension: "settings:extensions.title",
  oauth_app: "settings:oauthApps.title",
} as const;

export type AuditCategory = keyof typeof AUDIT_CATEGORY_KEYS;

export const AUDIT_CATEGORIES = Object.keys(
  AUDIT_CATEGORY_KEYS,
) as AuditCategory[];

/** The i18n key of an action's sentence, and the values it interpolates. */
export function auditActionSentence(action: string): {
  key: string;
  values: Record<string, string>;
} {
  if (Object.hasOwn(AUDIT_ACTION_KEYS, action)) {
    return { key: AUDIT_ACTION_KEYS[action as KnownAuditAction], values: {} };
  }
  return { key: UNKNOWN_ACTION_KEY, values: { action } };
}
