CREATE TABLE "inventory_document_line_lot" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"line_id" text NOT NULL,
	"lot_id" text,
	"lot_number" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"corrected_quantity" numeric(18, 6),
	"expires_on" date,
	"manufactured_on" date,
	"supplier_lot" text,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"override_reason" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_document_line_lot_quantity_check" CHECK ("inventory_document_line_lot"."quantity" > 0 and ("inventory_document_line_lot"."corrected_quantity" is null or "inventory_document_line_lot"."corrected_quantity" >= 0))
);
--> statement-breakpoint
CREATE TABLE "item_lot_settings" (
	"item_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"shelf_life_mode" text DEFAULT 'none' NOT NULL,
	"shelf_life_days" integer,
	"expired_policy" text,
	"near_expiry_days" integer,
	"own_numbers" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_lot_settings_shelf_check" CHECK ("item_lot_settings"."shelf_life_mode" in ('none', 'fixed', 'on_receipt') and ("item_lot_settings"."shelf_life_mode" <> 'fixed' or "item_lot_settings"."shelf_life_days" is not null) and ("item_lot_settings"."shelf_life_days" is null or "item_lot_settings"."shelf_life_days" > 0)),
	CONSTRAINT "item_lot_settings_policy_check" CHECK (("item_lot_settings"."expired_policy" is null or "item_lot_settings"."expired_policy" in ('block', 'block_with_reason', 'warn')) and ("item_lot_settings"."near_expiry_days" is null or "item_lot_settings"."near_expiry_days" between 0 and 3650))
);
--> statement-breakpoint
CREATE TABLE "inventory_lot_hold" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"lot_id" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_id" text,
	"reason" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	"release_note" text,
	CONSTRAINT "inventory_lot_hold_source_check" CHECK ("inventory_lot_hold"."source" in ('manual', 'recall', 'quality', 'inspection'))
);
--> statement-breakpoint
CREATE TABLE "inventory_lot_link" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"parent_lot_id" text NOT NULL,
	"child_lot_id" text NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"work_order_id" text,
	"document_id" text,
	"undone_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_lot_link_values_check" CHECK ("inventory_lot_link"."parent_lot_id" <> "inventory_lot_link"."child_lot_id" and "inventory_lot_link"."quantity" > 0 and "inventory_lot_link"."kind" in ('split', 'merge', 'consumed'))
);
--> statement-breakpoint
CREATE TABLE "inventory_lot_property" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_lot_property_type_check" CHECK ("inventory_lot_property"."type" in ('text', 'number', 'date', 'select', 'boolean'))
);
--> statement-breakpoint
CREATE TABLE "lot_recall_lot" (
	"recall_id" text NOT NULL,
	"lot_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"root" boolean DEFAULT false NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "lot_recall_lot_pk" PRIMARY KEY("recall_id","lot_id")
);
--> statement-breakpoint
CREATE TABLE "lot_recall" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"task_id" text,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lot_recall_status_check" CHECK ("lot_recall"."status" in ('open', 'closed'))
);
--> statement-breakpoint
CREATE TABLE "lot_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"expired_policy" text DEFAULT 'block' NOT NULL,
	"near_expiry_days" integer DEFAULT 30 NOT NULL,
	"recall_project_id" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lot_settings_values_check" CHECK ("lot_settings"."expired_policy" in ('block', 'block_with_reason', 'warn') and "lot_settings"."near_expiry_days" between 0 and 3650)
);
--> statement-breakpoint
CREATE TABLE "inventory_lot" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"number" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"manufactured_on" date,
	"expires_on" date,
	"supplier_lot" text,
	"supplier_name" text,
	"properties" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"source_document_id" text,
	"work_order_id" text,
	"expiry_notice_on" date,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_lot_kind_check" CHECK ("inventory_lot"."kind" in ('batch', 'serial')),
	CONSTRAINT "inventory_lot_status_check" CHECK ("inventory_lot"."status" in ('available', 'on_hold', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "production_reason" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_reason_kind_check" CHECK ("production_reason"."kind" in ('scrap', 'rework'))
);
--> statement-breakpoint
CREATE TABLE "production_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"default_project_id" text,
	"default_site_id" text,
	"finish_short" text DEFAULT 'block' NOT NULL,
	"start_early" text DEFAULT 'block' NOT NULL,
	"over_completion_tolerance_pct" numeric(7, 3) DEFAULT '0' NOT NULL,
	"over_completion_within" text DEFAULT 'warn' NOT NULL,
	"over_issue_tolerance_pct" numeric(7, 3) DEFAULT '0' NOT NULL,
	"over_issue_within" text DEFAULT 'warn' NOT NULL,
	"auto_finish" boolean DEFAULT false NOT NULL,
	"require_tracked_scan" boolean DEFAULT false NOT NULL,
	"require_record_review" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "production_settings_modes_check" CHECK ("production_settings"."finish_short" in ('block', 'warn') and "production_settings"."start_early" in ('block', 'warn') and "production_settings"."over_completion_within" in ('warn', 'silent') and "production_settings"."over_issue_within" in ('warn', 'silent')),
	CONSTRAINT "production_settings_tolerance_check" CHECK ("production_settings"."over_completion_tolerance_pct" between 0 and 100 and "production_settings"."over_issue_tolerance_pct" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "production_status_column" (
	"project_id" text NOT NULL,
	"status" text NOT NULL,
	"column_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	CONSTRAINT "production_status_column_pk" PRIMARY KEY("project_id","status"),
	CONSTRAINT "production_status_column_status_check" CHECK ("production_status_column"."status" in ('draft', 'released', 'in_progress', 'paused', 'completed', 'closed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "work_instruction_run" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"version_id" text NOT NULL,
	"operation_id" text,
	"task_id" text,
	"lot_id" text,
	"started_by" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_by" text,
	"finished_at" timestamp with time zone,
	"override_reason" text,
	CONSTRAINT "work_instruction_run_target_check" CHECK (("work_instruction_run"."operation_id" is null) <> ("work_instruction_run"."task_id" is null))
);
--> statement-breakpoint
CREATE TABLE "work_instruction_step_record" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"run_id" text NOT NULL,
	"step_id" text NOT NULL,
	"answer" jsonb,
	"passed" boolean,
	"note" text,
	"recorded_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_instruction_step" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"version_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"media" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"video_url" text,
	"check_kind" text,
	"check_label" text,
	"required" boolean DEFAULT false NOT NULL,
	"min" numeric(18, 6),
	"max" numeric(18, 6),
	"unit" text,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_instruction_step_check_check" CHECK ("work_instruction_step"."check_kind" is null or "work_instruction_step"."check_kind" in ('pass_fail', 'number', 'text', 'photo', 'list')),
	CONSTRAINT "work_instruction_step_range_check" CHECK ("work_instruction_step"."min" is null or "work_instruction_step"."max" is null or "work_instruction_step"."min" <= "work_instruction_step"."max")
);
--> statement-breakpoint
CREATE TABLE "work_instruction" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"item_id" text,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_instruction_task" (
	"task_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"instruction_id" text NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_instruction_version" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"instruction_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"note" text,
	"published_by" text,
	"published_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_instruction_version_status_check" CHECK ("work_instruction_version"."status" in ('draft', 'published', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "work_order_cost" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"operation_id" text,
	"kind" text NOT NULL,
	"entry_date" date NOT NULL,
	"amount" numeric(18, 4) NOT NULL,
	"currency" text NOT NULL,
	"quantity" numeric(18, 6),
	"unit_cost" numeric(18, 6),
	"item_id" text,
	"source_type" text NOT NULL,
	"source_id" text,
	"note" text,
	"reverses_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_cost_kind_check" CHECK ("work_order_cost"."kind" in ('labour', 'machine', 'overhead', 'material', 'other', 'output', 'variance', 'write_off')),
	CONSTRAINT "work_order_cost_source_check" CHECK ("work_order_cost"."source_type" in ('time_entry', 'document_line', 'manual', 'close', 'cancel'))
);
--> statement-breakpoint
CREATE TABLE "work_order_operation_dependency" (
	"operation_id" text NOT NULL,
	"depends_on_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	CONSTRAINT "work_order_operation_dependency_pk" PRIMARY KEY("operation_id","depends_on_id"),
	CONSTRAINT "work_order_operation_dependency_self_check" CHECK ("work_order_operation_dependency"."operation_id" <> "work_order_operation_dependency"."depends_on_id")
);
--> statement-breakpoint
CREATE TABLE "work_order_estimate" (
	"work_order_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"currency" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"labour" numeric(18, 4) NOT NULL,
	"machine" numeric(18, 4) NOT NULL,
	"overhead" numeric(18, 4) NOT NULL,
	"material" numeric(18, 4) NOT NULL,
	"incomplete" boolean DEFAULT false NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_order_material" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"operation_id" text,
	"position" integer DEFAULT 0 NOT NULL,
	"item_id" text NOT NULL,
	"quantity_per" numeric(18, 6) NOT NULL,
	"scrap_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"required_quantity" numeric(18, 6) NOT NULL,
	"issued_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"bin_id" text,
	"consume" text DEFAULT 'manual' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_material_values_check" CHECK ("work_order_material"."quantity_per" > 0 and "work_order_material"."scrap_percent" >= 0 and "work_order_material"."scrap_percent" < 100 and "work_order_material"."required_quantity" >= 0 and "work_order_material"."issued_quantity" >= 0),
	CONSTRAINT "work_order_material_consume_check" CHECK ("work_order_material"."consume" in ('manual', 'backflush'))
);
--> statement-breakpoint
CREATE TABLE "work_order_operation" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'process' NOT NULL,
	"process_id" text,
	"work_center_id" text,
	"work_center_text" text,
	"setup_minutes" numeric(12, 3) DEFAULT '0' NOT NULL,
	"run_minutes" numeric(12, 4) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"target_quantity" numeric(18, 6) NOT NULL,
	"good_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"scrapped_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"reworked_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"assignee_id" text,
	"dispatch_rank" double precision,
	"instruction" text,
	"tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parameters" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"inspection_checklist_id" text,
	"instruction_version_id" text,
	"instruction_required" boolean DEFAULT false NOT NULL,
	"rework_of_id" text,
	"method_operation_id" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"finished_by" text,
	"short_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_operation_type_check" CHECK ("work_order_operation"."type" in ('process', 'assembly', 'inspection')),
	CONSTRAINT "work_order_operation_status_check" CHECK ("work_order_operation"."status" in ('waiting', 'ready', 'in_progress', 'paused', 'done', 'cancelled')),
	CONSTRAINT "work_order_operation_values_check" CHECK ("work_order_operation"."setup_minutes" >= 0 and "work_order_operation"."run_minutes" >= 0 and "work_order_operation"."target_quantity" > 0 and "work_order_operation"."good_quantity" >= 0 and "work_order_operation"."scrapped_quantity" >= 0 and "work_order_operation"."reworked_quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "work_order_quantity" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"reason_id" text,
	"lot_id" text,
	"note" text,
	"reverses_id" text,
	"recorded_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_quantity_values_check" CHECK ("work_order_quantity"."quantity" <> 0 and "work_order_quantity"."kind" in ('good', 'scrap', 'rework') and ("work_order_quantity"."reverses_id" is null or "work_order_quantity"."quantity" < 0))
);
--> statement-breakpoint
CREATE TABLE "work_order_record" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"correction_reason" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"confirmed_by" text,
	"confirmed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_record_status_check" CHECK ("work_order_record"."status" in ('draft', 'reviewed', 'confirmed', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "work_order_step_record" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"step_id" text NOT NULL,
	"lot_id" text,
	"answer" jsonb NOT NULL,
	"passed" boolean,
	"note" text,
	"recorded_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_order_step" (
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
	CONSTRAINT "work_order_step_kind_check" CHECK ("work_order_step"."kind" in ('pass_fail', 'number', 'text', 'photo', 'list'))
);
--> statement-breakpoint
CREATE TABLE "work_order" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"task_id" text NOT NULL,
	"item_id" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"paused_from" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"scrap_allowance" numeric(18, 6) DEFAULT '0' NOT NULL,
	"completed_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"scrapped_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"received_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"start_date" date,
	"due_date" date,
	"site_id" text,
	"output_bin_id" text,
	"parent_work_order_id" text,
	"method_id" text,
	"method_version" integer,
	"method_copied_at" timestamp with time zone,
	"reference" text,
	"customer_name" text,
	"notes" text,
	"released_by" text,
	"released_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_by" text,
	"completed_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_status_check" CHECK ("work_order"."status" in ('draft', 'released', 'in_progress', 'paused', 'completed', 'closed', 'cancelled') and ("work_order"."status" = 'paused') = ("work_order"."paused_from" is not null)),
	CONSTRAINT "work_order_priority_check" CHECK ("work_order"."priority" in ('low', 'normal', 'high', 'urgent')),
	CONSTRAINT "work_order_quantity_check" CHECK ("work_order"."quantity" > 0 and "work_order"."scrap_allowance" >= 0 and "work_order"."completed_quantity" >= 0 and "work_order"."scrapped_quantity" >= 0 and "work_order"."received_quantity" >= 0),
	CONSTRAINT "work_order_dates_check" CHECK ("work_order"."start_date" is null or "work_order"."due_date" is null or "work_order"."start_date" <= "work_order"."due_date")
);
--> statement-breakpoint
CREATE TABLE "work_order_unit" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"lot_id" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_unit_status_check" CHECK ("work_order_unit"."status" in ('planned', 'in_progress', 'completed', 'scrapped'))
);
--> statement-breakpoint
ALTER TABLE "inventory_document" DROP CONSTRAINT "inventory_document_kind_check";--> statement-breakpoint
ALTER TABLE "inventory_ledger" DROP CONSTRAINT "inventory_ledger_entry_type_check";--> statement-breakpoint
ALTER TABLE "item_cost" DROP CONSTRAINT "item_cost_source_check";--> statement-breakpoint
DROP INDEX "inventory_balance_item_site_bin_unique";--> statement-breakpoint
DROP INDEX "inventory_count_line_unique";--> statement-breakpoint
ALTER TABLE "inspection_run" ADD COLUMN "operation_id" text;--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD COLUMN "lot_id" text;--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD COLUMN "lot_key" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD COLUMN "lot_id" text;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD COLUMN "lot_key" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD COLUMN "lot_id" text;--> statement-breakpoint
ALTER TABLE "item_method_line" ADD COLUMN "consume" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD COLUMN "work_instruction_id" text;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD COLUMN "work_instruction_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD COLUMN "lot_id" text;--> statement-breakpoint
ALTER TABLE "time_entry" ADD COLUMN "operation_id" text;--> statement-breakpoint
ALTER TABLE "time_entry" ADD COLUMN "work_kind" text;--> statement-breakpoint
ALTER TABLE "time_entry" ADD COLUMN "work_center_id" text;--> statement-breakpoint
ALTER TABLE "inventory_document_line_lot" ADD CONSTRAINT "inventory_document_line_lot_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line_lot" ADD CONSTRAINT "inventory_document_line_lot_line_id_inventory_document_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."inventory_document_line"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line_lot" ADD CONSTRAINT "inventory_document_line_lot_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_lot_settings" ADD CONSTRAINT "item_lot_settings_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_lot_settings" ADD CONSTRAINT "item_lot_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_lot_settings" ADD CONSTRAINT "item_lot_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_hold" ADD CONSTRAINT "inventory_lot_hold_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_hold" ADD CONSTRAINT "inventory_lot_hold_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_hold" ADD CONSTRAINT "inventory_lot_hold_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_hold" ADD CONSTRAINT "inventory_lot_hold_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_link" ADD CONSTRAINT "inventory_lot_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_link" ADD CONSTRAINT "inventory_lot_link_parent_lot_id_inventory_lot_id_fk" FOREIGN KEY ("parent_lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_link" ADD CONSTRAINT "inventory_lot_link_child_lot_id_inventory_lot_id_fk" FOREIGN KEY ("child_lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_link" ADD CONSTRAINT "inventory_lot_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_property" ADD CONSTRAINT "inventory_lot_property_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot_property" ADD CONSTRAINT "inventory_lot_property_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_recall_lot" ADD CONSTRAINT "lot_recall_lot_recall_id_lot_recall_id_fk" FOREIGN KEY ("recall_id") REFERENCES "public"."lot_recall"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_recall_lot" ADD CONSTRAINT "lot_recall_lot_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_recall_lot" ADD CONSTRAINT "lot_recall_lot_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_recall" ADD CONSTRAINT "lot_recall_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_recall" ADD CONSTRAINT "lot_recall_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_recall" ADD CONSTRAINT "lot_recall_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_recall" ADD CONSTRAINT "lot_recall_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_settings" ADD CONSTRAINT "lot_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_settings" ADD CONSTRAINT "lot_settings_recall_project_id_project_id_fk" FOREIGN KEY ("recall_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "lot_settings" ADD CONSTRAINT "lot_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot" ADD CONSTRAINT "inventory_lot_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot" ADD CONSTRAINT "inventory_lot_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_lot" ADD CONSTRAINT "inventory_lot_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_reason" ADD CONSTRAINT "production_reason_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_default_project_id_project_id_fk" FOREIGN KEY ("default_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_default_site_id_site_id_fk" FOREIGN KEY ("default_site_id") REFERENCES "public"."site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_status_column" ADD CONSTRAINT "production_status_column_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_status_column" ADD CONSTRAINT "production_status_column_column_id_column_id_fk" FOREIGN KEY ("column_id") REFERENCES "public"."column"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "production_status_column" ADD CONSTRAINT "production_status_column_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_run" ADD CONSTRAINT "work_instruction_run_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_run" ADD CONSTRAINT "work_instruction_run_version_id_work_instruction_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."work_instruction_version"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_run" ADD CONSTRAINT "work_instruction_run_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_run" ADD CONSTRAINT "work_instruction_run_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_run" ADD CONSTRAINT "work_instruction_run_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_run" ADD CONSTRAINT "work_instruction_run_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_run" ADD CONSTRAINT "work_instruction_run_finished_by_user_id_fk" FOREIGN KEY ("finished_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_step_record" ADD CONSTRAINT "work_instruction_step_record_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_step_record" ADD CONSTRAINT "work_instruction_step_record_run_id_work_instruction_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."work_instruction_run"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_step_record" ADD CONSTRAINT "work_instruction_step_record_step_id_work_instruction_step_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."work_instruction_step"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_step_record" ADD CONSTRAINT "work_instruction_step_record_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_step" ADD CONSTRAINT "work_instruction_step_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_step" ADD CONSTRAINT "work_instruction_step_version_id_work_instruction_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."work_instruction_version"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction" ADD CONSTRAINT "work_instruction_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction" ADD CONSTRAINT "work_instruction_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction" ADD CONSTRAINT "work_instruction_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_task" ADD CONSTRAINT "work_instruction_task_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_task" ADD CONSTRAINT "work_instruction_task_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_task" ADD CONSTRAINT "work_instruction_task_instruction_id_work_instruction_id_fk" FOREIGN KEY ("instruction_id") REFERENCES "public"."work_instruction"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_task" ADD CONSTRAINT "work_instruction_task_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_version" ADD CONSTRAINT "work_instruction_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_version" ADD CONSTRAINT "work_instruction_version_instruction_id_work_instruction_id_fk" FOREIGN KEY ("instruction_id") REFERENCES "public"."work_instruction"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_version" ADD CONSTRAINT "work_instruction_version_published_by_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_instruction_version" ADD CONSTRAINT "work_instruction_version_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD CONSTRAINT "work_order_cost_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD CONSTRAINT "work_order_cost_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD CONSTRAINT "work_order_cost_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD CONSTRAINT "work_order_cost_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD CONSTRAINT "work_order_cost_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD CONSTRAINT "work_order_cost_reverses_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."work_order_cost"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_operation_dependency" ADD CONSTRAINT "work_order_operation_dependency_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation_dependency" ADD CONSTRAINT "work_order_operation_dependency_depends_on_id_work_order_operation_id_fk" FOREIGN KEY ("depends_on_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation_dependency" ADD CONSTRAINT "work_order_operation_dependency_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_estimate" ADD CONSTRAINT "work_order_estimate_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_estimate" ADD CONSTRAINT "work_order_estimate_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_material" ADD CONSTRAINT "work_order_material_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_process_id_process_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."process"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_inspection_checklist_id_inspection_checklist_id_fk" FOREIGN KEY ("inspection_checklist_id") REFERENCES "public"."inspection_checklist"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_instruction_version_id_work_instruction_version_id_fk" FOREIGN KEY ("instruction_version_id") REFERENCES "public"."work_instruction_version"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_finished_by_user_id_fk" FOREIGN KEY ("finished_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_rework_of_id_fk" FOREIGN KEY ("rework_of_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_quantity" ADD CONSTRAINT "work_order_quantity_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_quantity" ADD CONSTRAINT "work_order_quantity_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_quantity" ADD CONSTRAINT "work_order_quantity_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_quantity" ADD CONSTRAINT "work_order_quantity_reason_id_production_reason_id_fk" FOREIGN KEY ("reason_id") REFERENCES "public"."production_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_quantity" ADD CONSTRAINT "work_order_quantity_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_quantity" ADD CONSTRAINT "work_order_quantity_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_quantity" ADD CONSTRAINT "work_order_quantity_reverses_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."work_order_quantity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_order_record" ADD CONSTRAINT "work_order_record_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_record" ADD CONSTRAINT "work_order_record_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_record" ADD CONSTRAINT "work_order_record_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_record" ADD CONSTRAINT "work_order_record_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_record" ADD CONSTRAINT "work_order_record_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_step_record" ADD CONSTRAINT "work_order_step_record_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_step_record" ADD CONSTRAINT "work_order_step_record_step_id_work_order_step_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."work_order_step"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_step_record" ADD CONSTRAINT "work_order_step_record_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_step_record" ADD CONSTRAINT "work_order_step_record_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_step" ADD CONSTRAINT "work_order_step_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_step" ADD CONSTRAINT "work_order_step_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_output_bin_id_register_item_id_fk" FOREIGN KEY ("output_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_method_id_item_method_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."item_method"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_completed_by_user_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_parent_work_order_id_fk" FOREIGN KEY ("parent_work_order_id") REFERENCES "public"."work_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_unit" ADD CONSTRAINT "work_order_unit_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_unit" ADD CONSTRAINT "work_order_unit_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_unit" ADD CONSTRAINT "work_order_unit_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_document_line_lot_unique" ON "inventory_document_line_lot" USING btree ("line_id",lower("lot_number"));--> statement-breakpoint
CREATE INDEX "inventory_document_line_lot_lotId_idx" ON "inventory_document_line_lot" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_lot_workspaceId_idx" ON "inventory_document_line_lot" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_lot_settings_workspaceId_idx" ON "item_lot_settings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_lot_settings_updatedBy_idx" ON "item_lot_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "inventory_lot_hold_lot_idx" ON "inventory_lot_hold" USING btree ("lot_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_lot_hold_open_source_unique" ON "inventory_lot_hold" USING btree ("lot_id","source","source_id") WHERE "inventory_lot_hold"."released_at" is null and "inventory_lot_hold"."source_id" is not null;--> statement-breakpoint
CREATE INDEX "inventory_lot_hold_source_idx" ON "inventory_lot_hold" USING btree ("source","source_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_hold_workspaceId_idx" ON "inventory_lot_hold" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_hold_createdBy_idx" ON "inventory_lot_hold" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "inventory_lot_hold_releasedBy_idx" ON "inventory_lot_hold" USING btree ("released_by");--> statement-breakpoint
CREATE INDEX "inventory_lot_link_parent_idx" ON "inventory_lot_link" USING btree ("parent_lot_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_link_child_idx" ON "inventory_lot_link" USING btree ("child_lot_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_link_workOrderId_idx" ON "inventory_lot_link" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_link_documentId_idx" ON "inventory_lot_link" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_link_workspaceId_idx" ON "inventory_lot_link" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_link_createdBy_idx" ON "inventory_lot_link" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_lot_property_item_label_unique" ON "inventory_lot_property" USING btree ("item_id",lower("label"));--> statement-breakpoint
CREATE INDEX "inventory_lot_property_workspaceId_idx" ON "inventory_lot_property" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "lot_recall_lot_lotId_idx" ON "lot_recall_lot" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "lot_recall_lot_workspaceId_idx" ON "lot_recall_lot" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "lot_recall_workspace_number_unique" ON "lot_recall" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "lot_recall_workspace_created_idx" ON "lot_recall" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "lot_recall_taskId_idx" ON "lot_recall" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "lot_recall_closedBy_idx" ON "lot_recall" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX "lot_recall_createdBy_idx" ON "lot_recall" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "lot_settings_recallProjectId_idx" ON "lot_settings" USING btree ("recall_project_id");--> statement-breakpoint
CREATE INDEX "lot_settings_updatedBy_idx" ON "lot_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_lot_item_number_unique" ON "inventory_lot" USING btree ("item_id",lower("number"));--> statement-breakpoint
CREATE INDEX "inventory_lot_workspace_created_idx" ON "inventory_lot" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "inventory_lot_workspace_number_idx" ON "inventory_lot" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "inventory_lot_workspace_status_expires_idx" ON "inventory_lot" USING btree ("workspace_id","status","expires_on");--> statement-breakpoint
CREATE INDEX "inventory_lot_sourceDocumentId_idx" ON "inventory_lot" USING btree ("source_document_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_workOrderId_idx" ON "inventory_lot" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "inventory_lot_createdBy_idx" ON "inventory_lot" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "production_reason_workspace_name_unique" ON "production_reason" USING btree ("workspace_id","kind",lower("name"));--> statement-breakpoint
CREATE INDEX "production_settings_defaultProjectId_idx" ON "production_settings" USING btree ("default_project_id");--> statement-breakpoint
CREATE INDEX "production_settings_defaultSiteId_idx" ON "production_settings" USING btree ("default_site_id");--> statement-breakpoint
CREATE INDEX "production_settings_updatedBy_idx" ON "production_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "production_status_column_columnId_idx" ON "production_status_column" USING btree ("column_id");--> statement-breakpoint
CREATE INDEX "production_status_column_workspaceId_idx" ON "production_status_column" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_instruction_run_versionId_idx" ON "work_instruction_run" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "work_instruction_run_operationId_idx" ON "work_instruction_run" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "work_instruction_run_taskId_idx" ON "work_instruction_run" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "work_instruction_run_lotId_idx" ON "work_instruction_run" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "work_instruction_run_workspaceId_idx" ON "work_instruction_run" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_instruction_run_startedBy_idx" ON "work_instruction_run" USING btree ("started_by");--> statement-breakpoint
CREATE INDEX "work_instruction_run_finishedBy_idx" ON "work_instruction_run" USING btree ("finished_by");--> statement-breakpoint
CREATE INDEX "work_instruction_step_record_run_idx" ON "work_instruction_step_record" USING btree ("run_id","recorded_at");--> statement-breakpoint
CREATE INDEX "work_instruction_step_record_stepId_idx" ON "work_instruction_step_record" USING btree ("step_id");--> statement-breakpoint
CREATE INDEX "work_instruction_step_record_workspaceId_idx" ON "work_instruction_step_record" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_instruction_step_record_recordedBy_idx" ON "work_instruction_step_record" USING btree ("recorded_by");--> statement-breakpoint
CREATE INDEX "work_instruction_step_version_position_idx" ON "work_instruction_step" USING btree ("version_id","position");--> statement-breakpoint
CREATE INDEX "work_instruction_step_workspaceId_idx" ON "work_instruction_step" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_instruction_workspace_number_unique" ON "work_instruction" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "work_instruction_workspace_created_idx" ON "work_instruction" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "work_instruction_itemId_idx" ON "work_instruction" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "work_instruction_createdBy_idx" ON "work_instruction" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "work_instruction_task_instructionId_idx" ON "work_instruction_task" USING btree ("instruction_id");--> statement-breakpoint
CREATE INDEX "work_instruction_task_workspaceId_idx" ON "work_instruction_task" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_instruction_task_createdBy_idx" ON "work_instruction_task" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "work_instruction_version_unique" ON "work_instruction_version" USING btree ("instruction_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "work_instruction_version_live_unique" ON "work_instruction_version" USING btree ("instruction_id","status") WHERE "work_instruction_version"."status" <> 'archived';--> statement-breakpoint
CREATE INDEX "work_instruction_version_workspaceId_idx" ON "work_instruction_version" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_instruction_version_publishedBy_idx" ON "work_instruction_version" USING btree ("published_by");--> statement-breakpoint
CREATE INDEX "work_instruction_version_createdBy_idx" ON "work_instruction_version" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "work_order_cost_order_idx" ON "work_order_cost" USING btree ("work_order_id","created_at");--> statement-breakpoint
CREATE INDEX "work_order_cost_source_idx" ON "work_order_cost" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "work_order_cost_workspace_date_idx" ON "work_order_cost" USING btree ("workspace_id","entry_date");--> statement-breakpoint
CREATE INDEX "work_order_cost_operationId_idx" ON "work_order_cost" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "work_order_cost_itemId_idx" ON "work_order_cost" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "work_order_cost_createdBy_idx" ON "work_order_cost" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "work_order_cost_reverses_unique" ON "work_order_cost" USING btree ("reverses_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_dependency_dependsOn_idx" ON "work_order_operation_dependency" USING btree ("depends_on_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_dependency_workspaceId_idx" ON "work_order_operation_dependency" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_order_estimate_workspaceId_idx" ON "work_order_estimate" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_order_material_order_position_idx" ON "work_order_material" USING btree ("work_order_id","position");--> statement-breakpoint
CREATE INDEX "work_order_material_itemId_idx" ON "work_order_material" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "work_order_material_operationId_idx" ON "work_order_material" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "work_order_material_binId_idx" ON "work_order_material" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX "work_order_material_workspaceId_idx" ON "work_order_material" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_order_position_idx" ON "work_order_operation" USING btree ("work_order_id","position");--> statement-breakpoint
CREATE INDEX "work_order_operation_queue_idx" ON "work_order_operation" USING btree ("workspace_id","work_center_id","status","dispatch_rank");--> statement-breakpoint
CREATE INDEX "work_order_operation_assignee_idx" ON "work_order_operation" USING btree ("assignee_id","status");--> statement-breakpoint
CREATE INDEX "work_order_operation_workCenterId_idx" ON "work_order_operation" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_processId_idx" ON "work_order_operation" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_checklist_idx" ON "work_order_operation" USING btree ("inspection_checklist_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_instruction_idx" ON "work_order_operation" USING btree ("instruction_version_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_reworkOfId_idx" ON "work_order_operation" USING btree ("rework_of_id");--> statement-breakpoint
CREATE INDEX "work_order_operation_finishedBy_idx" ON "work_order_operation" USING btree ("finished_by");--> statement-breakpoint
CREATE INDEX "work_order_quantity_operation_idx" ON "work_order_quantity" USING btree ("operation_id","recorded_at");--> statement-breakpoint
CREATE INDEX "work_order_quantity_order_idx" ON "work_order_quantity" USING btree ("work_order_id","recorded_at");--> statement-breakpoint
CREATE INDEX "work_order_quantity_workspace_recorded_idx" ON "work_order_quantity" USING btree ("workspace_id","recorded_at");--> statement-breakpoint
CREATE INDEX "work_order_quantity_reasonId_idx" ON "work_order_quantity" USING btree ("reason_id");--> statement-breakpoint
CREATE INDEX "work_order_quantity_lotId_idx" ON "work_order_quantity" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "work_order_quantity_recordedBy_idx" ON "work_order_quantity" USING btree ("recorded_by");--> statement-breakpoint
CREATE UNIQUE INDEX "work_order_quantity_reverses_unique" ON "work_order_quantity" USING btree ("reverses_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_order_record_version_unique" ON "work_order_record" USING btree ("work_order_id","version");--> statement-breakpoint
CREATE INDEX "work_order_record_workspaceId_idx" ON "work_order_record" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_order_record_reviewedBy_idx" ON "work_order_record" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX "work_order_record_confirmedBy_idx" ON "work_order_record" USING btree ("confirmed_by");--> statement-breakpoint
CREATE INDEX "work_order_record_createdBy_idx" ON "work_order_record" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "work_order_step_record_step_idx" ON "work_order_step_record" USING btree ("step_id","recorded_at");--> statement-breakpoint
CREATE INDEX "work_order_step_record_lotId_idx" ON "work_order_step_record" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "work_order_step_record_workspaceId_idx" ON "work_order_step_record" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_order_step_record_recordedBy_idx" ON "work_order_step_record" USING btree ("recorded_by");--> statement-breakpoint
CREATE INDEX "work_order_step_operation_position_idx" ON "work_order_step" USING btree ("operation_id","position");--> statement-breakpoint
CREATE INDEX "work_order_step_workspaceId_idx" ON "work_order_step" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_order_workspace_number_unique" ON "work_order" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE UNIQUE INDEX "work_order_taskId_unique" ON "work_order" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "work_order_workspace_status_due_idx" ON "work_order" USING btree ("workspace_id","status","due_date");--> statement-breakpoint
CREATE INDEX "work_order_workspace_created_idx" ON "work_order" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "work_order_itemId_idx" ON "work_order" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "work_order_siteId_idx" ON "work_order" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "work_order_outputBinId_idx" ON "work_order" USING btree ("output_bin_id");--> statement-breakpoint
CREATE INDEX "work_order_parentWorkOrderId_idx" ON "work_order" USING btree ("parent_work_order_id");--> statement-breakpoint
CREATE INDEX "work_order_methodId_idx" ON "work_order" USING btree ("method_id");--> statement-breakpoint
CREATE INDEX "work_order_releasedBy_idx" ON "work_order" USING btree ("released_by");--> statement-breakpoint
CREATE INDEX "work_order_completedBy_idx" ON "work_order" USING btree ("completed_by");--> statement-breakpoint
CREATE INDEX "work_order_closedBy_idx" ON "work_order" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX "work_order_cancelledBy_idx" ON "work_order" USING btree ("cancelled_by");--> statement-breakpoint
CREATE INDEX "work_order_createdBy_idx" ON "work_order" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "work_order_unit_lotId_unique" ON "work_order_unit" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "work_order_unit_order_position_idx" ON "work_order_unit" USING btree ("work_order_id","position");--> statement-breakpoint
CREATE INDEX "work_order_unit_workspaceId_idx" ON "work_order_unit" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD CONSTRAINT "inventory_balance_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD CONSTRAINT "inventory_count_line_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD CONSTRAINT "item_method_operation_work_instruction_id_work_instruction_id_fk" FOREIGN KEY ("work_instruction_id") REFERENCES "public"."work_instruction"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "inspection_run_operationId_idx" ON "inspection_run" USING btree ("operation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_balance_item_site_bin_lot_unique" ON "inventory_balance" USING btree ("item_id","site_id","bin_key","lot_key");--> statement-breakpoint
CREATE INDEX "inventory_balance_lotId_idx" ON "inventory_balance" USING btree ("lot_id") WHERE "inventory_balance"."lot_id" is not null;--> statement-breakpoint
CREATE INDEX "inventory_count_line_lotId_idx" ON "inventory_count_line" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "inventory_ledger_lot_created_idx" ON "inventory_ledger" USING btree ("lot_id","created_at","entry_number") WHERE "inventory_ledger"."lot_id" is not null;--> statement-breakpoint
CREATE INDEX "item_method_operation_workInstructionId_idx" ON "item_method_operation" USING btree ("work_instruction_id");--> statement-breakpoint
CREATE INDEX "quality_issue_line_lotId_idx" ON "quality_issue_line" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "time_entry_operationId_idx" ON "time_entry" USING btree ("operation_id") WHERE "time_entry"."operation_id" is not null;--> statement-breakpoint
CREATE INDEX "time_entry_workCenterId_idx" ON "time_entry" USING btree ("work_center_id") WHERE "time_entry"."work_center_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "time_entry_open_machine_unique" ON "time_entry" USING btree ("work_center_id") WHERE "time_entry"."work_kind" = 'machine' and "time_entry"."end_time" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_count_line_unique" ON "inventory_count_line" USING btree ("count_id","item_id","bin_key","lot_key");--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD CONSTRAINT "inventory_balance_lot_key_check" CHECK ("inventory_balance"."lot_key" = coalesce("inventory_balance"."lot_id", ''));--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD CONSTRAINT "inventory_count_line_lot_key_check" CHECK ("inventory_count_line"."lot_key" = coalesce("inventory_count_line"."lot_id", ''));--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_kind_check" CHECK ("inventory_document"."kind" in ('receipt', 'shipment', 'transfer', 'adjustment', 'issue'));--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_entry_type_check" CHECK ("inventory_ledger"."entry_type" in ('receipt', 'shipment', 'move_out', 'move_in', 'adjust_in', 'adjust_out', 'count_in', 'count_out', 'scrap', 'issue', 'issue_return', 'output', 'lot_out', 'lot_in'));--> statement-breakpoint
ALTER TABLE "item_cost" ADD CONSTRAINT "item_cost_source_check" CHECK ("item_cost"."source" in ('manual', 'purchase', 'production'));--> statement-breakpoint
ALTER TABLE "item_method_line" ADD CONSTRAINT "item_method_line_consume_check" CHECK ("item_method_line"."consume" in ('manual', 'backflush'));--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_work_kind_check" CHECK ("time_entry"."work_kind" is null or "time_entry"."work_kind" in ('setup', 'labour', 'machine'));