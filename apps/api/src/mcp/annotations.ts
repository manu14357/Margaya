// MCP tool annotations: the same safety signals Margaya's own agents use
// (read, write, destructive), so external agents and their hosts can ask
// before destructive calls. This file is kept byte-identical in
// apps/api/src/mcp/annotations.ts (the HTTP MCP server) and
// packages/mcp/src/tools/annotations.ts (the stdio package).

export type McpToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};

const READ_ONLY = new Set([
  "whoami",
  "list_workspaces",
  "list_projects",
  "get_project",
  "list_tasks",
  "query_tasks",
  "get_task",
  "list_task_comments",
  "list_workspace_labels",
  "list_assets",
  "get_asset",
  "list_asset_tasks",
  "get_task_relations",
  "list_workspace_members",
  "search",
  "list_project_columns",
  "list_project_templates",
  "list_task_time_entries",
  "get_time_entry",
  "list_task_activity",
  "list_notifications",
  "list_cycles",
  "get_cycle",
  "list_modules",
  "get_module",
  "list_module_tasks",
  "list_pages",
  "get_page",
  "list_intake_items",
  "get_intake_item",
  "list_task_templates",
  "get_task_recurrence",
  "list_automation_rules",
  "list_project_updates",
  "get_project_update",
  // Computes a draft; saves nothing.
  "draft_project_update",
  "list_whiteboards",
  "get_whiteboard",
  "list_inspection_checklists",
  "list_inspections",
  "list_task_inspections",
  "get_inspection",
  "list_agents",
  "get_agent_run",
  "get_task_approvals",
  "list_custom_fields",
  // Engineering change requests (Items app).
  "get_change_request",
  "get_change_request_diff",
  "get_change_request_impact",
  // Items (Items app).
  "search_items",
  "get_item",
  "get_item_bom",
  "list_item_used_in",
  // Stock levels (Inventory app).
  "list_stock",
  "get_item_stock",
  "list_stock_movements",
  "list_stock_locations",
  "list_stock_documents",
  "get_stock_document",
  // Purchase orders (Purchasing app).
  "list_purchase_orders",
  "get_purchase_order",
  "list_purchase_receipts",
  // Records of every app, by type.
  "find_records",
  "read_record",
  "ask_planning",
  // Work instructions (Production app).
  "get_work_instruction",
  // Work orders (Production app).
  "search_work_orders",
  "get_work_order",
  "list_work_center_queue",
  // Batches and serial numbers (Lots app).
  "search_lots",
  "get_lot",
  "trace_lot",
  // Who can do which work (People app).
  "list_people_skills",
  // Machines that send signals (Maintenance app).
  "list_machines",
  "get_machine_state",
  // Customers (Sales and Service apps).
  "search_customers",
  "get_customer",
  // Sales orders (Sales app).
  "search_sales_orders",
  "get_sales_order",
  // Quotes (Sales app).
  "search_quotes",
  "get_quote",
  // Customer units (Service app).
  "search_service_units",
  // Service jobs (Service app).
  "search_service_jobs",
  "get_service_job",
  // Searches this server's own tool list; reads no workspace data.
  "search_tools",
]);

// Deletes, replacements of whole lists or contents, bulk moves, triage
// decisions that close a request, and anything touching sharing.
const DESTRUCTIVE = new Set([
  "update_project",
  "delete_task",
  "delete_task_comment",
  "delete_label",
  "delete_task_relation",
  "update_task_assignee",
  "set_task_assignees",
  "delete_cycle",
  "update_cycle_tasks",
  "transfer_cycle_tasks",
  "delete_module",
  "update_module_tasks",
  "set_task_modules",
  "delete_module_link",
  "replace_page_content",
  "delete_page",
  "triage_intake_item",
  "delete_intake_item",
  "remove_task_recurrence",
]);

// Writes whose names do not start with a known write verb.
const ADDITIVE = new Set([
  "add_whiteboard_sticky",
  "add_module_link",
  "record_inspection",
  "request_task_approval",
  // Costing app: submits an expense claim (HTTP server only).
  "add_expense",
  // Items app: adds and updates items and draft BOMs by outside keys; never
  // deletes, and the same data again changes nothing.
  "import_engineering_data",
]);

// Tools that may reach beyond this Margaya instance: an agent with web
// access can search the web and call the workspace's outside connectors.
const OPEN_WORLD = new Set(["run_agent"]);

/** The annotations of a tool; unknown names are treated as destructive. */
export function mcpToolAnnotations(name: string): McpToolAnnotations {
  const known =
    READ_ONLY.has(name) ||
    DESTRUCTIVE.has(name) ||
    ADDITIVE.has(name) ||
    /^(create|update|set|move|attach|detach|restore|submit|run)_/.test(name);
  const readOnly = READ_ONLY.has(name);
  return {
    readOnlyHint: readOnly,
    destructiveHint: !readOnly && (DESTRUCTIVE.has(name) || !known),
    idempotentHint:
      readOnly || /^(set|update|delete|restore|remove)_/.test(name),
    // Every other tool acts on this Margaya instance only.
    openWorldHint: OPEN_WORLD.has(name),
  };
}
