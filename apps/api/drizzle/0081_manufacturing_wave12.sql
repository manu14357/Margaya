-- Wave 12. Every statement can run again, so a database that picked parts of
-- this up early migrates cleanly. Same objects as the generated snapshot.
CREATE TABLE IF NOT EXISTS "billed_cost" (
	"cost_entry_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gauge_study" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"register_item_id" text NOT NULL,
	"name" text NOT NULL,
	"method" text DEFAULT 'anova' NOT NULL,
	"studied_on" date NOT NULL,
	"operators" jsonb NOT NULL,
	"part_count" integer NOT NULL,
	"trial_count" integer NOT NULL,
	"readings" jsonb NOT NULL,
	"unit" text,
	"tolerance" double precision,
	"results" jsonb,
	"note" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gauge_study_method_check" CHECK ("gauge_study"."method" in ('average_range', 'anova')),
	CONSTRAINT "gauge_study_size_check" CHECK ("gauge_study"."part_count" between 2 and 30 and "gauge_study"."trial_count" between 2 and 10),
	CONSTRAINT "gauge_study_tolerance_check" CHECK ("gauge_study"."tolerance" is null or "gauge_study"."tolerance" > 0)
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gauge_type" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "implementation_step_plan" (
	"workspace_id" text NOT NULL,
	"section_key" text NOT NULL,
	"step_key" text NOT NULL,
	"owner_id" text,
	"due_on" date,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "implementation_step_plan_workspace_id_section_key_step_key_pk" PRIMARY KEY("workspace_id","section_key","step_key")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "inventory_storage_type" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_gtin" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"gtin" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_gtin_gtin_check" CHECK ("item_gtin"."gtin" ~ '^[0-9]{14}$')
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "list_view" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"owner_id" text,
	"list" text NOT NULL,
	"name" text NOT NULL,
	"filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"hidden_columns" jsonb,
	"shared" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notify_group_setting" (
	"workspace_id" text NOT NULL,
	"topic" text NOT NULL,
	"group_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notify_group_setting_workspace_id_topic_pk" PRIMARY KEY("workspace_id","topic")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "record_import_source" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"record_type" text NOT NULL,
	"source_key" text NOT NULL,
	"record_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "service_contract_bill" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"contract_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tool_life_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"tool_id" text NOT NULL,
	"kind" text NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"used_after" integer NOT NULL,
	"work_order_id" text,
	"operation_id" text,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_life_entry_kind_check" CHECK ("tool_life_entry"."kind" in ('use', 'reset', 'override'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workspace_automation_rule_version" (
	"id" text PRIMARY KEY NOT NULL,
	"rule_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"actions" jsonb NOT NULL,
	"flow" jsonb,
	"saved_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "label_template" DROP CONSTRAINT IF EXISTS "label_template_kind_check";--> statement-breakpoint
ALTER TABLE "quality_issue_link" DROP CONSTRAINT IF EXISTS "quality_issue_link_target_check";--> statement-breakpoint
ALTER TABLE "work_order_cost" DROP CONSTRAINT IF EXISTS "work_order_cost_kind_check";--> statement-breakpoint
DROP INDEX IF EXISTS "quality_issue_link_target_unique";--> statement-breakpoint
ALTER TABLE "approval_policy" ADD COLUMN IF NOT EXISTS "approver_group_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "controlled_document" ADD COLUMN IF NOT EXISTS "review_interval_months" integer;--> statement-breakpoint
ALTER TABLE "controlled_document" ADD COLUMN IF NOT EXISTS "last_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "controlled_document" ADD COLUMN IF NOT EXISTS "last_reviewed_by" text;--> statement-breakpoint
ALTER TABLE "costing_settings" ADD COLUMN IF NOT EXISTS "account_codes" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "shipping_method" text;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "incoterm" text;--> statement-breakpoint
ALTER TABLE "customer" ADD COLUMN IF NOT EXISTS "carrier" text;--> statement-breakpoint
ALTER TABLE "gauge" ADD COLUMN IF NOT EXISTS "gauge_type_id" text;--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD COLUMN IF NOT EXISTS "accepted_quantity" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "inspection_lot" ADD COLUMN IF NOT EXISTS "sample_labels" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "inspection_plan" ADD COLUMN IF NOT EXISTS "parameters" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD COLUMN IF NOT EXISTS "pick_status" text;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD COLUMN IF NOT EXISTS "shipping_method" text;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD COLUMN IF NOT EXISTS "incoterm" text;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD COLUMN IF NOT EXISTS "assignee_id" text;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD COLUMN IF NOT EXISTS "usage_meter" text;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD COLUMN IF NOT EXISTS "usage_every" integer;--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD COLUMN IF NOT EXISTS "usage_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pdf_template" ADD COLUMN IF NOT EXISTS "watermark_mime_type" text;--> statement-breakpoint
ALTER TABLE "pdf_template" ADD COLUMN IF NOT EXISTS "watermark_data" "bytea";--> statement-breakpoint
ALTER TABLE "print_job" ADD COLUMN IF NOT EXISTS "auto_key" text;--> statement-breakpoint
ALTER TABLE "printer" ADD COLUMN IF NOT EXISTS "print_on" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "shipping_method" text;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "incoterm" text;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "carrier" text;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD COLUMN IF NOT EXISTS "stock_document_id" text;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD COLUMN IF NOT EXISTS "record_type" text;--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD COLUMN IF NOT EXISTS "record_id" text;--> statement-breakpoint
ALTER TABLE "quality_issue_template" ADD COLUMN IF NOT EXISTS "actions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_issue_template" ADD COLUMN IF NOT EXISTS "reviewer_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_issue_template" ADD COLUMN IF NOT EXISTS "reviewers_ordered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "risk" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'risk' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_order" ADD COLUMN IF NOT EXISTS "shipping_method" text;--> statement-breakpoint
ALTER TABLE "sales_order" ADD COLUMN IF NOT EXISTS "incoterm" text;--> statement-breakpoint
ALTER TABLE "sales_order" ADD COLUMN IF NOT EXISTS "carrier" text;--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD COLUMN IF NOT EXISTS "markups" jsonb;--> statement-breakpoint
ALTER TABLE "service_contract" ADD COLUMN IF NOT EXISTS "fee_amount" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "service_contract" ADD COLUMN IF NOT EXISTS "fee_frequency" text;--> statement-breakpoint
ALTER TABLE "service_contract" ADD COLUMN IF NOT EXISTS "next_billing_on" date;--> statement-breakpoint
ALTER TABLE "service_return" ADD COLUMN IF NOT EXISTS "restock_fee_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "service_settings" ADD COLUMN IF NOT EXISTS "return_reasons" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "service_settings" ADD COLUMN IF NOT EXISTS "restock_fee_percent" numeric(5, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_return" ADD COLUMN IF NOT EXISTS "restocking_fee" numeric(18, 4);--> statement-breakpoint
ALTER TABLE "supplier_return" ADD COLUMN IF NOT EXISTS "replacement_order_id" text;--> statement-breakpoint
ALTER TABLE "supplier" ADD COLUMN IF NOT EXISTS "shipping_method" text;--> statement-breakpoint
ALTER TABLE "supplier" ADD COLUMN IF NOT EXISTS "incoterm" text;--> statement-breakpoint
ALTER TABLE "supplier" ADD COLUMN IF NOT EXISTS "carrier" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN IF NOT EXISTS "life_limit" integer;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN IF NOT EXISTS "life_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN IF NOT EXISTS "life_noticed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN IF NOT EXISTS "life_override_reason" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN IF NOT EXISTS "life_override_by" text;--> statement-breakpoint
ALTER TABLE "tool" ADD COLUMN IF NOT EXISTS "life_override_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN IF NOT EXISTS "customer_id" text;--> statement-breakpoint
ALTER TABLE "work_order" ADD COLUMN IF NOT EXISTS "deadline_type" text DEFAULT 'soft' NOT NULL;--> statement-breakpoint
ALTER TABLE "billed_cost" DROP CONSTRAINT IF EXISTS "billed_cost_cost_entry_id_cost_entry_id_fk";--> statement-breakpoint
ALTER TABLE "billed_cost" ADD CONSTRAINT "billed_cost_cost_entry_id_cost_entry_id_fk" FOREIGN KEY ("cost_entry_id") REFERENCES "public"."cost_entry"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "billed_cost" DROP CONSTRAINT IF EXISTS "billed_cost_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "billed_cost" ADD CONSTRAINT "billed_cost_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "billed_cost" DROP CONSTRAINT IF EXISTS "billed_cost_invoice_id_sales_invoice_id_fk";--> statement-breakpoint
ALTER TABLE "billed_cost" ADD CONSTRAINT "billed_cost_invoice_id_sales_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."sales_invoice"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "billed_cost" DROP CONSTRAINT IF EXISTS "billed_cost_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "billed_cost" ADD CONSTRAINT "billed_cost_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge_study" DROP CONSTRAINT IF EXISTS "gauge_study_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "gauge_study" ADD CONSTRAINT "gauge_study_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge_study" DROP CONSTRAINT IF EXISTS "gauge_study_register_item_id_register_item_id_fk";--> statement-breakpoint
ALTER TABLE "gauge_study" ADD CONSTRAINT "gauge_study_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge_study" DROP CONSTRAINT IF EXISTS "gauge_study_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "gauge_study" ADD CONSTRAINT "gauge_study_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge_study" DROP CONSTRAINT IF EXISTS "gauge_study_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "gauge_study" ADD CONSTRAINT "gauge_study_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge_type" DROP CONSTRAINT IF EXISTS "gauge_type_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "gauge_type" ADD CONSTRAINT "gauge_type_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge_type" DROP CONSTRAINT IF EXISTS "gauge_type_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "gauge_type" ADD CONSTRAINT "gauge_type_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "implementation_step_plan" DROP CONSTRAINT IF EXISTS "implementation_step_plan_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "implementation_step_plan" ADD CONSTRAINT "implementation_step_plan_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "implementation_step_plan" DROP CONSTRAINT IF EXISTS "implementation_step_plan_owner_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "implementation_step_plan" ADD CONSTRAINT "implementation_step_plan_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "implementation_step_plan" DROP CONSTRAINT IF EXISTS "implementation_step_plan_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "implementation_step_plan" ADD CONSTRAINT "implementation_step_plan_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_storage_type" DROP CONSTRAINT IF EXISTS "inventory_storage_type_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "inventory_storage_type" ADD CONSTRAINT "inventory_storage_type_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_gtin" DROP CONSTRAINT IF EXISTS "item_gtin_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "item_gtin" ADD CONSTRAINT "item_gtin_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_gtin" DROP CONSTRAINT IF EXISTS "item_gtin_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "item_gtin" ADD CONSTRAINT "item_gtin_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_gtin" DROP CONSTRAINT IF EXISTS "item_gtin_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "item_gtin" ADD CONSTRAINT "item_gtin_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "list_view" DROP CONSTRAINT IF EXISTS "list_view_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "list_view" ADD CONSTRAINT "list_view_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "list_view" DROP CONSTRAINT IF EXISTS "list_view_owner_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "list_view" ADD CONSTRAINT "list_view_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "notify_group_setting" DROP CONSTRAINT IF EXISTS "notify_group_setting_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "notify_group_setting" ADD CONSTRAINT "notify_group_setting_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "notify_group_setting" DROP CONSTRAINT IF EXISTS "notify_group_setting_updated_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "notify_group_setting" ADD CONSTRAINT "notify_group_setting_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_import_source" DROP CONSTRAINT IF EXISTS "record_import_source_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "record_import_source" ADD CONSTRAINT "record_import_source_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "record_import_source" DROP CONSTRAINT IF EXISTS "record_import_source_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "record_import_source" ADD CONSTRAINT "record_import_source_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_bill" DROP CONSTRAINT IF EXISTS "service_contract_bill_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_bill" ADD CONSTRAINT "service_contract_bill_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_bill" DROP CONSTRAINT IF EXISTS "service_contract_bill_contract_id_service_contract_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_bill" ADD CONSTRAINT "service_contract_bill_contract_id_service_contract_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."service_contract"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_bill" DROP CONSTRAINT IF EXISTS "service_contract_bill_invoice_id_sales_invoice_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_bill" ADD CONSTRAINT "service_contract_bill_invoice_id_sales_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."sales_invoice"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_contract_bill" DROP CONSTRAINT IF EXISTS "service_contract_bill_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "service_contract_bill" ADD CONSTRAINT "service_contract_bill_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_life_entry" DROP CONSTRAINT IF EXISTS "tool_life_entry_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "tool_life_entry" ADD CONSTRAINT "tool_life_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_life_entry" DROP CONSTRAINT IF EXISTS "tool_life_entry_tool_id_tool_id_fk";--> statement-breakpoint
ALTER TABLE "tool_life_entry" ADD CONSTRAINT "tool_life_entry_tool_id_tool_id_fk" FOREIGN KEY ("tool_id") REFERENCES "public"."tool"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_life_entry" DROP CONSTRAINT IF EXISTS "tool_life_entry_work_order_id_work_order_id_fk";--> statement-breakpoint
ALTER TABLE "tool_life_entry" ADD CONSTRAINT "tool_life_entry_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool_life_entry" DROP CONSTRAINT IF EXISTS "tool_life_entry_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "tool_life_entry" ADD CONSTRAINT "tool_life_entry_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule_version" DROP CONSTRAINT IF EXISTS "workspace_automation_rule_version_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_automation_rule_version" ADD CONSTRAINT "workspace_automation_rule_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule_version" DROP CONSTRAINT IF EXISTS "workspace_automation_rule_version_saved_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "workspace_automation_rule_version" ADD CONSTRAINT "workspace_automation_rule_version_saved_by_user_id_fk" FOREIGN KEY ("saved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_automation_rule_version" DROP CONSTRAINT IF EXISTS "workspace_automation_rule_version_rule_fk";--> statement-breakpoint
ALTER TABLE "workspace_automation_rule_version" ADD CONSTRAINT "workspace_automation_rule_version_rule_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."workspace_automation_rule"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "billed_cost_invoiceId_idx" ON "billed_cost" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "billed_cost_workspaceId_idx" ON "billed_cost" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "billed_cost_createdBy_idx" ON "billed_cost" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gauge_study_item_studied_idx" ON "gauge_study" USING btree ("register_item_id","studied_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gauge_study_workspaceId_idx" ON "gauge_study" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gauge_study_createdBy_idx" ON "gauge_study" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gauge_study_updatedBy_idx" ON "gauge_study" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "gauge_type_workspace_name_unique" ON "gauge_type" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gauge_type_createdBy_idx" ON "gauge_type" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "implementation_step_plan_ownerId_idx" ON "implementation_step_plan" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "implementation_step_plan_updatedBy_idx" ON "implementation_step_plan" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "inventory_storage_type_workspace_name_unique" ON "inventory_storage_type" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_gtin_workspace_gtin_unique" ON "item_gtin" USING btree ("workspace_id","gtin");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_gtin_itemId_idx" ON "item_gtin" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_gtin_createdBy_idx" ON "item_gtin" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "list_view_workspace_list_idx" ON "list_view" USING btree ("workspace_id","list");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "list_view_owner_idx" ON "list_view" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notify_group_setting_updatedBy_idx" ON "notify_group_setting" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "record_import_source_key_unique" ON "record_import_source" USING btree ("workspace_id","record_type",lower("source_key"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "record_import_source_record_idx" ON "record_import_source" USING btree ("record_type","record_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "record_import_source_createdBy_idx" ON "record_import_source" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_bill_contract_idx" ON "service_contract_bill" USING btree ("contract_id","period_start");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_bill_invoiceId_idx" ON "service_contract_bill" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_bill_workspaceId_idx" ON "service_contract_bill" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_bill_createdBy_idx" ON "service_contract_bill" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_life_entry_tool_idx" ON "tool_life_entry" USING btree ("tool_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_life_entry_workspaceId_idx" ON "tool_life_entry" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_life_entry_workOrderId_idx" ON "tool_life_entry" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_life_entry_createdBy_idx" ON "tool_life_entry" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "workspace_automation_rule_version_rule_idx" ON "workspace_automation_rule_version" USING btree ("rule_id","version");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_automation_rule_version_workspaceId_idx" ON "workspace_automation_rule_version" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workspace_automation_rule_version_savedBy_idx" ON "workspace_automation_rule_version" USING btree ("saved_by");--> statement-breakpoint
ALTER TABLE "controlled_document" DROP CONSTRAINT IF EXISTS "controlled_document_last_reviewed_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "controlled_document" ADD CONSTRAINT "controlled_document_last_reviewed_by_user_id_fk" FOREIGN KEY ("last_reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "gauge" DROP CONSTRAINT IF EXISTS "gauge_gauge_type_id_gauge_type_id_fk";--> statement-breakpoint
ALTER TABLE "gauge" ADD CONSTRAINT "gauge_gauge_type_id_gauge_type_id_fk" FOREIGN KEY ("gauge_type_id") REFERENCES "public"."gauge_type"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" DROP CONSTRAINT IF EXISTS "inventory_document_assignee_id_user_id_fk";--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_line" DROP CONSTRAINT IF EXISTS "quality_issue_line_stock_document_id_inventory_document_id_fk";--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_stock_document_id_inventory_document_id_fk" FOREIGN KEY ("stock_document_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_return" DROP CONSTRAINT IF EXISTS "supplier_return_replacement_order_id_purchase_order_id_fk";--> statement-breakpoint
ALTER TABLE "supplier_return" ADD CONSTRAINT "supplier_return_replacement_order_id_purchase_order_id_fk" FOREIGN KEY ("replacement_order_id") REFERENCES "public"."purchase_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "tool" DROP CONSTRAINT IF EXISTS "tool_life_override_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_life_override_by_user_id_fk" FOREIGN KEY ("life_override_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order" DROP CONSTRAINT IF EXISTS "work_order_customer_id_customer_id_fk";--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "calibration_record_workspace_calibrated_idx" ON "calibration_record" USING btree ("workspace_id","calibrated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controlled_document_lastReviewedBy_idx" ON "controlled_document" USING btree ("last_reviewed_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gauge_gaugeTypeId_idx" ON "gauge" USING btree ("gauge_type_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_document_assigneeId_idx" ON "inventory_document" USING btree ("assignee_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_document_picking_idx" ON "inventory_document" USING btree ("workspace_id","status","created_at") WHERE "inventory_document"."purpose" = 'picking';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inventory_ledger_item_use_idx" ON "inventory_ledger" USING btree ("item_id","posting_date") WHERE "inventory_ledger"."entry_type" in ('issue', 'issue_return', 'shipment');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "maintenance_plan_usage_idx" ON "maintenance_plan" USING btree ("id") WHERE "maintenance_plan"."usage_meter" is not null and "maintenance_plan"."active";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "print_job_auto_key_unique" ON "print_job" USING btree ("workspace_id","auto_key") WHERE "print_job"."auto_key" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quality_issue_line_stockDocumentId_idx" ON "quality_issue_line" USING btree ("stock_document_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quality_issue_link_record_idx" ON "quality_issue_link" USING btree ("record_type","record_id") WHERE "quality_issue_link"."record_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_contract_next_billing_idx" ON "service_contract" USING btree ("next_billing_on") WHERE "service_contract"."next_billing_on" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "supplier_return_replacementOrderId_idx" ON "supplier_return" USING btree ("replacement_order_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_lifeOverrideBy_idx" ON "tool" USING btree ("life_override_by");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_order_customerId_idx" ON "work_order" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quality_issue_link_target_unique" ON "quality_issue_link" USING btree ("issue_id","target_type",coalesce("project_id", "register_item_id", "inspection_run_id", "record_type" || ':' || "record_id", lower("reference_kind" || ':' || "reference_text")));--> statement-breakpoint
ALTER TABLE "controlled_document" DROP CONSTRAINT IF EXISTS "controlled_document_review_interval_check";--> statement-breakpoint
ALTER TABLE "controlled_document" ADD CONSTRAINT "controlled_document_review_interval_check" CHECK ("controlled_document"."review_interval_months" is null or "controlled_document"."review_interval_months" between 1 and 120);--> statement-breakpoint
ALTER TABLE "inventory_document_line" DROP CONSTRAINT IF EXISTS "inventory_document_line_pick_status_check";--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_pick_status_check" CHECK ("inventory_document_line"."pick_status" is null or "inventory_document_line"."pick_status" in ('short', 'no_stock'));--> statement-breakpoint
ALTER TABLE "label_template" DROP CONSTRAINT IF EXISTS "label_template_kind_check";--> statement-breakpoint
ALTER TABLE "label_template" ADD CONSTRAINT "label_template_kind_check" CHECK ("label_template"."kind" in ('item', 'lot', 'serial', 'bin', 'handling_unit', 'shipping', 'work_order', 'operation', 'asset', 'gauge', 'tool'));--> statement-breakpoint
ALTER TABLE "maintenance_plan" DROP CONSTRAINT IF EXISTS "maintenance_plan_usage_check";--> statement-breakpoint
ALTER TABLE "maintenance_plan" ADD CONSTRAINT "maintenance_plan_usage_check" CHECK (("maintenance_plan"."usage_meter" is null and "maintenance_plan"."usage_every" is null) or ("maintenance_plan"."usage_meter" in ('run_hours', 'pieces') and "maintenance_plan"."usage_every" between 1 and 1000000));--> statement-breakpoint
ALTER TABLE "quality_issue_link" DROP CONSTRAINT IF EXISTS "quality_issue_link_target_check";--> statement-breakpoint
ALTER TABLE "quality_issue_link" ADD CONSTRAINT "quality_issue_link_target_check" CHECK ((("quality_issue_link"."target_type" = 'project' and "quality_issue_link"."project_id" is not null and "quality_issue_link"."register_item_id" is null and "quality_issue_link"."inspection_run_id" is null and "quality_issue_link"."reference_text" is null)
        or ("quality_issue_link"."target_type" = 'asset' and "quality_issue_link"."register_item_id" is not null and "quality_issue_link"."project_id" is null and "quality_issue_link"."inspection_run_id" is null and "quality_issue_link"."reference_text" is null)
        or ("quality_issue_link"."target_type" = 'inspection_run' and "quality_issue_link"."inspection_run_id" is not null and "quality_issue_link"."project_id" is null and "quality_issue_link"."register_item_id" is null and "quality_issue_link"."reference_text" is null)
        or ("quality_issue_link"."target_type" = 'record' and "quality_issue_link"."record_type" is not null and "quality_issue_link"."record_id" is not null and "quality_issue_link"."project_id" is null and "quality_issue_link"."register_item_id" is null and "quality_issue_link"."inspection_run_id" is null and "quality_issue_link"."reference_text" is null)
        or ("quality_issue_link"."target_type" = 'reference' and "quality_issue_link"."reference_kind" is not null and "quality_issue_link"."reference_text" is not null and "quality_issue_link"."project_id" is null and "quality_issue_link"."register_item_id" is null and "quality_issue_link"."inspection_run_id" is null))
        and ("quality_issue_link"."target_type" = 'record' or ("quality_issue_link"."record_type" is null and "quality_issue_link"."record_id" is null)));--> statement-breakpoint
ALTER TABLE "risk" DROP CONSTRAINT IF EXISTS "risk_kind_check";--> statement-breakpoint
ALTER TABLE "risk" ADD CONSTRAINT "risk_kind_check" CHECK ("risk"."kind" in ('risk', 'opportunity'));--> statement-breakpoint
ALTER TABLE "service_contract" DROP CONSTRAINT IF EXISTS "service_contract_fee_check";--> statement-breakpoint
ALTER TABLE "service_contract" ADD CONSTRAINT "service_contract_fee_check" CHECK (("service_contract"."fee_amount" is null and "service_contract"."fee_frequency" is null and "service_contract"."next_billing_on" is null) or ("service_contract"."fee_amount" > 0 and "service_contract"."fee_frequency" in ('monthly', 'quarterly', 'yearly') and "service_contract"."next_billing_on" is not null));--> statement-breakpoint
ALTER TABLE "service_return" DROP CONSTRAINT IF EXISTS "service_return_restock_fee_check";--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_restock_fee_check" CHECK ("service_return"."restock_fee_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "service_settings" DROP CONSTRAINT IF EXISTS "service_settings_restock_fee_check";--> statement-breakpoint
ALTER TABLE "service_settings" ADD CONSTRAINT "service_settings_restock_fee_check" CHECK ("service_settings"."restock_fee_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "tool" DROP CONSTRAINT IF EXISTS "tool_life_check";--> statement-breakpoint
ALTER TABLE "tool" ADD CONSTRAINT "tool_life_check" CHECK ("tool"."life_used" >= 0 and ("tool"."life_limit" is null or "tool"."life_limit" > 0));--> statement-breakpoint
ALTER TABLE "work_order_cost" DROP CONSTRAINT IF EXISTS "work_order_cost_kind_check";--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD CONSTRAINT "work_order_cost_kind_check" CHECK ("work_order_cost"."kind" in ('labour', 'machine', 'overhead', 'material', 'other', 'outside', 'output', 'variance', 'write_off'));--> statement-breakpoint
ALTER TABLE "work_order" DROP CONSTRAINT IF EXISTS "work_order_deadline_type_check";--> statement-breakpoint
ALTER TABLE "work_order" ADD CONSTRAINT "work_order_deadline_type_check" CHECK ("work_order"."deadline_type" in ('soft', 'hard'));--> statement-breakpoint
-- Managed storage types. Backfill: every type locations and storage rules
-- carry today becomes a list entry, so existing data stays valid. Rules
-- are first cleaned like locations (lower case, single spaces): rules compare the text,
-- so a rule saved as "Cold" never matched a location typed "cold".
UPDATE "guard_rule" SET "storage_types" = ARRAY(SELECT DISTINCT regexp_replace(lower(btrim(t)), '\s+', ' ', 'g') FROM unnest("storage_types") t WHERE btrim(t) <> '')
WHERE EXISTS (SELECT 1 FROM unnest("storage_types") t WHERE t <> regexp_replace(lower(btrim(t)), '\s+', ' ', 'g'));
--> statement-breakpoint
INSERT INTO "inventory_storage_type" ("id", "workspace_id", "name")
SELECT substr(md5(random()::text || clock_timestamp()::text || t.workspace_id || t.name), 1, 24), t.workspace_id, t.name
FROM (
  SELECT DISTINCT "workspace_id", regexp_replace(lower(btrim(unnest("storage_types"))), '\s+', ' ', 'g') AS name FROM "inventory_location"
  UNION
  SELECT DISTINCT "workspace_id", regexp_replace(lower(btrim(unnest("storage_types"))), '\s+', ' ', 'g') AS name FROM "guard_rule"
) t
WHERE t.name <> ''
ON CONFLICT ("workspace_id", "name") DO NOTHING;
--> statement-breakpoint
-- Orders made for a sales order get that order's customer, when the name
-- still matches (a name typed over since is left alone).
UPDATE "work_order" AS wo SET "customer_id" = so."customer_id"
FROM "sales_order_work" AS sow
JOIN "sales_order_line" AS sol ON sol."id" = sow."line_id"
JOIN "sales_order" AS so ON so."id" = sol."order_id"
JOIN "customer" AS c ON c."id" = so."customer_id"
WHERE sow."work_order_id" = wo."id"
  AND wo."customer_id" IS NULL
  AND wo."workspace_id" = so."workspace_id"
  AND lower(coalesce(wo."customer_name", '')) = lower(c."name");
--> statement-breakpoint
-- Backfill: every existing rule starts with its current state as version 1.
INSERT INTO "workspace_automation_rule_version" ("id", "rule_id", "workspace_id", "version", "name", "trigger", "actions", "flow", "saved_by", "created_at")
SELECT gen_random_uuid()::text, r."id", r."workspace_id", 1, r."name", r."trigger", r."actions", r."flow", COALESCE(r."updated_by", r."created_by"), r."updated_at"
FROM "workspace_automation_rule" r
WHERE NOT EXISTS (SELECT 1 FROM "workspace_automation_rule_version" v WHERE v."rule_id" = r."id");
