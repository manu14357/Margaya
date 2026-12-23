-- Written with IF NOT EXISTS so development databases that picked these up
-- early migrate cleanly. Same objects as the generated snapshot.
ALTER TABLE "purchasing_settings" ADD COLUMN IF NOT EXISTS "request_done_on_order" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspace_company_profile" ADD COLUMN IF NOT EXISTS "paper_size" text;
--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD COLUMN IF NOT EXISTS "overdue_noticed_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "item_cost_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"entry_number" bigint GENERATED ALWAYS AS IDENTITY (sequence name "item_cost_entry_entry_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"receipt_key" text,
	"reverses_entry" bigint,
	"quantity" numeric(18, 6),
	"unit_cost" numeric(18, 6),
	"currency" text,
	"on_hand_before" numeric(18, 6),
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_cost_entry_kind_check" CHECK ("item_cost_entry"."kind" in ('opening', 'manual', 'cleared', 'purchase', 'production', 'takeback')),
	CONSTRAINT "item_cost_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade,
	CONSTRAINT "item_cost_entry_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade,
	CONSTRAINT "item_cost_entry_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_cost_entry_item_idx" ON "item_cost_entry" USING btree ("item_id","entry_number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_cost_entry_receipt_idx" ON "item_cost_entry" USING btree ("item_id","receipt_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_cost_entry_workspace_idx" ON "item_cost_entry" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_cost_entry_createdBy_idx" ON "item_cost_entry" USING btree ("created_by");
--> statement-breakpoint
ALTER TABLE "people_settings" ADD COLUMN IF NOT EXISTS "overtime_per" text DEFAULT 'week' NOT NULL;
--> statement-breakpoint
ALTER TABLE "production_settings" ADD COLUMN IF NOT EXISTS "backflush_scrap" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "quality_issue_template" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"description" text,
	"source" text,
	"severity" text,
	"issue_type_id" text,
	"line_description" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quality_issue_template_source_check" CHECK ("quality_issue_template"."source" is null or "quality_issue_template"."source" in ('internal', 'supplier', 'customer')),
	CONSTRAINT "quality_issue_template_severity_check" CHECK ("quality_issue_template"."severity" is null or "quality_issue_template"."severity" in ('minor', 'major', 'critical')),
	CONSTRAINT "quality_issue_template_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade,
	CONSTRAINT "quality_issue_template_issue_type_id_quality_issue_type_id_fk" FOREIGN KEY ("issue_type_id") REFERENCES "public"."quality_issue_type"("id") ON DELETE set null ON UPDATE cascade,
	CONSTRAINT "quality_issue_template_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "quality_issue_template_workspace_name_unique" ON "quality_issue_template" USING btree ("workspace_id",lower("name"));
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quality_issue_template_issueTypeId_idx" ON "quality_issue_template" USING btree ("issue_type_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quality_issue_template_createdBy_idx" ON "quality_issue_template" USING btree ("created_by");

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "exchange_rate" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"currency" text NOT NULL,
	"rate" numeric(20, 10) NOT NULL,
	"valid_from" date NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_rate_rate_check" CHECK ("exchange_rate"."rate" > 0),
	CONSTRAINT "exchange_rate_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade,
	CONSTRAINT "exchange_rate_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "exchange_rate_day_unique" ON "exchange_rate" USING btree ("workspace_id","currency","valid_from");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "exchange_rate_createdBy_idx" ON "exchange_rate" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "work_order_cost" ADD COLUMN IF NOT EXISTS "exchange_rate" numeric(20, 10);
