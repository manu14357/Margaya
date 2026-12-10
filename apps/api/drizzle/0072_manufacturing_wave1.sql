CREATE TABLE "calibration_record" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"register_item_id" text NOT NULL,
	"calibrated_at" timestamp with time zone NOT NULL,
	"result" text NOT NULL,
	"as_found" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"as_left" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"standard_used" text,
	"temperature" double precision,
	"humidity" double precision,
	"performed_by" text,
	"performed_by_text" text,
	"certificate_attachment_id" text,
	"task_id" text,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calibration_record_result_check" CHECK ("calibration_record"."result" in ('pass', 'fail'))
);
--> statement-breakpoint
CREATE TABLE "cost_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"task_id" text,
	"kind" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"user_id" text,
	"entry_date" date NOT NULL,
	"seconds" integer,
	"rate_minor" integer,
	"rate_id" text,
	"amount_minor" bigint NOT NULL,
	"billable" boolean DEFAULT false NOT NULL,
	"bill_rate_minor" integer,
	"bill_rate_id" text,
	"bill_amount_minor" bigint,
	"description" text,
	"reverses_id" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cost_export" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"format" text NOT NULL,
	"row_count" integer NOT NULL,
	"total_minor" bigint NOT NULL,
	"locked_through" date,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cost_rate" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text DEFAULT '' NOT NULL,
	"rate_minor" integer NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"note" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "cost_rate_rate_check" CHECK ("cost_rate"."rate_minor" >= 0),
	CONSTRAINT "cost_rate_range_check" CHECK ("cost_rate"."valid_to" is null or "cost_rate"."valid_to" >= "cost_rate"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "costing_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"lock_date" date,
	"default_billable" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "expense" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"task_id" text,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"entry_date" date NOT NULL,
	"billable" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"submitted_by" text,
	"submitted_at" timestamp DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp,
	"decision_note" text,
	"cost_entry_id" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "expense_amount_check" CHECK ("expense"."amount_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "failure_mode" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'maintenance' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "failure_mode_type_check" CHECK ("failure_mode"."type" in ('maintenance', 'quality', 'operations', 'other'))
);
--> statement-breakpoint
CREATE TABLE "floor_operator" (
	"user_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deactivated_at" timestamp with time zone,
	"removed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "gauge" (
	"register_item_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"gauge_role" text DEFAULT 'working' NOT NULL,
	"calibration_interval_days" integer DEFAULT 180 NOT NULL,
	"last_calibrated_at" timestamp with time zone,
	"last_result" text,
	"next_calibration_due" timestamp with time zone,
	"owner_id" text,
	"due_task_id" text,
	"alerted_due_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gauge_role_check" CHECK ("gauge"."gauge_role" in ('master', 'working')),
	CONSTRAINT "gauge_last_result_check" CHECK ("gauge"."last_result" is null or "gauge"."last_result" in ('pass', 'fail')),
	CONSTRAINT "gauge_interval_check" CHECK ("gauge"."calibration_interval_days" between 1 and 3650)
);
--> statement-breakpoint
CREATE TABLE "maintenance_order" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"task_id" text NOT NULL,
	"number" text NOT NULL,
	"source" text DEFAULT 'reactive' NOT NULL,
	"severity" text DEFAULT 'support_required' NOT NULL,
	"impact" text DEFAULT 'none' NOT NULL,
	"takes_offline" boolean DEFAULT false NOT NULL,
	"work_center_id" text,
	"register_item_id" text,
	"planned_start" timestamp with time zone,
	"planned_end" timestamp with time zone,
	"actual_start" timestamp with time zone,
	"actual_end" timestamp with time zone,
	"suspected_failure_mode_id" text,
	"actual_failure_mode_id" text,
	"plan_id" text,
	"occurrence_date" date,
	"from_floor" boolean DEFAULT false NOT NULL,
	"last_status" text DEFAULT 'open' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_order_source_check" CHECK ("maintenance_order"."source" in ('reactive', 'scheduled', 'quality')),
	CONSTRAINT "maintenance_order_severity_check" CHECK ("maintenance_order"."severity" in ('preventive', 'operator_performed', 'support_required', 'oem_required')),
	CONSTRAINT "maintenance_order_impact_check" CHECK ("maintenance_order"."impact" in ('down', 'planned', 'impact', 'none')),
	CONSTRAINT "maintenance_order_planned_window_check" CHECK ("maintenance_order"."planned_end" is null or "maintenance_order"."planned_start" is null or "maintenance_order"."planned_end" >= "maintenance_order"."planned_start"),
	CONSTRAINT "maintenance_order_actual_window_check" CHECK ("maintenance_order"."actual_end" is null or "maintenance_order"."actual_start" is null or "maintenance_order"."actual_end" >= "maintenance_order"."actual_start")
);
--> statement-breakpoint
CREATE TABLE "maintenance_order_work_center" (
	"order_id" text NOT NULL,
	"work_center_id" text NOT NULL,
	CONSTRAINT "maintenance_order_work_center_order_id_work_center_id_pk" PRIMARY KEY("order_id","work_center_id")
);
--> statement-breakpoint
CREATE TABLE "maintenance_plan" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"project_id" text,
	"work_center_id" text,
	"register_item_id" text,
	"checklist_id" text,
	"assignee_id" text,
	"frequency" text NOT NULL,
	"interval" integer DEFAULT 1 NOT NULL,
	"weekdays" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skip_non_working_days" boolean DEFAULT false NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"estimated_minutes" integer,
	"takes_offline" boolean DEFAULT false NOT NULL,
	"lead_days" integer DEFAULT 0 NOT NULL,
	"parts" text,
	"anchor_date" date NOT NULL,
	"next_due_date" date,
	"last_generated_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_plan_frequency_check" CHECK ("maintenance_plan"."frequency" in ('daily', 'weekly', 'monthly', 'quarterly', 'yearly')),
	CONSTRAINT "maintenance_plan_interval_check" CHECK ("maintenance_plan"."interval" between 1 and 365),
	CONSTRAINT "maintenance_plan_lead_days_check" CHECK ("maintenance_plan"."lead_days" between 0 and 90),
	CONSTRAINT "maintenance_plan_offline_needs_duration_check" CHECK (not "maintenance_plan"."takes_offline" or "maintenance_plan"."estimated_minutes" > 0)
);
--> statement-breakpoint
CREATE TABLE "maintenance_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"request_project_id" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "number_sequence" (
	"workspace_id" text NOT NULL,
	"key" text NOT NULL,
	"prefix" text DEFAULT '' NOT NULL,
	"suffix" text DEFAULT '' NOT NULL,
	"padding" integer DEFAULT 4 NOT NULL,
	"next" bigint DEFAULT 1 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "number_sequence_workspace_id_key_pk" PRIMARY KEY("workspace_id","key"),
	CONSTRAINT "number_sequence_padding_check" CHECK ("number_sequence"."padding" >= 1 AND "number_sequence"."padding" <= 12),
	CONSTRAINT "number_sequence_next_check" CHECK ("number_sequence"."next" >= 1)
);
--> statement-breakpoint
CREATE TABLE "posting_key" (
	"workspace_id" text NOT NULL,
	"key" text NOT NULL,
	"scope" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"user_id" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "posting_key_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
CREATE TABLE "process" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"type" text DEFAULT 'process' NOT NULL,
	"default_time_unit" text DEFAULT 'minutes' NOT NULL,
	"requires_skill" boolean DEFAULT false NOT NULL,
	"skill_policy" text DEFAULT 'block' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "process_type_check" CHECK ("process"."type" in ('process', 'assembly', 'inspection', 'outside')),
	CONSTRAINT "process_default_time_unit_check" CHECK ("process"."default_time_unit" in ('minutes', 'hours')),
	CONSTRAINT "process_skill_policy_check" CHECK ("process"."skill_policy" in ('block', 'warn'))
);
--> statement-breakpoint
CREATE TABLE "process_work_center" (
	"process_id" text NOT NULL,
	"work_center_id" text NOT NULL,
	CONSTRAINT "process_work_center_process_id_work_center_id_pk" PRIMARY KEY("process_id","work_center_id")
);
--> statement-breakpoint
CREATE TABLE "project_budget" (
	"project_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint,
	"minutes" integer,
	"updated_by" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "project_budget_project_id_kind_pk" PRIMARY KEY("project_id","kind"),
	CONSTRAINT "project_budget_amount_check" CHECK ("project_budget"."amount_minor" is null or "project_budget"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quality_action" (
	"task_id" text PRIMARY KEY NOT NULL,
	"issue_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_action_kind_check" CHECK ("quality_action"."kind" in ('containment', 'correction', 'root_cause', 'corrective', 'preventive', 'verification', 'communication'))
);
--> statement-breakpoint
CREATE TABLE "quality_issue_line" (
	"id" text PRIMARY KEY NOT NULL,
	"issue_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"description" text NOT NULL,
	"lot_or_serial" text,
	"quantity" double precision,
	"disposition" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_issue_line_disposition_check" CHECK ("quality_issue_line"."disposition" in ('pending', 'use_as_is', 'rework', 'repair', 'scrap', 'return_to_supplier', 'return_to_customer', 'concession'))
);
--> statement-breakpoint
CREATE TABLE "quality_issue_link" (
	"id" text PRIMARY KEY NOT NULL,
	"issue_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"target_type" text NOT NULL,
	"project_id" text,
	"register_item_id" text,
	"inspection_run_id" text,
	"reference_kind" text,
	"reference_text" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_issue_link_target_check" CHECK (("quality_issue_link"."target_type" = 'project' and "quality_issue_link"."project_id" is not null and "quality_issue_link"."register_item_id" is null and "quality_issue_link"."inspection_run_id" is null and "quality_issue_link"."reference_text" is null)
        or ("quality_issue_link"."target_type" = 'asset' and "quality_issue_link"."register_item_id" is not null and "quality_issue_link"."project_id" is null and "quality_issue_link"."inspection_run_id" is null and "quality_issue_link"."reference_text" is null)
        or ("quality_issue_link"."target_type" = 'inspection_run' and "quality_issue_link"."inspection_run_id" is not null and "quality_issue_link"."project_id" is null and "quality_issue_link"."register_item_id" is null and "quality_issue_link"."reference_text" is null)
        or ("quality_issue_link"."target_type" = 'reference' and "quality_issue_link"."reference_kind" is not null and "quality_issue_link"."reference_text" is not null and "quality_issue_link"."project_id" is null and "quality_issue_link"."register_item_id" is null and "quality_issue_link"."inspection_run_id" is null))
);
--> statement-breakpoint
CREATE TABLE "quality_issue" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"task_id" text NOT NULL,
	"number" text NOT NULL,
	"source" text DEFAULT 'internal' NOT NULL,
	"issue_type_id" text,
	"severity" text DEFAULT 'minor' NOT NULL,
	"quantity" double precision,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_issue_source_check" CHECK ("quality_issue"."source" in ('internal', 'supplier', 'customer')),
	CONSTRAINT "quality_issue_severity_check" CHECK ("quality_issue"."severity" in ('minor', 'major', 'critical'))
);
--> statement-breakpoint
CREATE TABLE "quality_issue_type" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quality_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"gauge_gate" text DEFAULT 'block' NOT NULL,
	"due_soon_days" integer DEFAULT 14 NOT NULL,
	"calibration_project_id" text,
	"close_requires_verification" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_settings_gauge_gate_check" CHECK ("quality_settings"."gauge_gate" in ('block', 'warn')),
	CONSTRAINT "quality_settings_due_soon_days_check" CHECK ("quality_settings"."due_soon_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "record_event" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"action" text NOT NULL,
	"actor_id" text,
	"changes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_task_link" (
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"task_id" text NOT NULL,
	"role" text DEFAULT 'related' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_task_link_record_type_record_id_task_id_pk" PRIMARY KEY("record_type","record_id","task_id")
);
--> statement-breakpoint
CREATE TABLE "site" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"timezone" text,
	"register_item_id" text,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "time_entry_cost" (
	"time_entry_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"entry_date" date NOT NULL,
	"cost_entry_id" text,
	"priced_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unit_conversion" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"from_unit_id" text NOT NULL,
	"to_unit_id" text NOT NULL,
	"factor" numeric(24, 12) NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_conversion_distinct_units_check" CHECK ("unit_conversion"."from_unit_id" <> "unit_conversion"."to_unit_id"),
	CONSTRAINT "unit_conversion_factor_check" CHECK ("unit_conversion"."factor" > 0)
);
--> statement-breakpoint
CREATE TABLE "unit" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"dimension" text NOT NULL,
	"decimals" smallint DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"standard_code" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_dimension_check" CHECK ("unit"."dimension" in ('count', 'length', 'mass', 'volume', 'area', 'time')),
	CONSTRAINT "unit_decimals_check" CHECK ("unit"."decimals" >= 0 and "unit"."decimals" <= 6)
);
--> statement-breakpoint
CREATE TABLE "work_center" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"site_id" text,
	"register_item_id" text,
	"department" text,
	"default_time_unit" text DEFAULT 'minutes' NOT NULL,
	"always_on" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"down_since" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_center_default_time_unit_check" CHECK ("work_center"."default_time_unit" in ('minutes', 'hours'))
);
--> statement-breakpoint
CREATE TABLE "workspace_app" (
	"workspace_id" text NOT NULL,
	"app_key" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled_at" timestamp with time zone,
	"enabled_by" text,
	"disabled_at" timestamp with time zone,
	"disabled_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_app_workspace_id_app_key_pk" PRIMARY KEY("workspace_id","app_key")
);
--> statement-breakpoint
ALTER TABLE "inspection_answer" ADD COLUMN "gauge_id" text;--> statement-breakpoint
ALTER TABLE "inspection_answer" ADD COLUMN "gauge_status" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "held_at" timestamp;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "held_by" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "hold_reason" text;--> statement-breakpoint
ALTER TABLE "time_entry" ADD COLUMN "billable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "calibration_record" ADD CONSTRAINT "calibration_record_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "calibration_record" ADD CONSTRAINT "calibration_record_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "calibration_record" ADD CONSTRAINT "calibration_record_performed_by_user_id_fk" FOREIGN KEY ("performed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "calibration_record" ADD CONSTRAINT "calibration_record_certificate_attachment_id_asset_id_fk" FOREIGN KEY ("certificate_attachment_id") REFERENCES "public"."asset"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "calibration_record" ADD CONSTRAINT "calibration_record_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "calibration_record" ADD CONSTRAINT "calibration_record_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_rate_id_cost_rate_id_fk" FOREIGN KEY ("rate_id") REFERENCES "public"."cost_rate"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_bill_rate_id_cost_rate_id_fk" FOREIGN KEY ("bill_rate_id") REFERENCES "public"."cost_rate"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_entry" ADD CONSTRAINT "cost_entry_reverses_id_cost_entry_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."cost_entry"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cost_export" ADD CONSTRAINT "cost_export_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_export" ADD CONSTRAINT "cost_export_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_rate" ADD CONSTRAINT "cost_rate_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_rate" ADD CONSTRAINT "cost_rate_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "costing_settings" ADD CONSTRAINT "costing_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "costing_settings" ADD CONSTRAINT "costing_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_submitted_by_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "expense" ADD CONSTRAINT "expense_cost_entry_id_cost_entry_id_fk" FOREIGN KEY ("cost_entry_id") REFERENCES "public"."cost_entry"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "failure_mode" ADD CONSTRAINT "failure_mode_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "floor_operator" ADD CONSTRAINT "floor_operator_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floor_operator" ADD CONSTRAINT "floor_operator_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "floor_operator" ADD CONSTRAINT "floor_operator_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gauge" ADD CONSTRAINT "gauge_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge" ADD CONSTRAINT "gauge_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge" ADD CONSTRAINT "gauge_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge" ADD CONSTRAINT "gauge_due_task_id_task_id_fk" FOREIGN KEY ("due_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge" ADD CONSTRAINT "gauge_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_suspected_failure_mode_id_failure_mode_id_fk" FOREIGN KEY ("suspected_failure_mode_id") REFERENCES "public"."failure_mode"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_actual_failure_mode_id_failure_mode_id_fk" FOREIGN KEY ("actual_failure_mode_id") REFERENCES "public"."failure_mode"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_plan_id_maintenance_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."maintenance_plan"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order" ADD CONSTRAINT "maintenance_order_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order_work_center" ADD CONSTRAINT "maintenance_order_work_center_order_id_maintenance_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."maintenance_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_order_work_center" ADD CONSTRAINT "maintenance_order_work_center_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_checklist_id_inspection_checklist_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."inspection_checklist"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_settings" ADD CONSTRAINT "maintenance_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_settings" ADD CONSTRAINT "maintenance_settings_request_project_id_project_id_fk" FOREIGN KEY ("request_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_settings" ADD CONSTRAINT "maintenance_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "number_sequence" ADD CONSTRAINT "number_sequence_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "number_sequence" ADD CONSTRAINT "number_sequence_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "posting_key" ADD CONSTRAINT "posting_key_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "posting_key" ADD CONSTRAINT "posting_key_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "process" ADD CONSTRAINT "process_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "process" ADD CONSTRAINT "process_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "process_work_center" ADD CONSTRAINT "process_work_center_process_id_process_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."process"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "process_work_center" ADD CONSTRAINT "process_work_center_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "project_budget" ADD CONSTRAINT "project_budget_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "project_budget" ADD CONSTRAINT "project_budget_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "project_budget" ADD CONSTRAINT "project_budget_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_action" ADD CONSTRAINT "quality_action_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_action" ADD CONSTRAINT "quality_action_issue_id_quality_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."quality_issue"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_action" ADD CONSTRAINT "quality_action_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_action" ADD CONSTRAINT "quality_action_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_issue_id_quality_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."quality_issue"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD CONSTRAINT "quality_issue_link_issue_id_quality_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."quality_issue"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD CONSTRAINT "quality_issue_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD CONSTRAINT "quality_issue_link_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD CONSTRAINT "quality_issue_link_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD CONSTRAINT "quality_issue_link_inspection_run_id_inspection_run_id_fk" FOREIGN KEY ("inspection_run_id") REFERENCES "public"."inspection_run"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD CONSTRAINT "quality_issue_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue" ADD CONSTRAINT "quality_issue_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue" ADD CONSTRAINT "quality_issue_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue" ADD CONSTRAINT "quality_issue_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue" ADD CONSTRAINT "quality_issue_issue_type_id_quality_issue_type_id_fk" FOREIGN KEY ("issue_type_id") REFERENCES "public"."quality_issue_type"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue" ADD CONSTRAINT "quality_issue_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue" ADD CONSTRAINT "quality_issue_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_type" ADD CONSTRAINT "quality_issue_type_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_type" ADD CONSTRAINT "quality_issue_type_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_settings" ADD CONSTRAINT "quality_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_settings" ADD CONSTRAINT "quality_settings_calibration_project_id_project_id_fk" FOREIGN KEY ("calibration_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_settings" ADD CONSTRAINT "quality_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_event" ADD CONSTRAINT "record_event_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_event" ADD CONSTRAINT "record_event_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_task_link" ADD CONSTRAINT "record_task_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_task_link" ADD CONSTRAINT "record_task_link_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_task_link" ADD CONSTRAINT "record_task_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_entry_cost" ADD CONSTRAINT "time_entry_cost_time_entry_id_time_entry_id_fk" FOREIGN KEY ("time_entry_id") REFERENCES "public"."time_entry"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_entry_cost" ADD CONSTRAINT "time_entry_cost_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_entry_cost" ADD CONSTRAINT "time_entry_cost_cost_entry_id_cost_entry_id_fk" FOREIGN KEY ("cost_entry_id") REFERENCES "public"."cost_entry"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "unit_conversion" ADD CONSTRAINT "unit_conversion_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "unit_conversion" ADD CONSTRAINT "unit_conversion_from_unit_id_unit_id_fk" FOREIGN KEY ("from_unit_id") REFERENCES "public"."unit"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "unit_conversion" ADD CONSTRAINT "unit_conversion_to_unit_id_unit_id_fk" FOREIGN KEY ("to_unit_id") REFERENCES "public"."unit"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "unit_conversion" ADD CONSTRAINT "unit_conversion_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_center" ADD CONSTRAINT "work_center_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_center" ADD CONSTRAINT "work_center_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_center" ADD CONSTRAINT "work_center_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_center" ADD CONSTRAINT "work_center_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_app" ADD CONSTRAINT "workspace_app_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_app" ADD CONSTRAINT "workspace_app_enabled_by_user_id_fk" FOREIGN KEY ("enabled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_app" ADD CONSTRAINT "workspace_app_disabled_by_user_id_fk" FOREIGN KEY ("disabled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "calibration_record_item_calibrated_idx" ON "calibration_record" USING btree ("register_item_id","calibrated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "calibration_record_workspaceId_idx" ON "calibration_record" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "calibration_record_performedBy_idx" ON "calibration_record" USING btree ("performed_by");--> statement-breakpoint
CREATE INDEX "calibration_record_certificate_idx" ON "calibration_record" USING btree ("certificate_attachment_id");--> statement-breakpoint
CREATE INDEX "calibration_record_taskId_idx" ON "calibration_record" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "calibration_record_createdBy_idx" ON "calibration_record" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "cost_entry_reversesId_unique" ON "cost_entry" USING btree ("reverses_id");--> statement-breakpoint
CREATE INDEX "cost_entry_project_date_idx" ON "cost_entry" USING btree ("project_id","entry_date");--> statement-breakpoint
CREATE INDEX "cost_entry_workspace_date_idx" ON "cost_entry" USING btree ("workspace_id","entry_date");--> statement-breakpoint
CREATE INDEX "cost_entry_task_idx" ON "cost_entry" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "cost_entry_source_idx" ON "cost_entry" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "cost_entry_userId_idx" ON "cost_entry" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "cost_entry_rateId_idx" ON "cost_entry" USING btree ("rate_id");--> statement-breakpoint
CREATE INDEX "cost_entry_billRateId_idx" ON "cost_entry" USING btree ("bill_rate_id");--> statement-breakpoint
CREATE INDEX "cost_entry_createdBy_idx" ON "cost_entry" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "cost_export_workspace_created_idx" ON "cost_export" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "cost_export_createdBy_idx" ON "cost_export" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "cost_rate_lookup_idx" ON "cost_rate" USING btree ("workspace_id","kind","subject_type","subject_id","valid_from");--> statement-breakpoint
CREATE INDEX "cost_rate_createdBy_idx" ON "cost_rate" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "expense_workspace_status_idx" ON "expense" USING btree ("workspace_id","status","entry_date");--> statement-breakpoint
CREATE INDEX "expense_projectId_idx" ON "expense" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "expense_taskId_idx" ON "expense" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "expense_submittedBy_idx" ON "expense" USING btree ("submitted_by");--> statement-breakpoint
CREATE INDEX "expense_decidedBy_idx" ON "expense" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX "expense_costEntryId_idx" ON "expense" USING btree ("cost_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "failure_mode_workspace_name_unique" ON "failure_mode" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "floor_operator_workspaceId_idx" ON "floor_operator" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "floor_operator_createdBy_idx" ON "floor_operator" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "gauge_workspace_number_unique" ON "gauge" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX "gauge_workspace_due_idx" ON "gauge" USING btree ("workspace_id","next_calibration_due");--> statement-breakpoint
CREATE INDEX "gauge_ownerId_idx" ON "gauge" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "gauge_dueTaskId_idx" ON "gauge" USING btree ("due_task_id");--> statement-breakpoint
CREATE INDEX "gauge_createdBy_idx" ON "gauge" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_order_taskId_unique" ON "maintenance_order" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_order_workspace_number_unique" ON "maintenance_order" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_order_plan_occurrence_unique" ON "maintenance_order" USING btree ("plan_id","occurrence_date");--> statement-breakpoint
CREATE INDEX "maintenance_order_workspace_created_idx" ON "maintenance_order" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "maintenance_order_workCenterId_idx" ON "maintenance_order" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "maintenance_order_registerItemId_idx" ON "maintenance_order" USING btree ("register_item_id");--> statement-breakpoint
CREATE INDEX "maintenance_order_suspected_idx" ON "maintenance_order" USING btree ("suspected_failure_mode_id");--> statement-breakpoint
CREATE INDEX "maintenance_order_actual_idx" ON "maintenance_order" USING btree ("actual_failure_mode_id");--> statement-breakpoint
CREATE INDEX "maintenance_order_createdBy_idx" ON "maintenance_order" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "maintenance_order_work_center_workCenterId_idx" ON "maintenance_order_work_center" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "maintenance_plan_workspaceId_idx" ON "maintenance_plan" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "maintenance_plan_due_idx" ON "maintenance_plan" USING btree ("next_due_date") WHERE "maintenance_plan"."active";--> statement-breakpoint
CREATE INDEX "maintenance_plan_projectId_idx" ON "maintenance_plan" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "maintenance_plan_workCenterId_idx" ON "maintenance_plan" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "maintenance_plan_registerItemId_idx" ON "maintenance_plan" USING btree ("register_item_id");--> statement-breakpoint
CREATE INDEX "maintenance_plan_checklistId_idx" ON "maintenance_plan" USING btree ("checklist_id");--> statement-breakpoint
CREATE INDEX "maintenance_plan_assigneeId_idx" ON "maintenance_plan" USING btree ("assignee_id");--> statement-breakpoint
CREATE INDEX "maintenance_plan_createdBy_idx" ON "maintenance_plan" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "maintenance_settings_requestProjectId_idx" ON "maintenance_settings" USING btree ("request_project_id");--> statement-breakpoint
CREATE INDEX "number_sequence_updatedBy_idx" ON "number_sequence" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "posting_key_createdAt_idx" ON "posting_key" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "posting_key_userId_idx" ON "posting_key" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "process_workspace_name_unique" ON "process" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "process_createdBy_idx" ON "process" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "process_work_center_workCenterId_idx" ON "process_work_center" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "project_budget_workspaceId_idx" ON "project_budget" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "project_budget_updatedBy_idx" ON "project_budget" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "quality_action_issueId_idx" ON "quality_action" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "quality_action_workspace_kind_idx" ON "quality_action" USING btree ("workspace_id","kind");--> statement-breakpoint
CREATE INDEX "quality_action_createdBy_idx" ON "quality_action" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "quality_issue_line_issueId_idx" ON "quality_issue_line" USING btree ("issue_id","created_at");--> statement-breakpoint
CREATE INDEX "quality_issue_line_workspaceId_idx" ON "quality_issue_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "quality_issue_line_decidedBy_idx" ON "quality_issue_line" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX "quality_issue_line_createdBy_idx" ON "quality_issue_line" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "quality_issue_link_issueId_idx" ON "quality_issue_link" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX "quality_issue_link_workspaceId_idx" ON "quality_issue_link" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "quality_issue_link_projectId_idx" ON "quality_issue_link" USING btree ("project_id") WHERE "quality_issue_link"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "quality_issue_link_registerItemId_idx" ON "quality_issue_link" USING btree ("register_item_id") WHERE "quality_issue_link"."register_item_id" is not null;--> statement-breakpoint
CREATE INDEX "quality_issue_link_inspectionRunId_idx" ON "quality_issue_link" USING btree ("inspection_run_id") WHERE "quality_issue_link"."inspection_run_id" is not null;--> statement-breakpoint
CREATE INDEX "quality_issue_link_createdBy_idx" ON "quality_issue_link" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "quality_issue_link_target_unique" ON "quality_issue_link" USING btree ("issue_id","target_type",coalesce("project_id", "register_item_id", "inspection_run_id", lower("reference_kind" || ':' || "reference_text")));--> statement-breakpoint
CREATE UNIQUE INDEX "quality_issue_taskId_unique" ON "quality_issue" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quality_issue_workspace_number_unique" ON "quality_issue" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX "quality_issue_workspace_created_idx" ON "quality_issue" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "quality_issue_projectId_idx" ON "quality_issue" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "quality_issue_issueTypeId_idx" ON "quality_issue" USING btree ("issue_type_id");--> statement-breakpoint
CREATE INDEX "quality_issue_closedBy_idx" ON "quality_issue" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX "quality_issue_createdBy_idx" ON "quality_issue" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "quality_issue_type_workspace_name_unique" ON "quality_issue_type" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "quality_issue_type_createdBy_idx" ON "quality_issue_type" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "quality_settings_calibrationProjectId_idx" ON "quality_settings" USING btree ("calibration_project_id");--> statement-breakpoint
CREATE INDEX "quality_settings_updatedBy_idx" ON "quality_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "record_event_record_idx" ON "record_event" USING btree ("workspace_id","record_type","record_id","created_at");--> statement-breakpoint
CREATE INDEX "record_event_actorId_idx" ON "record_event" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "record_task_link_taskId_idx" ON "record_task_link" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "record_task_link_workspaceId_idx" ON "record_task_link" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "record_task_link_createdBy_idx" ON "record_task_link" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "site_workspace_code_unique" ON "site" USING btree ("workspace_id",lower("code"));--> statement-breakpoint
CREATE INDEX "site_workspace_name_idx" ON "site" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "site_register_item_unique" ON "site" USING btree ("register_item_id");--> statement-breakpoint
CREATE INDEX "site_createdBy_idx" ON "site" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "time_entry_cost_workspace_date_idx" ON "time_entry_cost" USING btree ("workspace_id","entry_date");--> statement-breakpoint
CREATE INDEX "time_entry_cost_costEntryId_idx" ON "time_entry_cost" USING btree ("cost_entry_id");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_conversion_pair_unique" ON "unit_conversion" USING btree ("workspace_id","from_unit_id","to_unit_id");--> statement-breakpoint
CREATE INDEX "unit_conversion_fromUnitId_idx" ON "unit_conversion" USING btree ("from_unit_id");--> statement-breakpoint
CREATE INDEX "unit_conversion_toUnitId_idx" ON "unit_conversion" USING btree ("to_unit_id");--> statement-breakpoint
CREATE INDEX "unit_conversion_createdBy_idx" ON "unit_conversion" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "unit_workspace_code_unique" ON "unit" USING btree ("workspace_id",lower("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "unit_workspace_standard_code_unique" ON "unit" USING btree ("workspace_id","standard_code");--> statement-breakpoint
CREATE INDEX "unit_createdBy_idx" ON "unit" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "work_center_workspace_site_name_unique" ON "work_center" USING btree ("workspace_id",coalesce("site_id", ''),lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "work_center_registerItemId_unique" ON "work_center" USING btree ("register_item_id") WHERE "work_center"."register_item_id" is not null;--> statement-breakpoint
CREATE INDEX "work_center_siteId_idx" ON "work_center" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "work_center_createdBy_idx" ON "work_center" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "workspace_app_enabledBy_idx" ON "workspace_app" USING btree ("enabled_by");--> statement-breakpoint
CREATE INDEX "workspace_app_disabledBy_idx" ON "workspace_app" USING btree ("disabled_by");--> statement-breakpoint
ALTER TABLE "inspection_answer" ADD CONSTRAINT "inspection_answer_gauge_id_register_item_id_fk" FOREIGN KEY ("gauge_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_held_by_user_id_fk" FOREIGN KEY ("held_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_answer_gaugeId_idx" ON "inspection_answer" USING btree ("gauge_id") WHERE "inspection_answer"."gauge_id" is not null;