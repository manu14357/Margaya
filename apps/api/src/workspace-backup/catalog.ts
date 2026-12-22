import { and, eq, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import { type AnyPgColumn, getTableConfig, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../database/schema";

// What a workspace backup holds, table by table, and how each table's rows
// are found, cleaned and written back. A backup is an allow-list: a table
// that is not named here is never read, so a new table (and any secret it
// may hold) stays out until someone adds it on purpose. Tests check that no
// listed table exports a column that looks like a secret, that every
// reference is either remapped or cleared, and that every stored-file table
// declares its file columns.
//
// Rows are stored by SQL column name, the stable contract of the archive.
// Foreign keys are read from the Drizzle schema: a reference to another
// listed table is remapped to the new row's id, a reference to the
// workspace becomes the new workspace, and a reference to a person goes
// through the people mapping (restore.ts). Anything else is cleared, or the
// row is left out when the column can't be empty.

export type BackupTableEntry = {
  /** The SQL table name. */
  name: string;
  /**
   * A table another lane may not have created yet: skipped while missing
   * from the schema, backed up as soon as it exists.
   */
  optional?: boolean;
  /**
   * How rows of this workspace are found, when the table's own workspace_id
   * column isn't enough. Absent: workspace_id, else the first reference to
   * a table listed before this one.
   */
  scope?: (table: PgTable, ctx: ScopeContext) => SQL;
  /** Rows left out on purpose, besides the trash (deleted_at). */
  where?: (table: PgTable, ctx: ScopeContext) => SQL | undefined;
  /** Columns never written to the archive: secrets, links, run state. */
  drop?: readonly string[];
  /** Columns written empty on rows where the named yes/no column is true. */
  emptyWhen?: Readonly<Record<string, string>>;
  /** Values every restored row gets, whatever the archive says. */
  reset?: Readonly<Record<string, unknown>>;
  /**
   * Person columns that can't be empty and must not be handed to someone
   * else: the row is left out when the person isn't in the new workspace.
   * Other non-empty person columns go to the person restoring.
   */
  needsPerson?: readonly string[];
  /**
   * Plain text columns that hold an id of a row in this backup (not a
   * foreign key): the row is left out when the id isn't in the backup.
   */
  strictIds?: readonly string[];
  /**
   * Columns that repeat a reference as text, "" for none: they follow the
   * restored reference, so a cleared one doesn't cost the row.
   */
  repeats?: Readonly<Record<string, string>>;
  /** JSON or array columns holding user ids: unknown people are removed. */
  personLists?: readonly string[];
  /** A stored file per row: its bytes travel under files/<table>/<id>. */
  file?: {
    key: string;
    name?: string;
    type?: string;
    size?: string;
  };
  /**
   * Who wrote a row, by name, when the person isn't in the new workspace:
   * `name` receives their name from the archive's people list.
   */
  authorName?: { person: string; name: string };
};

export type ScopeContext = {
  workspaceId: string;
  /** Who asked for the backup: their own private pages are included. */
  requestedBy: string;
};

function col(table: PgTable, name: string): AnyPgColumn {
  const column = getTableConfig(table).columns.find(
    (entry) => entry.name === name,
  );
  if (!column) throw new Error(`No column ${name} in the backup catalog`);
  return column as AnyPgColumn;
}

/** Live rows only: never what is in the trash. */
const notTrashed = (table: PgTable) => isNull(col(table, "deleted_at"));

const { pageTable: page, taskTable: task, whiteboardTable: board } = schema;

/**
 * A page the backup holds: live, in this workspace, and not someone else's
 * private page (the same rule as the page entry below).
 */
function pageInBackup(pageId: AnyPgColumn, ctx: ScopeContext): SQL {
  return sql`exists (select 1 from ${page} where ${page.id} = ${pageId} and ${page.workspaceId} = ${ctx.workspaceId} and ${page.deletedAt} is null and (${page.access} <> 'private' or ${page.ownerId} is null or ${page.ownerId} = ${ctx.requestedBy}))`;
}

/**
 * A whiteboard the backup may hold as far as its page goes: not the canvas
 * of a page in the trash or of someone else's private page.
 */
function canvasInBackup(boardId: AnyPgColumn, ctx: ScopeContext): SQL {
  return sql`not exists (select 1 from ${page} where ${page.canvasWhiteboardId} = ${boardId} and (${page.deletedAt} is not null or (${page.access} = 'private' and ${page.ownerId} is not null and ${page.ownerId} <> ${ctx.requestedBy})))`;
}

/** A live whiteboard of this workspace that the backup holds. */
function boardInBackup(boardId: AnyPgColumn, ctx: ScopeContext): SQL {
  return sql`exists (select 1 from ${board} where ${board.id} = ${boardId} and ${board.workspaceId} = ${ctx.workspaceId} and ${board.deletedAt} is null and ${canvasInBackup(board.id, ctx)})`;
}

/** A live task of this workspace. */
function taskInBackup(taskId: AnyPgColumn): SQL {
  return sql`exists (select 1 from ${task} where ${task.id} = ${taskId} and ${task.deletedAt} is null)`;
}

/** An operation of a work order whose task is live. */
function operationInBackup(operationId: AnyPgColumn): SQL {
  const { workOrderOperationTable: operation, workOrderTable: order } = schema;
  return sql`exists (select 1 from ${operation} inner join ${order} on ${order.id} = ${operation.workOrderId} where ${operation.id} = ${operationId} and ${taskInBackup(order.taskId)})`;
}

// Run state, counters and schedules of rules: a restored rule starts off
// and fresh, so the owner looks at it before it acts again.
/** A check in the database keeps these equal to their reference. */
const PLACE_KEYS = { bin_key: "bin_id", lot_key: "lot_id" };

const RULE_RESET = {
  enabled: false,
  run_count: 0,
  failure_count: 0,
  last_run_at: null,
  last_outcome: null,
} as const;

/**
 * In dependency order. Order matters only for readability: restore sorts by
 * references itself and fills references to later tables afterwards.
 */
export const BACKUP_CATALOG: readonly BackupTableEntry[] = [
  // Workspace settings.
  { name: "workspace_role" },
  { name: "team" },
  { name: "team_member", needsPerson: ["user_id"] },
  {
    name: "label",
    // Task labels are copies of workspace labels and may carry no
    // workspace id of their own.
    scope: (table, ctx) =>
      or(
        eq(col(table, "workspace_id"), ctx.workspaceId),
        sql`${col(table, "task_id")} in (select t.id from task t join project p on p.id = t.project_id where p.workspace_id = ${ctx.workspaceId})`,
      ) as SQL,
    where: (table) => isNull(col(table, "deletion_started_at")),
  },
  { name: "page_tag" },
  { name: "workspace_app" },
  { name: "number_sequence" },
  { name: "unit" },
  { name: "unit_conversion" },
  { name: "register_item" },
  { name: "site" },

  // Projects and their settings.
  {
    name: "project",
    // A public board needs its owner to publish it again.
    reset: { is_public: false },
  },
  { name: "project_member", needsPerson: ["user_id"] },
  { name: "column" },
  { name: "custom_field_definition" },
  { name: "estimate" },
  { name: "estimate_point" },
  { name: "cycle" },
  { name: "module" },
  { name: "module_member", needsPerson: ["user_id"] },
  { name: "module_link" },
  { name: "automation_rule", reset: { ...RULE_RESET, next_run_at: null } },
  { name: "project_budget" },

  // Tasks and what hangs off them.
  {
    name: "task",
    drop: ["trash_batch_id"],
  },
  { name: "task_assignee", needsPerson: ["user_id"] },
  { name: "task_relation" },
  { name: "task_link" },
  { name: "custom_field_value" },
  { name: "cycle_task" },
  { name: "module_task" },
  {
    name: "activity",
    authorName: { person: "user_id", name: "external_user_name" },
  },
  { name: "comment" },
  { name: "reaction", needsPerson: ["user_id"] },
  { name: "time_entry" },
  { name: "task_description_version" },
  {
    name: "task_approval_request",
    // History only: a request still waiting names approvers who may not
    // come along, and would hold the task forever.
    where: (table) => ne(col(table, "status"), "pending"),
  },
  { name: "task_approval_approver" },
  { name: "task_register_item" },

  // Pages and whiteboards.
  {
    name: "whiteboard",
    // The canvas of a private page stays with that page's owner.
    where: (table, ctx) => canvasInBackup(col(table, "id"), ctx),
    drop: ["public_token", "published_at", "published_by_id"],
  },
  {
    name: "page",
    // Someone's private page stays theirs: only ownerless ones and the
    // requester's own are backed up, like the workspace export.
    where: (table, ctx) =>
      or(
        ne(col(table, "access"), "private"),
        isNull(col(table, "owner_id")),
        eq(col(table, "owner_id"), ctx.requestedBy),
      ),
    drop: ["public_token", "published_at", "published_by_id"],
  },
  { name: "page_comment" },
  {
    name: "comment_thread",
    // A thread sits on a page or on a whiteboard: scoped by either, and
    // only when that page or whiteboard is in the backup.
    scope: (table, ctx) =>
      or(
        pageInBackup(col(table, "page_id"), ctx),
        boardInBackup(col(table, "whiteboard_id"), ctx),
      ) as SQL,
  },
  { name: "thread_comment" },
  {
    name: "whiteboard_task_link",
    where: (table, ctx) => boardInBackup(col(table, "whiteboard_id"), ctx),
  },
  {
    name: "asset",
    // A file goes along only with what it belongs to: never the files of a
    // private page that stays out, or of a task in the trash.
    where: (table, ctx) =>
      and(
        or(
          isNull(col(table, "page_id")),
          pageInBackup(col(table, "page_id"), ctx),
        ),
        or(isNull(col(table, "task_id")), taskInBackup(col(table, "task_id"))),
      ),
    file: {
      key: "object_key",
      name: "filename",
      type: "mime_type",
      size: "size",
    },
  },
  {
    name: "whiteboard_asset",
    where: (table, ctx) => boardInBackup(col(table, "whiteboard_id"), ctx),
    file: { key: "object_key", type: "mime_type", size: "size" },
  },

  // Inspections.
  { name: "inspection_checklist" },
  { name: "inspection_checklist_version" },
  { name: "inspection_run" },
  { name: "inspection_answer" },
  { name: "inspection_amendment" },

  // Quality.
  { name: "quality_settings" },
  { name: "quality_issue_type" },
  { name: "quality_issue_template" },
  { name: "quality_issue" },
  { name: "quality_issue_line" },
  { name: "quality_issue_link" },
  { name: "quality_action" },
  { name: "gauge" },
  { name: "calibration_record" },

  // Maintenance.
  { name: "work_center" },
  { name: "process" },
  { name: "process_work_center" },
  { name: "failure_mode" },
  { name: "maintenance_settings" },
  { name: "maintenance_plan" },
  { name: "maintenance_order" },
  { name: "maintenance_order_work_center" },

  // Costing.
  { name: "costing_settings" },
  { name: "cost_rate" },
  { name: "exchange_rate" },
  { name: "expense" },
  { name: "cost_entry", strictIds: ["source_id"] },
  { name: "time_entry_cost" },

  // Records shared by the modules.
  { name: "record_task_link", strictIds: ["record_id"] },
  { name: "record_event", strictIds: ["record_id"] },
  {
    name: "workspace_automation_rule",
    // The failure streak and why it turned off are run state too.
    reset: { ...RULE_RESET, failure_streak: 0, turned_off_reason: null },
  },

  // Items, methods and engineering changes (wave 2).
  { name: "change_request_category", optional: true },
  { name: "change_request_settings", optional: true },
  { name: "change_request", optional: true },
  { name: "item_settings", optional: true },
  { name: "item_category", optional: true },
  { name: "item", optional: true },
  { name: "item_supersession", optional: true },
  { name: "task_item", optional: true },
  { name: "item_method", optional: true },
  { name: "item_method_operation", optional: true },
  { name: "item_method_line", optional: true },
  { name: "item_operation_step", optional: true },
  { name: "item_operation_tool", optional: true },
  { name: "item_operation_parameter", optional: true },
  { name: "item_cost_rollup", optional: true },
  { name: "change_request_item", optional: true },
  {
    name: "record_attachment",
    optional: true,
    strictIds: ["record_id"],
    file: {
      key: "object_key",
      name: "file_name",
      type: "mime_type",
      size: "size",
    },
  },
  { name: "item_file_meta", optional: true },
  {
    // Only what notices the same document twice: which file made which
    // record. Unfinished readings and their files are private and pass.
    name: "document_reading",
    optional: true,
    where: (table) => eq(col(table, "status"), "done"),
    drop: ["object_key", "answer", "pages"],
    strictIds: ["result_record_id"],
  },
  { name: "record_field_definition", optional: true },
  { name: "record_field_value", optional: true, strictIds: ["record_id"] },
  { name: "record_tag", optional: true, strictIds: ["record_id"] },
  { name: "record_comment", optional: true, strictIds: ["record_id"] },
  {
    name: "approval_policy",
    optional: true,
    personLists: ["approver_user_ids"],
  },

  // Inventory and Purchasing (phase 3).
  { name: "workspace_company_profile", optional: true },
  // item_cost_entry (the cost history) is left out on purpose: entry numbers
  // are generated, reversals point at them by value and receipt keys hold
  // ids that are not foreign keys, so restored history would be wrong. The
  // first cost write after a restore seeds an opening entry from item_cost.
  { name: "item_cost", optional: true },
  { name: "inventory_settings", optional: true },
  // Lots first: balances and document lines point at them.
  { name: "lot_settings", optional: true },
  { name: "item_lot_settings", optional: true },
  { name: "inventory_lot_property", optional: true },
  { name: "inventory_lot", optional: true },
  { name: "inventory_location", optional: true },
  { name: "inventory_site_settings", optional: true },
  { name: "inventory_item_settings", optional: true },
  { name: "inventory_reason", optional: true },
  // Before the order, quote and invoice lines that name a tax code.
  { name: "finance_settings", optional: true },
  { name: "tax_code", optional: true },
  { name: "purchasing_settings", optional: true },
  { name: "supplier_portal_settings", optional: true },
  { name: "supplier", optional: true },
  { name: "supplier_contact", optional: true },
  { name: "supplier_location", optional: true },
  { name: "supplier_item", optional: true },
  { name: "supplier_item_price", optional: true },
  { name: "rfq", optional: true },
  { name: "rfq_line", optional: true },
  { name: "purchase_order", optional: true },
  { name: "purchase_order_line", optional: true },
  { name: "purchase_order_revision", optional: true },
  { name: "supplier_quote", optional: true },
  { name: "supplier_quote_line", optional: true },
  { name: "supplier_quote_price", optional: true },
  {
    name: "inventory_document",
    optional: true,
    strictIds: ["source_id"],
  },
  { name: "inventory_document_line", optional: true },
  { name: "inventory_count", optional: true },
  { name: "inventory_count_line", optional: true, repeats: PLACE_KEYS },
  // The database numbers entries itself; created_at keeps their order.
  { name: "inventory_ledger", optional: true, drop: ["entry_number"] },
  { name: "inventory_balance", optional: true, repeats: PLACE_KEYS },
  { name: "inventory_kanban", optional: true },
  { name: "guard_rule", optional: true },

  // Lots and Production (phase 4).
  { name: "inventory_lot_hold", optional: true },
  { name: "inventory_lot_link", optional: true },
  { name: "inventory_document_line_lot", optional: true },
  { name: "lot_recall", optional: true },
  { name: "lot_recall_lot", optional: true },
  { name: "work_instruction", optional: true },
  { name: "work_instruction_version", optional: true },
  { name: "work_instruction_step", optional: true },
  { name: "work_instruction_task", optional: true },
  { name: "production_settings", optional: true },
  { name: "production_reason", optional: true },
  { name: "production_status_column", optional: true },
  { name: "work_order", optional: true },
  { name: "work_order_operation", optional: true },
  { name: "work_order_operation_dependency", optional: true },
  { name: "work_order_step", optional: true },
  { name: "work_order_step_record", optional: true },
  { name: "work_order_quantity", optional: true },
  { name: "work_order_material", optional: true },
  { name: "work_order_unit", optional: true },
  { name: "work_order_cost", optional: true },
  { name: "work_order_estimate", optional: true },
  { name: "work_order_record", optional: true },
  {
    name: "work_instruction_run",
    optional: true,
    // A run is for a task or for an operation, never for neither: one whose
    // task (or whose order's task) is in the trash stays out with it.
    where: (table) =>
      or(
        taskInBackup(col(table, "task_id")),
        operationInBackup(col(table, "operation_id")),
      ),
  },
  { name: "work_instruction_step_record", optional: true },

  // Customers, Sales, Service, People and Scheduling (phase 5).
  { name: "price_list", optional: true },
  { name: "price_list_item", optional: true },
  { name: "customer", optional: true },
  { name: "customer_contact", optional: true },
  { name: "customer_site", optional: true },
  { name: "customer_item", optional: true },
  {
    name: "customer_shared_file",
    optional: true,
    strictIds: ["record_id", "file_id"],
  },
  // After customers and items, before the quote lines it priced.
  { name: "pricing_rule", optional: true },
  { name: "sales_settings", optional: true },
  { name: "sales_reason", optional: true },
  { name: "sales_opportunity", optional: true },
  { name: "sales_quote", optional: true },
  { name: "sales_quote_line", optional: true },
  { name: "sales_quote_break", optional: true },
  { name: "sales_order", optional: true },
  { name: "sales_order_line", optional: true },
  { name: "sales_order_work", optional: true },
  { name: "service_settings", optional: true },
  // What its last shipment replaced: only for taking that shipment back.
  { name: "service_unit", optional: true, drop: ["before_shipment"] },
  // Contracts before the jobs that name them.
  { name: "service_contract", optional: true },
  { name: "service_contract_cover", optional: true },
  { name: "service_job", optional: true },
  { name: "service_job_line", optional: true },
  { name: "service_assignment", optional: true },
  { name: "sales_invoice", optional: true },
  { name: "sales_invoice_line", optional: true },
  // After the invoices: a decided line names its credit note.
  { name: "service_return", optional: true },
  { name: "service_return_line", optional: true },
  { name: "service_plan", optional: true },
  { name: "service_return_limit", optional: true },
  { name: "service_van", optional: true },
  // service_job_signature stays out, as record signatures do: it is evidence,
  // and its hash covers the job's ids. "Received by" is restored on the job.
  { name: "people_settings", optional: true },
  { name: "department", optional: true },
  { name: "shift", optional: true },
  { name: "work_center_shift", optional: true },
  { name: "member_field", optional: true },
  { name: "member_profile", optional: true, needsPerson: ["user_id"] },
  { name: "member_absence", optional: true, needsPerson: ["user_id"] },
  { name: "staffing_assignment", optional: true, needsPerson: ["user_id"] },
  { name: "skill", optional: true },
  { name: "member_skill", optional: true, needsPerson: ["user_id"] },
  { name: "skill_requirement", optional: true },
  { name: "skill_pass", optional: true, needsPerson: ["user_id"] },
  { name: "attendance_entry", optional: true, needsPerson: ["user_id"] },
  { name: "time_week", optional: true, needsPerson: ["user_id"] },
  { name: "workspace_holiday", optional: true },
  { name: "schedule_settings", optional: true },
  { name: "site_calendar", optional: true },
  { name: "schedule_run", optional: true },
  { name: "schedule_order", optional: true },
  { name: "schedule_operation", optional: true },
  { name: "schedule_reservation", optional: true },
  { name: "work_order_stop", optional: true },
  // Production II, parents first.
  { name: "item_method_rework", optional: true },
  { name: "supplier_process", optional: true },
  { name: "work_order_outside", optional: true },
  { name: "operation_batch", optional: true },
  // The time entry is a link into time tracking: history only.
  { name: "operation_batch_member", optional: true, drop: ["time_entry_id"] },
  { name: "material_request", optional: true },
  { name: "work_order_part_scrap", optional: true },
  // Training, contractors, suggestions and the tool crib, parents
  // first. Training notices are run state and stay out.
  { name: "training_course", optional: true },
  { name: "training_question", optional: true },
  { name: "training_assignment", optional: true },
  { name: "training_attempt", optional: true, needsPerson: ["user_id"] },
  { name: "training_completion", optional: true, needsPerson: ["user_id"] },
  { name: "contractor", optional: true },
  { name: "contractor_skill", optional: true },
  { name: "contractor_task", optional: true },
  // Who sent an anonymous idea stays between them and the database.
  {
    name: "suggestion",
    optional: true,
    emptyWhen: { created_by: "anonymous" },
  },
  { name: "tool", optional: true },
  { name: "tool_checkout", optional: true },
  // Spare parts of maintenance plans and orders.
  { name: "maintenance_part", optional: true },
  // Set-up steps ticked by hand on the implementation hub.
  { name: "implementation_step_check", optional: true },
  // The idle lock minutes.
  { name: "workspace_security_setting", optional: true },
  // Supplier bills, receipt price snapshots, cost layers and pricing
  // rules, parents first.
  { name: "supplier_bill", optional: true },
  { name: "supplier_bill_line", optional: true },
  { name: "purchase_receipt_price", optional: true },
  { name: "cost_layer", optional: true },
  { name: "cost_layer_use", optional: true },
  // Drawings with their balloons; characteristics name the drawing they are
  // on, so these come before the plans.
  { name: "drawing", optional: true, strictIds: ["family_id"] },
  { name: "drawing_balloon", optional: true },
  // Inspection plans and lots with their readings, parents first.
  // A family is named by its first revision's id.
  { name: "inspection_plan", optional: true, strictIds: ["family_id"] },
  { name: "inspection_plan_characteristic", optional: true },
  { name: "inspection_lot", optional: true, strictIds: ["family_id"] },
  { name: "inspection_measurement", optional: true },
  // Controlled documents (revisions, readers and their reads, links),
  // the risk register and FMEA, parents first.
  { name: "controlled_document", optional: true },
  { name: "controlled_document_revision", optional: true },
  {
    name: "controlled_document_assignee",
    optional: true,
    needsPerson: ["user_id"],
  },
  // A read keeps its person's name when they aren't in the new workspace.
  { name: "controlled_document_ack", optional: true },
  { name: "controlled_document_link", optional: true },
  { name: "risk", optional: true },
  { name: "fmea", optional: true },
  { name: "fmea_row", optional: true },
  // Corrective action requests sent to suppliers (after quality_issue
  // and supplier).
  { name: "supplier_car", optional: true },
  // Supplier returns (after supplier, orders, receipts, NCRs and
  // SCARs) and handling units (after stock documents and lots), parents
  // first; a unit's parent is a unit, so units restore in creation order.
  { name: "supplier_return", optional: true },
  { name: "supplier_return_line", optional: true },
  { name: "handling_unit_settings", optional: true },
  { name: "handling_unit", optional: true },
  { name: "handling_unit_content", optional: true },
  // Signature settings, PDF layouts, label designs and printers.
  // Signatures stay out: they are evidence of the original records and
  // their hashes cover ids a restore changes. Print jobs are run state.
  { name: "workspace_signature_settings", optional: true },
  { name: "pdf_template", optional: true },
  { name: "label_template", optional: true },
  { name: "printing_settings", optional: true },
  { name: "printer", optional: true },
  // Configurator questions and rules, material properties, the
  // engineering BOM, compliance and formulas, parents first. A saved
  // configuration's frozen JSON gets the new ids like any other; its hash
  // was made from the old ones, so the same answers are saved once more.
  { name: "configurator_family", optional: true },
  { name: "configurator_group", optional: true },
  { name: "configurator_parameter", optional: true },
  { name: "configurator_rule", optional: true },
  { name: "item_configuration", optional: true },
  {
    name: "item_configuration_use",
    optional: true,
    strictIds: ["record_id"],
  },
  { name: "material_property", optional: true },
  { name: "item_material", optional: true },
  { name: "engineering_settings", optional: true },
  { name: "engineering_bom", optional: true },
  { name: "engineering_bom_line", optional: true },
  { name: "compliance_substance", optional: true },
  { name: "compliance_declaration", optional: true },
  { name: "compliance_declaration_substance", optional: true },
  { name: "item_formula", optional: true },
  { name: "item_formula_output", optional: true },
  { name: "work_order_output", optional: true },
  // Planning settings, item policies, expected demand and planned
  // orders (firm ones are people's decisions). Runs and the worklist are
  // run state: the next run makes them again.
  { name: "planning_settings", optional: true },
  { name: "item_planning", optional: true },
  { name: "demand_forecast", optional: true },
  { name: "planned_order", optional: true, drop: ["run_id"] },
];

/**
 * What a backup never holds, listed in its manifest and on the restore
 * report. Secrets first: they never leave the server.
 */
export const BACKUP_LEFT_OUT = [
  "secrets",
  "integrations",
  "people",
  "privatePages",
  "trash",
  "personal",
  "history",
] as const;
export type BackupLeftOut = (typeof BACKUP_LEFT_OUT)[number];

/** Tables the archive never touches, whatever a future catalog says. */
export const NEVER_BACKED_UP = new Set([
  "user",
  "session",
  "account",
  "verification",
  "two_factor",
  "apikey",
  "workspace_webhook",
  "webhook_delivery",
  "integration",
  "github_integration",
  "slack_connection",
  "slack_user_link",
  "intake_email_settings",
  "sso_provider",
  "scim_provider",
  "workspace_ai_setting",
  "ai_connector",
  "mcp_oauth_grant",
  "mcp_oauth_token",
  "mcp_oauth_state",
  "device_code",
  "shared_device",
  "shared_device_session",
  "user_device_pin",
  "calendar_feed",
  "a2a_push_config",
  "project_publication",
  // Links for suppliers: each holds the hash of a working token.
  "share_link",
  // Supplier portal sign-ins: password and token hashes; a restored
  // workspace invites its suppliers again.
  "supplier_portal_account",
  "supplier_portal_session",
  // A machine source holds the hash of its key; a restored workspace makes
  // new ones. Its raw history stays here: what counted is in time_entry.
  "machine_source",
  "machine_signal",
  "machine_state_log",
  "machine_time",
  // An extension holds its sealed signing secret; a restored workspace adds
  // its extensions again.
  "workspace_extension",
  // A proven email domain belongs to one workspace at a time, so
  // a restored workspace proves its domains again; OAuth apps hold a secret
  // hash and are registered again; passkeys belong to the person.
  "workspace_domain",
  "workspace_domain_join",
  "oauth_app",
  "passkey",
  "push_subscription",
  "invitation",
  "workspace_member",
  "workspace_restore",
  "task_export",
  "task_export_file",
  "audit_log",
  "notification",
  // Made from the record files; a restored workspace makes its own.
  "record_file_model",
  "geometry_model",
  // A paused automation run; runs are not backed up and a restored
  // rule starts off, so nothing would resume it.
  "workspace_automation_wait",
]);

export type ResolvedEntry = BackupTableEntry & {
  table: PgTable;
  /** SQL column name → the Drizzle property name. */
  properties: ReadonlyMap<string, string>;
};

let resolved: ResolvedEntry[] | null = null;

/** Every PgTable the schema exports, by SQL name. */
export function schemaTables(): Map<string, PgTable> {
  const out = new Map<string, PgTable>();
  for (const value of Object.values(schema)) {
    if (value instanceof PgTable) out.set(getTableConfig(value).name, value);
  }
  return out;
}

function propertiesOf(table: PgTable): Map<string, string> {
  const out = new Map<string, string>();
  for (const [property, column] of Object.entries(
    table as unknown as Record<string, unknown>,
  )) {
    const name = (column as { name?: unknown } | null)?.name;
    if (
      column &&
      typeof column === "object" &&
      "columnType" in column &&
      typeof name === "string"
    ) {
      out.set(name, property);
    }
  }
  return out;
}

/** The catalog with its tables, leaving out optional ones not yet built. */
export function resolvedCatalog(): ResolvedEntry[] {
  if (resolved) return resolved;
  const tables = schemaTables();
  const out: ResolvedEntry[] = [];
  for (const entry of BACKUP_CATALOG) {
    const table = tables.get(entry.name);
    if (!table) {
      if (entry.optional) continue;
      throw new Error(`The backup catalog names a missing table ${entry.name}`);
    }
    if (NEVER_BACKED_UP.has(entry.name)) {
      throw new Error(`${entry.name} must never be backed up`);
    }
    out.push({ ...entry, table, properties: propertiesOf(table) });
  }
  resolved = out;
  return out;
}

/** Test helper: read the schema again. */
export function forgetResolvedCatalog() {
  resolved = null;
}

export function hasColumn(table: PgTable, name: string): boolean {
  return getTableConfig(table).columns.some((column) => column.name === name);
}

/** The table's own rows of the workspace, before any parent check. */
export function trashFilter(table: PgTable): SQL | undefined {
  return hasColumn(table, "deleted_at") ? notTrashed(table) : undefined;
}
