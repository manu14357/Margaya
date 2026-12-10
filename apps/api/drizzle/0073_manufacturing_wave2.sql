CREATE TABLE "approval_policy" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"name" text NOT NULL,
	"min_amount" numeric(18, 4),
	"currency" text,
	"approver_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approver_roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required_count" integer,
	"ordered" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_policy_required_count_check" CHECK ("approval_policy"."required_count" is null or "approval_policy"."required_count" >= 1),
	CONSTRAINT "approval_policy_min_amount_check" CHECK ("approval_policy"."min_amount" is null or "approval_policy"."min_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "change_request_category" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "change_request_item" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"change_request_id" text NOT NULL,
	"change_type" text NOT NULL,
	"item_id" text,
	"new_item_id" text,
	"draft_method_id" text,
	"base_method_id" text,
	"supersession_mode" text,
	"discontinued_on" date,
	"effective_from" date,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"released_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_request_item_type_check" CHECK ("change_request_item"."change_type" in ('version', 'revision', 'new_part')),
	CONSTRAINT "change_request_item_supersession_check" CHECK ("change_request_item"."supersession_mode" is null or ("change_request_item"."change_type" = 'new_part' and "change_request_item"."item_id" is not null and "change_request_item"."supersession_mode" in ('consume_first', 'prefer_new', 'stock_only', 'no_stock'))),
	CONSTRAINT "change_request_item_cutover_dates_check" CHECK ("change_request_item"."discontinued_on" is null or "change_request_item"."effective_from" is null or "change_request_item"."effective_from" >= "change_request_item"."discontinued_on"),
	CONSTRAINT "change_request_item_source_check" CHECK ("change_request_item"."change_type" = 'new_part' or "change_request_item"."item_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "change_request_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"project_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "change_request" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"task_id" text NOT NULL,
	"number" text NOT NULL,
	"stage" text DEFAULT 'draft' NOT NULL,
	"category_id" text,
	"reason" text,
	"approval_request_id" text,
	"stage_changed_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"released_by" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_request_stage_check" CHECK ("change_request"."stage" in ('draft', 'in_review', 'approved', 'released', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "item_category" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"default_kind" text,
	"default_supply" text,
	"default_tracking" text,
	"default_unit_id" text,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_category_default_kind_check" CHECK ("item_category"."default_kind" is null or "item_category"."default_kind" in ('part', 'material', 'tool', 'consumable', 'service')),
	CONSTRAINT "item_category_default_supply_check" CHECK ("item_category"."default_supply" is null or "item_category"."default_supply" in ('make', 'buy', 'stock')),
	CONSTRAINT "item_category_default_tracking_check" CHECK ("item_category"."default_tracking" is null or "item_category"."default_tracking" in ('none', 'quantity', 'batch', 'serial'))
);
--> statement-breakpoint
CREATE TABLE "item_cost_rollup" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"method_id" text,
	"method_version" integer NOT NULL,
	"lot_size" numeric(18, 6) NOT NULL,
	"currency" text NOT NULL,
	"rate_date" date NOT NULL,
	"material_minor" numeric(20, 4) NOT NULL,
	"labour_minor" numeric(20, 4) NOT NULL,
	"machine_minor" numeric(20, 4) NOT NULL,
	"overhead_minor" numeric(20, 4) NOT NULL,
	"total_minor" numeric(20, 4) NOT NULL,
	"detail" jsonb NOT NULL,
	"ran_by" text,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_cost_rollup_lot_check" CHECK ("item_cost_rollup"."lot_size" > 0)
);
--> statement-breakpoint
CREATE TABLE "item_file_meta" (
	"file_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"role" text DEFAULT 'other' NOT NULL,
	"revision_label" text,
	"released" boolean DEFAULT false NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" text,
	"read_roles" text[] DEFAULT '{}'::text[] NOT NULL,
	"write_roles" text[] DEFAULT '{}'::text[] NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_file_meta_role" CHECK ("item_file_meta"."role" in ('drawing', 'model', 'spec', 'certificate', 'other'))
);
--> statement-breakpoint
CREATE TABLE "item_method_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"method_id" text NOT NULL,
	"parent_item_id" text NOT NULL,
	"component_item_id" text NOT NULL,
	"component_method_id" text,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_id" text NOT NULL,
	"conversion_factor" numeric(24, 12),
	"scrap_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"line_type" text NOT NULL,
	"operation_id" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_method_line_not_parent_check" CHECK ("item_method_line"."component_item_id" <> "item_method_line"."parent_item_id"),
	CONSTRAINT "item_method_line_quantity_check" CHECK ("item_method_line"."quantity" > 0),
	CONSTRAINT "item_method_line_factor_check" CHECK ("item_method_line"."conversion_factor" is null or "item_method_line"."conversion_factor" > 0),
	CONSTRAINT "item_method_line_scrap_check" CHECK ("item_method_line"."scrap_percent" >= 0 and "item_method_line"."scrap_percent" < 100),
	CONSTRAINT "item_method_line_type_check" CHECK ("item_method_line"."line_type" in ('sub_assembly', 'kit', 'bought', 'stock'))
);
--> statement-breakpoint
CREATE TABLE "item_method_operation" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"method_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'process' NOT NULL,
	"process_id" text,
	"work_center_id" text,
	"work_center_text" text,
	"setup_minutes" numeric(12, 3) DEFAULT '0' NOT NULL,
	"run_minutes" numeric(12, 4) DEFAULT '0' NOT NULL,
	"parallel" boolean DEFAULT false NOT NULL,
	"instruction" text,
	"inspection_checklist_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_method_operation_type_check" CHECK ("item_method_operation"."type" in ('process', 'assembly', 'inspection')),
	CONSTRAINT "item_method_operation_minutes_check" CHECK ("item_method_operation"."setup_minutes" >= 0 and "item_method_operation"."run_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "item_method" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"change_id" text,
	"note" text,
	"activated_at" timestamp with time zone,
	"activated_by" text,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_method_status_check" CHECK ("item_method"."status" in ('draft', 'active', 'archived')),
	CONSTRAINT "item_method_version_check" CHECK ("item_method"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "item_operation_parameter" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"unit" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "item_operation_step" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"help" text,
	"required" boolean DEFAULT false NOT NULL,
	"min" numeric(18, 6),
	"max" numeric(18, 6),
	"unit" text,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_operation_step_kind_check" CHECK ("item_operation_step"."kind" in ('pass_fail', 'number', 'text', 'photo', 'list')),
	CONSTRAINT "item_operation_step_range_check" CHECK ("item_operation_step"."min" is null or "item_operation_step"."max" is null or "item_operation_step"."min" <= "item_operation_step"."max")
);
--> statement-breakpoint
CREATE TABLE "item_operation_tool" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"tool_item_id" text NOT NULL,
	"quantity" numeric(18, 6) DEFAULT '1' NOT NULL,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_operation_tool_quantity_check" CHECK ("item_operation_tool"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "item_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"release_control" text DEFAULT 'warn' NOT NULL,
	"number_mode" text DEFAULT 'auto' NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_settings_release_control_check" CHECK ("item_settings"."release_control" in ('off', 'warn', 'enforce')),
	CONSTRAINT "item_settings_number_mode_check" CHECK ("item_settings"."number_mode" in ('auto', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "item_supersession" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"predecessor_item_id" text NOT NULL,
	"successor_item_id" text,
	"mode" text NOT NULL,
	"discontinued_on" date,
	"effective_from" date,
	"factor" numeric(24, 12) DEFAULT '1' NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_supersession_mode_check" CHECK ("item_supersession"."mode" in ('consume_first', 'prefer_new', 'stock_only', 'no_stock')),
	CONSTRAINT "item_supersession_not_self_check" CHECK ("item_supersession"."successor_item_id" is null or "item_supersession"."successor_item_id" <> "item_supersession"."predecessor_item_id"),
	CONSTRAINT "item_supersession_factor_check" CHECK ("item_supersession"."factor" > 0),
	CONSTRAINT "item_supersession_successor_check" CHECK ("item_supersession"."mode" = 'no_stock' or "item_supersession"."successor_item_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "item" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"revision" text DEFAULT '' NOT NULL,
	"is_current_revision" boolean DEFAULT true NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"unit_id" text NOT NULL,
	"supply" text DEFAULT 'buy' NOT NULL,
	"tracking" text DEFAULT 'none' NOT NULL,
	"category_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"revision_status" text DEFAULT 'draft' NOT NULL,
	"created_by_change_id" text,
	"thumbnail_file_id" text,
	"external_ref" text,
	"external_url" text,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_kind_check" CHECK ("item"."kind" in ('part', 'material', 'tool', 'consumable', 'service')),
	CONSTRAINT "item_supply_check" CHECK ("item"."supply" in ('make', 'buy', 'stock')),
	CONSTRAINT "item_tracking_check" CHECK ("item"."tracking" in ('none', 'quantity', 'batch', 'serial')),
	CONSTRAINT "item_revision_status_check" CHECK ("item"."revision_status" in ('draft', 'released', 'obsolete'))
);
--> statement-breakpoint
CREATE TABLE "module_sample_record" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"app_key" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_attachment" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"object_key" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" bigint NOT NULL,
	"kind" text DEFAULT 'file' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_attachment_size_positive" CHECK ("record_attachment"."size" > 0),
	CONSTRAINT "record_attachment_kind" CHECK ("record_attachment"."kind" in ('file', 'thumbnail', 'pdf'))
);
--> statement-breakpoint
CREATE TABLE "record_comment" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"user_id" text,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "record_field_definition" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_field_definition_type" CHECK ("record_field_definition"."type" in ('text', 'number', 'date', 'dropdown', 'boolean', 'multi_select', 'url'))
);
--> statement-breakpoint
CREATE TABLE "record_field_value" (
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"definition_id" text NOT NULL,
	"value" text NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_field_value_record_type_record_id_definition_id_pk" PRIMARY KEY("record_type","record_id","definition_id")
);
--> statement-breakpoint
CREATE TABLE "record_file_model" (
	"file_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_id" text,
	"locked_until" timestamp with time zone,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"web_key" text,
	"web_size" bigint,
	"poster_key" text,
	"facts" jsonb,
	CONSTRAINT "record_file_model_status" CHECK ("record_file_model"."status" in ('queued', 'running', 'ready', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "record_tag" (
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"name" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_item" (
	"task_id" text NOT NULL,
	"item_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"quantity" numeric(18, 6),
	"unit_id" text,
	"role" text DEFAULT 'material' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_item_task_id_item_id_pk" PRIMARY KEY("task_id","item_id"),
	CONSTRAINT "task_item_role_check" CHECK ("task_item"."role" in ('output', 'material', 'reference')),
	CONSTRAINT "task_item_quantity_check" CHECK ("task_item"."quantity" is null or "task_item"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "workspace_automation_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"trigger_type" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"actions" jsonb NOT NULL,
	"created_by" text,
	"updated_by" text,
	"run_count" integer DEFAULT 0 NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"last_outcome" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_automation_run" (
	"id" text PRIMARY KEY NOT NULL,
	"rule_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"trigger_type" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"outcome" text NOT NULL,
	"error" text,
	"actions" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_restore" (
	"id" text PRIMARY KEY NOT NULL,
	"requested_by" text NOT NULL,
	"dry_run" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"source" text DEFAULT '' NOT NULL,
	"workspace_name" text,
	"phase" text DEFAULT 'reading' NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"total" integer,
	"report" jsonb,
	"error" text,
	"workspace_id" text,
	"heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD COLUMN "item_id" text;--> statement-breakpoint
ALTER TABLE "approval_policy" ADD CONSTRAINT "approval_policy_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "approval_policy" ADD CONSTRAINT "approval_policy_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "approval_policy" ADD CONSTRAINT "approval_policy_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_category" ADD CONSTRAINT "change_request_category_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_item" ADD CONSTRAINT "change_request_item_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_item" ADD CONSTRAINT "change_request_item_change_request_id_change_request_id_fk" FOREIGN KEY ("change_request_id") REFERENCES "public"."change_request"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_item" ADD CONSTRAINT "change_request_item_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_item" ADD CONSTRAINT "change_request_item_new_item_id_item_id_fk" FOREIGN KEY ("new_item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_item" ADD CONSTRAINT "change_request_item_draft_method_id_item_method_id_fk" FOREIGN KEY ("draft_method_id") REFERENCES "public"."item_method"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_item" ADD CONSTRAINT "change_request_item_base_method_id_item_method_id_fk" FOREIGN KEY ("base_method_id") REFERENCES "public"."item_method"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_item" ADD CONSTRAINT "change_request_item_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_settings" ADD CONSTRAINT "change_request_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request_settings" ADD CONSTRAINT "change_request_settings_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_category_id_change_request_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."change_request_category"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_approval_request_id_task_approval_request_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."task_approval_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_category" ADD CONSTRAINT "item_category_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_category" ADD CONSTRAINT "item_category_default_unit_id_unit_id_fk" FOREIGN KEY ("default_unit_id") REFERENCES "public"."unit"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_category" ADD CONSTRAINT "item_category_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_cost_rollup" ADD CONSTRAINT "item_cost_rollup_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_cost_rollup" ADD CONSTRAINT "item_cost_rollup_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_cost_rollup" ADD CONSTRAINT "item_cost_rollup_method_id_item_method_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."item_method"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_cost_rollup" ADD CONSTRAINT "item_cost_rollup_ran_by_user_id_fk" FOREIGN KEY ("ran_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_file_meta" ADD CONSTRAINT "item_file_meta_file_id_record_attachment_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."record_attachment"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_file_meta" ADD CONSTRAINT "item_file_meta_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_file_meta" ADD CONSTRAINT "item_file_meta_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_file_meta" ADD CONSTRAINT "item_file_meta_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_method_id_item_method_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."item_method"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_parent_item_id_item_id_fk" FOREIGN KEY ("parent_item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_component_item_id_item_id_fk" FOREIGN KEY ("component_item_id") REFERENCES "public"."item"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_component_method_id_item_method_id_fk" FOREIGN KEY ("component_method_id") REFERENCES "public"."item_method"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD CONSTRAINT "item_method_operation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD CONSTRAINT "item_method_operation_method_id_item_method_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."item_method"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD CONSTRAINT "item_method_operation_process_id_process_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."process"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD CONSTRAINT "item_method_operation_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD CONSTRAINT "item_method_operation_inspection_checklist_id_inspection_checklist_id_fk" FOREIGN KEY ("inspection_checklist_id") REFERENCES "public"."inspection_checklist"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method" ADD CONSTRAINT "item_method_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method" ADD CONSTRAINT "item_method_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method" ADD CONSTRAINT "item_method_change_id_change_request_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."change_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method" ADD CONSTRAINT "item_method_activated_by_user_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method" ADD CONSTRAINT "item_method_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_operation_parameter" ADD CONSTRAINT "item_operation_parameter_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_operation_parameter" ADD CONSTRAINT "item_operation_parameter_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_operation_step" ADD CONSTRAINT "item_operation_step_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_operation_step" ADD CONSTRAINT "item_operation_step_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_operation_tool" ADD CONSTRAINT "item_operation_tool_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_operation_tool" ADD CONSTRAINT "item_operation_tool_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_operation_tool" ADD CONSTRAINT "item_operation_tool_tool_item_id_item_id_fk" FOREIGN KEY ("tool_item_id") REFERENCES "public"."item"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_settings" ADD CONSTRAINT "item_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_settings" ADD CONSTRAINT "item_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_supersession" ADD CONSTRAINT "item_supersession_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_supersession" ADD CONSTRAINT "item_supersession_predecessor_item_id_item_id_fk" FOREIGN KEY ("predecessor_item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_supersession" ADD CONSTRAINT "item_supersession_successor_item_id_item_id_fk" FOREIGN KEY ("successor_item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_supersession" ADD CONSTRAINT "item_supersession_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_category_id_item_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."item_category"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_created_by_change_id_change_request_id_fk" FOREIGN KEY ("created_by_change_id") REFERENCES "public"."change_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_thumbnail_file_id_record_attachment_id_fk" FOREIGN KEY ("thumbnail_file_id") REFERENCES "public"."record_attachment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item" ADD CONSTRAINT "item_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "module_sample_record" ADD CONSTRAINT "module_sample_record_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "module_sample_record" ADD CONSTRAINT "module_sample_record_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_attachment" ADD CONSTRAINT "record_attachment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_attachment" ADD CONSTRAINT "record_attachment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_comment" ADD CONSTRAINT "record_comment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_comment" ADD CONSTRAINT "record_comment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_field_definition" ADD CONSTRAINT "record_field_definition_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_field_definition" ADD CONSTRAINT "record_field_definition_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_field_value" ADD CONSTRAINT "record_field_value_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_field_value" ADD CONSTRAINT "record_field_value_definition_id_record_field_definition_id_fk" FOREIGN KEY ("definition_id") REFERENCES "public"."record_field_definition"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_field_value" ADD CONSTRAINT "record_field_value_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_file_model" ADD CONSTRAINT "record_file_model_file_id_record_attachment_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."record_attachment"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_file_model" ADD CONSTRAINT "record_file_model_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_tag" ADD CONSTRAINT "record_tag_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_tag" ADD CONSTRAINT "record_tag_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_item" ADD CONSTRAINT "task_item_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_item" ADD CONSTRAINT "task_item_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_item" ADD CONSTRAINT "task_item_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_item" ADD CONSTRAINT "task_item_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_item" ADD CONSTRAINT "task_item_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule" ADD CONSTRAINT "workspace_automation_rule_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule" ADD CONSTRAINT "workspace_automation_rule_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule" ADD CONSTRAINT "workspace_automation_rule_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_run" ADD CONSTRAINT "workspace_automation_run_rule_id_workspace_automation_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."workspace_automation_rule"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_run" ADD CONSTRAINT "workspace_automation_run_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_restore" ADD CONSTRAINT "workspace_restore_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_restore" ADD CONSTRAINT "workspace_restore_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "approval_policy_workspace_type_idx" ON "approval_policy" USING btree ("workspace_id","record_type");--> statement-breakpoint
CREATE INDEX "approval_policy_createdBy_idx" ON "approval_policy" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "approval_policy_updatedBy_idx" ON "approval_policy" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "change_request_category_workspace_name_unique" ON "change_request_category" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "change_request_item_changeRequestId_position_idx" ON "change_request_item" USING btree ("change_request_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "change_request_item_change_item_unique" ON "change_request_item" USING btree ("change_request_id","item_id") WHERE "change_request_item"."item_id" is not null;--> statement-breakpoint
CREATE INDEX "change_request_item_workspace_item_idx" ON "change_request_item" USING btree ("workspace_id","item_id");--> statement-breakpoint
CREATE INDEX "change_request_item_itemId_idx" ON "change_request_item" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "change_request_item_newItemId_idx" ON "change_request_item" USING btree ("new_item_id");--> statement-breakpoint
CREATE INDEX "change_request_item_draftMethodId_idx" ON "change_request_item" USING btree ("draft_method_id");--> statement-breakpoint
CREATE INDEX "change_request_item_baseMethodId_idx" ON "change_request_item" USING btree ("base_method_id");--> statement-breakpoint
CREATE INDEX "change_request_item_createdBy_idx" ON "change_request_item" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "change_request_settings_projectId_idx" ON "change_request_settings" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "change_request_taskId_unique" ON "change_request" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "change_request_workspace_number_unique" ON "change_request" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX "change_request_workspace_stage_idx" ON "change_request" USING btree ("workspace_id","stage");--> statement-breakpoint
CREATE INDEX "change_request_categoryId_idx" ON "change_request" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "change_request_approvalRequestId_idx" ON "change_request" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "change_request_releasedBy_idx" ON "change_request" USING btree ("released_by");--> statement-breakpoint
CREATE INDEX "change_request_createdBy_idx" ON "change_request" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "item_category_workspace_name_unique" ON "item_category" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "item_category_defaultUnitId_idx" ON "item_category" USING btree ("default_unit_id");--> statement-breakpoint
CREATE INDEX "item_category_createdBy_idx" ON "item_category" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "item_cost_rollup_item_ranAt_idx" ON "item_cost_rollup" USING btree ("item_id","ran_at");--> statement-breakpoint
CREATE INDEX "item_cost_rollup_workspaceId_idx" ON "item_cost_rollup" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_cost_rollup_methodId_idx" ON "item_cost_rollup" USING btree ("method_id");--> statement-breakpoint
CREATE INDEX "item_cost_rollup_ranBy_idx" ON "item_cost_rollup" USING btree ("ran_by");--> statement-breakpoint
CREATE INDEX "item_file_meta_workspace_idx" ON "item_file_meta" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_file_meta_released_by_idx" ON "item_file_meta" USING btree ("released_by");--> statement-breakpoint
CREATE INDEX "item_file_meta_updated_by_idx" ON "item_file_meta" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "item_method_line_method_position_idx" ON "item_method_line" USING btree ("method_id","position");--> statement-breakpoint
CREATE INDEX "item_method_line_componentItemId_idx" ON "item_method_line" USING btree ("component_item_id");--> statement-breakpoint
CREATE INDEX "item_method_line_parentItemId_idx" ON "item_method_line" USING btree ("parent_item_id");--> statement-breakpoint
CREATE INDEX "item_method_line_componentMethodId_idx" ON "item_method_line" USING btree ("component_method_id");--> statement-breakpoint
CREATE INDEX "item_method_line_operationId_idx" ON "item_method_line" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "item_method_line_unitId_idx" ON "item_method_line" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "item_method_line_workspaceId_idx" ON "item_method_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_method_operation_method_position_idx" ON "item_method_operation" USING btree ("method_id","position");--> statement-breakpoint
CREATE INDEX "item_method_operation_workspaceId_idx" ON "item_method_operation" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_method_operation_processId_idx" ON "item_method_operation" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX "item_method_operation_workCenterId_idx" ON "item_method_operation" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "item_method_operation_inspectionChecklistId_idx" ON "item_method_operation" USING btree ("inspection_checklist_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_method_item_version_unique" ON "item_method" USING btree ("item_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "item_method_one_active_unique" ON "item_method" USING btree ("item_id") WHERE "item_method"."status" = 'active';--> statement-breakpoint
CREATE INDEX "item_method_workspaceId_idx" ON "item_method" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_method_changeId_idx" ON "item_method" USING btree ("change_id");--> statement-breakpoint
CREATE INDEX "item_method_activatedBy_idx" ON "item_method" USING btree ("activated_by");--> statement-breakpoint
CREATE INDEX "item_method_createdBy_idx" ON "item_method" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "item_operation_parameter_operation_key_unique" ON "item_operation_parameter" USING btree ("operation_id",lower("key"));--> statement-breakpoint
CREATE INDEX "item_operation_parameter_workspaceId_idx" ON "item_operation_parameter" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_operation_step_operation_position_idx" ON "item_operation_step" USING btree ("operation_id","position");--> statement-breakpoint
CREATE INDEX "item_operation_step_workspaceId_idx" ON "item_operation_step" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "item_operation_tool_operation_tool_unique" ON "item_operation_tool" USING btree ("operation_id","tool_item_id");--> statement-breakpoint
CREATE INDEX "item_operation_tool_toolItemId_idx" ON "item_operation_tool" USING btree ("tool_item_id");--> statement-breakpoint
CREATE INDEX "item_operation_tool_workspaceId_idx" ON "item_operation_tool" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_settings_updatedBy_idx" ON "item_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "item_supersession_predecessor_unique" ON "item_supersession" USING btree ("predecessor_item_id");--> statement-breakpoint
CREATE INDEX "item_supersession_workspaceId_idx" ON "item_supersession" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_supersession_successorItemId_idx" ON "item_supersession" USING btree ("successor_item_id");--> statement-breakpoint
CREATE INDEX "item_supersession_createdBy_idx" ON "item_supersession" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "item_workspace_number_revision_kind_unique" ON "item" USING btree ("workspace_id",lower("number"),"revision","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "item_current_revision_unique" ON "item" USING btree ("workspace_id",lower("number"),"kind") WHERE "item"."is_current_revision";--> statement-breakpoint
CREATE INDEX "item_workspace_number_idx" ON "item" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX "item_workspace_current_idx" ON "item" USING btree ("workspace_id","is_current_revision","created_at");--> statement-breakpoint
CREATE INDEX "item_categoryId_idx" ON "item" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "item_unitId_idx" ON "item" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "item_createdByChangeId_idx" ON "item" USING btree ("created_by_change_id");--> statement-breakpoint
CREATE INDEX "item_releasedBy_idx" ON "item" USING btree ("released_by");--> statement-breakpoint
CREATE INDEX "item_createdBy_idx" ON "item" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "item_updatedBy_idx" ON "item" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "module_sample_record_unique_idx" ON "module_sample_record" USING btree ("workspace_id","app_key","record_type","record_id");--> statement-breakpoint
CREATE INDEX "module_sample_record_createdBy_idx" ON "module_sample_record" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "record_attachment_object_key_idx" ON "record_attachment" USING btree ("object_key");--> statement-breakpoint
CREATE INDEX "record_attachment_record_idx" ON "record_attachment" USING btree ("workspace_id","record_type","record_id","created_at");--> statement-breakpoint
CREATE INDEX "record_attachment_workspace_created_idx" ON "record_attachment" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "record_attachment_created_by_idx" ON "record_attachment" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "record_comment_record_idx" ON "record_comment" USING btree ("workspace_id","record_type","record_id","created_at");--> statement-breakpoint
CREATE INDEX "record_comment_user_idx" ON "record_comment" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "record_field_definition_key_idx" ON "record_field_definition" USING btree ("workspace_id","record_type","key");--> statement-breakpoint
CREATE INDEX "record_field_definition_created_by_idx" ON "record_field_definition" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "record_field_value_definition_idx" ON "record_field_value" USING btree ("definition_id");--> statement-breakpoint
CREATE INDEX "record_field_value_workspace_idx" ON "record_field_value" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "record_field_value_updated_by_idx" ON "record_field_value" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "record_file_model_queue_idx" ON "record_file_model" USING btree ("requested_at") WHERE "record_file_model"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "record_file_model_workspace_idx" ON "record_file_model" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "record_file_model_web_key_idx" ON "record_file_model" USING btree ("web_key") WHERE "record_file_model"."web_key" is not null;--> statement-breakpoint
CREATE INDEX "record_file_model_poster_key_idx" ON "record_file_model" USING btree ("poster_key") WHERE "record_file_model"."poster_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "record_tag_record_name_idx" ON "record_tag" USING btree ("record_type","record_id",lower("name"));--> statement-breakpoint
CREATE INDEX "record_tag_workspace_type_idx" ON "record_tag" USING btree ("workspace_id","record_type");--> statement-breakpoint
CREATE INDEX "record_tag_created_by_idx" ON "record_tag" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "task_item_itemId_idx" ON "task_item" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "task_item_workspaceId_idx" ON "task_item" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "task_item_unitId_idx" ON "task_item" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "task_item_createdBy_idx" ON "task_item" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "workspace_automation_rule_trigger_idx" ON "workspace_automation_rule" USING btree ("workspace_id","enabled","trigger_type");--> statement-breakpoint
CREATE INDEX "workspace_automation_rule_createdBy_idx" ON "workspace_automation_rule" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "workspace_automation_rule_updatedBy_idx" ON "workspace_automation_rule" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "workspace_automation_run_rule_idx" ON "workspace_automation_run" USING btree ("rule_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "workspace_automation_run_workspace_idx" ON "workspace_automation_run" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "workspace_automation_run_created_idx" ON "workspace_automation_run" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "workspace_restore_requester_idx" ON "workspace_restore" USING btree ("requested_by","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "workspace_restore_running_idx" ON "workspace_restore" USING btree ("heartbeat_at") WHERE "workspace_restore"."status" = 'running';--> statement-breakpoint
CREATE INDEX "workspace_restore_workspaceId_idx" ON "workspace_restore" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "quality_issue_line_itemId_idx" ON "quality_issue_line" USING btree ("item_id");