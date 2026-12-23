// Stable audit action names. They are stored, filtered on and turned into
// sentences by the web app, so never rename one; add a new one instead.
export const AUDIT_ACTIONS = [
  "member.invited",
  "member.invitation_revoked",
  "member.invitation_accepted",
  "member.invitation_declined",
  "member.invitation_role_changed",
  "member.invitation_projects_changed",
  "member.provisioned",
  "member.removed",
  "member.left",
  "member.role_changed",
  "role.created",
  "role.updated",
  "role.deleted",
  "api_key.created",
  "api_key.revoked",
  "shared_device.enrolled",
  "shared_device.relinked",
  "shared_device.updated",
  "shared_device.revoked",
  "shared_device.settings_changed",
  "shared_device.unlocked",
  "shared_device.locked_out",
  "shared_device.operator_created",
  "shared_device.operator_updated",
  "shared_device.operator_pin_reset",
  "shared_device.operator_deactivated",
  "shared_device.operator_reactivated",
  "shared_device.operator_removed",
  "webhook.created",
  "webhook.updated",
  "webhook.deleted",
  "webhook.secret_rotated",
  "integration.connected",
  "integration.updated",
  "integration.disconnected",
  "workspace.created",
  "workspace.updated",
  "workspace.ownership_transferred",
  "workspace.deletion_scheduled",
  "workspace.deletion_cancelled",
  "workspace.public_pages_changed",
  "workspace.app_enabled",
  "workspace.app_disabled",
  "workspace.app_settings_changed",
  "workspace.sample_data_loaded",
  "workspace.sample_data_removed",
  "project.created",
  "project.trashed",
  "project.restored",
  "project.purged",
  "project.archived",
  "project.unarchived",
  "project.feature_toggled",
  "project.settings_changed",
  "project.held",
  "project.resumed",
  "public_board.published",
  "public_board.unpublished",
  "public_board.link_rotated",
  "public_board.settings_changed",
  "page.published",
  "page.unpublished",
  "whiteboard.created",
  "whiteboard.renamed",
  "whiteboard.icon_changed",
  "whiteboard.locked",
  "whiteboard.unlocked",
  "whiteboard.archived",
  "whiteboard.unarchived",
  "whiteboard.published",
  "whiteboard.unpublished",
  "whiteboard.trashed",
  "whiteboard.restored",
  "whiteboard.purged",
  "export.created",
  "export.downloaded",
  "import.run",
  "trash.purged",
  "trash.emptied",
  "ai.settings_updated",
  "ai.triage_labels_applied",
  "coding_agent.handoff_sent",
  "coding_agent.profile_created",
  "coding_agent.profile_updated",
  "coding_agent.profile_deleted",
  "a2a.task_received",
  "agent.created",
  "agent.updated",
  "agent.deleted",
  "agent.change_applied",
  "agent.change_approved",
  "agent.change_rejected",
  "agent.change_reverted",
  "agent.schedule_created",
  "agent.schedule_updated",
  "agent.schedule_deleted",
  "agent.schedule_disabled",
  "agent.intake_trigger_updated",
  "agent.intake_trigger_disabled",
  "ai.connector_created",
  "ai.connector_updated",
  "ai.connector_deleted",
  "automation.rule_created",
  "automation.rule_updated",
  "automation.rule_deleted",
  "automation.rule_ran",
  // A rule turned itself off after failing; an admin retried a run.
  "automation.rule_turned_off",
  "automation.run_retried",
  // Inspections and the Quality app (quality/subscribers.ts).
  "inspection.completed",
  "inspection.amended",
  "quality.issue_created",
  "quality.issue_deleted",
  "quality.issue_closed",
  "quality.issue_reopened",
  "quality.disposition_set",
  "quality.calibration_recorded",
  "quality.settings_changed",
  // Inspection plans and lots (inspection-lot/subscribers.ts).
  "quality.inspection_plan_changed",
  "quality.inspection_lot_decided",
  "quality.inspection_lot_reviewed",
  "quality.inspection_lot_cancelled",
  // Supplier corrective action requests (supplier-quality/subscribers.ts).
  "quality.scar_sent",
  "quality.scar_accepted",
  "quality.scar_rejected",
  "quality.scar_closed",
  "quality.scar_deleted",
  // Controlled documents, risks and FMEAs.
  "quality.document_revision_approved",
  "quality.document_retired",
  "quality.document_deleted",
  "quality.risk_deleted",
  "quality.fmea_deleted",
  "quality.drawing_deleted",
  // Platform frame: sites, units, numbering and app record lists.
  "site.created",
  "site.updated",
  "site.deleted",
  "unit.changed",
  "numbering.sequence_updated",
  "record.list_exported",
  // Costing: ids, enums and dates only; never amounts or rates.
  "costing.rate_created",
  "costing.rate_updated",
  "costing.rate_deleted",
  "costing.settings_changed",
  // Costing method, bill tolerances and budget control.
  "finance.settings_changed",
  "finance.tax_codes_changed",
  "costing.exported",
  "costing.expense_approved",
  "costing.expense_rejected",
  "costing.expense_voided",
  // Maintenance orders: ids, numbers, enums and changed field names only.
  "maintenance.order_created",
  "maintenance.order_updated",
  "maintenance.order_status_changed",
  "maintenance.order_deleted",
  // Machines that send signals: never a key, not even its first characters.
  "machine.source_created",
  "machine.source_updated",
  "machine.source_key_replaced",
  "machine.source_deleted",
  "machine.time_decided",
  // wave2-I: approval policies (who approves which records).
  "approval_policy.created",
  "approval_policy.updated",
  "approval_policy.deleted",
  // Someone approved their own record because nobody else may (four eyes with
  // two eyes): the record's type and id.
  "approval_policy.self_approved",
  "approval_policy.self_voided",
  // wave2-J: change requests (ids, numbers and stages; never the reason).
  "change_request.created",
  "change_request.stage_changed",
  "change_request.released",
  "change_request.deleted",
  // Purchase orders: ids, numbers and statuses, never prices or totals.
  "purchase_order.status_changed",
  "purchase_order.sent",
  "purchase_order.deleted",
  // Stock counts: ids, numbers and how many lines, never quantities.
  "inventory.count_posted",
  "inventory.count_cancelled",
  // Stock documents: ids, numbers and kinds, never quantities; and the
  // names of changed stock settings.
  "inventory.document_posted",
  "inventory.transfer_shipped",
  "inventory.document_voided",
  "inventory.document_corrected",
  "inventory.settings_changed",
  // Suppliers and purchasing settings: numbers, statuses and field names.
  "supplier.created",
  "supplier.status_changed",
  "supplier.approval_removed",
  "supplier.deleted",
  "supplier.imported",
  "purchasing.settings_changed",
  // Supplier portal accounts: ids and the supplier's number, never an
  // email, a password or a token; and the portal switch.
  "supplier_portal.invited",
  "supplier_portal.activated",
  "supplier_portal.disabled",
  "supplier_portal.enabled",
  "supplier_portal.signed_out",
  "supplier_portal.settings_changed",
  // Work instructions: ids, numbers and versions, never text or answers.
  "work_instruction.created",
  "work_instruction.published",
  "work_instruction.archived",
  "work_instruction.restored",
  "work_instruction.deleted",
  "work_instruction.run_overridden",
  "workspace.company_profile_changed",
  // Lots: ids, numbers and statuses; a recall with how many lots it holds.
  "lot.status_changed",
  "lot.recall_opened",
  "lot.recall_closed",
  "lot.settings_changed",
  // Work orders: numbers, statuses and projects; no quantities, no costs.
  "work_order.created",
  "work_order.status_changed",
  "work_order.deleted",
  "production.settings_changed",
  // Customers and price lists: numbers, names of lists and statuses, never a
  // price, an address or a note.
  "customer.created",
  "customer.status_changed",
  "customer.deleted",
  "customer.imported",
  "price_list.changed",
  // Sales settings, reasons and rules: what changed, not to what.
  "sales.settings_changed",
  // Quotes: ids, numbers and statuses, never an amount.
  "sales_quote.sent",
  "sales_quote.answered",
  // Sales orders: ids, numbers and statuses, never an amount.
  "sales_order.confirmed",
  "sales_order.status_changed",
  "sales_order.deleted",
  // Invoices: ids, numbers and statuses, never an amount.
  "sales_invoice.sent",
  "sales_invoice.paid",
  "sales_invoice.voided",
  // Customer units (another customer or status) and returns.
  "service_unit.changed",
  "service_return.status_changed",
  // Service jobs: numbers, statuses and the answer, never an amount.
  "service_job.created",
  "service_job.status_changed",
  "service_job.estimate_answered",
  "service_job.deleted",
  "service.settings_changed",
  // The customer's signature (who, by screen or link) and contracts: numbers
  // and which fields changed, never the rate.
  "service_job.signed",
  "service_contract.created",
  "service_contract.changed",
  // Hours: whose and which, never a note or a reason.
  "attendance.corrected",
  "attendance.exported",
  // A deleted account's timer, ended at start-up (time-entry/ownerless-timers).
  "time_entry.ended_without_owner",
  // A deleted account's timer, ended at start-up (time-entry/ownerless-timers).
  "time_entry.ended_without_owner",
  "time_week.submitted",
  "time_week.withdrawn",
  "time_week.approved",
  "time_week.returned",
  "time_week.reopened",
  "time_week.corrected",
  // People: whose, which days and which skill. Never why somebody is away, a
  // note, or the value of a personal field.
  "person.updated",
  "person.imported",
  "department.changed",
  "shift.changed",
  "people.settings_changed",
  "member_absence.created",
  "member_absence.updated",
  "member_absence.deleted",
  "skill.changed",
  "member_skill.granted",
  "member_skill.updated",
  "member_skill.removed",
  "skill_pass.granted",
  // Contractors (which fields and skills, never contact details).
  // Suggestions are not audited: an anonymous idea's author would show.
  "contractor.created",
  "contractor.updated",
  "contractor.deleted",
  "contractor.skill_changed",
  // Scheduling: which hours or settings, and who gave the floor its sequence.
  "schedule.settings_changed",
  "schedule.calendar_changed",
  "schedule.published",
  // Electronic signatures: the record, the kind and the meaning; never the
  // password. Printing: printers, label designs, PDF layouts and the
  // printer allow-list (names, never what was printed).
  "signature.signed",
  "signature.settings_changed",
  "printing.printer_created",
  "printing.printer_updated",
  "printing.printer_deleted",
  "printing.settings_changed",
  "printing.label_template_changed",
  "printing.pdf_template_changed",
  // The tool crib: tools added, changed (field names), status and deleted.
  "tool.created",
  "tool.updated",
  "tool.status_changed",
  "tool.deleted",
  "tool.life_reset",
  "tool.life_overridden",
  // Training: courses (title, status), assignments (to whom, due day) and
  // completions recorded or removed by hand. Never a score.
  "training_course.created",
  "training_course.status_changed",
  "training_course.deleted",
  "training.assigned",
  "training.unassigned",
  "training.completion_removed",
  // Groups (names and member ids) and extensions (name, placement and the
  // address's origin only; never the secret).
  "group.created",
  "group.renamed",
  "group.members_changed",
  "group.deleted",
  "extension.created",
  "extension.updated",
  "extension.secret_rotated",
  "extension.deleted",
  // Idle lock minutes, proven email domains (the domain only, never its
  // proof token) and OAuth apps (name, client id and redirect addresses;
  // never the secret).
  "workspace.idle_lock_changed",
  "workspace.domain_added",
  "workspace.domain_verified",
  "workspace.domain_settings_changed",
  "workspace.domain_removed",
  "member.domain_joined",
  "oauth_app.created",
  "oauth_app.updated",
  "oauth_app.enabled",
  "oauth_app.disabled",
  "oauth_app.secret_rotated",
  "oauth_app.deleted",
  "oauth_app.authorized",
  // Supplier bills: ids, numbers and statuses, never amounts. An approval
  // over a mismatch is its own action, so admins can find the overrides.
  "supplier_bill.approved",
  "supplier_bill.override_approved",
  "supplier_bill.paid",
  "supplier_bill.voided",
  // Pricing rules: the rule's id and name, never its price or percent.
  "pricing_rule.created",
  "pricing_rule.updated",
  "pricing_rule.deleted",
  // An operation sent to a supplier: who, the order and the pieces.
  "work_order.outside_ordered",
  // Goods sent back to a supplier: ids, number and status only.
  "supplier_return.shipped",
  "supplier_return.unshipped",
  "supplier_return.cancelled",
  "supplier_return.reopened",
  // Handling units: moves and the SSCC prefix setting.
  "handling_unit.moved",
  "handling_unit.settings_changed",
  // Engineering: the material number pattern, a bulk import (counts only)
  // and compliance declarations (subject and status).
  "engineering.settings_changed",
  "engineering.data_imported",
  "compliance.declaration_changed",
  // Planning: which settings changed, and suggestions applied or dismissed
  // (counts only). Runs themselves are on the Runs tab.
  "planning.settings_changed",
  "planning.actions_decided",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The part before the first dot: what the action-prefix filter groups by. */
export const AUDIT_CATEGORIES = [
  ...new Set(AUDIT_ACTIONS.map((action) => action.split(".")[0] as string)),
] as string[];

export type AuditActorType =
  | "user"
  | "api_key"
  | "agent"
  | "automation"
  | "system";

export type AuditTarget = {
  type: string;
  id?: string | null;
  label?: string | null;
};
