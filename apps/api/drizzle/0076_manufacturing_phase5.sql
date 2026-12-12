CREATE TABLE "attendance_entry" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"clock_in" timestamp with time zone NOT NULL,
	"clock_out" timestamp with time zone,
	"note" text,
	"edited_by" text,
	"edited_at" timestamp with time zone,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"forgotten_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_entry_times_check" CHECK ("attendance_entry"."clock_out" is null or "attendance_entry"."clock_out" >= "attendance_entry"."clock_in")
);
--> statement-breakpoint
CREATE TABLE "customer_contact" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	"role" text DEFAULT 'buyer' NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_contact_role_check" CHECK ("customer_contact"."role" in ('buyer', 'engineering', 'accounts', 'receiving', 'service', 'other'))
);
--> statement-breakpoint
CREATE TABLE "customer_item" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"item_id" text NOT NULL,
	"part_number" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_shared_file" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"file_kind" text NOT NULL,
	"file_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_shared_file_kind_check" CHECK ("customer_shared_file"."file_kind" in ('task_attachment', 'record_file'))
);
--> statement-breakpoint
CREATE TABLE "customer_site" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"name" text NOT NULL,
	"line1" text,
	"line2" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text,
	"is_ship_to" boolean DEFAULT false NOT NULL,
	"is_bill_to" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"type" text,
	"owner_id" text,
	"currency" text NOT NULL,
	"payment_terms" text,
	"payment_days" integer,
	"price_list_id" text,
	"email" text,
	"phone" text,
	"website" text,
	"tax_id" text,
	"tax_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"notes" text,
	"external_ref" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_status_check" CHECK ("customer"."status" in ('prospect', 'active', 'on_hold', 'inactive')),
	CONSTRAINT "customer_values_check" CHECK ("customer"."tax_percent" between 0 and 100 and ("customer"."payment_days" is null or "customer"."payment_days" between 0 and 365))
);
--> statement-breakpoint
CREATE TABLE "department" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"parent_id" text,
	"manager_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "department_parent_check" CHECK ("department"."parent_id" <> "department"."id")
);
--> statement-breakpoint
CREATE TABLE "machine_signal" (
	"source_id" text NOT NULL,
	"signal_id" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "machine_signal_source_id_signal_id_pk" PRIMARY KEY("source_id","signal_id")
);
--> statement-breakpoint
CREATE TABLE "machine_source" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_center_id" text NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"offline_after_minutes" integer DEFAULT 15 NOT NULL,
	"attribute_time" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'offline' NOT NULL,
	"state_since" timestamp with time zone,
	"last_signal_at" timestamp with time zone,
	"request_after_minutes" integer,
	"last_problem" text,
	"last_problem_at" timestamp with time zone,
	"loaded_operation_id" text,
	"loaded_entry_id" text,
	"time_settled_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "machine_source_values_check" CHECK ("machine_source"."state" in ('running', 'idle', 'down', 'offline') and "machine_source"."offline_after_minutes" between 1 and 1440 and ("machine_source"."request_after_minutes" is null or "machine_source"."request_after_minutes" between 1 and 10080) and ("machine_source"."last_problem" is null or "machine_source"."last_problem" in ('clock_ahead', 'too_old')))
);
--> statement-breakpoint
CREATE TABLE "machine_state_log" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"source_id" text NOT NULL,
	"work_center_id" text NOT NULL,
	"state" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"note" text,
	"requested_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "machine_state_log_values_check" CHECK ("machine_state_log"."state" in ('running', 'idle', 'down', 'offline') and ("machine_state_log"."ended_at" is null or "machine_state_log"."ended_at" >= "machine_state_log"."started_at"))
);
--> statement-breakpoint
CREATE TABLE "machine_time" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"state_log_id" text NOT NULL,
	"work_center_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"operation_id" text,
	"time_entry_id" text,
	"note" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "machine_time_values_check" CHECK ("machine_time"."status" in ('open', 'assigned', 'dismissed', 'expired') and "machine_time"."started_at" < "machine_time"."ended_at")
);
--> statement-breakpoint
CREATE TABLE "member_absence" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"kind" text DEFAULT 'vacation' NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"hours" numeric(5, 2),
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_absence_values_check" CHECK ("member_absence"."kind" in ('vacation', 'sick', 'training', 'other') and "member_absence"."starts_on" <= "member_absence"."ends_on" and ("member_absence"."hours" is null or ("member_absence"."hours" > 0 and "member_absence"."hours" <= 24)))
);
--> statement-breakpoint
CREATE TABLE "member_field" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"options" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_private" boolean DEFAULT false NOT NULL,
	"self_editable" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_field_type_check" CHECK ("member_field"."type" in ('text', 'number', 'date', 'select', 'boolean'))
);
--> statement-breakpoint
CREATE TABLE "member_profile" (
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"title" text,
	"employee_number" text,
	"department_id" text,
	"manager_id" text,
	"site_id" text,
	"shift_id" text,
	"work_center_id" text,
	"weekly_hours" numeric(6, 2),
	"started_on" date,
	"phone" text,
	"private_notes" text,
	"fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_profile_pk" PRIMARY KEY("workspace_id","user_id"),
	CONSTRAINT "member_profile_hours_check" CHECK ("member_profile"."weekly_hours" is null or ("member_profile"."weekly_hours" > 0 and "member_profile"."weekly_hours" <= 168))
);
--> statement-breakpoint
CREATE TABLE "member_skill" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"skill_id" text NOT NULL,
	"user_id" text NOT NULL,
	"trained_on" date NOT NULL,
	"held_since" date,
	"expires_on" date,
	"level" integer DEFAULT 2 NOT NULL,
	"note" text,
	"notice_on" date,
	"granted_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_skill_dates_check" CHECK ("member_skill"."expires_on" is null or "member_skill"."expires_on" >= "member_skill"."trained_on"),
	CONSTRAINT "member_skill_level_check" CHECK ("member_skill"."level" between 1 and 3)
);
--> statement-breakpoint
CREATE TABLE "people_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"weekly_hours" numeric(6, 2) DEFAULT '40' NOT NULL,
	"attendance" boolean DEFAULT false NOT NULL,
	"forgot_clock_out_hours" integer DEFAULT 12 NOT NULL,
	"week_sign_off" boolean DEFAULT false NOT NULL,
	"week_reminder_for" date,
	"skill_notice_days" integer DEFAULT 30 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_settings_values_check" CHECK ("people_settings"."weekly_hours" > 0 and "people_settings"."weekly_hours" <= 168 and "people_settings"."forgot_clock_out_hours" between 1 and 48 and "people_settings"."skill_notice_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "price_list_item" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"price_list_id" text NOT NULL,
	"item_id" text NOT NULL,
	"min_quantity" numeric(18, 6) DEFAULT '1' NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_item_values_check" CHECK ("price_list_item"."min_quantity" > 0 and "price_list_item"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_list" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"customer_type" text,
	"valid_from" date,
	"valid_to" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_list_dates_check" CHECK ("price_list"."valid_from" is null or "price_list"."valid_to" is null or "price_list"."valid_from" <= "price_list"."valid_to")
);
--> statement-breakpoint
CREATE TABLE "sales_invoice_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"invoice_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"order_line_id" text,
	"item_id" text,
	"description" text NOT NULL,
	"customer_part_number" text,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_id" text,
	"unit_price" numeric(18, 6) NOT NULL,
	"discount_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_invoice_line_values_check" CHECK ("sales_invoice_line"."quantity" > 0 and "sales_invoice_line"."discount_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "sales_invoice" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"customer_id" text NOT NULL,
	"contact_id" text,
	"bill_to_id" text,
	"bill_to" jsonb,
	"order_id" text,
	"service_job_id" text,
	"customer_po" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"tax_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date NOT NULL,
	"terms" text,
	"customer_notes" text,
	"sent_by" text,
	"sent_at" timestamp with time zone,
	"snapshot" jsonb,
	"emailed_at" timestamp with time zone,
	"emailed_to" text,
	"paid_on" date,
	"paid_note" text,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_invoice_status_check" CHECK ("sales_invoice"."status" in ('draft', 'sent', 'paid', 'voided') and ("sales_invoice"."status" <> 'paid' or "sales_invoice"."paid_on" is not null)),
	CONSTRAINT "sales_invoice_values_check" CHECK ("sales_invoice"."tax_percent" between 0 and 100 and "sales_invoice"."due_date" >= "sales_invoice"."invoice_date")
);
--> statement-breakpoint
CREATE TABLE "sales_opportunity" (
	"task_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" text,
	"contact_id" text,
	"value" numeric(18, 4),
	"currency" text NOT NULL,
	"expected_close_on" date,
	"outcome" text DEFAULT 'open' NOT NULL,
	"lost_reason_id" text,
	"lost_note" text,
	"closed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_opportunity_outcome_check" CHECK ("sales_opportunity"."outcome" in ('open', 'won', 'lost') and ("sales_opportunity"."outcome" = 'open') = ("sales_opportunity"."closed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "sales_order_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"order_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"kind" text DEFAULT 'item' NOT NULL,
	"item_id" text,
	"description" text NOT NULL,
	"customer_part_number" text,
	"unit_id" text,
	"quantity" numeric(18, 6) NOT NULL,
	"shipped_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"invoiced_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"discount_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"price_source" text,
	"promised_date" date,
	"fulfilment" text DEFAULT 'stock' NOT NULL,
	"quote_line_id" text,
	"note" text,
	"closed_short_at" timestamp with time zone,
	"closed_short_reason" text,
	"late_notified_for" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_order_line_values_check" CHECK ("sales_order_line"."kind" in ('item', 'charge') and "sales_order_line"."fulfilment" in ('stock', 'make', 'buy') and "sales_order_line"."quantity" > 0 and "sales_order_line"."shipped_quantity" >= 0 and "sales_order_line"."invoiced_quantity" >= 0 and "sales_order_line"."unit_price" >= 0 and "sales_order_line"."discount_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "sales_order" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"customer_id" text NOT NULL,
	"contact_id" text,
	"ship_to_id" text,
	"bill_to_id" text,
	"ship_to" jsonb,
	"bill_to" jsonb,
	"customer_po" text,
	"quote_id" text,
	"owner_id" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"tax_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"order_date" date,
	"promised_date" date,
	"site_id" text,
	"terms" text,
	"customer_notes" text,
	"internal_notes" text,
	"task_id" text,
	"approval_request_id" text,
	"approved_total" numeric(18, 4),
	"confirmed_by" text,
	"confirmed_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"emailed_at" timestamp with time zone,
	"emailed_to" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_order_status_check" CHECK ("sales_order"."status" in ('draft', 'in_approval', 'open', 'partly_shipped', 'shipped', 'closed', 'cancelled')),
	CONSTRAINT "sales_order_values_check" CHECK ("sales_order"."tax_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "sales_order_work" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"line_id" text NOT NULL,
	"task_id" text NOT NULL,
	"work_order_id" text,
	"quantity" numeric(18, 6) NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_order_work_quantity_check" CHECK ("sales_order_work"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "sales_quote_break" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"line_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"discount_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"lead_time_days" integer,
	"price_source" text,
	CONSTRAINT "sales_quote_break_values_check" CHECK ("sales_quote_break"."quantity" > 0 and "sales_quote_break"."unit_price" >= 0 and "sales_quote_break"."discount_percent" between 0 and 100 and ("sales_quote_break"."lead_time_days" is null or "sales_quote_break"."lead_time_days" >= 0))
);
--> statement-breakpoint
CREATE TABLE "sales_quote_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"quote_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"kind" text DEFAULT 'item' NOT NULL,
	"item_id" text,
	"description" text NOT NULL,
	"customer_part_number" text,
	"unit_id" text,
	"no_quote" boolean DEFAULT false NOT NULL,
	"no_quote_reason_id" text,
	"unit_cost" numeric(18, 6),
	"note" text,
	"internal_note" text,
	"accepted_break_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_quote_line_kind_check" CHECK ("sales_quote_line"."kind" in ('item', 'charge'))
);
--> statement-breakpoint
CREATE TABLE "sales_quote" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"customer_id" text NOT NULL,
	"contact_id" text,
	"ship_to_id" text,
	"bill_to_id" text,
	"reference" text,
	"owner_id" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"expires_on" date,
	"currency" text NOT NULL,
	"tax_percent" numeric(7, 3) DEFAULT '0' NOT NULL,
	"terms" text,
	"customer_notes" text,
	"internal_notes" text,
	"opportunity_task_id" text,
	"request_task_id" text,
	"snapshot" jsonb,
	"sent_by" text,
	"sent_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"answered_by_name" text,
	"answered_by_email" text,
	"answer_recorded_by" text,
	"answer_note" text,
	"customer_po" text,
	"lost_reason_id" text,
	"lost_note" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_quote_status_check" CHECK ("sales_quote"."status" in ('draft', 'sent', 'accepted', 'partly_accepted', 'lost', 'expired', 'cancelled', 'replaced')),
	CONSTRAINT "sales_quote_values_check" CHECK ("sales_quote"."revision" >= 0 and "sales_quote"."tax_percent" between 0 and 100)
);
--> statement-breakpoint
CREATE TABLE "sales_reason" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_reason_kind_check" CHECK ("sales_reason"."kind" in ('no_quote', 'lost'))
);
--> statement-breakpoint
CREATE TABLE "sales_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"quote_valid_days" integer DEFAULT 30 NOT NULL,
	"quote_terms" text,
	"order_terms" text,
	"invoice_terms" text,
	"payment_days" integer DEFAULT 30 NOT NULL,
	"online_answers" boolean DEFAULT true NOT NULL,
	"over_invoice_tolerance_pct" numeric(7, 3) DEFAULT '0' NOT NULL,
	"over_invoice_within" text DEFAULT 'warn' NOT NULL,
	"require_customer_po" boolean DEFAULT false NOT NULL,
	"require_promised_date" boolean DEFAULT false NOT NULL,
	"pipeline_project_id" text,
	"work_project_id" text,
	"approval_project_id" text,
	"share_link_days" integer DEFAULT 30 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_settings_values_check" CHECK ("sales_settings"."quote_valid_days" between 1 and 365 and "sales_settings"."payment_days" between 0 and 365 and "sales_settings"."share_link_days" between 1 and 365 and "sales_settings"."over_invoice_tolerance_pct" between 0 and 100 and "sales_settings"."over_invoice_within" in ('warn', 'silent'))
);
--> statement-breakpoint
CREATE TABLE "schedule_operation" (
	"operation_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"work_center_id" text,
	"projected_start_at" timestamp with time zone,
	"projected_end_at" timestamp with time zone,
	"suggested_rank" double precision,
	"delay" text,
	"delay_params" jsonb,
	"need_by" timestamp with time zone,
	"need_by_pinned" boolean DEFAULT false NOT NULL,
	"pinned_start_at" timestamp with time zone,
	"run_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_operation_delay_check" CHECK ("schedule_operation"."delay" is null or "schedule_operation"."delay" in ('queued_behind', 'waits_for_operation', 'no_operator', 'closed', 'maintenance', 'too_little_time', 'no_work_center', 'beyond_horizon', 'start_date', 'pinned', 'waits_for_material'))
);
--> statement-breakpoint
CREATE TABLE "schedule_order" (
	"work_order_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"deadline" text DEFAULT 'soft' NOT NULL,
	"projected_start_at" timestamp with time zone,
	"projected_end_at" timestamp with time zone,
	"late_since" timestamp with time zone,
	"stale_at" timestamp with time zone,
	"stale_reason" text,
	"run_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_order_deadline_check" CHECK ("schedule_order"."deadline" in ('none', 'asap', 'soft', 'hard'))
);
--> statement-breakpoint
CREATE TABLE "schedule_reservation" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"run_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"work_order_id" text NOT NULL,
	"work_center_id" text NOT NULL,
	"user_id" text,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"work_minutes" numeric(12, 3) NOT NULL,
	CONSTRAINT "schedule_reservation_times_check" CHECK ("schedule_reservation"."start_at" < "schedule_reservation"."end_at" and "schedule_reservation"."work_minutes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "schedule_run" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"site_id" text,
	"outcome" text DEFAULT 'running' NOT NULL,
	"trigger" text NOT NULL,
	"orders" integer DEFAULT 0 NOT NULL,
	"operations" integer DEFAULT 0 NOT NULL,
	"late" integer DEFAULT 0 NOT NULL,
	"error" text,
	"started_by" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "schedule_run_outcome_check" CHECK ("schedule_run"."outcome" in ('running', 'done', 'failed', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "schedule_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"day_start" text DEFAULT '08:00' NOT NULL,
	"day_end" text DEFAULT '16:00' NOT NULL,
	"staffing_required" boolean DEFAULT false NOT NULL,
	"skills_required" boolean DEFAULT false NOT NULL,
	"wait_for_material" boolean DEFAULT false NOT NULL,
	"auto_plan" boolean DEFAULT true NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_settings_times_check" CHECK ("schedule_settings"."day_start" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "schedule_settings"."day_end" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);
--> statement-breakpoint
CREATE TABLE "service_assignment" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"job_id" text NOT NULL,
	"user_id" text NOT NULL,
	"day" date NOT NULL,
	"hours" numeric(6, 2) DEFAULT '1' NOT NULL,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_assignment_hours_check" CHECK ("service_assignment"."hours" > 0 and "service_assignment"."hours" <= 24)
);
--> statement-breakpoint
CREATE TABLE "service_job_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"job_id" text NOT NULL,
	"stage" text NOT NULL,
	"kind" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"item_id" text,
	"description" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_price" numeric(18, 6) DEFAULT '0' NOT NULL,
	"unit_cost" numeric(18, 6),
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_job_line_values_check" CHECK ("service_job_line"."stage" in ('estimate', 'used') and "service_job_line"."kind" in ('labour', 'part', 'charge') and ("service_job_line"."quantity" > 0 or ("service_job_line"."stage" = 'used' and "service_job_line"."quantity" = 0)) and "service_job_line"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "service_job" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"task_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"contact_id" text,
	"customer_site_id" text,
	"unit_id" text,
	"status" text DEFAULT 'open' NOT NULL,
	"hold_reason" text,
	"coverage" text DEFAULT 'billable' NOT NULL,
	"work_site" text DEFAULT 'depot' NOT NULL,
	"billing" text DEFAULT 'time_materials' NOT NULL,
	"currency" text NOT NULL,
	"bill_rate" numeric(18, 6),
	"fixed_price" numeric(18, 4),
	"customer_reference" text,
	"problem" text,
	"findings" text,
	"resolution" text,
	"customer_message" text,
	"estimate_status" text DEFAULT 'none' NOT NULL,
	"estimate_snapshot" jsonb,
	"estimate_sent_at" timestamp with time zone,
	"estimate_answered_at" timestamp with time zone,
	"estimate_answered_by_name" text,
	"estimate_answered_by_email" text,
	"estimate_answer_note" text,
	"estimate_recorded_by" text,
	"started_at" timestamp with time zone,
	"completed_by" text,
	"completed_at" timestamp with time zone,
	"signed_by_name" text,
	"cancelled_at" timestamp with time zone,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_job_status_check" CHECK ("service_job"."status" in ('open', 'in_progress', 'on_hold', 'completed', 'cancelled')),
	CONSTRAINT "service_job_values_check" CHECK ("service_job"."coverage" in ('billable', 'warranty', 'contract') and "service_job"."work_site" in ('depot', 'customer_site') and "service_job"."billing" in ('time_materials', 'fixed') and "service_job"."estimate_status" in ('none', 'draft', 'sent', 'approved', 'declined') and ("service_job"."bill_rate" is null or "service_job"."bill_rate" >= 0) and ("service_job"."fixed_price" is null or "service_job"."fixed_price" >= 0))
);
--> statement-breakpoint
CREATE TABLE "service_return_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"return_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"unit_id" text,
	"item_id" text,
	"description" text NOT NULL,
	"serial_number" text,
	"quantity" numeric(18, 6) NOT NULL,
	"received_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"reason" text,
	"disposition" text,
	"disposition_note" text,
	"job_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_return_line_values_check" CHECK ("service_return_line"."quantity" > 0 and "service_return_line"."received_quantity" >= 0 and ("service_return_line"."disposition" is null or "service_return_line"."disposition" in ('repair', 'replace', 'credit', 'restock', 'scrap', 'no_action')))
);
--> statement-breakpoint
CREATE TABLE "service_return" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"customer_id" text NOT NULL,
	"contact_id" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"reference" text,
	"order_id" text,
	"site_id" text,
	"customer_notes" text,
	"internal_notes" text,
	"authorized_by" text,
	"authorized_at" timestamp with time zone,
	"received_by" text,
	"received_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_return_status_check" CHECK ("service_return"."status" in ('draft', 'authorized', 'received', 'closed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "service_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"job_project_id" text,
	"labour_warranty_months" integer DEFAULT 12 NOT NULL,
	"parts_warranty_months" integer DEFAULT 12 NOT NULL,
	"create_units_on_shipment" boolean DEFAULT true NOT NULL,
	"default_bill_rate" numeric(18, 6),
	"estimate_terms" text,
	"email_customers" boolean DEFAULT false NOT NULL,
	"share_link_days" integer DEFAULT 90 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_settings_values_check" CHECK ("service_settings"."labour_warranty_months" between 0 and 600 and "service_settings"."parts_warranty_months" between 0 and 600 and "service_settings"."share_link_days" between 1 and 365 and ("service_settings"."default_bill_rate" is null or "service_settings"."default_bill_rate" >= 0))
);
--> statement-breakpoint
CREATE TABLE "service_unit" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" text NOT NULL,
	"customer_site_id" text,
	"item_id" text,
	"name" text NOT NULL,
	"serial_number" text,
	"lot_id" text,
	"status" text DEFAULT 'in_service' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"shipped_on" date,
	"labour_warranty_ends" date,
	"parts_warranty_ends" date,
	"document_id" text,
	"order_line_id" text,
	"before_shipment" jsonb,
	"register_item_id" text,
	"notes" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_unit_values_check" CHECK ("service_unit"."status" in ('in_service', 'at_depot', 'returned', 'retired') and "service_unit"."source" in ('manual', 'import', 'shipment'))
);
--> statement-breakpoint
CREATE TABLE "shift" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"site_id" text,
	"name" text NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"break_minutes" integer DEFAULT 0 NOT NULL,
	"days" integer[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shift_times_check" CHECK ("shift"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "shift"."end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "shift"."break_minutes" between 0 and 720)
);
--> statement-breakpoint
CREATE TABLE "site_calendar" (
	"site_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"working_days" integer[],
	"day_start" text,
	"day_end" text,
	"staffing_required" boolean,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_calendar_times_check" CHECK (("site_calendar"."day_start" is null or "site_calendar"."day_start" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') and ("site_calendar"."day_end" is null or "site_calendar"."day_end" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
);
--> statement-breakpoint
CREATE TABLE "skill_pass" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"reason" text NOT NULL,
	"granted_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_requirement" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"skill_id" text NOT NULL,
	"work_center_id" text,
	"item_id" text,
	"min_level" integer DEFAULT 2 NOT NULL,
	"policy" text DEFAULT 'block' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_requirement_values_check" CHECK (num_nonnulls("skill_requirement"."work_center_id", "skill_requirement"."item_id") = 1 and "skill_requirement"."min_level" between 1 and 3 and "skill_requirement"."policy" in ('block', 'warn'))
);
--> statement-breakpoint
CREATE TABLE "skill" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"process_id" text,
	"valid_days" integer,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_valid_days_check" CHECK ("skill"."valid_days" is null or "skill"."valid_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "staffing_assignment" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"work_center_id" text NOT NULL,
	"day" date NOT NULL,
	"shift_id" text,
	"hours" numeric(5, 2),
	"overtime" boolean DEFAULT false NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staffing_assignment_hours_check" CHECK ("staffing_assignment"."hours" is null or ("staffing_assignment"."hours" > 0 and "staffing_assignment"."hours" <= 24))
);
--> statement-breakpoint
CREATE TABLE "time_week" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"week_start" date NOT NULL,
	"status" text NOT NULL,
	"minutes" integer DEFAULT 0 NOT NULL,
	"note" text,
	"submitted_at" timestamp with time zone NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "time_week_status_check" CHECK ("time_week"."status" in ('submitted', 'approved', 'returned'))
);
--> statement-breakpoint
CREATE TABLE "work_center_shift" (
	"work_center_id" text NOT NULL,
	"shift_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	CONSTRAINT "work_center_shift_pk" PRIMARY KEY("work_center_id","shift_id")
);
--> statement-breakpoint
CREATE TABLE "work_order_stop" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"work_center_id" text,
	"user_id" text,
	"reason_id" text,
	"reason_name" text,
	"note" text,
	"stopped_at" timestamp with time zone NOT NULL,
	"resumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_order_stop_times_check" CHECK ("work_order_stop"."resumed_at" is null or "work_order_stop"."resumed_at" >= "work_order_stop"."stopped_at")
);
--> statement-breakpoint
CREATE TABLE "workspace_holiday" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"site_id" text,
	"day" date NOT NULL,
	"name" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guard_rule" DROP CONSTRAINT "guard_rule_kind_check";--> statement-breakpoint
ALTER TABLE "guard_rule" DROP CONSTRAINT "guard_rule_target_check";--> statement-breakpoint
ALTER TABLE "production_reason" DROP CONSTRAINT "production_reason_kind_check";--> statement-breakpoint
ALTER TABLE "share_link" DROP CONSTRAINT "share_link_kind_check";--> statement-breakpoint
ALTER TABLE "approval_policy" ADD COLUMN "approver_department_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "guard_rule" ADD COLUMN "condition" text;--> statement-breakpoint
ALTER TABLE "guard_rule" ADD COLUMN "value" numeric(18, 6);--> statement-breakpoint
ALTER TABLE "guard_rule" ADD COLUMN "customer_id" text;--> statement-breakpoint
ALTER TABLE "guard_rule" ADD COLUMN "customer_type" text;--> statement-breakpoint
ALTER TABLE "guard_rule" ADD COLUMN "message" text;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD COLUMN "skill_id" text;--> statement-breakpoint
ALTER TABLE "production_settings" ADD COLUMN "require_stop_reason" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "share_link" ADD COLUMN "show_prices" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "time_entry" ADD COLUMN "corrects_id" text;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD COLUMN "skill_id" text;--> statement-breakpoint
ALTER TABLE "attendance_entry" ADD CONSTRAINT "attendance_entry_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "attendance_entry" ADD CONSTRAINT "attendance_entry_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "attendance_entry" ADD CONSTRAINT "attendance_entry_edited_by_user_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "attendance_entry" ADD CONSTRAINT "attendance_entry_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_contact" ADD CONSTRAINT "customer_contact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_contact" ADD CONSTRAINT "customer_contact_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_item" ADD CONSTRAINT "customer_item_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_item" ADD CONSTRAINT "customer_item_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_item" ADD CONSTRAINT "customer_item_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_shared_file" ADD CONSTRAINT "customer_shared_file_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_shared_file" ADD CONSTRAINT "customer_shared_file_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_shared_file" ADD CONSTRAINT "customer_shared_file_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_site" ADD CONSTRAINT "customer_site_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer_site" ADD CONSTRAINT "customer_site_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_price_list_id_price_list_id_fk" FOREIGN KEY ("price_list_id") REFERENCES "public"."price_list"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "department" ADD CONSTRAINT "department_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "department" ADD CONSTRAINT "department_manager_id_user_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "department" ADD CONSTRAINT "department_parent_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."department"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_signal" ADD CONSTRAINT "machine_signal_source_id_machine_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."machine_source"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_source" ADD CONSTRAINT "machine_source_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_source" ADD CONSTRAINT "machine_source_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_source" ADD CONSTRAINT "machine_source_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_state_log" ADD CONSTRAINT "machine_state_log_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_state_log" ADD CONSTRAINT "machine_state_log_source_id_machine_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."machine_source"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_state_log" ADD CONSTRAINT "machine_state_log_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_time" ADD CONSTRAINT "machine_time_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_time" ADD CONSTRAINT "machine_time_state_log_id_machine_state_log_id_fk" FOREIGN KEY ("state_log_id") REFERENCES "public"."machine_state_log"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_time" ADD CONSTRAINT "machine_time_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_time" ADD CONSTRAINT "machine_time_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_time" ADD CONSTRAINT "machine_time_time_entry_id_time_entry_id_fk" FOREIGN KEY ("time_entry_id") REFERENCES "public"."time_entry"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "machine_time" ADD CONSTRAINT "machine_time_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_absence" ADD CONSTRAINT "member_absence_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_absence" ADD CONSTRAINT "member_absence_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_absence" ADD CONSTRAINT "member_absence_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_field" ADD CONSTRAINT "member_field_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_manager_id_user_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_shift_id_shift_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shift"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_profile" ADD CONSTRAINT "member_profile_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_skill" ADD CONSTRAINT "member_skill_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_skill" ADD CONSTRAINT "member_skill_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_skill" ADD CONSTRAINT "member_skill_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "member_skill" ADD CONSTRAINT "member_skill_granted_by_user_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "people_settings" ADD CONSTRAINT "people_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "people_settings" ADD CONSTRAINT "people_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_price_list_id_price_list_id_fk" FOREIGN KEY ("price_list_id") REFERENCES "public"."price_list"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "price_list_item" ADD CONSTRAINT "price_list_item_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "price_list" ADD CONSTRAINT "price_list_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD CONSTRAINT "sales_invoice_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD CONSTRAINT "sales_invoice_line_invoice_id_sales_invoice_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."sales_invoice"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD CONSTRAINT "sales_invoice_line_order_line_id_sales_order_line_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."sales_order_line"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD CONSTRAINT "sales_invoice_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice_line" ADD CONSTRAINT "sales_invoice_line_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_contact_id_customer_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."customer_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_bill_to_id_customer_site_id_fk" FOREIGN KEY ("bill_to_id") REFERENCES "public"."customer_site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_service_job_id_service_job_id_fk" FOREIGN KEY ("service_job_id") REFERENCES "public"."service_job"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_sent_by_user_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_voided_by_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_invoice" ADD CONSTRAINT "sales_invoice_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_opportunity" ADD CONSTRAINT "sales_opportunity_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_opportunity" ADD CONSTRAINT "sales_opportunity_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_opportunity" ADD CONSTRAINT "sales_opportunity_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_opportunity" ADD CONSTRAINT "sales_opportunity_contact_id_customer_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."customer_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_opportunity" ADD CONSTRAINT "sales_opportunity_lost_reason_id_sales_reason_id_fk" FOREIGN KEY ("lost_reason_id") REFERENCES "public"."sales_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_opportunity" ADD CONSTRAINT "sales_opportunity_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_line" ADD CONSTRAINT "sales_order_line_quote_line_id_sales_quote_line_id_fk" FOREIGN KEY ("quote_line_id") REFERENCES "public"."sales_quote_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_contact_id_customer_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."customer_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_ship_to_id_customer_site_id_fk" FOREIGN KEY ("ship_to_id") REFERENCES "public"."customer_site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_bill_to_id_customer_site_id_fk" FOREIGN KEY ("bill_to_id") REFERENCES "public"."customer_site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_quote_id_sales_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."sales_quote"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_approval_request_id_task_approval_request_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."task_approval_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_work" ADD CONSTRAINT "sales_order_work_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_work" ADD CONSTRAINT "sales_order_work_line_id_sales_order_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."sales_order_line"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_work" ADD CONSTRAINT "sales_order_work_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_work" ADD CONSTRAINT "sales_order_work_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_order_work" ADD CONSTRAINT "sales_order_work_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD CONSTRAINT "sales_quote_break_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_break" ADD CONSTRAINT "sales_quote_break_line_id_sales_quote_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."sales_quote_line"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD CONSTRAINT "sales_quote_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD CONSTRAINT "sales_quote_line_quote_id_sales_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."sales_quote"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD CONSTRAINT "sales_quote_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD CONSTRAINT "sales_quote_line_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote_line" ADD CONSTRAINT "sales_quote_line_no_quote_reason_id_sales_reason_id_fk" FOREIGN KEY ("no_quote_reason_id") REFERENCES "public"."sales_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_contact_id_customer_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."customer_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_ship_to_id_customer_site_id_fk" FOREIGN KEY ("ship_to_id") REFERENCES "public"."customer_site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_bill_to_id_customer_site_id_fk" FOREIGN KEY ("bill_to_id") REFERENCES "public"."customer_site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_opportunity_task_id_task_id_fk" FOREIGN KEY ("opportunity_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_request_task_id_task_id_fk" FOREIGN KEY ("request_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_sent_by_user_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_answer_recorded_by_user_id_fk" FOREIGN KEY ("answer_recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_lost_reason_id_sales_reason_id_fk" FOREIGN KEY ("lost_reason_id") REFERENCES "public"."sales_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_quote" ADD CONSTRAINT "sales_quote_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_reason" ADD CONSTRAINT "sales_reason_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_pipeline_project_id_project_id_fk" FOREIGN KEY ("pipeline_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_work_project_id_project_id_fk" FOREIGN KEY ("work_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_approval_project_id_project_id_fk" FOREIGN KEY ("approval_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "sales_settings" ADD CONSTRAINT "sales_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_operation" ADD CONSTRAINT "schedule_operation_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_operation" ADD CONSTRAINT "schedule_operation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_operation" ADD CONSTRAINT "schedule_operation_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_operation" ADD CONSTRAINT "schedule_operation_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_operation" ADD CONSTRAINT "schedule_operation_run_id_schedule_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."schedule_run"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_order" ADD CONSTRAINT "schedule_order_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_order" ADD CONSTRAINT "schedule_order_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_order" ADD CONSTRAINT "schedule_order_run_id_schedule_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."schedule_run"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_reservation" ADD CONSTRAINT "schedule_reservation_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_reservation" ADD CONSTRAINT "schedule_reservation_run_id_schedule_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."schedule_run"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_reservation" ADD CONSTRAINT "schedule_reservation_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_reservation" ADD CONSTRAINT "schedule_reservation_work_order_id_work_order_id_fk" FOREIGN KEY ("work_order_id") REFERENCES "public"."work_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_reservation" ADD CONSTRAINT "schedule_reservation_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_reservation" ADD CONSTRAINT "schedule_reservation_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_run" ADD CONSTRAINT "schedule_run_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_run" ADD CONSTRAINT "schedule_run_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_run" ADD CONSTRAINT "schedule_run_started_by_user_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_settings" ADD CONSTRAINT "schedule_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "schedule_settings" ADD CONSTRAINT "schedule_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_assignment" ADD CONSTRAINT "service_assignment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_assignment" ADD CONSTRAINT "service_assignment_job_id_service_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."service_job"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_assignment" ADD CONSTRAINT "service_assignment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_assignment" ADD CONSTRAINT "service_assignment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD CONSTRAINT "service_job_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD CONSTRAINT "service_job_line_job_id_service_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."service_job"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD CONSTRAINT "service_job_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job_line" ADD CONSTRAINT "service_job_line_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_contact_id_customer_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."customer_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_customer_site_id_customer_site_id_fk" FOREIGN KEY ("customer_site_id") REFERENCES "public"."customer_site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_unit_id_service_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."service_unit"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_estimate_recorded_by_user_id_fk" FOREIGN KEY ("estimate_recorded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_completed_by_user_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_job" ADD CONSTRAINT "service_job_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_line" ADD CONSTRAINT "service_return_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_line" ADD CONSTRAINT "service_return_line_return_id_service_return_id_fk" FOREIGN KEY ("return_id") REFERENCES "public"."service_return"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_line" ADD CONSTRAINT "service_return_line_unit_id_service_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."service_unit"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_line" ADD CONSTRAINT "service_return_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return_line" ADD CONSTRAINT "service_return_line_job_id_service_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."service_job"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_contact_id_customer_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."customer_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_authorized_by_user_id_fk" FOREIGN KEY ("authorized_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_received_by_user_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_return" ADD CONSTRAINT "service_return_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_settings" ADD CONSTRAINT "service_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_settings" ADD CONSTRAINT "service_settings_job_project_id_project_id_fk" FOREIGN KEY ("job_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_settings" ADD CONSTRAINT "service_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_customer_site_id_customer_site_id_fk" FOREIGN KEY ("customer_site_id") REFERENCES "public"."customer_site"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_lot_id_inventory_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."inventory_lot"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "service_unit" ADD CONSTRAINT "service_unit_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "site_calendar" ADD CONSTRAINT "site_calendar_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "site_calendar" ADD CONSTRAINT "site_calendar_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "site_calendar" ADD CONSTRAINT "site_calendar_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_pass" ADD CONSTRAINT "skill_pass_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_pass" ADD CONSTRAINT "skill_pass_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_pass" ADD CONSTRAINT "skill_pass_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_pass" ADD CONSTRAINT "skill_pass_granted_by_user_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_requirement" ADD CONSTRAINT "skill_requirement_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_requirement" ADD CONSTRAINT "skill_requirement_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_requirement" ADD CONSTRAINT "skill_requirement_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_requirement" ADD CONSTRAINT "skill_requirement_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill_requirement" ADD CONSTRAINT "skill_requirement_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill" ADD CONSTRAINT "skill_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill" ADD CONSTRAINT "skill_process_id_process_id_fk" FOREIGN KEY ("process_id") REFERENCES "public"."process"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "skill" ADD CONSTRAINT "skill_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "staffing_assignment" ADD CONSTRAINT "staffing_assignment_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "staffing_assignment" ADD CONSTRAINT "staffing_assignment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "staffing_assignment" ADD CONSTRAINT "staffing_assignment_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "staffing_assignment" ADD CONSTRAINT "staffing_assignment_shift_id_shift_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shift"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "staffing_assignment" ADD CONSTRAINT "staffing_assignment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_week" ADD CONSTRAINT "time_week_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_week" ADD CONSTRAINT "time_week_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_week" ADD CONSTRAINT "time_week_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_center_shift" ADD CONSTRAINT "work_center_shift_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_center_shift" ADD CONSTRAINT "work_center_shift_shift_id_shift_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shift"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_center_shift" ADD CONSTRAINT "work_center_shift_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_stop" ADD CONSTRAINT "work_order_stop_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_stop" ADD CONSTRAINT "work_order_stop_operation_id_work_order_operation_id_fk" FOREIGN KEY ("operation_id") REFERENCES "public"."work_order_operation"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_stop" ADD CONSTRAINT "work_order_stop_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_stop" ADD CONSTRAINT "work_order_stop_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_stop" ADD CONSTRAINT "work_order_stop_reason_id_production_reason_id_fk" FOREIGN KEY ("reason_id") REFERENCES "public"."production_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_holiday" ADD CONSTRAINT "workspace_holiday_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_holiday" ADD CONSTRAINT "workspace_holiday_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_holiday" ADD CONSTRAINT "workspace_holiday_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_entry_open_unique" ON "attendance_entry" USING btree ("workspace_id","user_id") WHERE "attendance_entry"."clock_out" is null and "attendance_entry"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "attendance_entry_workspace_in_idx" ON "attendance_entry" USING btree ("workspace_id","clock_in");--> statement-breakpoint
CREATE INDEX "attendance_entry_user_in_idx" ON "attendance_entry" USING btree ("user_id","clock_in");--> statement-breakpoint
CREATE INDEX "attendance_entry_reviewedBy_idx" ON "attendance_entry" USING btree ("reviewed_by");--> statement-breakpoint
CREATE INDEX "attendance_entry_editedBy_idx" ON "attendance_entry" USING btree ("edited_by");--> statement-breakpoint
CREATE INDEX "customer_contact_customerId_idx" ON "customer_contact" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_contact_workspaceId_idx" ON "customer_contact" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_contact_primary_unique" ON "customer_contact" USING btree ("customer_id") WHERE "customer_contact"."is_primary";--> statement-breakpoint
CREATE UNIQUE INDEX "customer_item_unique" ON "customer_item" USING btree ("customer_id","item_id");--> statement-breakpoint
CREATE INDEX "customer_item_itemId_idx" ON "customer_item" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "customer_item_workspaceId_idx" ON "customer_item" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_shared_file_unique" ON "customer_shared_file" USING btree ("record_type","record_id","file_kind","file_id");--> statement-breakpoint
CREATE INDEX "customer_shared_file_customerId_idx" ON "customer_shared_file" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_shared_file_workspaceId_idx" ON "customer_shared_file" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "customer_shared_file_file_idx" ON "customer_shared_file" USING btree ("file_kind","file_id");--> statement-breakpoint
CREATE INDEX "customer_shared_file_createdBy_idx" ON "customer_shared_file" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "customer_site_customerId_idx" ON "customer_site" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_site_workspaceId_idx" ON "customer_site" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_site_ship_to_unique" ON "customer_site" USING btree ("customer_id") WHERE "customer_site"."is_ship_to";--> statement-breakpoint
CREATE UNIQUE INDEX "customer_site_bill_to_unique" ON "customer_site" USING btree ("customer_id") WHERE "customer_site"."is_bill_to";--> statement-breakpoint
CREATE UNIQUE INDEX "customer_workspace_number_unique" ON "customer" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE UNIQUE INDEX "customer_workspace_name_unique" ON "customer" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "customer_ownerId_idx" ON "customer" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "customer_priceListId_idx" ON "customer" USING btree ("price_list_id");--> statement-breakpoint
CREATE INDEX "customer_createdBy_idx" ON "customer" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "customer_updatedBy_idx" ON "customer" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "department_workspace_name_unique" ON "department" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "department_parentId_idx" ON "department" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "department_managerId_idx" ON "department" USING btree ("manager_id");--> statement-breakpoint
CREATE INDEX "machine_signal_receivedAt_idx" ON "machine_signal" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "machine_source_key_hash_unique" ON "machine_source" USING btree ("key_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "machine_source_work_center_active_unique" ON "machine_source" USING btree ("work_center_id") WHERE "machine_source"."active";--> statement-breakpoint
CREATE INDEX "machine_source_workCenterId_idx" ON "machine_source" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "machine_source_workspaceId_idx" ON "machine_source" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "machine_source_createdBy_idx" ON "machine_source" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "machine_state_log_open_unique" ON "machine_state_log" USING btree ("source_id") WHERE "machine_state_log"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "machine_state_log_source_start_idx" ON "machine_state_log" USING btree ("source_id","started_at");--> statement-breakpoint
CREATE INDEX "machine_state_log_workCenter_start_idx" ON "machine_state_log" USING btree ("work_center_id","started_at");--> statement-breakpoint
CREATE INDEX "machine_state_log_workspace_start_idx" ON "machine_state_log" USING btree ("workspace_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "machine_time_state_log_unique" ON "machine_time" USING btree ("state_log_id","started_at");--> statement-breakpoint
CREATE INDEX "machine_time_workspace_status_idx" ON "machine_time" USING btree ("workspace_id","status","started_at");--> statement-breakpoint
CREATE INDEX "machine_time_workCenterId_idx" ON "machine_time" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "machine_time_operationId_idx" ON "machine_time" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "machine_time_timeEntryId_idx" ON "machine_time" USING btree ("time_entry_id");--> statement-breakpoint
CREATE INDEX "machine_time_decidedBy_idx" ON "machine_time" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX "member_absence_workspace_days_idx" ON "member_absence" USING btree ("workspace_id","starts_on","ends_on");--> statement-breakpoint
CREATE INDEX "member_absence_user_idx" ON "member_absence" USING btree ("user_id","starts_on");--> statement-breakpoint
CREATE INDEX "member_absence_createdBy_idx" ON "member_absence" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "member_field_workspace_label_unique" ON "member_field" USING btree ("workspace_id",lower("label"));--> statement-breakpoint
CREATE UNIQUE INDEX "member_profile_employee_number_unique" ON "member_profile" USING btree ("workspace_id",lower("employee_number")) WHERE "member_profile"."employee_number" is not null;--> statement-breakpoint
CREATE INDEX "member_profile_userId_idx" ON "member_profile" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "member_profile_departmentId_idx" ON "member_profile" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "member_profile_managerId_idx" ON "member_profile" USING btree ("manager_id");--> statement-breakpoint
CREATE INDEX "member_profile_siteId_idx" ON "member_profile" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "member_profile_shiftId_idx" ON "member_profile" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "member_profile_workCenterId_idx" ON "member_profile" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "member_profile_updatedBy_idx" ON "member_profile" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "member_skill_unique" ON "member_skill" USING btree ("skill_id","user_id");--> statement-breakpoint
CREATE INDEX "member_skill_userId_idx" ON "member_skill" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "member_skill_workspace_expires_idx" ON "member_skill" USING btree ("workspace_id","expires_on");--> statement-breakpoint
CREATE INDEX "member_skill_grantedBy_idx" ON "member_skill" USING btree ("granted_by");--> statement-breakpoint
CREATE INDEX "people_settings_updatedBy_idx" ON "people_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_item_break_unique" ON "price_list_item" USING btree ("price_list_id","item_id","min_quantity");--> statement-breakpoint
CREATE INDEX "price_list_item_itemId_idx" ON "price_list_item" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "price_list_item_workspaceId_idx" ON "price_list_item" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "price_list_item_updatedBy_idx" ON "price_list_item" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_workspace_name_unique" ON "price_list" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "price_list_default_unique" ON "price_list" USING btree ("workspace_id","currency") WHERE "price_list"."is_default";--> statement-breakpoint
CREATE INDEX "price_list_createdBy_idx" ON "price_list" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "sales_invoice_line_invoice_idx" ON "sales_invoice_line" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE INDEX "sales_invoice_line_orderLineId_idx" ON "sales_invoice_line" USING btree ("order_line_id");--> statement-breakpoint
CREATE INDEX "sales_invoice_line_itemId_idx" ON "sales_invoice_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "sales_invoice_line_unitId_idx" ON "sales_invoice_line" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "sales_invoice_line_workspaceId_idx" ON "sales_invoice_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_invoice_workspace_number_unique" ON "sales_invoice" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "sales_invoice_workspace_status_idx" ON "sales_invoice" USING btree ("workspace_id","status","due_date");--> statement-breakpoint
CREATE INDEX "sales_invoice_workspace_created_idx" ON "sales_invoice" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "sales_invoice_customerId_idx" ON "sales_invoice" USING btree ("customer_id","status");--> statement-breakpoint
CREATE INDEX "sales_invoice_contactId_idx" ON "sales_invoice" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "sales_invoice_billToId_idx" ON "sales_invoice" USING btree ("bill_to_id");--> statement-breakpoint
CREATE INDEX "sales_invoice_orderId_idx" ON "sales_invoice" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "sales_invoice_serviceJobId_idx" ON "sales_invoice" USING btree ("service_job_id");--> statement-breakpoint
CREATE INDEX "sales_invoice_sentBy_idx" ON "sales_invoice" USING btree ("sent_by");--> statement-breakpoint
CREATE INDEX "sales_invoice_voidedBy_idx" ON "sales_invoice" USING btree ("voided_by");--> statement-breakpoint
CREATE INDEX "sales_invoice_createdBy_idx" ON "sales_invoice" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "sales_invoice_updatedBy_idx" ON "sales_invoice" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "sales_opportunity_workspace_outcome_idx" ON "sales_opportunity" USING btree ("workspace_id","outcome","expected_close_on");--> statement-breakpoint
CREATE INDEX "sales_opportunity_customerId_idx" ON "sales_opportunity" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "sales_opportunity_contactId_idx" ON "sales_opportunity" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "sales_opportunity_lostReasonId_idx" ON "sales_opportunity" USING btree ("lost_reason_id");--> statement-breakpoint
CREATE INDEX "sales_opportunity_createdBy_idx" ON "sales_opportunity" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "sales_order_line_order_idx" ON "sales_order_line" USING btree ("order_id","position");--> statement-breakpoint
CREATE INDEX "sales_order_line_workspaceId_idx" ON "sales_order_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "sales_order_line_itemId_idx" ON "sales_order_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "sales_order_line_unitId_idx" ON "sales_order_line" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "sales_order_line_quoteLineId_idx" ON "sales_order_line" USING btree ("quote_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_order_workspace_number_unique" ON "sales_order" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "sales_order_workspace_status_idx" ON "sales_order" USING btree ("workspace_id","status","promised_date");--> statement-breakpoint
CREATE INDEX "sales_order_workspace_created_idx" ON "sales_order" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "sales_order_customerId_idx" ON "sales_order" USING btree ("customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_order_quote_unique" ON "sales_order" USING btree ("quote_id") WHERE "sales_order"."quote_id" is not null and "sales_order"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "sales_order_quoteId_idx" ON "sales_order" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "sales_order_contactId_idx" ON "sales_order" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "sales_order_shipToId_idx" ON "sales_order" USING btree ("ship_to_id");--> statement-breakpoint
CREATE INDEX "sales_order_billToId_idx" ON "sales_order" USING btree ("bill_to_id");--> statement-breakpoint
CREATE INDEX "sales_order_ownerId_idx" ON "sales_order" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "sales_order_siteId_idx" ON "sales_order" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "sales_order_taskId_idx" ON "sales_order" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "sales_order_approvalRequestId_idx" ON "sales_order" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "sales_order_confirmedBy_idx" ON "sales_order" USING btree ("confirmed_by");--> statement-breakpoint
CREATE INDEX "sales_order_closedBy_idx" ON "sales_order" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX "sales_order_cancelledBy_idx" ON "sales_order" USING btree ("cancelled_by");--> statement-breakpoint
CREATE INDEX "sales_order_createdBy_idx" ON "sales_order" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "sales_order_updatedBy_idx" ON "sales_order" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "sales_order_work_lineId_idx" ON "sales_order_work" USING btree ("line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_order_work_taskId_unique" ON "sales_order_work" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "sales_order_work_workOrderId_idx" ON "sales_order_work" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "sales_order_work_workspaceId_idx" ON "sales_order_work" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "sales_order_work_createdBy_idx" ON "sales_order_work" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quote_break_quantity_unique" ON "sales_quote_break" USING btree ("line_id","quantity");--> statement-breakpoint
CREATE INDEX "sales_quote_break_workspaceId_idx" ON "sales_quote_break" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "sales_quote_line_quote_idx" ON "sales_quote_line" USING btree ("quote_id","position");--> statement-breakpoint
CREATE INDEX "sales_quote_line_workspaceId_idx" ON "sales_quote_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "sales_quote_line_itemId_idx" ON "sales_quote_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "sales_quote_line_unitId_idx" ON "sales_quote_line" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "sales_quote_line_reasonId_idx" ON "sales_quote_line" USING btree ("no_quote_reason_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_quote_workspace_number_unique" ON "sales_quote" USING btree ("workspace_id",lower("number"),"revision");--> statement-breakpoint
CREATE INDEX "sales_quote_workspace_status_idx" ON "sales_quote" USING btree ("workspace_id","status","expires_on");--> statement-breakpoint
CREATE INDEX "sales_quote_workspace_created_idx" ON "sales_quote" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "sales_quote_customerId_idx" ON "sales_quote" USING btree ("customer_id","status");--> statement-breakpoint
CREATE INDEX "sales_quote_contactId_idx" ON "sales_quote" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "sales_quote_shipToId_idx" ON "sales_quote" USING btree ("ship_to_id");--> statement-breakpoint
CREATE INDEX "sales_quote_billToId_idx" ON "sales_quote" USING btree ("bill_to_id");--> statement-breakpoint
CREATE INDEX "sales_quote_ownerId_idx" ON "sales_quote" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "sales_quote_opportunityTaskId_idx" ON "sales_quote" USING btree ("opportunity_task_id");--> statement-breakpoint
CREATE INDEX "sales_quote_requestTaskId_idx" ON "sales_quote" USING btree ("request_task_id");--> statement-breakpoint
CREATE INDEX "sales_quote_lostReasonId_idx" ON "sales_quote" USING btree ("lost_reason_id");--> statement-breakpoint
CREATE INDEX "sales_quote_sentBy_idx" ON "sales_quote" USING btree ("sent_by");--> statement-breakpoint
CREATE INDEX "sales_quote_answerRecordedBy_idx" ON "sales_quote" USING btree ("answer_recorded_by");--> statement-breakpoint
CREATE INDEX "sales_quote_createdBy_idx" ON "sales_quote" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "sales_quote_updatedBy_idx" ON "sales_quote" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "sales_reason_workspace_name_unique" ON "sales_reason" USING btree ("workspace_id","kind",lower("name"));--> statement-breakpoint
CREATE INDEX "sales_settings_pipelineProjectId_idx" ON "sales_settings" USING btree ("pipeline_project_id");--> statement-breakpoint
CREATE INDEX "sales_settings_workProjectId_idx" ON "sales_settings" USING btree ("work_project_id");--> statement-breakpoint
CREATE INDEX "sales_settings_approvalProjectId_idx" ON "sales_settings" USING btree ("approval_project_id");--> statement-breakpoint
CREATE INDEX "sales_settings_updatedBy_idx" ON "sales_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "schedule_operation_workOrderId_idx" ON "schedule_operation" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "schedule_operation_workCenter_start_idx" ON "schedule_operation" USING btree ("work_center_id","projected_start_at");--> statement-breakpoint
CREATE INDEX "schedule_operation_workspaceId_idx" ON "schedule_operation" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "schedule_operation_runId_idx" ON "schedule_operation" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "schedule_order_workspace_late_idx" ON "schedule_order" USING btree ("workspace_id","late_since") WHERE "schedule_order"."late_since" is not null;--> statement-breakpoint
CREATE INDEX "schedule_order_workspace_stale_idx" ON "schedule_order" USING btree ("workspace_id","stale_at") WHERE "schedule_order"."stale_at" is not null;--> statement-breakpoint
CREATE INDEX "schedule_order_workspaceId_idx" ON "schedule_order" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "schedule_order_runId_idx" ON "schedule_order" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "schedule_reservation_workCenter_start_idx" ON "schedule_reservation" USING btree ("work_center_id","start_at");--> statement-breakpoint
CREATE INDEX "schedule_reservation_workspace_start_idx" ON "schedule_reservation" USING btree ("workspace_id","start_at");--> statement-breakpoint
CREATE INDEX "schedule_reservation_runId_idx" ON "schedule_reservation" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "schedule_reservation_operationId_idx" ON "schedule_reservation" USING btree ("operation_id");--> statement-breakpoint
CREATE INDEX "schedule_reservation_workOrderId_idx" ON "schedule_reservation" USING btree ("work_order_id");--> statement-breakpoint
CREATE INDEX "schedule_reservation_userId_idx" ON "schedule_reservation" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "schedule_run_workspace_site_idx" ON "schedule_run" USING btree ("workspace_id","site_id","started_at");--> statement-breakpoint
CREATE INDEX "schedule_run_siteId_idx" ON "schedule_run" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "schedule_run_startedBy_idx" ON "schedule_run" USING btree ("started_by");--> statement-breakpoint
CREATE INDEX "schedule_settings_updatedBy_idx" ON "schedule_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "service_assignment_unique" ON "service_assignment" USING btree ("job_id","user_id","day");--> statement-breakpoint
CREATE INDEX "service_assignment_workspace_day_idx" ON "service_assignment" USING btree ("workspace_id","day");--> statement-breakpoint
CREATE INDEX "service_assignment_user_day_idx" ON "service_assignment" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "service_assignment_createdBy_idx" ON "service_assignment" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "service_job_line_job_idx" ON "service_job_line" USING btree ("job_id","stage","position");--> statement-breakpoint
CREATE INDEX "service_job_line_itemId_idx" ON "service_job_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "service_job_line_workspaceId_idx" ON "service_job_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "service_job_line_createdBy_idx" ON "service_job_line" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "service_job_workspace_number_unique" ON "service_job" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE UNIQUE INDEX "service_job_taskId_unique" ON "service_job" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "service_job_workspace_status_idx" ON "service_job" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "service_job_customerId_idx" ON "service_job" USING btree ("customer_id","status");--> statement-breakpoint
CREATE INDEX "service_job_contactId_idx" ON "service_job" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "service_job_customerSiteId_idx" ON "service_job" USING btree ("customer_site_id");--> statement-breakpoint
CREATE INDEX "service_job_unitId_idx" ON "service_job" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "service_job_estimateRecordedBy_idx" ON "service_job" USING btree ("estimate_recorded_by");--> statement-breakpoint
CREATE INDEX "service_job_completedBy_idx" ON "service_job" USING btree ("completed_by");--> statement-breakpoint
CREATE INDEX "service_job_createdBy_idx" ON "service_job" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "service_job_updatedBy_idx" ON "service_job" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "service_return_line_return_idx" ON "service_return_line" USING btree ("return_id","position");--> statement-breakpoint
CREATE INDEX "service_return_line_unitId_idx" ON "service_return_line" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "service_return_line_itemId_idx" ON "service_return_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "service_return_line_jobId_idx" ON "service_return_line" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "service_return_line_workspaceId_idx" ON "service_return_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_return_workspace_number_unique" ON "service_return" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "service_return_workspace_status_idx" ON "service_return" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "service_return_customerId_idx" ON "service_return" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "service_return_contactId_idx" ON "service_return" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "service_return_orderId_idx" ON "service_return" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "service_return_siteId_idx" ON "service_return" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "service_return_authorizedBy_idx" ON "service_return" USING btree ("authorized_by");--> statement-breakpoint
CREATE INDEX "service_return_receivedBy_idx" ON "service_return" USING btree ("received_by");--> statement-breakpoint
CREATE INDEX "service_return_closedBy_idx" ON "service_return" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX "service_return_createdBy_idx" ON "service_return" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "service_return_updatedBy_idx" ON "service_return" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "service_settings_jobProjectId_idx" ON "service_settings" USING btree ("job_project_id");--> statement-breakpoint
CREATE INDEX "service_settings_updatedBy_idx" ON "service_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "service_unit_item_serial_unique" ON "service_unit" USING btree ("workspace_id","item_id",lower("serial_number")) WHERE "service_unit"."serial_number" is not null and "service_unit"."item_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "service_unit_registerItemId_unique" ON "service_unit" USING btree ("register_item_id") WHERE "service_unit"."register_item_id" is not null;--> statement-breakpoint
CREATE INDEX "service_unit_workspace_serial_idx" ON "service_unit" USING btree ("workspace_id",lower("serial_number"));--> statement-breakpoint
CREATE INDEX "service_unit_workspace_created_idx" ON "service_unit" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "service_unit_customerId_idx" ON "service_unit" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "service_unit_customerSiteId_idx" ON "service_unit" USING btree ("customer_site_id");--> statement-breakpoint
CREATE INDEX "service_unit_itemId_idx" ON "service_unit" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "service_unit_lotId_idx" ON "service_unit" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "service_unit_createdBy_idx" ON "service_unit" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "service_unit_updatedBy_idx" ON "service_unit" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "shift_workspace_site_name_unique" ON "shift" USING btree ("workspace_id",coalesce("site_id", ''),lower("name"));--> statement-breakpoint
CREATE INDEX "shift_siteId_idx" ON "shift" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "site_calendar_workspaceId_idx" ON "site_calendar" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "site_calendar_updatedBy_idx" ON "site_calendar" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_pass_unique" ON "skill_pass" USING btree ("operation_id","user_id");--> statement-breakpoint
CREATE INDEX "skill_pass_workspaceId_idx" ON "skill_pass" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "skill_pass_userId_idx" ON "skill_pass" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "skill_pass_grantedBy_idx" ON "skill_pass" USING btree ("granted_by");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_requirement_unique" ON "skill_requirement" USING btree ("skill_id",coalesce("work_center_id", ''),coalesce("item_id", ''));--> statement-breakpoint
CREATE INDEX "skill_requirement_workspaceId_idx" ON "skill_requirement" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "skill_requirement_workCenterId_idx" ON "skill_requirement" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "skill_requirement_itemId_idx" ON "skill_requirement" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "skill_requirement_createdBy_idx" ON "skill_requirement" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_workspace_name_unique" ON "skill" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "skill_processId_idx" ON "skill" USING btree ("process_id");--> statement-breakpoint
CREATE INDEX "skill_createdBy_idx" ON "skill" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "staffing_assignment_unique" ON "staffing_assignment" USING btree ("user_id","work_center_id","day",coalesce("shift_id", ''));--> statement-breakpoint
CREATE INDEX "staffing_assignment_workspace_day_idx" ON "staffing_assignment" USING btree ("workspace_id","day");--> statement-breakpoint
CREATE INDEX "staffing_assignment_workCenter_day_idx" ON "staffing_assignment" USING btree ("work_center_id","day");--> statement-breakpoint
CREATE INDEX "staffing_assignment_shiftId_idx" ON "staffing_assignment" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "staffing_assignment_createdBy_idx" ON "staffing_assignment" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "time_week_unique" ON "time_week" USING btree ("workspace_id","user_id","week_start");--> statement-breakpoint
CREATE INDEX "time_week_workspace_status_idx" ON "time_week" USING btree ("workspace_id","status","week_start");--> statement-breakpoint
CREATE INDEX "time_week_userId_idx" ON "time_week" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "time_week_decidedBy_idx" ON "time_week" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX "work_center_shift_shiftId_idx" ON "work_center_shift" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "work_center_shift_workspaceId_idx" ON "work_center_shift" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "work_order_stop_operation_idx" ON "work_order_stop" USING btree ("operation_id","stopped_at");--> statement-breakpoint
CREATE UNIQUE INDEX "work_order_stop_open_unique" ON "work_order_stop" USING btree ("operation_id") WHERE "work_order_stop"."resumed_at" is null;--> statement-breakpoint
CREATE INDEX "work_order_stop_workspace_idx" ON "work_order_stop" USING btree ("workspace_id","stopped_at");--> statement-breakpoint
CREATE INDEX "work_order_stop_workCenterId_idx" ON "work_order_stop" USING btree ("work_center_id");--> statement-breakpoint
CREATE INDEX "work_order_stop_userId_idx" ON "work_order_stop" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "work_order_stop_reasonId_idx" ON "work_order_stop" USING btree ("reason_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_holiday_unique" ON "workspace_holiday" USING btree ("workspace_id",coalesce("site_id", ''),"day");--> statement-breakpoint
CREATE INDEX "workspace_holiday_siteId_idx" ON "workspace_holiday" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "workspace_holiday_createdBy_idx" ON "workspace_holiday" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_method_operation" ADD CONSTRAINT "item_method_operation_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_entry" ADD CONSTRAINT "time_entry_corrects_id_time_entry_id_fk" FOREIGN KEY ("corrects_id") REFERENCES "public"."time_entry"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "work_order_operation" ADD CONSTRAINT "work_order_operation_skill_id_skill_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skill"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "guard_rule_customerId_idx" ON "guard_rule" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "item_method_operation_skillId_idx" ON "item_method_operation" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "time_entry_correctsId_idx" ON "time_entry" USING btree ("corrects_id") WHERE "time_entry"."corrects_id" is not null;--> statement-breakpoint
CREATE INDEX "work_order_operation_skillId_idx" ON "work_order_operation" USING btree ("skill_id");--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_condition_check" CHECK (("guard_rule"."kind" = 'sales') = ("guard_rule"."condition" is not null) and ("guard_rule"."condition" is null or "guard_rule"."condition" in ('not_sold', 'min_quantity', 'max_quantity', 'quantity_multiple', 'min_unit_price', 'max_discount_percent')) and ("guard_rule"."condition" is null or "guard_rule"."condition" = 'not_sold' or "guard_rule"."value" is not null));--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_kind_check" CHECK ("guard_rule"."kind" in ('storage', 'sales'));--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_target_check" CHECK (num_nonnulls("guard_rule"."item_id", "guard_rule"."category_id") = 1 or ("guard_rule"."kind" = 'sales' and num_nonnulls("guard_rule"."item_id", "guard_rule"."category_id") = 0));--> statement-breakpoint
ALTER TABLE "production_reason" ADD CONSTRAINT "production_reason_kind_check" CHECK ("production_reason"."kind" in ('scrap', 'rework', 'stop'));--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_kind_check" CHECK ("share_link"."kind" in ('supplier_quote', 'po_ack', 'sales_quote', 'order_status', 'service_status', 'service_estimate', 'portal'));--> statement-breakpoint
-- Days off that were only dates so far become named holidays. They have no
-- name yet; the calendar shows a standard text until someone types one.
INSERT INTO "workspace_holiday" ("id", "workspace_id", "day", "name")
SELECT md5("w"."id" || ':' || "d"::text), "w"."id", "d", ''
FROM "workspace" AS "w" CROSS JOIN LATERAL unnest("w"."holidays") AS "d"
WHERE "d" IS NOT NULL
ON CONFLICT DO NOTHING;
