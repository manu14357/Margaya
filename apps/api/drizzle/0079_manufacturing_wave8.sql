-- Wave 8. Every statement can run again, so a database that picked parts of
-- this up early migrates cleanly. Same objects as the generated snapshot.
CREATE TABLE IF NOT EXISTS "compliance_declaration_substance" (
	"declaration_id" text NOT NULL,
	"substance_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"ppm" numeric(12, 3),
	CONSTRAINT "compliance_declaration_substance_pk" PRIMARY KEY("declaration_id","substance_id"),
	CONSTRAINT "compliance_declaration_substance_ppm_check" CHECK ("compliance_declaration_substance"."ppm" is null or "compliance_declaration_substance"."ppm" >= 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compliance_declaration" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"regulation" text NOT NULL,
	"item_id" text,
	"supplier_id" text,
	"status" text NOT NULL,
	"exemption" text,
	"valid_until" date,
	"document_url" text,
	"note" text,
	"declared_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compliance_declaration_values_check" CHECK (("compliance_declaration"."item_id" is not null or "compliance_declaration"."supplier_id" is not null) and "compliance_declaration"."regulation" in ('rohs', 'reach', 'conflict_minerals') and "compliance_declaration"."status" in ('compliant', 'exempt', 'not_compliant', 'unknown'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "compliance_substance" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"regulation" text NOT NULL,
	"name" text NOT NULL,
	"cas_number" text,
	"note" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "compliance_substance_regulation_check" CHECK ("compliance_substance"."regulation" in ('rohs', 'reach', 'conflict_minerals'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "configurator_family" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"currency" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "configurator_group" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "configurator_parameter" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"group_id" text,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"unit" text,
	"min" numeric(18, 6),
	"max" numeric(18, 6),
	"default_value" text,
	"required" boolean DEFAULT true NOT NULL,
	"help" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "configurator_parameter_type_check" CHECK ("configurator_parameter"."type" in ('number', 'choice', 'boolean')),
	CONSTRAINT "configurator_parameter_range_check" CHECK ("configurator_parameter"."min" is null or "configurator_parameter"."max" is null or "configurator_parameter"."min" <= "configurator_parameter"."max")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "configurator_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"component_item_id" text,
	"operation_name" text,
	"parameter_id" text,
	"expressions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"message" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "configurator_rule_kind_check" CHECK ("configurator_rule"."kind" in ('line', 'operation', 'price', 'allowed'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contractor_skill" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"contractor_id" text NOT NULL,
	"skill_id" text NOT NULL,
	"expires_on" date,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contractor" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"company" text,
	"kind" text DEFAULT 'contractor' NOT NULL,
	"email" text,
	"phone" text,
	"site_id" text,
	"access_from" date,
	"access_until" date,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contractor_values_check" CHECK ("contractor"."kind" in ('contractor', 'partner') and ("contractor"."access_from" is null or "contractor"."access_until" is null or "contractor"."access_until" >= "contractor"."access_from"))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "contractor_task" (
	"workspace_id" text NOT NULL,
	"contractor_id" text NOT NULL,
	"task_id" text NOT NULL,
	"added_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contractor_task_pk" PRIMARY KEY("contractor_id","task_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "controlled_document_ack" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"revision_id" text NOT NULL,
	"user_id" text,
	"user_name" text DEFAULT '' NOT NULL,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "controlled_document_assignee" (
	"document_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "controlled_document_assignee_document_id_user_id_pk" PRIMARY KEY("document_id","user_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "controlled_document_link" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"document_id" text NOT NULL,
	"target_type" text NOT NULL,
	"item_id" text,
	"operation_id" text,
	"work_instruction_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "controlled_document_link_target_check" CHECK (("controlled_document_link"."target_type" = 'item' and "controlled_document_link"."item_id" is not null and "controlled_document_link"."operation_id" is null and "controlled_document_link"."work_instruction_id" is null)
        or ("controlled_document_link"."target_type" = 'operation' and "controlled_document_link"."operation_id" is not null and "controlled_document_link"."item_id" is null and "controlled_document_link"."work_instruction_id" is null)
        or ("controlled_document_link"."target_type" = 'work_instruction' and "controlled_document_link"."work_instruction_id" is not null and "controlled_document_link"."item_id" is null and "controlled_document_link"."operation_id" is null))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "controlled_document_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"document_id" text NOT NULL,
	"revision" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"change_summary" text,
	"body_page_id" text,
	"body_file_id" text,
	"body_title" text,
	"body_markdown" text,
	"body_project_id" text,
	"body_restricted" boolean DEFAULT false NOT NULL,
	"body_hash" text,
	"effective_from" date,
	"submitted_by" text,
	"submitted_at" timestamp with time zone,
	"review_note" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"effective_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	"retired_by" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "controlled_document_revision_status_check" CHECK ("controlled_document_revision"."status" in ('draft', 'in_review', 'approved', 'effective', 'retired'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "controlled_document" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'procedure' NOT NULL,
	"owner_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "controlled_document_kind_check" CHECK ("controlled_document"."kind" in ('procedure', 'work_instruction', 'form', 'specification', 'policy', 'other'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cost_layer" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"ledger_entry_id" text NOT NULL,
	"received_on" date NOT NULL,
	"entry_number" bigint NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"remaining" numeric(18, 6) NOT NULL,
	"unit_cost" numeric(18, 6),
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "cost_layer_values_check" CHECK ("cost_layer"."quantity" > 0 and "cost_layer"."remaining" >= 0 and "cost_layer"."remaining" <= "cost_layer"."quantity" and "cost_layer"."unit_cost" >= 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cost_layer_use" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"layer_id" text NOT NULL,
	"ledger_entry_id" text NOT NULL,
	"posting_date" date NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_cost" numeric(18, 6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "demand_forecast" (
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"week" date NOT NULL,
	"workspace_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demand_forecast_pk" PRIMARY KEY("item_id","site_id","week"),
	CONSTRAINT "demand_forecast_quantity_check" CHECK ("demand_forecast"."quantity" > 0),
	CONSTRAINT "demand_forecast_monday_check" CHECK (extract(isodow from "demand_forecast"."week") = 1)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "engineering_bom_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"component_item_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"reference" text,
	"note" text,
	"mbom_action" text DEFAULT 'keep' NOT NULL,
	"line_type" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "engineering_bom_line_values_check" CHECK ("engineering_bom_line"."quantity" > 0 and "engineering_bom_line"."component_item_id" <> "engineering_bom_line"."item_id" and "engineering_bom_line"."mbom_action" in ('keep', 'phantom', 'leave_out') and ("engineering_bom_line"."line_type" is null or "engineering_bom_line"."line_type" in ('sub_assembly', 'kit', 'bought', 'stock')))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "engineering_bom" (
	"item_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" text,
	"mbom_method_id" text,
	"mbom_built_at" timestamp with time zone,
	"review_needed" boolean DEFAULT false NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "engineering_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"material_number_pattern" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "finance_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"costing_method" text DEFAULT 'average' NOT NULL,
	"costing_method_since" timestamp with time zone,
	"bill_price_tolerance_pct" numeric(7, 3) DEFAULT '0' NOT NULL,
	"bill_quantity_tolerance_pct" numeric(7, 3) DEFAULT '0' NOT NULL,
	"budget_control" text DEFAULT 'off' NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_settings_values_check" CHECK ("finance_settings"."costing_method" in ('average', 'fifo') and "finance_settings"."budget_control" in ('off', 'warn', 'block') and "finance_settings"."bill_price_tolerance_pct" between 0 and 100 and "finance_settings"."bill_quantity_tolerance_pct" between 0 and 100)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fmea_row" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"fmea_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"failure_mode" text NOT NULL,
	"effect" text,
	"cause" text,
	"current_controls" text,
	"severity" integer DEFAULT 5 NOT NULL,
	"occurrence" integer DEFAULT 5 NOT NULL,
	"detection" integer DEFAULT 5 NOT NULL,
	"recommended_action" text,
	"revised_severity" integer,
	"revised_occurrence" integer,
	"revised_detection" integer,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fmea_row_scores_check" CHECK ("fmea_row"."severity" between 1 and 10 and "fmea_row"."occurrence" between 1 and 10 and "fmea_row"."detection" between 1 and 10),
	CONSTRAINT "fmea_row_revised_check" CHECK (("fmea_row"."revised_severity" is null or "fmea_row"."revised_severity" between 1 and 10) and ("fmea_row"."revised_occurrence" is null or "fmea_row"."revised_occurrence" between 1 and 10) and ("fmea_row"."revised_detection" is null or "fmea_row"."revised_detection" between 1 and 10))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fmea" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"kind" text DEFAULT 'process' NOT NULL,
	"item_id" text,
	"operation_id" text,
	"owner_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fmea_kind_check" CHECK ("fmea"."kind" in ('design', 'process'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "handling_unit_content" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"unit_id" text NOT NULL,
	"item_id" text NOT NULL,
	"lot_id" text,
	"quantity" numeric(18, 6) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handling_unit_content_quantity_check" CHECK ("handling_unit_content"."quantity" > 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "handling_unit_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"company_prefix" text,
	"next_serial" bigint DEFAULT 1 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "handling_unit" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"kind" text DEFAULT 'box' NOT NULL,
	"parent_id" text,
	"site_id" text NOT NULL,
	"bin_id" text,
	"status" text DEFAULT 'open' NOT NULL,
	"shipment_document_id" text,
	"note" text,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "handling_unit_kind_check" CHECK ("handling_unit"."kind" in ('box', 'pallet', 'other')),
	CONSTRAINT "handling_unit_status_check" CHECK ("handling_unit"."status" in ('open', 'closed')),
	CONSTRAINT "handling_unit_not_own_parent_check" CHECK ("handling_unit"."parent_id" <> "handling_unit"."id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "implementation_step_check" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"step_key" text NOT NULL,
	"checked_by" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inspection_lot" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"plan_id" text NOT NULL,
	"family_id" text NOT NULL,
	"item_id" text,
	"supplier_id" text,
	"source" text NOT NULL,
	"receipt_line_id" text,
	"document_id" text,
	"work_order_id" text,
	"operation_id" text,
	"reference" text,
	"lot_size" numeric(18, 6) NOT NULL,
	"sample_size" integer NOT NULL,
	"severity" text DEFAULT 'normal' NOT NULL,
	"code_letter" text,
	"accept_number" integer DEFAULT 0 NOT NULL,
	"reject_number" integer DEFAULT 1 NOT NULL,
	"characteristic_samples" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"review_required" boolean DEFAULT false NOT NULL,
	"proposed_result" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"quality_issue_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_lot_status_check" CHECK ("inspection_lot"."status" in ('pending', 'in_progress', 'in_review', 'accepted', 'rejected', 'cancelled')),
	CONSTRAINT "inspection_lot_source_check" CHECK ("inspection_lot"."source" in ('receipt', 'operation', 'final', 'manual')),
	CONSTRAINT "inspection_lot_severity_check" CHECK ("inspection_lot"."severity" in ('normal', 'tightened', 'reduced')),
	CONSTRAINT "inspection_lot_sizes_check" CHECK ("inspection_lot"."lot_size" > 0 and "inspection_lot"."sample_size" >= 1 and "inspection_lot"."accept_number" >= 0 and "inspection_lot"."reject_number" > "inspection_lot"."accept_number")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inspection_measurement" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"lot_id" text NOT NULL,
	"characteristic_id" text NOT NULL,
	"sample_index" integer NOT NULL,
	"number_value" double precision,
	"result" text,
	"choice_value" text,
	"gauge_id" text,
	"gauge_status" text,
	"note" text,
	"recorded_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_measurement_result_check" CHECK ("inspection_measurement"."result" is null or "inspection_measurement"."result" in ('pass', 'fail')),
	CONSTRAINT "inspection_measurement_sample_check" CHECK ("inspection_measurement"."sample_index" >= 1)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inspection_plan_characteristic" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"plan_id" text NOT NULL,
	"key" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"nominal" double precision,
	"lower_limit" double precision,
	"upper_limit" double precision,
	"unit" text,
	"choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"accepted_choices" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"method" text,
	"gauge_kind" text,
	"gauge_id" text,
	"frequency" text DEFAULT 'every_lot' NOT NULL,
	"frequency_n" integer,
	"critical" boolean DEFAULT false NOT NULL,
	"reaction_plan" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_plan_characteristic_kind_check" CHECK ("inspection_plan_characteristic"."kind" in ('number', 'pass_fail', 'choice')),
	CONSTRAINT "inspection_plan_characteristic_frequency_check" CHECK ("inspection_plan_characteristic"."frequency" in ('every_lot', 'every_nth_lot', 'first_piece')
        and ("inspection_plan_characteristic"."frequency" <> 'every_nth_lot' or "inspection_plan_characteristic"."frequency_n" between 2 and 1000)),
	CONSTRAINT "inspection_plan_characteristic_limits_check" CHECK ("inspection_plan_characteristic"."lower_limit" is null or "inspection_plan_characteristic"."upper_limit" is null or "inspection_plan_characteristic"."lower_limit" <= "inspection_plan_characteristic"."upper_limit")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inspection_plan" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"family_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"usage" text NOT NULL,
	"item_id" text,
	"operation_id" text,
	"supplier_id" text,
	"sampling_rule" text DEFAULT 'all' NOT NULL,
	"sample_count" integer,
	"sample_percent" double precision,
	"aql_level" text,
	"aql_value" double precision,
	"review_required" boolean DEFAULT false NOT NULL,
	"activated_at" timestamp with time zone,
	"activated_by" text,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_plan_status_check" CHECK ("inspection_plan"."status" in ('draft', 'active', 'archived')),
	CONSTRAINT "inspection_plan_usage_check" CHECK (("inspection_plan"."usage" = 'receipt' and ("inspection_plan"."item_id" is not null or "inspection_plan"."supplier_id" is not null) and "inspection_plan"."operation_id" is null)
        or ("inspection_plan"."usage" = 'operation' and "inspection_plan"."item_id" is not null and "inspection_plan"."operation_id" is not null and "inspection_plan"."supplier_id" is null)
        or ("inspection_plan"."usage" = 'final' and "inspection_plan"."item_id" is not null and "inspection_plan"."operation_id" is null and "inspection_plan"."supplier_id" is null)),
	CONSTRAINT "inspection_plan_sampling_check" CHECK ("inspection_plan"."sampling_rule" in ('all', 'first_n', 'percent', 'aql')
        and ("inspection_plan"."sampling_rule" <> 'first_n' or "inspection_plan"."sample_count" between 1 and 100000)
        and ("inspection_plan"."sampling_rule" <> 'percent' or ("inspection_plan"."sample_percent" > 0 and "inspection_plan"."sample_percent" <= 100))
        and ("inspection_plan"."sampling_rule" <> 'aql' or ("inspection_plan"."aql_level" in ('I', 'II', 'III', 'S1', 'S2', 'S3', 'S4') and "inspection_plan"."aql_value" is not null)))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_configuration" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"method_id" text,
	"method_version" integer,
	"family_revision" integer NOT NULL,
	"answers_hash" text NOT NULL,
	"answers" jsonb NOT NULL,
	"summary" text NOT NULL,
	"bom" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"routing" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"materials" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"price_adjustment" numeric(18, 6) DEFAULT '0' NOT NULL,
	"currency" text NOT NULL,
	"price_lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_configuration_use" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"configuration_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_configuration_use_type_check" CHECK ("item_configuration_use"."record_type" in ('sales_quote_line', 'sales_order_line', 'work_order'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_formula_output" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"output_item_id" text NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "item_formula_output_values_check" CHECK ("item_formula_output"."quantity" > 0 and "item_formula_output"."kind" in ('co_product', 'by_product') and "item_formula_output"."output_item_id" <> "item_formula_output"."item_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_formula" (
	"item_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"batch_size" numeric(18, 6) NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_formula_batch_check" CHECK ("item_formula"."batch_size" > 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_material" (
	"item_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"substance_id" text,
	"form_id" text,
	"grade_id" text,
	"finish_id" text,
	"dimension_id" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_method_rework" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"method_id" text NOT NULL,
	"operation_id" text,
	"name" text NOT NULL,
	"operations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_planning" (
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"policy" text DEFAULT 'lot_for_lot' NOT NULL,
	"safety_stock" numeric(18, 6),
	"min_order_quantity" numeric(18, 6),
	"order_multiple" numeric(18, 6),
	"period_weeks" integer,
	"time_fence_days" integer,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_planning_pk" PRIMARY KEY("item_id","site_id"),
	CONSTRAINT "item_planning_policy_check" CHECK ("item_planning"."policy" in ('lot_for_lot', 'fixed', 'reorder_point', 'period', 'manual')),
	CONSTRAINT "item_planning_numbers_check" CHECK (("item_planning"."safety_stock" is null or "item_planning"."safety_stock" >= 0) and ("item_planning"."min_order_quantity" is null or "item_planning"."min_order_quantity" > 0) and ("item_planning"."order_multiple" is null or "item_planning"."order_multiple" > 0) and ("item_planning"."period_weeks" is null or "item_planning"."period_weeks" between 1 and 52) and ("item_planning"."time_fence_days" is null or "item_planning"."time_fence_days" between 0 and 365))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "label_template" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"width_mm" double precision NOT NULL,
	"height_mm" double precision NOT NULL,
	"elements" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "label_template_kind_check" CHECK ("label_template"."kind" in ('item', 'lot', 'serial', 'bin', 'handling_unit', 'shipping')),
	CONSTRAINT "label_template_size_check" CHECK ("label_template"."width_mm" > 0 and "label_template"."width_mm" <= 300 and "label_template"."height_mm" > 0 and "label_template"."height_mm" <= 300)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "maintenance_part" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"plan_id" text,
	"order_id" text,
	"item_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"issued_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"site_id" text,
	"bin_id" text,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_part_owner_check" CHECK (("maintenance_part"."plan_id" is null) <> ("maintenance_part"."order_id" is null)),
	CONSTRAINT "maintenance_part_quantity_check" CHECK ("maintenance_part"."quantity" > 0 and "maintenance_part"."issued_quantity" >= 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "material_property" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"parent_id" text,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "material_property_kind_check" CHECK ("material_property"."kind" in ('substance', 'form', 'grade', 'finish', 'dimension')),
	CONSTRAINT "material_property_parent_check" CHECK (("material_property"."kind" in ('substance', 'form')) = ("material_property"."parent_id" is null))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "material_request" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"work_order_id" text,
	"operation_id" text,
	"work_center_id" text,
	"site_id" text NOT NULL,
	"item_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"to_bin_id" text,
	"note" text,
	"requested_by" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_by" text,
	"handled_at" timestamp with time zone,
	"cancel_reason" text,
	"document_id" text,
	"delivered_quantity" numeric(18, 6),
	CONSTRAINT "material_request_values_check" CHECK ("material_request"."status" in ('open', 'delivered', 'cancelled') and "material_request"."quantity" > 0 and ("material_request"."delivered_quantity" is null or "material_request"."delivered_quantity" > 0))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "oauth_app" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"client_id" text NOT NULL,
	"secret_hash" text NOT NULL,
	"secret_preview" text NOT NULL,
	"redirect_uris" jsonb NOT NULL,
	"allow_write" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"disabled_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_app_client_id_unique" UNIQUE("client_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "operation_batch_member" (
	"batch_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"time_entry_id" text,
	CONSTRAINT "operation_batch_member_pk" PRIMARY KEY("batch_id","operation_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "operation_batch" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"work_center_id" text,
	"note" text,
	"started_by" text,
	"started_at" timestamp with time zone,
	"finished_by" text,
	"finished_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operation_batch_status_check" CHECK ("operation_batch"."status" in ('planned', 'running', 'done', 'cancelled'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "passkey" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"public_key" text NOT NULL,
	"user_id" text NOT NULL,
	"credential_id" text NOT NULL,
	"counter" integer NOT NULL,
	"device_type" text NOT NULL,
	"backed_up" boolean NOT NULL,
	"transports" text,
	"created_at" timestamp DEFAULT now(),
	"aaguid" text
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pdf_template" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"document" text NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"logo_mime_type" text,
	"logo_data" "bytea",
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "planned_order" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"plan_key" text,
	"quantity" numeric(18, 6) NOT NULL,
	"due_date" date NOT NULL,
	"release_date" date NOT NULL,
	"supplier_id" text,
	"reason" jsonb,
	"firmed_by" text,
	"firmed_at" timestamp with time zone,
	"work_order_id" text,
	"purchase_order_line_id" text,
	"converted_by" text,
	"converted_at" timestamp with time zone,
	"run_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planned_order_kind_check" CHECK ("planned_order"."kind" in ('make', 'buy')),
	CONSTRAINT "planned_order_status_check" CHECK ("planned_order"."status" in ('planned', 'firm', 'converted')),
	CONSTRAINT "planned_order_numbers_check" CHECK ("planned_order"."quantity" > 0 and "planned_order"."release_date" <= "planned_order"."due_date")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "planning_action" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"key" text NOT NULL,
	"planned_order_id" text,
	"work_order_id" text,
	"purchase_order_line_id" text,
	"quantity" numeric(18, 6),
	"current_due" date,
	"suggested_date" date,
	"reason" jsonb NOT NULL,
	"run_id" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"dismissed_quantity" numeric(18, 6),
	"dismissed_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planning_action_kind_check" CHECK ("planning_action"."kind" in ('order', 'make', 'expedite', 'defer', 'cancel')),
	CONSTRAINT "planning_action_status_check" CHECK ("planning_action"."status" in ('open', 'applied', 'dismissed'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "planning_run" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"trigger" text NOT NULL,
	"items" integer DEFAULT 0 NOT NULL,
	"planned_orders" integer DEFAULT 0 NOT NULL,
	"actions" integer DEFAULT 0 NOT NULL,
	"error" text,
	"started_by" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "planning_run_status_check" CHECK ("planning_run"."status" in ('running', 'done', 'failed', 'superseded')),
	CONSTRAINT "planning_run_trigger_check" CHECK ("planning_run"."trigger" in ('person', 'nightly'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "planning_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"horizon_weeks" integer DEFAULT 26 NOT NULL,
	"default_lead_time_days" integer DEFAULT 7 NOT NULL,
	"time_fence_days" integer DEFAULT 0 NOT NULL,
	"tolerance_days" integer DEFAULT 7 NOT NULL,
	"nightly_run" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "planning_settings_ranges_check" CHECK ("planning_settings"."horizon_weeks" between 4 and 104 and "planning_settings"."default_lead_time_days" between 0 and 3650 and "planning_settings"."time_fence_days" between 0 and 365 and "planning_settings"."tolerance_days" between 0 and 90)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "pricing_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"customer_id" text,
	"customer_type" text,
	"item_id" text,
	"item_category_id" text,
	"min_quantity" numeric(18, 6),
	"valid_from" date,
	"valid_to" date,
	"kind" text NOT NULL,
	"unit_price" numeric(18, 6),
	"currency" text,
	"discount_percent" numeric(7, 3),
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rule_values_check" CHECK (("pricing_rule"."kind" = 'price' and "pricing_rule"."unit_price" is not null and "pricing_rule"."unit_price" >= 0 and "pricing_rule"."currency" is not null) or ("pricing_rule"."kind" = 'discount' and "pricing_rule"."discount_percent" is not null and "pricing_rule"."discount_percent" between 0 and 100)),
	CONSTRAINT "pricing_rule_dates_check" CHECK ("pricing_rule"."valid_from" is null or "pricing_rule"."valid_to" is null or "pricing_rule"."valid_from" <= "pricing_rule"."valid_to")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "print_job" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"printer_id" text,
	"printer_name" text NOT NULL,
	"label_template_id" text,
	"label_kind" text NOT NULL,
	"record_id" text NOT NULL,
	"record_label" text,
	"copies" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"payload" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "print_job_status_check" CHECK ("print_job"."status" in ('queued', 'sending', 'printed', 'failed')),
	CONSTRAINT "print_job_copies_check" CHECK ("print_job"."copies" between 1 and 500)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "printer" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"host" text NOT NULL,
	"port" integer DEFAULT 9100 NOT NULL,
	"dpi" integer DEFAULT 203 NOT NULL,
	"site_id" text,
	"work_center_id" text,
	"label_kinds" text[] DEFAULT '{}' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "printer_port_check" CHECK ("printer"."port" between 1 and 65535),
	CONSTRAINT "printer_dpi_check" CHECK ("printer"."dpi" in (203, 300, 600))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "printing_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"allowed_hosts" text[] DEFAULT '{}' NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "purchase_receipt_price" (
	"document_line_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"document_id" text NOT NULL,
	"order_line_id" text NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"conversion_factor" numeric(24, 12) DEFAULT '1' NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "record_signature" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"meaning" text NOT NULL,
	"user_id" text,
	"signer_name" text NOT NULL,
	"signer_email" text,
	"method" text DEFAULT 'password' NOT NULL,
	"content_hash" text NOT NULL,
	"comment" text,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "record_signature_meaning_check" CHECK ("record_signature"."meaning" in ('approved', 'reviewed', 'released')),
	CONSTRAINT "record_signature_method_check" CHECK ("record_signature"."method" in ('password', 'passkey'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "risk" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"likelihood" integer DEFAULT 3 NOT NULL,
	"severity" integer DEFAULT 3 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"owner_id" text,
	"review_date" date,
	"alerted_review_date" date,
	"target_type" text DEFAULT 'none' NOT NULL,
	"item_id" text,
	"supplier_id" text,
	"work_center_id" text,
	"project_id" text,
	"closed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_likelihood_check" CHECK ("risk"."likelihood" between 1 and 5),
	CONSTRAINT "risk_severity_check" CHECK ("risk"."severity" between 1 and 5),
	CONSTRAINT "risk_status_check" CHECK ("risk"."status" in ('open', 'mitigating', 'accepted', 'closed')),
	CONSTRAINT "risk_target_type_check" CHECK ("risk"."target_type" in ('none', 'item', 'supplier', 'work_center', 'project'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_contract_cover" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"contract_id" text NOT NULL,
	"unit_id" text,
	"customer_site_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_contract_cover_one_check" CHECK (("service_contract_cover"."unit_id" is null) <> ("service_contract_cover"."customer_site_id" is null))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_contract" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"customer_id" text NOT NULL,
	"name" text NOT NULL,
	"project_id" text,
	"status" text DEFAULT 'active' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"next_term_starts_on" date,
	"response_hours" integer,
	"included_visits" integer,
	"included_hours" numeric(10, 2),
	"billing" text DEFAULT 'included' NOT NULL,
	"contract_rate" numeric(18, 6),
	"renewal_notice_days" integer DEFAULT 30 NOT NULL,
	"renewal_noticed_for" date,
	"notes" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_contract_values_check" CHECK ("service_contract"."status" in ('active', 'cancelled') and "service_contract"."billing" in ('included', 'contract_rate') and ("service_contract"."ends_on" is null or "service_contract"."ends_on" >= "service_contract"."starts_on") and ("service_contract"."response_hours" is null or "service_contract"."response_hours" > 0) and ("service_contract"."included_visits" is null or "service_contract"."included_visits" >= 0) and ("service_contract"."included_hours" is null or "service_contract"."included_hours" >= 0) and ("service_contract"."contract_rate" is null or "service_contract"."contract_rate" >= 0) and "service_contract"."renewal_notice_days" between 0 and 365)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_job_signature" (
	"job_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"image" "bytea" NOT NULL,
	"via" text NOT NULL,
	"content_hash" text NOT NULL,
	"captured_by" text,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_job_signature_via_check" CHECK ("service_job_signature"."via" in ('screen', 'link'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_plan" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"unit_id" text NOT NULL,
	"name" text NOT NULL,
	"instructions" text,
	"project_id" text,
	"every_months" integer,
	"every_hours" integer,
	"lead_days" integer DEFAULT 14 NOT NULL,
	"next_due_on" date,
	"last_service_hours" numeric(12, 1),
	"active" boolean DEFAULT true NOT NULL,
	"last_job_id" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_plan_values_check" CHECK (("service_plan"."every_months" is not null or "service_plan"."every_hours" is not null) and ("service_plan"."every_months" is null or "service_plan"."every_months" between 1 and 120) and ("service_plan"."every_hours" is null or "service_plan"."every_hours" between 1 and 1000000) and "service_plan"."lead_days" between 0 and 365)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_return_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" text,
	"item_id" text,
	"days" integer,
	"max_quantity" numeric(18, 6),
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_return_limit_values_check" CHECK (("service_return_limit"."days" is not null or "service_return_limit"."max_quantity" is not null) and ("service_return_limit"."days" is null or "service_return_limit"."days" between 0 and 3650) and ("service_return_limit"."max_quantity" is null or "service_return_limit"."max_quantity" > 0))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_van" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"site_id" text NOT NULL,
	"bin_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "suggestion" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"anonymous" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"status" text DEFAULT 'open' NOT NULL,
	"answer" text,
	"answered_by" text,
	"answered_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"task_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suggestion_status_check" CHECK ("suggestion"."status" in ('open', 'closed'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_bill_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"bill_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"order_line_id" text,
	"order_id" text,
	"receipt_id" text,
	"item_id" text,
	"description" text DEFAULT '' NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_price" numeric(18, 6) DEFAULT '0' NOT NULL,
	"tax_code_id" text,
	"tax_rate" numeric(7, 3),
	"amount" numeric(18, 4) DEFAULT '0' NOT NULL,
	"receipt_price" numeric(18, 6),
	"price_variance" numeric(18, 4),
	"match_problems" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_bill_line_values_check" CHECK ("supplier_bill_line"."quantity" > 0 and "supplier_bill_line"."unit_price" >= 0 and ("supplier_bill_line"."tax_rate" is null or "supplier_bill_line"."tax_rate" between 0 and 100))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_bill" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"supplier_id" text NOT NULL,
	"supplier_reference" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"bill_date" date NOT NULL,
	"due_date" date,
	"currency" text NOT NULL,
	"exchange_rate" numeric(24, 12),
	"subtotal" numeric(18, 4) DEFAULT '0' NOT NULL,
	"tax_total" numeric(18, 4) DEFAULT '0' NOT NULL,
	"total" numeric(18, 4) DEFAULT '0' NOT NULL,
	"match_result" text,
	"matched_at" timestamp with time zone,
	"override_reason" text,
	"override_by" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"paid_on" date,
	"paid_marked_by" text,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"notes" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_bill_status_check" CHECK ("supplier_bill"."status" in ('draft', 'matched', 'approved', 'void') and ("supplier_bill"."match_result" is null or "supplier_bill"."match_result" in ('ok', 'mismatch')))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_car" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"issue_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"sections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"request" text,
	"due_date" date,
	"revision" integer DEFAULT 1 NOT NULL,
	"responses" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"responder_name" text,
	"responded_at" timestamp with time zone,
	"response_count" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" text,
	"decision_note" text,
	"decided_at" timestamp with time zone,
	"decided_by" text,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_car_status_check" CHECK ("supplier_car"."status" in ('draft', 'sent', 'responded', 'accepted', 'rejected', 'closed')),
	CONSTRAINT "supplier_car_response_count_check" CHECK ("supplier_car"."response_count" >= 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_portal_account" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"contact_id" text NOT NULL,
	"email" text NOT NULL,
	"password_hash" text,
	"status" text DEFAULT 'invited' NOT NULL,
	"invite_token_hash" text,
	"invite_expires_at" timestamp with time zone,
	"invited_at" timestamp with time zone,
	"invited_by" text,
	"activated_at" timestamp with time zone,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"failed_since" timestamp with time zone,
	"locked_until" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"disabled_at" timestamp with time zone,
	"disabled_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_portal_account_status_check" CHECK ("supplier_portal_account"."status" in ('invited', 'active', 'disabled')),
	CONSTRAINT "supplier_portal_account_attempts_check" CHECK ("supplier_portal_account"."failed_attempts" >= 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_portal_session" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"account_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_portal_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_process" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"process_id" text NOT NULL,
	"unit_price" numeric(18, 6) DEFAULT '0' NOT NULL,
	"minimum_price" numeric(18, 4) DEFAULT '0' NOT NULL,
	"currency" text NOT NULL,
	"lead_days" integer DEFAULT 0 NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_process_values_check" CHECK ("supplier_process"."unit_price" >= 0 and "supplier_process"."minimum_price" >= 0 and "supplier_process"."lead_days" between 0 and 3650)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_return_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"return_id" text NOT NULL,
	"receipt_line_id" text,
	"purchase_order_line_id" text,
	"item_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"bin_id" text,
	"lots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reason" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_return_line_quantity_check" CHECK ("supplier_return_line"."quantity" > 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "supplier_return" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"supplier_id" text NOT NULL,
	"purchase_order_id" text,
	"site_id" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"reason" text,
	"supplier_rma" text,
	"quality_issue_id" text,
	"supplier_car_id" text,
	"notes" text,
	"carrier" text,
	"tracking_number" text,
	"document_id" text,
	"shipped_by" text,
	"shipped_at" timestamp with time zone,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_return_status_check" CHECK ("supplier_return"."status" in ('draft', 'shipped', 'cancelled'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tax_code" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"rate_percent" numeric(7, 3) NOT NULL,
	"applies_to" text DEFAULT 'both' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_code_values_check" CHECK ("tax_code"."rate_percent" between 0 and 100 and "tax_code"."applies_to" in ('sales', 'purchase', 'both'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tool_checkout" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"tool_id" text NOT NULL,
	"user_id" text,
	"contractor_id" text,
	"work_order_id" text,
	"checked_out_at" timestamp with time zone NOT NULL,
	"checked_out_by" text,
	"due_back_at" timestamp with time zone,
	"note" text,
	"returned_at" timestamp with time zone,
	"returned_by" text,
	"return_note" text,
	"overdue_notice_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tool" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"serial_number" text,
	"item_id" text,
	"gauge_id" text,
	"site_id" text,
	"location" text,
	"status" text DEFAULT 'active' NOT NULL,
	"notes" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_status_check" CHECK ("tool"."status" in ('active', 'lost', 'retired'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_assignment" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"course_id" text NOT NULL,
	"target_kind" text NOT NULL,
	"user_id" text,
	"department_id" text,
	"skill_id" text,
	"due_on" date,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_assignment_target_check" CHECK (("training_assignment"."target_kind" = 'person' and "training_assignment"."user_id" is not null and "training_assignment"."department_id" is null and "training_assignment"."skill_id" is null) or ("training_assignment"."target_kind" = 'department' and "training_assignment"."department_id" is not null and "training_assignment"."user_id" is null and "training_assignment"."skill_id" is null) or ("training_assignment"."target_kind" = 'skill' and "training_assignment"."skill_id" is not null and "training_assignment"."user_id" is null and "training_assignment"."department_id" is null))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_attempt" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"course_id" text NOT NULL,
	"assignment_id" text,
	"user_id" text NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"score" integer NOT NULL,
	"passed" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_attempt_score_check" CHECK ("training_attempt"."score" between 0 and 100)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_completion" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"course_id" text NOT NULL,
	"assignment_id" text,
	"user_id" text NOT NULL,
	"completed_on" date NOT NULL,
	"method" text NOT NULL,
	"score" integer,
	"note" text,
	"member_skill_id" text,
	"skill_created" boolean DEFAULT false NOT NULL,
	"recorded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_completion_values_check" CHECK ("training_completion"."method" in ('quiz', 'read', 'manual') and ("training_completion"."score" is null or "training_completion"."score" between 0 and 100))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_course" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"page_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pass_mark" integer DEFAULT 80 NOT NULL,
	"max_attempts" integer,
	"grant_skill_id" text,
	"skill_valid_days" integer,
	"estimated_minutes" integer,
	"owner_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_course_values_check" CHECK ("training_course"."status" in ('draft', 'active', 'archived') and "training_course"."pass_mark" between 1 and 100 and ("training_course"."max_attempts" is null or "training_course"."max_attempts" between 1 and 100) and ("training_course"."skill_valid_days" is null or "training_course"."skill_valid_days" between 1 and 36500) and ("training_course"."estimated_minutes" is null or "training_course"."estimated_minutes" between 1 and 10000))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_notice" (
	"workspace_id" text NOT NULL,
	"assignment_id" text NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_notice_pk" PRIMARY KEY("assignment_id","user_id","kind"),
	CONSTRAINT "training_notice_kind_check" CHECK ("training_notice"."kind" in ('assigned', 'due_soon', 'overdue'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "training_question" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"course_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"kind" text NOT NULL,
	"prompt" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"correct" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "training_question_kind_check" CHECK ("training_question"."kind" in ('single', 'multiple', 'true_false'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "user_signature_image" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" integer NOT NULL,
	"data" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_signature_image_user_id_unique" UNIQUE("user_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "work_order_output" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"item_id" text NOT NULL,
	"kind" text NOT NULL,
	"quantity_per" numeric(24, 12) NOT NULL,
	"received_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_output_values_check" CHECK ("work_order_output"."quantity_per" > 0 and "work_order_output"."received_quantity" >= 0 and "work_order_output"."kind" in ('co_product', 'by_product'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "work_order_outside" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"supplier_process_id" text,
	"status" text DEFAULT 'ordered' NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"received_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"purchase_order_id" text,
	"purchase_order_line_id" text,
	"due_date" date,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_outside_values_check" CHECK ("work_order_outside"."status" in ('ordered', 'received', 'cancelled') and "work_order_outside"."quantity" > 0 and "work_order_outside"."received_quantity" >= 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "work_order_part_scrap" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"operation_id" text,
	"material_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"reason_id" text,
	"note" text,
	"reverses_id" text,
	"recorded_by" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_part_scrap_values_check" CHECK ("work_order_part_scrap"."quantity" <> 0 and ("work_order_part_scrap"."reverses_id" is null or "work_order_part_scrap"."quantity" < 0))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_automation_wait" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"rule_id" text NOT NULL,
	"run_id" text NOT NULL,
	"node_id" text NOT NULL,
	"depth" integer DEFAULT 0 NOT NULL,
	"caused_by_agent" boolean DEFAULT false NOT NULL,
	"resume_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_domain_join" (
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"domain" text NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_domain_join_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_domain" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"domain" text NOT NULL,
	"token" text NOT NULL,
	"verified_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_check_error" text,
	"missing_since" timestamp with time zone,
	"auto_join" boolean DEFAULT false NOT NULL,
	"join_role" text DEFAULT 'member' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_domain_workspace_domain_unique" UNIQUE("workspace_id","domain"),
	CONSTRAINT "workspace_domain_join_role_check" CHECK ("workspace_domain"."join_role" IN ('member', 'viewer')),
	CONSTRAINT "workspace_domain_auto_join_check" CHECK (NOT "workspace_domain"."auto_join" OR "workspace_domain"."verified_at" IS NOT NULL)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_extension" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"placement" text NOT NULL,
	"permission" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"secret_last4" text NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_extension_placement_check" CHECK ("workspace_extension"."placement" in ('project_tab', 'task_button'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_security_setting" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"idle_lock_minutes" integer,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_security_setting_idle_check" CHECK ("workspace_security_setting"."idle_lock_minutes" IS NULL OR ("workspace_security_setting"."idle_lock_minutes" >= 1 AND "workspace_security_setting"."idle_lock_minutes" <= 1440))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_signature_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"kinds" text[] DEFAULT '{}' NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "inventory_kanban" DROP CONSTRAINT IF EXISTS "inventory_kanban_action_check";--> statement-breakpoint
ALTER TABLE "mcp_oauth_grant" DROP CONSTRAINT IF EXISTS "mcp_oauth_grant_resource_check";--> statement-breakpoint
ALTER TABLE "share_link" DROP CONSTRAINT IF EXISTS "share_link_kind_check";--> statement-breakpoint
ALTER TABLE "inventory_document" ADD COLUMN IF NOT EXISTS "linked_document_id" text;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD COLUMN IF NOT EXISTS "supplier_id" text;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD COLUMN IF NOT EXISTS "open_work_order_id" text;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD COLUMN IF NOT EXISTS "open_purchase_order_id" text;--> statement-breakpoint
ALTER TABLE "inventory_site_settings" ADD COLUMN IF NOT EXISTS "reject_bin_id" text;--> statement-breakpoint
ALTER TABLE "item_lot_settings" ADD COLUMN IF NOT EXISTS "expiry_from_components" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD COLUMN IF NOT EXISTS "lineage_id" text DEFAULT gen_random_uuid()::text NOT NULL;--> statement-breakpoint
ALTER TABLE "production_settings" ADD COLUMN IF NOT EXISTS "serial_timing" text DEFAULT 'release' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD COLUMN IF NOT EXISTS "tax_code_id" text;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD COLUMN IF NOT EXISTS "tax_rate" numeric(7, 3);--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD COLUMN IF NOT EXISTS "drop_ship_sales_order_line_id" text;--> statement-breakpoint
ALTER TABLE "quality_issue" ADD COLUMN IF NOT EXISTS "supplier_id" text;--> statement-breakpoint
ALTER TABLE "quality_settings" ADD COLUMN IF NOT EXISTS "allow_reduced_inspection" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD COLUMN IF NOT EXISTS "tax_code_id" text;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD COLUMN IF NOT EXISTS "tax_rate" numeric(7, 3);--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'invoice' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD COLUMN IF NOT EXISTS "exchange_rate" numeric(24, 12);--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD COLUMN IF NOT EXISTS "pricing_rule_id" text;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD COLUMN IF NOT EXISTS "price_trace" text;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD COLUMN IF NOT EXISTS "tax_code_id" text;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD COLUMN IF NOT EXISTS "tax_rate" numeric(7, 3);--> statement-breakpoint
ALTER TABLE "sales_order" ADD COLUMN IF NOT EXISTS "exchange_rate" numeric(24, 12);--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD COLUMN IF NOT EXISTS "pricing_rule_id" text;--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD COLUMN IF NOT EXISTS "price_trace" text;--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD COLUMN IF NOT EXISTS "unit_cost" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD COLUMN IF NOT EXISTS "cost_breakdown" jsonb;--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD COLUMN IF NOT EXISTS "markup_percent" numeric(7, 3);--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD COLUMN IF NOT EXISTS "tax_code_id" text;--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD COLUMN IF NOT EXISTS "tax_rate" numeric(7, 3);--> statement-breakpoint
ALTER TABLE "sales_quote" ADD COLUMN IF NOT EXISTS "exchange_rate" numeric(24, 12);--> statement-breakpoint
ALTER TABLE "service_job_line" ADD COLUMN IF NOT EXISTS "stock_site_id" text;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD COLUMN IF NOT EXISTS "stock_bin_id" text;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD COLUMN IF NOT EXISTS "stock_lots" jsonb;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD COLUMN IF NOT EXISTS "stock_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD COLUMN IF NOT EXISTS "stock_at_close" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "service_job" ADD COLUMN IF NOT EXISTS "contract_id" text;--> statement-breakpoint
ALTER TABLE "service_return_line" ADD COLUMN IF NOT EXISTS "credit_invoice_id" text;--> statement-breakpoint
ALTER TABLE "service_return_line" ADD COLUMN IF NOT EXISTS "replacement_order_id" text;--> statement-breakpoint
ALTER TABLE "service_settings" ADD COLUMN IF NOT EXISTS "issue_parts_on" text DEFAULT 'use' NOT NULL;--> statement-breakpoint
ALTER TABLE "service_unit" ADD COLUMN IF NOT EXISTS "meter_hours" numeric(12, 1);--> statement-breakpoint
ALTER TABLE "service_unit" ADD COLUMN IF NOT EXISTS "meter_read_on" date;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule" ADD COLUMN IF NOT EXISTS "flow" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule" ADD COLUMN IF NOT EXISTS "template_key" text;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule" ADD COLUMN IF NOT EXISTS "failure_streak" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule" ADD COLUMN IF NOT EXISTS "turned_off_reason" text;--> statement-breakpoint
ALTER TABLE "workspace_automation_run" ADD COLUMN IF NOT EXISTS "steps" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_automation_run" ADD COLUMN IF NOT EXISTS "context" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_automation_run" ADD COLUMN IF NOT EXISTS "retry_of" text;--> statement-breakpoint
ALTER TABLE "compliance_declaration_substance" DROP CONSTRAINT IF EXISTS "compliance_declaration_substance_declaration_id_compliance_declaration_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_declaration_substance" ADD CONSTRAINT "compliance_declaration_substance_declaration_id_compliance_declaration_id_fk" FOREIGN KEY ("declaration_id") REFERENCES "public"."compliance_declaration"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "compliance_declaration_substance" DROP CONSTRAINT IF EXISTS "compliance_declaration_substance_substance_id_compliance_substance_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_declaration_substance" ADD CONSTRAINT "compliance_declaration_substance_substance_id_compliance_substance_id_fk" FOREIGN KEY ("substance_id") REFERENCES "public"."compliance_substance"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "compliance_declaration_substance" DROP CONSTRAINT IF EXISTS "compliance_declaration_substance_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_declaration_substance" ADD CONSTRAINT "compliance_declaration_substance_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "compliance_declaration" DROP CONSTRAINT IF EXISTS "compliance_declaration_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_declaration" ADD CONSTRAINT "compliance_declaration_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "compliance_declaration" DROP CONSTRAINT IF EXISTS "compliance_declaration_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_declaration" ADD CONSTRAINT "compliance_declaration_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "compliance_declaration" DROP CONSTRAINT IF EXISTS "compliance_declaration_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_declaration" ADD CONSTRAINT "compliance_declaration_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "compliance_declaration" DROP CONSTRAINT IF EXISTS "compliance_declaration_declared_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_declaration" ADD CONSTRAINT "compliance_declaration_declared_by_user_id_fk" FOREIGN KEY ("declared_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "compliance_substance" DROP CONSTRAINT IF EXISTS "compliance_substance_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "compliance_substance" ADD CONSTRAINT "compliance_substance_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_family" DROP CONSTRAINT IF EXISTS "configurator_family_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_family" ADD CONSTRAINT "configurator_family_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_family" DROP CONSTRAINT IF EXISTS "configurator_family_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_family" ADD CONSTRAINT "configurator_family_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_family" DROP CONSTRAINT IF EXISTS "configurator_family_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_family" ADD CONSTRAINT "configurator_family_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_group" DROP CONSTRAINT IF EXISTS "configurator_group_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_group" ADD CONSTRAINT "configurator_group_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_group" DROP CONSTRAINT IF EXISTS "configurator_group_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_group" ADD CONSTRAINT "configurator_group_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_parameter" DROP CONSTRAINT IF EXISTS "configurator_parameter_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_parameter" ADD CONSTRAINT "configurator_parameter_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_parameter" DROP CONSTRAINT IF EXISTS "configurator_parameter_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_parameter" ADD CONSTRAINT "configurator_parameter_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_parameter" DROP CONSTRAINT IF EXISTS "configurator_parameter_group_id_configurator_group_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_parameter" ADD CONSTRAINT "configurator_parameter_group_id_configurator_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."configurator_group"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_rule" DROP CONSTRAINT IF EXISTS "configurator_rule_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_rule" ADD CONSTRAINT "configurator_rule_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_rule" DROP CONSTRAINT IF EXISTS "configurator_rule_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_rule" ADD CONSTRAINT "configurator_rule_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_rule" DROP CONSTRAINT IF EXISTS "configurator_rule_component_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_rule" ADD CONSTRAINT "configurator_rule_component_item_id_item_id_fk" FOREIGN KEY ("component_item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "configurator_rule" DROP CONSTRAINT IF EXISTS "configurator_rule_parameter_id_configurator_parameter_id_fk";--> statement-breakpoint
ALTER TABLE "configurator_rule" ADD CONSTRAINT "configurator_rule_parameter_id_configurator_parameter_id_fk" FOREIGN KEY ("parameter_id") REFERENCES "public"."configurator_parameter"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor_skill" DROP CONSTRAINT IF EXISTS "contractor_skill_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "contractor_skill" ADD CONSTRAINT "contractor_skill_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor_skill" DROP CONSTRAINT IF EXISTS "contractor_skill_contractor_id_contractor_id_fk";--> statement-breakpoint
ALTER TABLE "contractor_skill" ADD CONSTRAINT "contractor_skill_contractor_id_contractor_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractor"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor_skill" DROP CONSTRAINT IF EXISTS "contractor_skill_skill_id_skill_id_fk";--> statement-breakpoint
ALTER TABLE "contractor_skill" ADD CONSTRAINT "contractor_skill_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor" DROP CONSTRAINT IF EXISTS "contractor_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "contractor" ADD CONSTRAINT "contractor_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor" DROP CONSTRAINT IF EXISTS "contractor_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "contractor" ADD CONSTRAINT "contractor_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor" DROP CONSTRAINT IF EXISTS "contractor_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "contractor" ADD CONSTRAINT "contractor_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor_task" DROP CONSTRAINT IF EXISTS "contractor_task_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "contractor_task" ADD CONSTRAINT "contractor_task_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor_task" DROP CONSTRAINT IF EXISTS "contractor_task_contractor_id_contractor_id_fk";--> statement-breakpoint
ALTER TABLE "contractor_task" ADD CONSTRAINT "contractor_task_contractor_id_contractor_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractor"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor_task" DROP CONSTRAINT IF EXISTS "contractor_task_task_id_task_id_fk";--> statement-breakpoint
ALTER TABLE "contractor_task" ADD CONSTRAINT "contractor_task_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "contractor_task" DROP CONSTRAINT IF EXISTS "contractor_task_added_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "contractor_task" ADD CONSTRAINT "contractor_task_added_by_user_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_ack" DROP CONSTRAINT IF EXISTS "controlled_document_ack_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_ack" ADD CONSTRAINT "controlled_document_ack_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_ack" DROP CONSTRAINT IF EXISTS "controlled_document_ack_revision_id_controlled_document_revision_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_ack" ADD CONSTRAINT "controlled_document_ack_revision_id_controlled_document_revision_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."controlled_document_revision"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_ack" DROP CONSTRAINT IF EXISTS "controlled_document_ack_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_ack" ADD CONSTRAINT "controlled_document_ack_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" DROP CONSTRAINT IF EXISTS "controlled_document_assignee_document_id_controlled_document_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" ADD CONSTRAINT "controlled_document_assignee_document_id_controlled_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."controlled_document"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" DROP CONSTRAINT IF EXISTS "controlled_document_assignee_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" ADD CONSTRAINT "controlled_document_assignee_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" DROP CONSTRAINT IF EXISTS "controlled_document_assignee_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" ADD CONSTRAINT "controlled_document_assignee_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" DROP CONSTRAINT IF EXISTS "controlled_document_assignee_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_assignee" ADD CONSTRAINT "controlled_document_assignee_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_link" DROP CONSTRAINT IF EXISTS "controlled_document_link_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_link" ADD CONSTRAINT "controlled_document_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_link" DROP CONSTRAINT IF EXISTS "controlled_document_link_document_id_controlled_document_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_link" ADD CONSTRAINT "controlled_document_link_document_id_controlled_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."controlled_document"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_link" DROP CONSTRAINT IF EXISTS "controlled_document_link_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_link" ADD CONSTRAINT "controlled_document_link_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_link" DROP CONSTRAINT IF EXISTS "controlled_document_link_operation_id_item_method_operation_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_link" ADD CONSTRAINT "controlled_document_link_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_link" DROP CONSTRAINT IF EXISTS "controlled_document_link_work_instruction_id_work_instruction_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_link" ADD CONSTRAINT "controlled_document_link_work_instruction_id_work_instruction_id_fk" FOREIGN KEY ("work_instruction_id") REFERENCES "public"."work_instruction"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_link" DROP CONSTRAINT IF EXISTS "controlled_document_link_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_link" ADD CONSTRAINT "controlled_document_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_document_id_controlled_document_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_document_id_controlled_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."controlled_document"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_body_page_id_page_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_body_page_id_page_id_fk" FOREIGN KEY ("body_page_id") REFERENCES "public"."page"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_body_file_id_record_attachment_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_body_file_id_record_attachment_id_fk" FOREIGN KEY ("body_file_id") REFERENCES "public"."record_attachment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_body_project_id_project_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_body_project_id_project_id_fk" FOREIGN KEY ("body_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_submitted_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_submitted_by_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_approved_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_retired_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_retired_by_user_id_fk" FOREIGN KEY ("retired_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document_revision" DROP CONSTRAINT IF EXISTS "controlled_document_revision_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document_revision" ADD CONSTRAINT "controlled_document_revision_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document" DROP CONSTRAINT IF EXISTS "controlled_document_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document" ADD CONSTRAINT "controlled_document_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document" DROP CONSTRAINT IF EXISTS "controlled_document_owner_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document" ADD CONSTRAINT "controlled_document_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "controlled_document" DROP CONSTRAINT IF EXISTS "controlled_document_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document" ADD CONSTRAINT "controlled_document_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_layer" DROP CONSTRAINT IF EXISTS "cost_layer_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "cost_layer" ADD CONSTRAINT "cost_layer_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_layer" DROP CONSTRAINT IF EXISTS "cost_layer_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "cost_layer" ADD CONSTRAINT "cost_layer_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_layer" DROP CONSTRAINT IF EXISTS "cost_layer_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "cost_layer" ADD CONSTRAINT "cost_layer_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_layer" DROP CONSTRAINT IF EXISTS "cost_layer_ledger_entry_id_inventory_ledger_id_fk";--> statement-breakpoint
ALTER TABLE "cost_layer" ADD CONSTRAINT "cost_layer_ledger_entry_id_inventory_ledger_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."inventory_ledger"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_layer_use" DROP CONSTRAINT IF EXISTS "cost_layer_use_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "cost_layer_use" ADD CONSTRAINT "cost_layer_use_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_layer_use" DROP CONSTRAINT IF EXISTS "cost_layer_use_layer_id_cost_layer_id_fk";--> statement-breakpoint
ALTER TABLE "cost_layer_use" ADD CONSTRAINT "cost_layer_use_layer_id_cost_layer_id_fk" FOREIGN KEY ("layer_id") REFERENCES "public"."cost_layer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cost_layer_use" DROP CONSTRAINT IF EXISTS "cost_layer_use_ledger_entry_id_inventory_ledger_id_fk";--> statement-breakpoint
ALTER TABLE "cost_layer_use" ADD CONSTRAINT "cost_layer_use_ledger_entry_id_inventory_ledger_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."inventory_ledger"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "demand_forecast" DROP CONSTRAINT IF EXISTS "demand_forecast_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "demand_forecast" ADD CONSTRAINT "demand_forecast_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "demand_forecast" DROP CONSTRAINT IF EXISTS "demand_forecast_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "demand_forecast" ADD CONSTRAINT "demand_forecast_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "demand_forecast" DROP CONSTRAINT IF EXISTS "demand_forecast_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "demand_forecast" ADD CONSTRAINT "demand_forecast_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "demand_forecast" DROP CONSTRAINT IF EXISTS "demand_forecast_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "demand_forecast" ADD CONSTRAINT "demand_forecast_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom_line" DROP CONSTRAINT IF EXISTS "engineering_bom_line_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom_line" ADD CONSTRAINT "engineering_bom_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom_line" DROP CONSTRAINT IF EXISTS "engineering_bom_line_item_id_engineering_bom_item_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom_line" ADD CONSTRAINT "engineering_bom_line_item_id_engineering_bom_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."engineering_bom"("item_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom_line" DROP CONSTRAINT IF EXISTS "engineering_bom_line_component_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom_line" ADD CONSTRAINT "engineering_bom_line_component_item_id_item_id_fk" FOREIGN KEY ("component_item_id") REFERENCES "public"."item"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom" DROP CONSTRAINT IF EXISTS "engineering_bom_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom" ADD CONSTRAINT "engineering_bom_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom" DROP CONSTRAINT IF EXISTS "engineering_bom_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom" ADD CONSTRAINT "engineering_bom_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom" DROP CONSTRAINT IF EXISTS "engineering_bom_changed_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom" ADD CONSTRAINT "engineering_bom_changed_by_user_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom" DROP CONSTRAINT IF EXISTS "engineering_bom_mbom_method_id_item_method_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom" ADD CONSTRAINT "engineering_bom_mbom_method_id_item_method_id_fk" FOREIGN KEY ("mbom_method_id") REFERENCES "public"."item_method"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_bom" DROP CONSTRAINT IF EXISTS "engineering_bom_reviewed_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_bom" ADD CONSTRAINT "engineering_bom_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_settings" DROP CONSTRAINT IF EXISTS "engineering_settings_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_settings" ADD CONSTRAINT "engineering_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "engineering_settings" DROP CONSTRAINT IF EXISTS "engineering_settings_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "engineering_settings" ADD CONSTRAINT "engineering_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "finance_settings" DROP CONSTRAINT IF EXISTS "finance_settings_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "finance_settings" DROP CONSTRAINT IF EXISTS "finance_settings_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "finance_settings" ADD CONSTRAINT "finance_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea_row" DROP CONSTRAINT IF EXISTS "fmea_row_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "fmea_row" ADD CONSTRAINT "fmea_row_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea_row" DROP CONSTRAINT IF EXISTS "fmea_row_fmea_id_fmea_id_fk";--> statement-breakpoint
ALTER TABLE "fmea_row" ADD CONSTRAINT "fmea_row_fmea_id_fmea_id_fk" FOREIGN KEY ("fmea_id") REFERENCES "public"."fmea"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea_row" DROP CONSTRAINT IF EXISTS "fmea_row_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "fmea_row" ADD CONSTRAINT "fmea_row_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea" DROP CONSTRAINT IF EXISTS "fmea_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "fmea" ADD CONSTRAINT "fmea_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea" DROP CONSTRAINT IF EXISTS "fmea_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "fmea" ADD CONSTRAINT "fmea_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea" DROP CONSTRAINT IF EXISTS "fmea_operation_id_item_method_operation_id_fk";--> statement-breakpoint
ALTER TABLE "fmea" ADD CONSTRAINT "fmea_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea" DROP CONSTRAINT IF EXISTS "fmea_owner_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "fmea" ADD CONSTRAINT "fmea_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "fmea" DROP CONSTRAINT IF EXISTS "fmea_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "fmea" ADD CONSTRAINT "fmea_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit_content" DROP CONSTRAINT IF EXISTS "handling_unit_content_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit_content" ADD CONSTRAINT "handling_unit_content_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit_content" DROP CONSTRAINT IF EXISTS "handling_unit_content_unit_id_handling_unit_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit_content" ADD CONSTRAINT "handling_unit_content_unit_id_handling_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."handling_unit"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit_content" DROP CONSTRAINT IF EXISTS "handling_unit_content_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit_content" ADD CONSTRAINT "handling_unit_content_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit_content" DROP CONSTRAINT IF EXISTS "handling_unit_content_lot_id_inventory_lot_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit_content" ADD CONSTRAINT "handling_unit_content_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit_settings" DROP CONSTRAINT IF EXISTS "handling_unit_settings_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit_settings" ADD CONSTRAINT "handling_unit_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit_settings" DROP CONSTRAINT IF EXISTS "handling_unit_settings_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit_settings" ADD CONSTRAINT "handling_unit_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit" DROP CONSTRAINT IF EXISTS "handling_unit_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit" ADD CONSTRAINT "handling_unit_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit" DROP CONSTRAINT IF EXISTS "handling_unit_parent_id_handling_unit_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit" ADD CONSTRAINT "handling_unit_parent_id_handling_unit_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."handling_unit"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit" DROP CONSTRAINT IF EXISTS "handling_unit_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit" ADD CONSTRAINT "handling_unit_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit" DROP CONSTRAINT IF EXISTS "handling_unit_bin_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit" ADD CONSTRAINT "handling_unit_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit" DROP CONSTRAINT IF EXISTS "handling_unit_shipment_document_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit" ADD CONSTRAINT "handling_unit_shipment_document_id_inventory_document_id_fk" FOREIGN KEY ("shipment_document_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit" DROP CONSTRAINT IF EXISTS "handling_unit_closed_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit" ADD CONSTRAINT "handling_unit_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "handling_unit" DROP CONSTRAINT IF EXISTS "handling_unit_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "handling_unit" ADD CONSTRAINT "handling_unit_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "implementation_step_check" DROP CONSTRAINT IF EXISTS "implementation_step_check_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "implementation_step_check" ADD CONSTRAINT "implementation_step_check_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "implementation_step_check" DROP CONSTRAINT IF EXISTS "implementation_step_check_checked_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "implementation_step_check" ADD CONSTRAINT "implementation_step_check_checked_by_user_id_fk" FOREIGN KEY ("checked_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_plan_id_inspection_plan_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_plan_id_inspection_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."inspection_plan"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_receipt_line_id_inventory_document_line_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_receipt_line_id_inventory_document_line_id_fk" FOREIGN KEY ("receipt_line_id") REFERENCES "public"."inventory_document_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_document_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_document_id_inventory_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_operation_id_work_order_operation_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_decided_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_reviewed_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_quality_issue_id_quality_issue_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_quality_issue_id_quality_issue_id_fk" FOREIGN KEY ("quality_issue_id") REFERENCES "public"."quality_issue"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_lot" DROP CONSTRAINT IF EXISTS "inspection_lot_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD CONSTRAINT "inspection_lot_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_measurement" DROP CONSTRAINT IF EXISTS "inspection_measurement_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_measurement" ADD CONSTRAINT "inspection_measurement_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_measurement" DROP CONSTRAINT IF EXISTS "inspection_measurement_lot_id_inspection_lot_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_measurement" ADD CONSTRAINT "inspection_measurement_lot_id_inspection_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inspection_lot"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_measurement" DROP CONSTRAINT IF EXISTS "inspection_measurement_characteristic_id_inspection_plan_characteristic_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_measurement" ADD CONSTRAINT "inspection_measurement_characteristic_id_inspection_plan_characteristic_id_fk" FOREIGN KEY ("characteristic_id") REFERENCES "public"."inspection_plan_characteristic"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_measurement" DROP CONSTRAINT IF EXISTS "inspection_measurement_gauge_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_measurement" ADD CONSTRAINT "inspection_measurement_gauge_id_register_item_id_fk" FOREIGN KEY ("gauge_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_measurement" DROP CONSTRAINT IF EXISTS "inspection_measurement_recorded_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_measurement" ADD CONSTRAINT "inspection_measurement_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" DROP CONSTRAINT IF EXISTS "inspection_plan_characteristic_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" ADD CONSTRAINT "inspection_plan_characteristic_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" DROP CONSTRAINT IF EXISTS "inspection_plan_characteristic_plan_id_inspection_plan_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" ADD CONSTRAINT "inspection_plan_characteristic_plan_id_inspection_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."inspection_plan"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" DROP CONSTRAINT IF EXISTS "inspection_plan_characteristic_gauge_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" ADD CONSTRAINT "inspection_plan_characteristic_gauge_id_register_item_id_fk" FOREIGN KEY ("gauge_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan" DROP CONSTRAINT IF EXISTS "inspection_plan_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan" ADD CONSTRAINT "inspection_plan_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan" DROP CONSTRAINT IF EXISTS "inspection_plan_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan" ADD CONSTRAINT "inspection_plan_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan" DROP CONSTRAINT IF EXISTS "inspection_plan_operation_id_item_method_operation_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan" ADD CONSTRAINT "inspection_plan_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan" DROP CONSTRAINT IF EXISTS "inspection_plan_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan" ADD CONSTRAINT "inspection_plan_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan" DROP CONSTRAINT IF EXISTS "inspection_plan_activated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan" ADD CONSTRAINT "inspection_plan_activated_by_user_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan" DROP CONSTRAINT IF EXISTS "inspection_plan_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan" ADD CONSTRAINT "inspection_plan_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_configuration" DROP CONSTRAINT IF EXISTS "item_configuration_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_configuration" ADD CONSTRAINT "item_configuration_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_configuration" DROP CONSTRAINT IF EXISTS "item_configuration_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "item_configuration" ADD CONSTRAINT "item_configuration_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_configuration" DROP CONSTRAINT IF EXISTS "item_configuration_method_id_item_method_id_fk";--> statement-breakpoint
ALTER TABLE "item_configuration" ADD CONSTRAINT "item_configuration_method_id_item_method_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."item_method"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_configuration" DROP CONSTRAINT IF EXISTS "item_configuration_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "item_configuration" ADD CONSTRAINT "item_configuration_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_configuration_use" DROP CONSTRAINT IF EXISTS "item_configuration_use_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_configuration_use" ADD CONSTRAINT "item_configuration_use_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_configuration_use" DROP CONSTRAINT IF EXISTS "item_configuration_use_configuration_id_item_configuration_id_fk";--> statement-breakpoint
ALTER TABLE "item_configuration_use" ADD CONSTRAINT "item_configuration_use_configuration_id_item_configuration_id_fk" FOREIGN KEY ("configuration_id") REFERENCES "public"."item_configuration"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_configuration_use" DROP CONSTRAINT IF EXISTS "item_configuration_use_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "item_configuration_use" ADD CONSTRAINT "item_configuration_use_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_formula_output" DROP CONSTRAINT IF EXISTS "item_formula_output_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_formula_output" ADD CONSTRAINT "item_formula_output_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_formula_output" DROP CONSTRAINT IF EXISTS "item_formula_output_item_id_item_formula_item_id_fk";--> statement-breakpoint
ALTER TABLE "item_formula_output" ADD CONSTRAINT "item_formula_output_item_id_item_formula_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item_formula"("item_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_formula_output" DROP CONSTRAINT IF EXISTS "item_formula_output_output_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "item_formula_output" ADD CONSTRAINT "item_formula_output_output_item_id_item_id_fk" FOREIGN KEY ("output_item_id") REFERENCES "public"."item"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_formula" DROP CONSTRAINT IF EXISTS "item_formula_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "item_formula" ADD CONSTRAINT "item_formula_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_formula" DROP CONSTRAINT IF EXISTS "item_formula_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_formula" ADD CONSTRAINT "item_formula_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_formula" DROP CONSTRAINT IF EXISTS "item_formula_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "item_formula" ADD CONSTRAINT "item_formula_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_substance_id_material_property_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_substance_id_material_property_id_fk" FOREIGN KEY ("substance_id") REFERENCES "public"."material_property"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_form_id_material_property_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_form_id_material_property_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."material_property"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_grade_id_material_property_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_grade_id_material_property_id_fk" FOREIGN KEY ("grade_id") REFERENCES "public"."material_property"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_finish_id_material_property_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_finish_id_material_property_id_fk" FOREIGN KEY ("finish_id") REFERENCES "public"."material_property"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_dimension_id_material_property_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_dimension_id_material_property_id_fk" FOREIGN KEY ("dimension_id") REFERENCES "public"."material_property"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_material" DROP CONSTRAINT IF EXISTS "item_material_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "item_material" ADD CONSTRAINT "item_material_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_rework" DROP CONSTRAINT IF EXISTS "item_method_rework_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_method_rework" ADD CONSTRAINT "item_method_rework_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_rework" DROP CONSTRAINT IF EXISTS "item_method_rework_method_id_item_method_id_fk";--> statement-breakpoint
ALTER TABLE "item_method_rework" ADD CONSTRAINT "item_method_rework_method_id_item_method_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."item_method"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_rework" DROP CONSTRAINT IF EXISTS "item_method_rework_operation_id_item_method_operation_id_fk";--> statement-breakpoint
ALTER TABLE "item_method_rework" ADD CONSTRAINT "item_method_rework_operation_id_item_method_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."item_method_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_planning" DROP CONSTRAINT IF EXISTS "item_planning_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "item_planning" ADD CONSTRAINT "item_planning_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_planning" DROP CONSTRAINT IF EXISTS "item_planning_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "item_planning" ADD CONSTRAINT "item_planning_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_planning" DROP CONSTRAINT IF EXISTS "item_planning_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_planning" ADD CONSTRAINT "item_planning_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_planning" DROP CONSTRAINT IF EXISTS "item_planning_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "item_planning" ADD CONSTRAINT "item_planning_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "label_template" DROP CONSTRAINT IF EXISTS "label_template_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "label_template" ADD CONSTRAINT "label_template_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "label_template" DROP CONSTRAINT IF EXISTS "label_template_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "label_template" ADD CONSTRAINT "label_template_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "label_template" DROP CONSTRAINT IF EXISTS "label_template_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "label_template" ADD CONSTRAINT "label_template_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_part" DROP CONSTRAINT IF EXISTS "maintenance_part_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "maintenance_part" ADD CONSTRAINT "maintenance_part_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_part" DROP CONSTRAINT IF EXISTS "maintenance_part_plan_id_maintenance_plan_id_fk";--> statement-breakpoint
ALTER TABLE "maintenance_part" ADD CONSTRAINT "maintenance_part_plan_id_maintenance_plan_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."maintenance_plan"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_part" DROP CONSTRAINT IF EXISTS "maintenance_part_order_id_maintenance_order_id_fk";--> statement-breakpoint
ALTER TABLE "maintenance_part" ADD CONSTRAINT "maintenance_part_order_id_maintenance_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."maintenance_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_part" DROP CONSTRAINT IF EXISTS "maintenance_part_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "maintenance_part" ADD CONSTRAINT "maintenance_part_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_part" DROP CONSTRAINT IF EXISTS "maintenance_part_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "maintenance_part" ADD CONSTRAINT "maintenance_part_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_part" DROP CONSTRAINT IF EXISTS "maintenance_part_bin_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "maintenance_part" ADD CONSTRAINT "maintenance_part_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "maintenance_part" DROP CONSTRAINT IF EXISTS "maintenance_part_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "maintenance_part" ADD CONSTRAINT "maintenance_part_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_property" DROP CONSTRAINT IF EXISTS "material_property_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "material_property" ADD CONSTRAINT "material_property_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_property" DROP CONSTRAINT IF EXISTS "material_property_parent_id_material_property_id_fk";--> statement-breakpoint
ALTER TABLE "material_property" ADD CONSTRAINT "material_property_parent_id_material_property_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."material_property"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_operation_id_work_order_operation_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_work_center_id_work_center_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_to_bin_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_to_bin_id_register_item_id_fk" FOREIGN KEY ("to_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_requested_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_handled_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_handled_by_user_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "material_request" DROP CONSTRAINT IF EXISTS "material_request_document_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "material_request" ADD CONSTRAINT "material_request_document_id_inventory_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "oauth_app" DROP CONSTRAINT IF EXISTS "oauth_app_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "oauth_app" ADD CONSTRAINT "oauth_app_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "oauth_app" DROP CONSTRAINT IF EXISTS "oauth_app_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "oauth_app" ADD CONSTRAINT "oauth_app_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch_member" DROP CONSTRAINT IF EXISTS "operation_batch_member_batch_id_operation_batch_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch_member" ADD CONSTRAINT "operation_batch_member_batch_id_operation_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."operation_batch"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch_member" DROP CONSTRAINT IF EXISTS "operation_batch_member_operation_id_work_order_operation_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch_member" ADD CONSTRAINT "operation_batch_member_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch_member" DROP CONSTRAINT IF EXISTS "operation_batch_member_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch_member" ADD CONSTRAINT "operation_batch_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch" DROP CONSTRAINT IF EXISTS "operation_batch_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch" ADD CONSTRAINT "operation_batch_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch" DROP CONSTRAINT IF EXISTS "operation_batch_work_center_id_work_center_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch" ADD CONSTRAINT "operation_batch_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch" DROP CONSTRAINT IF EXISTS "operation_batch_started_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch" ADD CONSTRAINT "operation_batch_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch" DROP CONSTRAINT IF EXISTS "operation_batch_finished_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch" ADD CONSTRAINT "operation_batch_finished_by_user_id_fk" FOREIGN KEY ("finished_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "operation_batch" DROP CONSTRAINT IF EXISTS "operation_batch_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "operation_batch" ADD CONSTRAINT "operation_batch_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "passkey" DROP CONSTRAINT IF EXISTS "passkey_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "passkey" ADD CONSTRAINT "passkey_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pdf_template" DROP CONSTRAINT IF EXISTS "pdf_template_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "pdf_template" ADD CONSTRAINT "pdf_template_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "pdf_template" DROP CONSTRAINT IF EXISTS "pdf_template_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "pdf_template" ADD CONSTRAINT "pdf_template_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_firmed_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_firmed_by_user_id_fk" FOREIGN KEY ("firmed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_purchase_order_line_id_purchase_order_line_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_purchase_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_converted_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_converted_by_user_id_fk" FOREIGN KEY ("converted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planned_order" DROP CONSTRAINT IF EXISTS "planned_order_run_id_planning_run_id_fk";--> statement-breakpoint
ALTER TABLE "planned_order" ADD CONSTRAINT "planned_order_run_id_planning_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."planning_run"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_planned_order_id_planned_order_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_planned_order_id_planned_order_id_fk" FOREIGN KEY ("planned_order_id") REFERENCES "public"."planned_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_purchase_order_line_id_purchase_order_line_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_purchase_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_run_id_planning_run_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_run_id_planning_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."planning_run"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_action" DROP CONSTRAINT IF EXISTS "planning_action_decided_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "planning_action" ADD CONSTRAINT "planning_action_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_run" DROP CONSTRAINT IF EXISTS "planning_run_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "planning_run" ADD CONSTRAINT "planning_run_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_run" DROP CONSTRAINT IF EXISTS "planning_run_started_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "planning_run" ADD CONSTRAINT "planning_run_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_settings" DROP CONSTRAINT IF EXISTS "planning_settings_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "planning_settings" ADD CONSTRAINT "planning_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "planning_settings" DROP CONSTRAINT IF EXISTS "planning_settings_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "planning_settings" ADD CONSTRAINT "planning_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "pricing_rule" DROP CONSTRAINT IF EXISTS "pricing_rule_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "pricing_rule" DROP CONSTRAINT IF EXISTS "pricing_rule_customer_id_customer_id_fk";--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "pricing_rule" DROP CONSTRAINT IF EXISTS "pricing_rule_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "pricing_rule" DROP CONSTRAINT IF EXISTS "pricing_rule_item_category_id_item_category_id_fk";--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_item_category_id_item_category_id_fk" FOREIGN KEY ("item_category_id") REFERENCES "public"."item_category"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "pricing_rule" DROP CONSTRAINT IF EXISTS "pricing_rule_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "pricing_rule" DROP CONSTRAINT IF EXISTS "pricing_rule_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "pricing_rule" ADD CONSTRAINT "pricing_rule_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "print_job" DROP CONSTRAINT IF EXISTS "print_job_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "print_job" DROP CONSTRAINT IF EXISTS "print_job_printer_id_printer_id_fk";--> statement-breakpoint
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_printer_id_printer_id_fk" FOREIGN KEY ("printer_id") REFERENCES "public"."printer"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "print_job" DROP CONSTRAINT IF EXISTS "print_job_label_template_id_label_template_id_fk";--> statement-breakpoint
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_label_template_id_label_template_id_fk" FOREIGN KEY ("label_template_id") REFERENCES "public"."label_template"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "print_job" DROP CONSTRAINT IF EXISTS "print_job_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "print_job" ADD CONSTRAINT "print_job_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "printer" DROP CONSTRAINT IF EXISTS "printer_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "printer" ADD CONSTRAINT "printer_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "printer" DROP CONSTRAINT IF EXISTS "printer_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "printer" ADD CONSTRAINT "printer_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "printer" DROP CONSTRAINT IF EXISTS "printer_work_center_id_work_center_id_fk";--> statement-breakpoint
ALTER TABLE "printer" ADD CONSTRAINT "printer_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "printer" DROP CONSTRAINT IF EXISTS "printer_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "printer" ADD CONSTRAINT "printer_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "printing_settings" DROP CONSTRAINT IF EXISTS "printing_settings_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "printing_settings" ADD CONSTRAINT "printing_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "printing_settings" DROP CONSTRAINT IF EXISTS "printing_settings_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "printing_settings" ADD CONSTRAINT "printing_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" DROP CONSTRAINT IF EXISTS "purchase_receipt_price_document_line_id_inventory_document_line_id_fk";--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" ADD CONSTRAINT "purchase_receipt_price_document_line_id_inventory_document_line_id_fk" FOREIGN KEY ("document_line_id") REFERENCES "public"."inventory_document_line"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" DROP CONSTRAINT IF EXISTS "purchase_receipt_price_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" ADD CONSTRAINT "purchase_receipt_price_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" DROP CONSTRAINT IF EXISTS "purchase_receipt_price_document_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" ADD CONSTRAINT "purchase_receipt_price_document_id_inventory_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."inventory_document"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" DROP CONSTRAINT IF EXISTS "purchase_receipt_price_order_line_id_purchase_order_line_id_fk";--> statement-breakpoint
ALTER TABLE "purchase_receipt_price" ADD CONSTRAINT "purchase_receipt_price_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_signature" DROP CONSTRAINT IF EXISTS "record_signature_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "record_signature" ADD CONSTRAINT "record_signature_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_signature" DROP CONSTRAINT IF EXISTS "record_signature_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "record_signature" ADD CONSTRAINT "record_signature_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_owner_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_work_center_id_work_center_id_fk";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_project_id_project_id_fk";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_cover" DROP CONSTRAINT IF EXISTS "service_contract_cover_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_cover" ADD CONSTRAINT "service_contract_cover_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_cover" DROP CONSTRAINT IF EXISTS "service_contract_cover_contract_id_service_contract_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_cover" ADD CONSTRAINT "service_contract_cover_contract_id_service_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."service_contract"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_cover" DROP CONSTRAINT IF EXISTS "service_contract_cover_unit_id_service_unit_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_cover" ADD CONSTRAINT "service_contract_cover_unit_id_service_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."service_unit"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_cover" DROP CONSTRAINT IF EXISTS "service_contract_cover_customer_site_id_customer_site_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_cover" ADD CONSTRAINT "service_contract_cover_customer_site_id_customer_site_id_fk" FOREIGN KEY ("customer_site_id") REFERENCES "public"."customer_site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract" DROP CONSTRAINT IF EXISTS "service_contract_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract" ADD CONSTRAINT "service_contract_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract" DROP CONSTRAINT IF EXISTS "service_contract_customer_id_customer_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract" ADD CONSTRAINT "service_contract_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract" DROP CONSTRAINT IF EXISTS "service_contract_project_id_project_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract" ADD CONSTRAINT "service_contract_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract" DROP CONSTRAINT IF EXISTS "service_contract_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract" ADD CONSTRAINT "service_contract_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract" DROP CONSTRAINT IF EXISTS "service_contract_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract" ADD CONSTRAINT "service_contract_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_signature" DROP CONSTRAINT IF EXISTS "service_job_signature_job_id_service_job_id_fk";--> statement-breakpoint
ALTER TABLE "service_job_signature" ADD CONSTRAINT "service_job_signature_job_id_service_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."service_job"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_signature" DROP CONSTRAINT IF EXISTS "service_job_signature_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "service_job_signature" ADD CONSTRAINT "service_job_signature_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_signature" DROP CONSTRAINT IF EXISTS "service_job_signature_captured_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_job_signature" ADD CONSTRAINT "service_job_signature_captured_by_user_id_fk" FOREIGN KEY ("captured_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_plan" DROP CONSTRAINT IF EXISTS "service_plan_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "service_plan" ADD CONSTRAINT "service_plan_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_plan" DROP CONSTRAINT IF EXISTS "service_plan_unit_id_service_unit_id_fk";--> statement-breakpoint
ALTER TABLE "service_plan" ADD CONSTRAINT "service_plan_unit_id_service_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."service_unit"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_plan" DROP CONSTRAINT IF EXISTS "service_plan_project_id_project_id_fk";--> statement-breakpoint
ALTER TABLE "service_plan" ADD CONSTRAINT "service_plan_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_plan" DROP CONSTRAINT IF EXISTS "service_plan_last_job_id_service_job_id_fk";--> statement-breakpoint
ALTER TABLE "service_plan" ADD CONSTRAINT "service_plan_last_job_id_service_job_id_fk" FOREIGN KEY ("last_job_id") REFERENCES "public"."service_job"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_plan" DROP CONSTRAINT IF EXISTS "service_plan_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_plan" ADD CONSTRAINT "service_plan_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_plan" DROP CONSTRAINT IF EXISTS "service_plan_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_plan" ADD CONSTRAINT "service_plan_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_limit" DROP CONSTRAINT IF EXISTS "service_return_limit_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "service_return_limit" ADD CONSTRAINT "service_return_limit_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_limit" DROP CONSTRAINT IF EXISTS "service_return_limit_customer_id_customer_id_fk";--> statement-breakpoint
ALTER TABLE "service_return_limit" ADD CONSTRAINT "service_return_limit_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_limit" DROP CONSTRAINT IF EXISTS "service_return_limit_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "service_return_limit" ADD CONSTRAINT "service_return_limit_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_limit" DROP CONSTRAINT IF EXISTS "service_return_limit_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_return_limit" ADD CONSTRAINT "service_return_limit_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_limit" DROP CONSTRAINT IF EXISTS "service_return_limit_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_return_limit" ADD CONSTRAINT "service_return_limit_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_van" DROP CONSTRAINT IF EXISTS "service_van_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "service_van" ADD CONSTRAINT "service_van_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_van" DROP CONSTRAINT IF EXISTS "service_van_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_van" ADD CONSTRAINT "service_van_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_van" DROP CONSTRAINT IF EXISTS "service_van_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "service_van" ADD CONSTRAINT "service_van_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_van" DROP CONSTRAINT IF EXISTS "service_van_bin_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "service_van" ADD CONSTRAINT "service_van_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_van" DROP CONSTRAINT IF EXISTS "service_van_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_van" ADD CONSTRAINT "service_van_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "suggestion" DROP CONSTRAINT IF EXISTS "suggestion_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "suggestion" ADD CONSTRAINT "suggestion_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "suggestion" DROP CONSTRAINT IF EXISTS "suggestion_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "suggestion" ADD CONSTRAINT "suggestion_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "suggestion" DROP CONSTRAINT IF EXISTS "suggestion_answered_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "suggestion" ADD CONSTRAINT "suggestion_answered_by_user_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "suggestion" DROP CONSTRAINT IF EXISTS "suggestion_task_id_task_id_fk";--> statement-breakpoint
ALTER TABLE "suggestion" ADD CONSTRAINT "suggestion_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill_line" DROP CONSTRAINT IF EXISTS "supplier_bill_line_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill_line" DROP CONSTRAINT IF EXISTS "supplier_bill_line_bill_id_supplier_bill_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_bill_id_supplier_bill_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."supplier_bill"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill_line" DROP CONSTRAINT IF EXISTS "supplier_bill_line_order_line_id_purchase_order_line_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill_line" DROP CONSTRAINT IF EXISTS "supplier_bill_line_order_id_purchase_order_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_order_id_purchase_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill_line" DROP CONSTRAINT IF EXISTS "supplier_bill_line_receipt_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_receipt_id_inventory_document_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill_line" DROP CONSTRAINT IF EXISTS "supplier_bill_line_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill_line" DROP CONSTRAINT IF EXISTS "supplier_bill_line_tax_code_id_tax_code_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_tax_code_id_tax_code_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_code"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_override_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_override_by_user_id_fk" FOREIGN KEY ("override_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_approved_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_paid_marked_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_paid_marked_by_user_id_fk" FOREIGN KEY ("paid_marked_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_voided_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_voided_by_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" DROP CONSTRAINT IF EXISTS "supplier_bill_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_car" DROP CONSTRAINT IF EXISTS "supplier_car_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_car" ADD CONSTRAINT "supplier_car_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_car" DROP CONSTRAINT IF EXISTS "supplier_car_issue_id_quality_issue_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_car" ADD CONSTRAINT "supplier_car_issue_id_quality_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."quality_issue"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_car" DROP CONSTRAINT IF EXISTS "supplier_car_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_car" ADD CONSTRAINT "supplier_car_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_car" DROP CONSTRAINT IF EXISTS "supplier_car_sent_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_car" ADD CONSTRAINT "supplier_car_sent_by_user_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_car" DROP CONSTRAINT IF EXISTS "supplier_car_decided_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_car" ADD CONSTRAINT "supplier_car_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_car" DROP CONSTRAINT IF EXISTS "supplier_car_closed_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_car" ADD CONSTRAINT "supplier_car_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_car" DROP CONSTRAINT IF EXISTS "supplier_car_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_car" ADD CONSTRAINT "supplier_car_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_account" DROP CONSTRAINT IF EXISTS "supplier_portal_account_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_account" ADD CONSTRAINT "supplier_portal_account_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_account" DROP CONSTRAINT IF EXISTS "supplier_portal_account_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_account" ADD CONSTRAINT "supplier_portal_account_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_account" DROP CONSTRAINT IF EXISTS "supplier_portal_account_contact_id_supplier_contact_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_account" ADD CONSTRAINT "supplier_portal_account_contact_id_supplier_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."supplier_contact"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_account" DROP CONSTRAINT IF EXISTS "supplier_portal_account_invited_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_account" ADD CONSTRAINT "supplier_portal_account_invited_by_user_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_account" DROP CONSTRAINT IF EXISTS "supplier_portal_account_disabled_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_account" ADD CONSTRAINT "supplier_portal_account_disabled_by_user_id_fk" FOREIGN KEY ("disabled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_session" DROP CONSTRAINT IF EXISTS "supplier_portal_session_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_session" ADD CONSTRAINT "supplier_portal_session_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_session" DROP CONSTRAINT IF EXISTS "supplier_portal_session_account_id_supplier_portal_account_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_session" ADD CONSTRAINT "supplier_portal_session_account_id_supplier_portal_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."supplier_portal_account"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_settings" DROP CONSTRAINT IF EXISTS "supplier_portal_settings_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_settings" ADD CONSTRAINT "supplier_portal_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_portal_settings" DROP CONSTRAINT IF EXISTS "supplier_portal_settings_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_portal_settings" ADD CONSTRAINT "supplier_portal_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_process" DROP CONSTRAINT IF EXISTS "supplier_process_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_process" ADD CONSTRAINT "supplier_process_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_process" DROP CONSTRAINT IF EXISTS "supplier_process_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_process" ADD CONSTRAINT "supplier_process_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_process" DROP CONSTRAINT IF EXISTS "supplier_process_process_id_process_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_process" ADD CONSTRAINT "supplier_process_process_id_process_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."process"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_process" DROP CONSTRAINT IF EXISTS "supplier_process_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_process" ADD CONSTRAINT "supplier_process_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return_line" DROP CONSTRAINT IF EXISTS "supplier_return_line_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return_line" ADD CONSTRAINT "supplier_return_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return_line" DROP CONSTRAINT IF EXISTS "supplier_return_line_return_id_supplier_return_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return_line" ADD CONSTRAINT "supplier_return_line_return_id_supplier_return_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."supplier_return"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return_line" DROP CONSTRAINT IF EXISTS "supplier_return_line_receipt_line_id_inventory_document_line_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return_line" ADD CONSTRAINT "supplier_return_line_receipt_line_id_inventory_document_line_id_fk" FOREIGN KEY ("receipt_line_id") REFERENCES "public"."inventory_document_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return_line" DROP CONSTRAINT IF EXISTS "supplier_return_line_purchase_order_line_id_purchase_order_line_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return_line" ADD CONSTRAINT "supplier_return_line_purchase_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return_line" DROP CONSTRAINT IF EXISTS "supplier_return_line_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return_line" ADD CONSTRAINT "supplier_return_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return_line" DROP CONSTRAINT IF EXISTS "supplier_return_line_bin_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return_line" ADD CONSTRAINT "supplier_return_line_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_purchase_order_id_purchase_order_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_purchase_order_id_purchase_order_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_quality_issue_id_quality_issue_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_quality_issue_id_quality_issue_id_fk" FOREIGN KEY ("quality_issue_id") REFERENCES "public"."quality_issue"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_supplier_car_id_supplier_car_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_supplier_car_id_supplier_car_id_fk" FOREIGN KEY ("supplier_car_id") REFERENCES "public"."supplier_car"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_document_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_document_id_inventory_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_shipped_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_shipped_by_user_id_fk" FOREIGN KEY ("shipped_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_cancelled_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tax_code" DROP CONSTRAINT IF EXISTS "tax_code_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "tax_code" ADD CONSTRAINT "tax_code_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tax_code" DROP CONSTRAINT IF EXISTS "tax_code_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "tax_code" ADD CONSTRAINT "tax_code_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tax_code" DROP CONSTRAINT IF EXISTS "tax_code_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "tax_code" ADD CONSTRAINT "tax_code_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_checkout" DROP CONSTRAINT IF EXISTS "tool_checkout_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "tool_checkout" ADD CONSTRAINT "tool_checkout_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_checkout" DROP CONSTRAINT IF EXISTS "tool_checkout_tool_id_tool_id_fk";--> statement-breakpoint
ALTER TABLE "tool_checkout" ADD CONSTRAINT "tool_checkout_tool_id_tool_id_fk" FOREIGN KEY ("tool_id") REFERENCES "public"."tool"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_checkout" DROP CONSTRAINT IF EXISTS "tool_checkout_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "tool_checkout" ADD CONSTRAINT "tool_checkout_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_checkout" DROP CONSTRAINT IF EXISTS "tool_checkout_contractor_id_contractor_id_fk";--> statement-breakpoint
ALTER TABLE "tool_checkout" ADD CONSTRAINT "tool_checkout_contractor_id_contractor_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."contractor"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_checkout" DROP CONSTRAINT IF EXISTS "tool_checkout_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "tool_checkout" ADD CONSTRAINT "tool_checkout_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_checkout" DROP CONSTRAINT IF EXISTS "tool_checkout_checked_out_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "tool_checkout" ADD CONSTRAINT "tool_checkout_checked_out_by_user_id_fk" FOREIGN KEY ("checked_out_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_checkout" DROP CONSTRAINT IF EXISTS "tool_checkout_returned_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "tool_checkout" ADD CONSTRAINT "tool_checkout_returned_by_user_id_fk" FOREIGN KEY ("returned_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool" DROP CONSTRAINT IF EXISTS "tool_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool" DROP CONSTRAINT IF EXISTS "tool_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool" DROP CONSTRAINT IF EXISTS "tool_gauge_id_gauge_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_gauge_id_gauge_register_item_id_fk" FOREIGN KEY ("gauge_id") REFERENCES "public"."gauge"("register_item_id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool" DROP CONSTRAINT IF EXISTS "tool_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool" DROP CONSTRAINT IF EXISTS "tool_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_assignment" DROP CONSTRAINT IF EXISTS "training_assignment_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "training_assignment" ADD CONSTRAINT "training_assignment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_assignment" DROP CONSTRAINT IF EXISTS "training_assignment_course_id_training_course_id_fk";--> statement-breakpoint
ALTER TABLE "training_assignment" ADD CONSTRAINT "training_assignment_course_id_training_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."training_course"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_assignment" DROP CONSTRAINT IF EXISTS "training_assignment_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_assignment" ADD CONSTRAINT "training_assignment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_assignment" DROP CONSTRAINT IF EXISTS "training_assignment_department_id_department_id_fk";--> statement-breakpoint
ALTER TABLE "training_assignment" ADD CONSTRAINT "training_assignment_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_assignment" DROP CONSTRAINT IF EXISTS "training_assignment_skill_id_skill_id_fk";--> statement-breakpoint
ALTER TABLE "training_assignment" ADD CONSTRAINT "training_assignment_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_assignment" DROP CONSTRAINT IF EXISTS "training_assignment_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_assignment" ADD CONSTRAINT "training_assignment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_attempt" DROP CONSTRAINT IF EXISTS "training_attempt_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "training_attempt" ADD CONSTRAINT "training_attempt_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_attempt" DROP CONSTRAINT IF EXISTS "training_attempt_course_id_training_course_id_fk";--> statement-breakpoint
ALTER TABLE "training_attempt" ADD CONSTRAINT "training_attempt_course_id_training_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."training_course"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_attempt" DROP CONSTRAINT IF EXISTS "training_attempt_assignment_id_training_assignment_id_fk";--> statement-breakpoint
ALTER TABLE "training_attempt" ADD CONSTRAINT "training_attempt_assignment_id_training_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."training_assignment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_attempt" DROP CONSTRAINT IF EXISTS "training_attempt_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_attempt" ADD CONSTRAINT "training_attempt_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_completion" DROP CONSTRAINT IF EXISTS "training_completion_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "training_completion" ADD CONSTRAINT "training_completion_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_completion" DROP CONSTRAINT IF EXISTS "training_completion_course_id_training_course_id_fk";--> statement-breakpoint
ALTER TABLE "training_completion" ADD CONSTRAINT "training_completion_course_id_training_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."training_course"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_completion" DROP CONSTRAINT IF EXISTS "training_completion_assignment_id_training_assignment_id_fk";--> statement-breakpoint
ALTER TABLE "training_completion" ADD CONSTRAINT "training_completion_assignment_id_training_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."training_assignment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_completion" DROP CONSTRAINT IF EXISTS "training_completion_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_completion" ADD CONSTRAINT "training_completion_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_completion" DROP CONSTRAINT IF EXISTS "training_completion_member_skill_id_member_skill_id_fk";--> statement-breakpoint
ALTER TABLE "training_completion" ADD CONSTRAINT "training_completion_member_skill_id_member_skill_id_fk" FOREIGN KEY ("member_skill_id") REFERENCES "public"."member_skill"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_completion" DROP CONSTRAINT IF EXISTS "training_completion_recorded_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_completion" ADD CONSTRAINT "training_completion_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_course" DROP CONSTRAINT IF EXISTS "training_course_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "training_course" ADD CONSTRAINT "training_course_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_course" DROP CONSTRAINT IF EXISTS "training_course_grant_skill_id_skill_id_fk";--> statement-breakpoint
ALTER TABLE "training_course" ADD CONSTRAINT "training_course_grant_skill_id_skill_id_fk" FOREIGN KEY ("grant_skill_id") REFERENCES "public"."skill"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_course" DROP CONSTRAINT IF EXISTS "training_course_owner_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_course" ADD CONSTRAINT "training_course_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_course" DROP CONSTRAINT IF EXISTS "training_course_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_course" ADD CONSTRAINT "training_course_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_notice" DROP CONSTRAINT IF EXISTS "training_notice_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "training_notice" ADD CONSTRAINT "training_notice_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_notice" DROP CONSTRAINT IF EXISTS "training_notice_assignment_id_training_assignment_id_fk";--> statement-breakpoint
ALTER TABLE "training_notice" ADD CONSTRAINT "training_notice_assignment_id_training_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."training_assignment"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_notice" DROP CONSTRAINT IF EXISTS "training_notice_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "training_notice" ADD CONSTRAINT "training_notice_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_question" DROP CONSTRAINT IF EXISTS "training_question_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "training_question" ADD CONSTRAINT "training_question_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "training_question" DROP CONSTRAINT IF EXISTS "training_question_course_id_training_course_id_fk";--> statement-breakpoint
ALTER TABLE "training_question" ADD CONSTRAINT "training_question_course_id_training_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."training_course"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "user_signature_image" DROP CONSTRAINT IF EXISTS "user_signature_image_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "user_signature_image" ADD CONSTRAINT "user_signature_image_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_output" DROP CONSTRAINT IF EXISTS "work_order_output_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_output" ADD CONSTRAINT "work_order_output_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_output" DROP CONSTRAINT IF EXISTS "work_order_output_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_output" ADD CONSTRAINT "work_order_output_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_output" DROP CONSTRAINT IF EXISTS "work_order_output_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_output" ADD CONSTRAINT "work_order_output_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_operation_id_work_order_operation_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_supplier_process_id_supplier_process_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_supplier_process_id_supplier_process_id_fk" FOREIGN KEY ("supplier_process_id") REFERENCES "public"."supplier_process"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_purchase_order_id_purchase_order_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_purchase_order_id_purchase_order_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_purchase_order_line_id_purchase_order_line_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_purchase_order_line_id_purchase_order_line_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_outside" DROP CONSTRAINT IF EXISTS "work_order_outside_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_outside" ADD CONSTRAINT "work_order_outside_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" DROP CONSTRAINT IF EXISTS "work_order_part_scrap_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" ADD CONSTRAINT "work_order_part_scrap_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" DROP CONSTRAINT IF EXISTS "work_order_part_scrap_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" ADD CONSTRAINT "work_order_part_scrap_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" DROP CONSTRAINT IF EXISTS "work_order_part_scrap_operation_id_work_order_operation_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" ADD CONSTRAINT "work_order_part_scrap_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" DROP CONSTRAINT IF EXISTS "work_order_part_scrap_material_id_work_order_material_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" ADD CONSTRAINT "work_order_part_scrap_material_id_work_order_material_id_fk" FOREIGN KEY ("material_id") REFERENCES "public"."work_order_material"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" DROP CONSTRAINT IF EXISTS "work_order_part_scrap_reason_id_production_reason_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" ADD CONSTRAINT "work_order_part_scrap_reason_id_production_reason_id_fk" FOREIGN KEY ("reason_id") REFERENCES "public"."production_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" DROP CONSTRAINT IF EXISTS "work_order_part_scrap_recorded_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "work_order_part_scrap" ADD CONSTRAINT "work_order_part_scrap_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_wait" DROP CONSTRAINT IF EXISTS "workspace_automation_wait_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_automation_wait" ADD CONSTRAINT "workspace_automation_wait_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_wait" DROP CONSTRAINT IF EXISTS "workspace_automation_wait_rule_id_workspace_automation_rule_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_automation_wait" ADD CONSTRAINT "workspace_automation_wait_rule_id_workspace_automation_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."workspace_automation_rule"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_wait" DROP CONSTRAINT IF EXISTS "workspace_automation_wait_run_id_workspace_automation_run_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_automation_wait" ADD CONSTRAINT "workspace_automation_wait_run_id_workspace_automation_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."workspace_automation_run"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_domain_join" DROP CONSTRAINT IF EXISTS "workspace_domain_join_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_domain_join" ADD CONSTRAINT "workspace_domain_join_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_domain_join" DROP CONSTRAINT IF EXISTS "workspace_domain_join_user_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_domain_join" ADD CONSTRAINT "workspace_domain_join_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_domain" DROP CONSTRAINT IF EXISTS "workspace_domain_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_domain" ADD CONSTRAINT "workspace_domain_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_domain" DROP CONSTRAINT IF EXISTS "workspace_domain_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_domain" ADD CONSTRAINT "workspace_domain_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_extension" DROP CONSTRAINT IF EXISTS "workspace_extension_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_extension" ADD CONSTRAINT "workspace_extension_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_extension" DROP CONSTRAINT IF EXISTS "workspace_extension_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_extension" ADD CONSTRAINT "workspace_extension_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_extension" DROP CONSTRAINT IF EXISTS "workspace_extension_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_extension" ADD CONSTRAINT "workspace_extension_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_security_setting" DROP CONSTRAINT IF EXISTS "workspace_security_setting_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_security_setting" ADD CONSTRAINT "workspace_security_setting_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_security_setting" DROP CONSTRAINT IF EXISTS "workspace_security_setting_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_security_setting" ADD CONSTRAINT "workspace_security_setting_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_signature_settings" DROP CONSTRAINT IF EXISTS "workspace_signature_settings_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_signature_settings" ADD CONSTRAINT "workspace_signature_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_signature_settings" DROP CONSTRAINT IF EXISTS "workspace_signature_settings_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_signature_settings" ADD CONSTRAINT "workspace_signature_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_declaration_substance_substanceId_idx" ON "compliance_declaration_substance" USING btree ("substance_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_declaration_substance_workspaceId_idx" ON "compliance_declaration_substance" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "compliance_declaration_subject_unique" ON "compliance_declaration" USING btree ("workspace_id","regulation",coalesce("item_id", ''),coalesce("supplier_id", ''));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_declaration_itemId_idx" ON "compliance_declaration" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_declaration_supplierId_idx" ON "compliance_declaration" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "compliance_declaration_declaredBy_idx" ON "compliance_declaration" USING btree ("declared_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "compliance_substance_name_unique" ON "compliance_substance" USING btree ("workspace_id","regulation",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "configurator_family_item_unique" ON "configurator_family" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_family_workspaceId_idx" ON "configurator_family" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_family_createdBy_idx" ON "configurator_family" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_group_item_idx" ON "configurator_group" USING btree ("item_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_group_workspaceId_idx" ON "configurator_group" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "configurator_parameter_item_key_unique" ON "configurator_parameter" USING btree ("item_id",lower("key"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_parameter_workspaceId_idx" ON "configurator_parameter" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_parameter_groupId_idx" ON "configurator_parameter" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_rule_item_idx" ON "configurator_rule" USING btree ("item_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_rule_workspaceId_idx" ON "configurator_rule" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_rule_componentItemId_idx" ON "configurator_rule" USING btree ("component_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "configurator_rule_parameterId_idx" ON "configurator_rule" USING btree ("parameter_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contractor_skill_unique" ON "contractor_skill" USING btree ("contractor_id","skill_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_skill_skillId_idx" ON "contractor_skill" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_skill_workspaceId_idx" ON "contractor_skill" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_workspace_name_idx" ON "contractor" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_siteId_idx" ON "contractor" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_createdBy_idx" ON "contractor" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_task_taskId_idx" ON "contractor_task" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_task_workspaceId_idx" ON "contractor_task" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "contractor_task_addedBy_idx" ON "contractor_task" USING btree ("added_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "controlled_document_ack_unique" ON "controlled_document_ack" USING btree ("revision_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_ack_userId_idx" ON "controlled_document_ack" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_ack_workspaceId_idx" ON "controlled_document_ack" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_assignee_userId_idx" ON "controlled_document_assignee" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_assignee_workspaceId_idx" ON "controlled_document_assignee" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_assignee_createdBy_idx" ON "controlled_document_assignee" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "controlled_document_link_target_unique" ON "controlled_document_link" USING btree ("document_id","target_type",coalesce("item_id", "operation_id", "work_instruction_id"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_link_itemId_idx" ON "controlled_document_link" USING btree ("item_id") WHERE "controlled_document_link"."item_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_link_operationId_idx" ON "controlled_document_link" USING btree ("operation_id") WHERE "controlled_document_link"."operation_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_link_workInstructionId_idx" ON "controlled_document_link" USING btree ("work_instruction_id") WHERE "controlled_document_link"."work_instruction_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_link_workspaceId_idx" ON "controlled_document_link" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_link_createdBy_idx" ON "controlled_document_link" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "controlled_document_revision_unique" ON "controlled_document_revision" USING btree ("document_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "controlled_document_revision_effective_unique" ON "controlled_document_revision" USING btree ("document_id") WHERE "controlled_document_revision"."status" = 'effective';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_workspace_status_idx" ON "controlled_document_revision" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_bodyPageId_idx" ON "controlled_document_revision" USING btree ("body_page_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_bodyFileId_idx" ON "controlled_document_revision" USING btree ("body_file_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_bodyProjectId_idx" ON "controlled_document_revision" USING btree ("body_project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_submittedBy_idx" ON "controlled_document_revision" USING btree ("submitted_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_approvedBy_idx" ON "controlled_document_revision" USING btree ("approved_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_retiredBy_idx" ON "controlled_document_revision" USING btree ("retired_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_revision_createdBy_idx" ON "controlled_document_revision" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "controlled_document_workspace_number_unique" ON "controlled_document" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_ownerId_idx" ON "controlled_document" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_createdBy_idx" ON "controlled_document" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_ledgerEntryId_idx" ON "cost_layer" USING btree ("ledger_entry_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_item_site_idx" ON "cost_layer" USING btree ("item_id","site_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cost_layer_ledger_entry_unique" ON "cost_layer" USING btree ("ledger_entry_id") WHERE "cost_layer"."entry_number" > 0;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_open_idx" ON "cost_layer" USING btree ("item_id","site_id","received_on","entry_number") WHERE "cost_layer"."remaining" > 0;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_workspace_item_idx" ON "cost_layer" USING btree ("workspace_id","item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_siteId_idx" ON "cost_layer" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_use_layer_idx" ON "cost_layer_use" USING btree ("layer_id","posting_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_use_ledgerEntryId_idx" ON "cost_layer_use" USING btree ("ledger_entry_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_layer_use_workspaceId_idx" ON "cost_layer_use" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "demand_forecast_workspace_week_idx" ON "demand_forecast" USING btree ("workspace_id","week");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "demand_forecast_siteId_idx" ON "demand_forecast" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "demand_forecast_updatedBy_idx" ON "demand_forecast" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_bom_line_item_idx" ON "engineering_bom_line" USING btree ("item_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_bom_line_componentItemId_idx" ON "engineering_bom_line" USING btree ("component_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_bom_line_workspaceId_idx" ON "engineering_bom_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_bom_workspaceId_idx" ON "engineering_bom" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_bom_mbomMethodId_idx" ON "engineering_bom" USING btree ("mbom_method_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_bom_changedBy_idx" ON "engineering_bom" USING btree ("changed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_bom_reviewedBy_idx" ON "engineering_bom" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "engineering_settings_updatedBy_idx" ON "engineering_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "finance_settings_updatedBy_idx" ON "finance_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fmea_row_fmea_position_idx" ON "fmea_row" USING btree ("fmea_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fmea_row_workspaceId_idx" ON "fmea_row" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fmea_row_createdBy_idx" ON "fmea_row" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fmea_workspace_number_unique" ON "fmea" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fmea_itemId_idx" ON "fmea" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fmea_operationId_idx" ON "fmea" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fmea_ownerId_idx" ON "fmea" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fmea_createdBy_idx" ON "fmea" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "handling_unit_content_unit_item_lot_unique" ON "handling_unit_content" USING btree ("unit_id","item_id",coalesce("lot_id", ''));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_content_workspaceId_idx" ON "handling_unit_content" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_content_itemId_idx" ON "handling_unit_content" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_content_lotId_idx" ON "handling_unit_content" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_settings_updatedBy_idx" ON "handling_unit_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "handling_unit_workspace_number_unique" ON "handling_unit" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_workspace_created_idx" ON "handling_unit" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_parentId_idx" ON "handling_unit" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_siteId_idx" ON "handling_unit" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_binId_idx" ON "handling_unit" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_shipmentDocumentId_idx" ON "handling_unit" USING btree ("shipment_document_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_closedBy_idx" ON "handling_unit" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "handling_unit_createdBy_idx" ON "handling_unit" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "implementation_step_check_workspace_step_unique" ON "implementation_step_check" USING btree ("workspace_id","step_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "implementation_step_check_checkedBy_idx" ON "implementation_step_check" USING btree ("checked_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_lot_workspace_number_unique" ON "inspection_lot" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_lot_receipt_line_unique" ON "inspection_lot" USING btree ("receipt_line_id") WHERE "inspection_lot"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_lot_operation_unique" ON "inspection_lot" USING btree ("operation_id") WHERE "inspection_lot"."source" = 'operation' and "inspection_lot"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_lot_final_unique" ON "inspection_lot" USING btree ("work_order_id") WHERE "inspection_lot"."source" = 'final' and "inspection_lot"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_workspace_status_idx" ON "inspection_lot" USING btree ("workspace_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_family_supplier_idx" ON "inspection_lot" USING btree ("family_id","supplier_id","decided_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_planId_idx" ON "inspection_lot" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_receiptLineId_idx" ON "inspection_lot" USING btree ("receipt_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_operationId_idx" ON "inspection_lot" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_itemId_idx" ON "inspection_lot" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_supplierId_idx" ON "inspection_lot" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_documentId_idx" ON "inspection_lot" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_workOrderId_idx" ON "inspection_lot" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_qualityIssueId_idx" ON "inspection_lot" USING btree ("quality_issue_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_decidedBy_idx" ON "inspection_lot" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_reviewedBy_idx" ON "inspection_lot" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_lot_createdBy_idx" ON "inspection_lot" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_measurement_cell_unique" ON "inspection_measurement" USING btree ("lot_id","characteristic_id","sample_index");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_measurement_characteristic_idx" ON "inspection_measurement" USING btree ("characteristic_id","recorded_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_measurement_gauge_idx" ON "inspection_measurement" USING btree ("gauge_id","recorded_at") WHERE "inspection_measurement"."gauge_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_measurement_recordedBy_idx" ON "inspection_measurement" USING btree ("recorded_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_measurement_workspaceId_idx" ON "inspection_measurement" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_plan_characteristic_plan_key_unique" ON "inspection_plan_characteristic" USING btree ("plan_id","key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_characteristic_workspace_key_idx" ON "inspection_plan_characteristic" USING btree ("workspace_id","key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_characteristic_gaugeId_idx" ON "inspection_plan_characteristic" USING btree ("gauge_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_plan_family_revision_unique" ON "inspection_plan" USING btree ("family_id","revision");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_plan_family_active_unique" ON "inspection_plan" USING btree ("family_id") WHERE "inspection_plan"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_plan_family_draft_unique" ON "inspection_plan" USING btree ("family_id") WHERE "inspection_plan"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inspection_plan_active_target_unique" ON "inspection_plan" USING btree ("workspace_id","usage",coalesce("item_id", ''),coalesce("operation_id", ''),coalesce("supplier_id", '')) WHERE "inspection_plan"."status" = 'active';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_workspace_number_idx" ON "inspection_plan" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_itemId_idx" ON "inspection_plan" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_operationId_idx" ON "inspection_plan" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_supplierId_idx" ON "inspection_plan" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_activatedBy_idx" ON "inspection_plan" USING btree ("activated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_createdBy_idx" ON "inspection_plan" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_configuration_item_hash_unique" ON "item_configuration" USING btree ("item_id","answers_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_configuration_workspaceId_idx" ON "item_configuration" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_configuration_methodId_idx" ON "item_configuration" USING btree ("method_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_configuration_createdBy_idx" ON "item_configuration" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_configuration_use_record_unique" ON "item_configuration_use" USING btree ("record_type","record_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_configuration_use_configurationId_idx" ON "item_configuration_use" USING btree ("configuration_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_configuration_use_workspaceId_idx" ON "item_configuration_use" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_configuration_use_createdBy_idx" ON "item_configuration_use" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_formula_output_unique" ON "item_formula_output" USING btree ("item_id","output_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_formula_output_outputItemId_idx" ON "item_formula_output" USING btree ("output_item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_formula_output_workspaceId_idx" ON "item_formula_output" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_formula_workspaceId_idx" ON "item_formula" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_formula_updatedBy_idx" ON "item_formula" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_material_workspaceId_idx" ON "item_material" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_material_substanceId_idx" ON "item_material" USING btree ("substance_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_material_formId_idx" ON "item_material" USING btree ("form_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_material_gradeId_idx" ON "item_material" USING btree ("grade_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_material_finishId_idx" ON "item_material" USING btree ("finish_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_material_dimensionId_idx" ON "item_material" USING btree ("dimension_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_material_updatedBy_idx" ON "item_material" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_method_rework_method_idx" ON "item_method_rework" USING btree ("method_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_method_rework_operationId_idx" ON "item_method_rework" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_method_rework_workspaceId_idx" ON "item_method_rework" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_planning_workspace_site_idx" ON "item_planning" USING btree ("workspace_id","site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_planning_siteId_idx" ON "item_planning" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_planning_updatedBy_idx" ON "item_planning" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "label_template_workspace_kind_idx" ON "label_template" USING btree ("workspace_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "label_template_default_unique" ON "label_template" USING btree ("workspace_id","kind") WHERE "label_template"."is_default";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "label_template_createdBy_idx" ON "label_template" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "label_template_updatedBy_idx" ON "label_template" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_part_plan_idx" ON "maintenance_part" USING btree ("plan_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_part_order_idx" ON "maintenance_part" USING btree ("order_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_part_workspace_item_idx" ON "maintenance_part" USING btree ("workspace_id","item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_part_itemId_idx" ON "maintenance_part" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_part_siteId_idx" ON "maintenance_part" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_part_binId_idx" ON "maintenance_part" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_part_createdBy_idx" ON "maintenance_part" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "material_property_code_unique" ON "material_property" USING btree ("workspace_id","kind",coalesce("parent_id", ''),lower("code"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_property_parentId_idx" ON "material_property" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "material_request_workspace_number_unique" ON "material_request" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_workspace_status_idx" ON "material_request" USING btree ("workspace_id","status","requested_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_workOrderId_idx" ON "material_request" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_operationId_idx" ON "material_request" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_workCenterId_idx" ON "material_request" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_siteId_idx" ON "material_request" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_itemId_idx" ON "material_request" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_toBinId_idx" ON "material_request" USING btree ("to_bin_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_documentId_idx" ON "material_request" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_requestedBy_idx" ON "material_request" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "material_request_handledBy_idx" ON "material_request" USING btree ("handled_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_app_workspace_idx" ON "oauth_app" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_app_created_by_idx" ON "oauth_app" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "operation_batch_member_operation_unique" ON "operation_batch_member" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "operation_batch_member_workspaceId_idx" ON "operation_batch_member" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "operation_batch_workspace_number_unique" ON "operation_batch" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "operation_batch_workspace_status_idx" ON "operation_batch" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "operation_batch_workCenterId_idx" ON "operation_batch" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "operation_batch_startedBy_idx" ON "operation_batch" USING btree ("started_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "operation_batch_finishedBy_idx" ON "operation_batch" USING btree ("finished_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "operation_batch_createdBy_idx" ON "operation_batch" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "passkey_user_id_idx" ON "passkey" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "passkey_credential_id_unique" ON "passkey" USING btree ("credential_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pdf_template_workspace_document_unique" ON "pdf_template" USING btree ("workspace_id","document");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pdf_template_updatedBy_idx" ON "pdf_template" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_workspace_status_idx" ON "planned_order" USING btree ("workspace_id","status","due_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_item_site_idx" ON "planned_order" USING btree ("item_id","site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_siteId_idx" ON "planned_order" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_supplierId_idx" ON "planned_order" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_workOrderId_idx" ON "planned_order" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_purchaseOrderLineId_idx" ON "planned_order" USING btree ("purchase_order_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_runId_idx" ON "planned_order" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_firmedBy_idx" ON "planned_order" USING btree ("firmed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planned_order_convertedBy_idx" ON "planned_order" USING btree ("converted_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "planning_action_workspace_key_unique" ON "planning_action" USING btree ("workspace_id","key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_workspace_status_idx" ON "planning_action" USING btree ("workspace_id","status","suggested_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_item_site_idx" ON "planning_action" USING btree ("item_id","site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_siteId_idx" ON "planning_action" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_plannedOrderId_idx" ON "planning_action" USING btree ("planned_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_workOrderId_idx" ON "planning_action" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_purchaseOrderLineId_idx" ON "planning_action" USING btree ("purchase_order_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_runId_idx" ON "planning_action" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_action_decidedBy_idx" ON "planning_action" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_run_workspace_started_idx" ON "planning_run" USING btree ("workspace_id","started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_run_startedBy_idx" ON "planning_run" USING btree ("started_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "planning_settings_updatedBy_idx" ON "planning_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pricing_rule_workspace_idx" ON "pricing_rule" USING btree ("workspace_id","active","priority");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pricing_rule_customerId_idx" ON "pricing_rule" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pricing_rule_itemId_idx" ON "pricing_rule" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pricing_rule_itemCategoryId_idx" ON "pricing_rule" USING btree ("item_category_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pricing_rule_createdBy_idx" ON "pricing_rule" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pricing_rule_updatedBy_idx" ON "pricing_rule" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "print_job_workspace_created_idx" ON "print_job" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "print_job_printerId_idx" ON "print_job" USING btree ("printer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "print_job_labelTemplateId_idx" ON "print_job" USING btree ("label_template_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "print_job_createdBy_idx" ON "print_job" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "printer_workspace_idx" ON "printer" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "printer_siteId_idx" ON "printer" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "printer_workCenterId_idx" ON "printer" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "printer_createdBy_idx" ON "printer" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "printing_settings_updatedBy_idx" ON "printing_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_receipt_price_workspaceId_idx" ON "purchase_receipt_price" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_receipt_price_documentId_idx" ON "purchase_receipt_price" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_receipt_price_orderLineId_idx" ON "purchase_receipt_price" USING btree ("order_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "record_signature_record_idx" ON "record_signature" USING btree ("workspace_id","record_type","record_id","signed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "record_signature_userId_idx" ON "record_signature" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "risk_workspace_number_unique" ON "risk" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risk_workspace_review_idx" ON "risk" USING btree ("workspace_id","review_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risk_ownerId_idx" ON "risk" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risk_itemId_idx" ON "risk" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risk_supplierId_idx" ON "risk" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risk_workCenterId_idx" ON "risk" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risk_projectId_idx" ON "risk" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "risk_createdBy_idx" ON "risk" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_contract_cover_unique" ON "service_contract_cover" USING btree ("contract_id",coalesce("unit_id", ''),coalesce("customer_site_id", ''));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_cover_unitId_idx" ON "service_contract_cover" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_cover_customerSiteId_idx" ON "service_contract_cover" USING btree ("customer_site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_cover_workspaceId_idx" ON "service_contract_cover" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_contract_workspace_number_unique" ON "service_contract" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_workspace_status_idx" ON "service_contract" USING btree ("workspace_id","status","ends_on");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_customerId_idx" ON "service_contract" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_projectId_idx" ON "service_contract" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_createdBy_idx" ON "service_contract" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_updatedBy_idx" ON "service_contract" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_job_signature_workspaceId_idx" ON "service_job_signature" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_job_signature_capturedBy_idx" ON "service_job_signature" USING btree ("captured_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_plan_workspace_due_idx" ON "service_plan" USING btree ("workspace_id","active","next_due_on");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_plan_unitId_idx" ON "service_plan" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_plan_projectId_idx" ON "service_plan" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_plan_lastJobId_idx" ON "service_plan" USING btree ("last_job_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_plan_createdBy_idx" ON "service_plan" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_plan_updatedBy_idx" ON "service_plan" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_return_limit_unique" ON "service_return_limit" USING btree ("workspace_id",coalesce("customer_id", ''),coalesce("item_id", ''));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_return_limit_customerId_idx" ON "service_return_limit" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_return_limit_itemId_idx" ON "service_return_limit" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_return_limit_createdBy_idx" ON "service_return_limit" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_return_limit_updatedBy_idx" ON "service_return_limit" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_van_workspace_user_unique" ON "service_van" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_van_userId_idx" ON "service_van" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_van_siteId_idx" ON "service_van" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_van_binId_idx" ON "service_van" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_van_createdBy_idx" ON "service_van" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suggestion_workspace_status_idx" ON "suggestion" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suggestion_createdBy_idx" ON "suggestion" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suggestion_answeredBy_idx" ON "suggestion" USING btree ("answered_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "suggestion_taskId_idx" ON "suggestion" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_line_bill_idx" ON "supplier_bill_line" USING btree ("bill_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_line_workspaceId_idx" ON "supplier_bill_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_line_orderLineId_idx" ON "supplier_bill_line" USING btree ("order_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_line_orderId_idx" ON "supplier_bill_line" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_line_receiptId_idx" ON "supplier_bill_line" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_line_itemId_idx" ON "supplier_bill_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_line_taxCodeId_idx" ON "supplier_bill_line" USING btree ("tax_code_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_bill_workspace_number_unique" ON "supplier_bill" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_workspace_status_idx" ON "supplier_bill" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_supplierId_idx" ON "supplier_bill" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_overrideBy_idx" ON "supplier_bill" USING btree ("override_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_approvedBy_idx" ON "supplier_bill" USING btree ("approved_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_paidMarkedBy_idx" ON "supplier_bill" USING btree ("paid_marked_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_voidedBy_idx" ON "supplier_bill" USING btree ("voided_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_createdBy_idx" ON "supplier_bill" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_bill_updatedBy_idx" ON "supplier_bill" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_car_workspace_number_unique" ON "supplier_car" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_car_issue_open_unique" ON "supplier_car" USING btree ("issue_id","supplier_id") WHERE "supplier_car"."status" <> 'closed';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_car_workspace_created_idx" ON "supplier_car" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_car_supplierId_idx" ON "supplier_car" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_car_issueId_idx" ON "supplier_car" USING btree ("issue_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_car_sentBy_idx" ON "supplier_car" USING btree ("sent_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_car_decidedBy_idx" ON "supplier_car" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_car_closedBy_idx" ON "supplier_car" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_car_createdBy_idx" ON "supplier_car" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_portal_account_email_unique" ON "supplier_portal_account" USING btree ("workspace_id",lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_portal_account_contact_unique" ON "supplier_portal_account" USING btree ("contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_portal_account_invite_unique" ON "supplier_portal_account" USING btree ("invite_token_hash") WHERE "supplier_portal_account"."invite_token_hash" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_account_login_idx" ON "supplier_portal_account" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_account_supplierId_idx" ON "supplier_portal_account" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_account_invitedBy_idx" ON "supplier_portal_account" USING btree ("invited_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_account_disabledBy_idx" ON "supplier_portal_account" USING btree ("disabled_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_portal_session_token_unique" ON "supplier_portal_session" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_session_accountId_idx" ON "supplier_portal_session" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_session_workspaceId_idx" ON "supplier_portal_session" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_session_expires_idx" ON "supplier_portal_session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_portal_settings_updatedBy_idx" ON "supplier_portal_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_process_supplier_process_unique" ON "supplier_process" USING btree ("supplier_id","process_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_process_processId_idx" ON "supplier_process" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_process_workspaceId_idx" ON "supplier_process" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_process_createdBy_idx" ON "supplier_process" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_line_return_idx" ON "supplier_return_line" USING btree ("return_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_line_workspaceId_idx" ON "supplier_return_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_line_receiptLineId_idx" ON "supplier_return_line" USING btree ("receipt_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_line_purchaseOrderLineId_idx" ON "supplier_return_line" USING btree ("purchase_order_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_line_itemId_idx" ON "supplier_return_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_line_binId_idx" ON "supplier_return_line" USING btree ("bin_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "supplier_return_workspace_number_unique" ON "supplier_return" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_workspace_created_idx" ON "supplier_return" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_supplierId_idx" ON "supplier_return" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_purchaseOrderId_idx" ON "supplier_return" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_siteId_idx" ON "supplier_return" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_qualityIssueId_idx" ON "supplier_return" USING btree ("quality_issue_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_supplierCarId_idx" ON "supplier_return" USING btree ("supplier_car_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_documentId_idx" ON "supplier_return" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_shippedBy_idx" ON "supplier_return" USING btree ("shipped_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_cancelledBy_idx" ON "supplier_return" USING btree ("cancelled_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_createdBy_idx" ON "supplier_return" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tax_code_workspace_code_unique" ON "tax_code" USING btree ("workspace_id",lower("code"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tax_code_createdBy_idx" ON "tax_code" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tax_code_updatedBy_idx" ON "tax_code" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tool_checkout_open_unique" ON "tool_checkout" USING btree ("tool_id") WHERE "tool_checkout"."returned_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_checkout_tool_idx" ON "tool_checkout" USING btree ("tool_id","checked_out_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_checkout_workspace_open_idx" ON "tool_checkout" USING btree ("workspace_id","returned_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_checkout_userId_idx" ON "tool_checkout" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_checkout_contractorId_idx" ON "tool_checkout" USING btree ("contractor_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_checkout_workOrderId_idx" ON "tool_checkout" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_checkout_checkedOutBy_idx" ON "tool_checkout" USING btree ("checked_out_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_checkout_returnedBy_idx" ON "tool_checkout" USING btree ("returned_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tool_workspace_number_unique" ON "tool" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tool_workspace_serial_unique" ON "tool" USING btree ("workspace_id",lower("serial_number")) WHERE "tool"."serial_number" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_workspace_name_idx" ON "tool" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_itemId_idx" ON "tool" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_gaugeId_idx" ON "tool" USING btree ("gauge_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_siteId_idx" ON "tool" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_createdBy_idx" ON "tool" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_assignment_course_idx" ON "training_assignment" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_assignment_workspace_due_idx" ON "training_assignment" USING btree ("workspace_id","due_on");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_assignment_userId_idx" ON "training_assignment" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_assignment_departmentId_idx" ON "training_assignment" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_assignment_skillId_idx" ON "training_assignment" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_assignment_createdBy_idx" ON "training_assignment" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_attempt_assignment_user_idx" ON "training_attempt" USING btree ("assignment_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_attempt_course_user_idx" ON "training_attempt" USING btree ("course_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_attempt_userId_idx" ON "training_attempt" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_attempt_workspaceId_idx" ON "training_attempt" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "training_completion_assignment_user_unique" ON "training_completion" USING btree ("assignment_id","user_id") WHERE "training_completion"."assignment_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_completion_course_user_idx" ON "training_completion" USING btree ("course_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_completion_userId_idx" ON "training_completion" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_completion_workspaceId_idx" ON "training_completion" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_completion_memberSkillId_idx" ON "training_completion" USING btree ("member_skill_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_completion_recordedBy_idx" ON "training_completion" USING btree ("recorded_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "training_course_workspace_title_unique" ON "training_course" USING btree ("workspace_id",lower("title"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_course_grantSkillId_idx" ON "training_course" USING btree ("grant_skill_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_course_ownerId_idx" ON "training_course" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_course_createdBy_idx" ON "training_course" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_notice_userId_idx" ON "training_notice" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_notice_workspaceId_idx" ON "training_notice" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_question_course_idx" ON "training_question" USING btree ("course_id","position");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "training_question_workspaceId_idx" ON "training_question" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_order_output_order_item_unique" ON "work_order_output" USING btree ("work_order_id","item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_output_itemId_idx" ON "work_order_output" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_output_workspaceId_idx" ON "work_order_output" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_order_outside_operation_unique" ON "work_order_outside" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_outside_order_idx" ON "work_order_outside" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_outside_supplierId_idx" ON "work_order_outside" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_outside_supplierProcessId_idx" ON "work_order_outside" USING btree ("supplier_process_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_outside_purchaseOrderId_idx" ON "work_order_outside" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_outside_line_idx" ON "work_order_outside" USING btree ("purchase_order_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_outside_workspace_status_idx" ON "work_order_outside" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_outside_createdBy_idx" ON "work_order_outside" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_part_scrap_workspaceId_idx" ON "work_order_part_scrap" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_part_scrap_order_idx" ON "work_order_part_scrap" USING btree ("work_order_id","recorded_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_part_scrap_operationId_idx" ON "work_order_part_scrap" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_part_scrap_materialId_idx" ON "work_order_part_scrap" USING btree ("material_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_part_scrap_reasonId_idx" ON "work_order_part_scrap" USING btree ("reason_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_part_scrap_recordedBy_idx" ON "work_order_part_scrap" USING btree ("recorded_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "work_order_part_scrap_reverses_unique" ON "work_order_part_scrap" USING btree ("reverses_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_automation_wait_resume_idx" ON "workspace_automation_wait" USING btree ("resume_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_automation_wait_rule_idx" ON "workspace_automation_wait" USING btree ("rule_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_automation_wait_run_idx" ON "workspace_automation_wait" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_automation_wait_workspace_idx" ON "workspace_automation_wait" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_domain_join_user_idx" ON "workspace_domain_join" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_domain_verified_unique" ON "workspace_domain" USING btree ("domain") WHERE "workspace_domain"."verified_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_domain_auto_join_idx" ON "workspace_domain" USING btree ("domain") WHERE "workspace_domain"."auto_join";--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_domain_created_by_idx" ON "workspace_domain" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_extension_workspace_idx" ON "workspace_extension" USING btree ("workspace_id","placement");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_extension_createdBy_idx" ON "workspace_extension" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_extension_updatedBy_idx" ON "workspace_extension" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_security_setting_updated_by_idx" ON "workspace_security_setting" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_signature_settings_updatedBy_idx" ON "workspace_signature_settings" USING btree ("updated_by");--> statement-breakpoint
ALTER TABLE "inventory_document" DROP CONSTRAINT IF EXISTS "inventory_document_linked_document_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_linked_document_id_inventory_document_id_fk" FOREIGN KEY ("linked_document_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" DROP CONSTRAINT IF EXISTS "inventory_kanban_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" DROP CONSTRAINT IF EXISTS "inventory_kanban_open_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_open_work_order_id_work_order_id_fk" FOREIGN KEY ("open_work_order_id") REFERENCES "public"."work_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" DROP CONSTRAINT IF EXISTS "inventory_kanban_open_purchase_order_id_purchase_order_id_fk";--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_open_purchase_order_id_purchase_order_id_fk" FOREIGN KEY ("open_purchase_order_id") REFERENCES "public"."purchase_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_site_settings" DROP CONSTRAINT IF EXISTS "inventory_site_settings_reject_bin_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "inventory_site_settings" ADD CONSTRAINT "inventory_site_settings_reject_bin_id_register_item_id_fk" FOREIGN KEY ("reject_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" DROP CONSTRAINT IF EXISTS "purchase_order_line_tax_code_id_tax_code_id_fk";--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_tax_code_id_tax_code_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_code"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" DROP CONSTRAINT IF EXISTS "purchase_order_line_drop_ship_sales_order_line_id_sales_order_line_id_fk";--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_drop_ship_sales_order_line_id_sales_order_line_id_fk" FOREIGN KEY ("drop_ship_sales_order_line_id") REFERENCES "public"."sales_order_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue" DROP CONSTRAINT IF EXISTS "quality_issue_supplier_id_supplier_id_fk";--> statement-breakpoint
ALTER TABLE "quality_issue" ADD CONSTRAINT "quality_issue_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" DROP CONSTRAINT IF EXISTS "sales_invoice_line_tax_code_id_tax_code_id_fk";--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD CONSTRAINT "sales_invoice_line_tax_code_id_tax_code_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_code"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_line" DROP CONSTRAINT IF EXISTS "sales_order_line_pricing_rule_id_pricing_rule_id_fk";--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_pricing_rule_id_pricing_rule_id_fk" FOREIGN KEY ("pricing_rule_id") REFERENCES "public"."pricing_rule"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_line" DROP CONSTRAINT IF EXISTS "sales_order_line_tax_code_id_tax_code_id_fk";--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_tax_code_id_tax_code_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_code"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_break" DROP CONSTRAINT IF EXISTS "sales_quote_break_pricing_rule_id_pricing_rule_id_fk";--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD CONSTRAINT "sales_quote_break_pricing_rule_id_pricing_rule_id_fk" FOREIGN KEY ("pricing_rule_id") REFERENCES "public"."pricing_rule"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_line" DROP CONSTRAINT IF EXISTS "sales_quote_line_tax_code_id_tax_code_id_fk";--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD CONSTRAINT "sales_quote_line_tax_code_id_tax_code_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_code"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_line" DROP CONSTRAINT IF EXISTS "service_job_line_stock_site_id_site_id_fk";--> statement-breakpoint
ALTER TABLE "service_job_line" ADD CONSTRAINT "service_job_line_stock_site_id_site_id_fk" FOREIGN KEY ("stock_site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_line" DROP CONSTRAINT IF EXISTS "service_job_line_stock_bin_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "service_job_line" ADD CONSTRAINT "service_job_line_stock_bin_id_register_item_id_fk" FOREIGN KEY ("stock_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" DROP CONSTRAINT IF EXISTS "service_job_contract_id_service_contract_id_fk";--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_contract_id_service_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."service_contract"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_line" DROP CONSTRAINT IF EXISTS "service_return_line_credit_invoice_id_sales_invoice_id_fk";--> statement-breakpoint
ALTER TABLE "service_return_line" ADD CONSTRAINT "service_return_line_credit_invoice_id_sales_invoice_id_fk" FOREIGN KEY ("credit_invoice_id") REFERENCES "public"."sales_invoice"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_line" DROP CONSTRAINT IF EXISTS "service_return_line_replacement_order_id_sales_order_id_fk";--> statement-breakpoint
ALTER TABLE "service_return_line" ADD CONSTRAINT "service_return_line_replacement_order_id_sales_order_id_fk" FOREIGN KEY ("replacement_order_id") REFERENCES "public"."sales_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_document_linkedDocumentId_idx" ON "inventory_document" USING btree ("linked_document_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_kanban_supplierId_idx" ON "inventory_kanban" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_kanban_openWorkOrderId_idx" ON "inventory_kanban" USING btree ("open_work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_kanban_openPurchaseOrderId_idx" ON "inventory_kanban" USING btree ("open_purchase_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_site_settings_reject_idx" ON "inventory_site_settings" USING btree ("reject_bin_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_order_line_drop_ship_idx" ON "purchase_order_line" USING btree ("drop_ship_sales_order_line_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_order_line_taxCodeId_idx" ON "purchase_order_line" USING btree ("tax_code_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quality_issue_supplierId_idx" ON "quality_issue" USING btree ("supplier_id") WHERE "quality_issue"."supplier_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_invoice_line_taxCodeId_idx" ON "sales_invoice_line" USING btree ("tax_code_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_order_line_pricingRuleId_idx" ON "sales_order_line" USING btree ("pricing_rule_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_order_line_taxCodeId_idx" ON "sales_order_line" USING btree ("tax_code_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_quote_break_pricingRuleId_idx" ON "sales_quote_break" USING btree ("pricing_rule_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_quote_line_taxCodeId_idx" ON "sales_quote_line" USING btree ("tax_code_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_job_line_stockSiteId_idx" ON "service_job_line" USING btree ("stock_site_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_job_line_stockBinId_idx" ON "service_job_line" USING btree ("stock_bin_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_job_contractId_idx" ON "service_job" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_return_line_creditInvoiceId_idx" ON "service_return_line" USING btree ("credit_invoice_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_return_line_replacementOrderId_idx" ON "service_return_line" USING btree ("replacement_order_id");--> statement-breakpoint
ALTER TABLE "inventory_kanban" DROP CONSTRAINT IF EXISTS "inventory_kanban_action_check";--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_action_check" CHECK ("inventory_kanban"."action" in ('task', 'transfer', 'purchase', 'make'));--> statement-breakpoint
ALTER TABLE "mcp_oauth_grant" DROP CONSTRAINT IF EXISTS "mcp_oauth_grant_resource_check";--> statement-breakpoint
ALTER TABLE "mcp_oauth_grant" ADD CONSTRAINT "mcp_oauth_grant_resource_check" CHECK ("mcp_oauth_grant"."resource" in ('mcp', 'a2a', 'app'));--> statement-breakpoint
ALTER TABLE "production_settings" DROP CONSTRAINT IF EXISTS "production_settings_serial_timing_check";--> statement-breakpoint
ALTER TABLE "production_settings" ADD CONSTRAINT "production_settings_serial_timing_check" CHECK ("production_settings"."serial_timing" in ('release', 'start', 'finish'));--> statement-breakpoint
ALTER TABLE "sales_invoice" DROP CONSTRAINT IF EXISTS "sales_invoice_kind_check";--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_kind_check" CHECK ("sales_invoice"."kind" in ('invoice', 'credit_note'));--> statement-breakpoint
ALTER TABLE "service_settings" DROP CONSTRAINT IF EXISTS "service_settings_issue_parts_on_check";--> statement-breakpoint
ALTER TABLE "service_settings" ADD CONSTRAINT "service_settings_issue_parts_on_check" CHECK ("service_settings"."issue_parts_on" in ('use', 'complete'));--> statement-breakpoint
ALTER TABLE "share_link" DROP CONSTRAINT IF EXISTS "share_link_kind_check";--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_kind_check" CHECK ("share_link"."kind" in ('supplier_quote', 'po_ack', 'sales_quote', 'order_status', 'service_status', 'service_estimate', 'portal', 'scar'));--> statement-breakpoint
-- The same operation in older versions: same item, step and name.
WITH "ops" AS (
	SELECT o."id", o."lineage_id", m."item_id", m."version", o."position", lower(o."name") AS "name",
		count(*) OVER (PARTITION BY o."method_id", o."position", lower(o."name")) AS "twins"
	FROM "item_method_operation" o INNER JOIN "item_method" m ON m."id" = o."method_id"
), "first" AS (
	SELECT DISTINCT ON ("item_id", "position", "name") "item_id", "position", "name", "lineage_id"
	FROM "ops" WHERE "twins" = 1 ORDER BY "item_id", "position", "name", "version"
)
UPDATE "item_method_operation" t SET "lineage_id" = f."lineage_id"
FROM "ops" o INNER JOIN "first" f ON f."item_id" = o."item_id" AND f."position" = o."position" AND f."name" = o."name"
WHERE t."id" = o."id" AND o."twins" = 1 AND t."lineage_id" <> f."lineage_id";
