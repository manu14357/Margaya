CREATE TABLE "guard_rule" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"item_id" text,
	"category_id" text,
	"storage_types" text[] DEFAULT '{}' NOT NULL,
	"severity" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guard_rule_kind_check" CHECK ("guard_rule"."kind" in ('storage')),
	CONSTRAINT "guard_rule_severity_check" CHECK ("guard_rule"."severity" in ('warn', 'block')),
	CONSTRAINT "guard_rule_target_check" CHECK (num_nonnulls("guard_rule"."item_id", "guard_rule"."category_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "inventory_balance" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"bin_id" text,
	"bin_key" text DEFAULT '' NOT NULL,
	"on_hand" numeric(18, 6) DEFAULT '0' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_balance_bin_key_check" CHECK ("inventory_balance"."bin_key" = coalesce("inventory_balance"."bin_id", ''))
);
--> statement-breakpoint
CREATE TABLE "inventory_count_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"count_id" text NOT NULL,
	"item_id" text NOT NULL,
	"bin_id" text,
	"bin_key" text DEFAULT '' NOT NULL,
	"system_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"counted_quantity" numeric(18, 6),
	"expected_quantity" numeric(18, 6),
	"found" boolean DEFAULT false NOT NULL,
	"note" text,
	"counted_by" text,
	"counted_at" timestamp with time zone,
	"ledger_entry_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_count_line_quantity_check" CHECK ("inventory_count_line"."counted_quantity" is null or "inventory_count_line"."counted_quantity" >= 0),
	CONSTRAINT "inventory_count_line_bin_key_check" CHECK ("inventory_count_line"."bin_key" = coalesce("inventory_count_line"."bin_id", ''))
);
--> statement-breakpoint
CREATE TABLE "inventory_count" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"name" text,
	"site_id" text NOT NULL,
	"scope" jsonb NOT NULL,
	"blind" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"snapshot_at" timestamp with time zone,
	"task_id" text,
	"approval_request_id" text,
	"notes" text,
	"confirmed_by" text,
	"confirmed_at" timestamp with time zone,
	"posted_by" text,
	"posted_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_count_status_check" CHECK ("inventory_count"."status" in ('draft', 'counting', 'confirmed', 'in_approval', 'posted', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "inventory_document_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"document_id" text NOT NULL,
	"item_id" text,
	"description" text,
	"quantity" numeric(18, 6) NOT NULL,
	"corrected_quantity" numeric(18, 6),
	"direction" text,
	"entered_quantity" numeric(18, 6),
	"entered_unit_id" text,
	"conversion_factor" numeric(24, 12) DEFAULT '1' NOT NULL,
	"from_bin_id" text,
	"to_bin_id" text,
	"source_line_id" text,
	"reason_id" text,
	"note" text,
	"inspection" text,
	"inspection_run_id" text,
	"quality_issue_id" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_document_line_quantity_check" CHECK ("inventory_document_line"."quantity" > 0 and "inventory_document_line"."conversion_factor" > 0),
	CONSTRAINT "inventory_document_line_corrected_check" CHECK ("inventory_document_line"."corrected_quantity" is null or "inventory_document_line"."corrected_quantity" >= 0),
	CONSTRAINT "inventory_document_line_direction_check" CHECK ("inventory_document_line"."direction" is null or "inventory_document_line"."direction" in ('in', 'out')),
	CONSTRAINT "inventory_document_line_inspection_check" CHECK ("inventory_document_line"."inspection" is null or "inventory_document_line"."inspection" in ('pending', 'passed', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "inventory_document" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"site_id" text,
	"to_site_id" text,
	"source_type" text,
	"source_id" text,
	"purpose" text,
	"reference" text,
	"partner_name" text,
	"carrier" text,
	"tracking_number" text,
	"notes" text,
	"task_id" text,
	"approval_request_id" text,
	"import_hash" text,
	"stock_posted" boolean DEFAULT false NOT NULL,
	"posting_date" date,
	"shipped_by" text,
	"shipped_at" timestamp with time zone,
	"posted_by" text,
	"posted_at" timestamp with time zone,
	"voided_by" text,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_document_kind_check" CHECK ("inventory_document"."kind" in ('receipt', 'shipment', 'transfer', 'adjustment')),
	CONSTRAINT "inventory_document_status_check" CHECK ("inventory_document"."status" in ('draft', 'in_approval', 'in_transit', 'posted', 'voided')),
	CONSTRAINT "inventory_document_source_check" CHECK (("inventory_document"."source_type" is null) = ("inventory_document"."source_id" is null))
);
--> statement-breakpoint
CREATE TABLE "inventory_item_settings" (
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"default_bin_id" text,
	"min_quantity" numeric(18, 6),
	"max_quantity" numeric(18, 6),
	"reorder_quantity" numeric(18, 6),
	"lead_time_days" integer,
	"reorder_project_id" text,
	"reorder_task_id" text,
	"below_minimum_since" timestamp with time zone,
	"inspect_on_receipt" boolean DEFAULT false NOT NULL,
	"inspection_checklist_id" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_item_settings_pk" PRIMARY KEY("item_id","site_id"),
	CONSTRAINT "inventory_item_settings_quantities_check" CHECK (("inventory_item_settings"."min_quantity" is null or "inventory_item_settings"."min_quantity" >= 0) and ("inventory_item_settings"."max_quantity" is null or "inventory_item_settings"."max_quantity" >= 0) and ("inventory_item_settings"."reorder_quantity" is null or "inventory_item_settings"."reorder_quantity" > 0) and ("inventory_item_settings"."min_quantity" is null or "inventory_item_settings"."max_quantity" is null or "inventory_item_settings"."max_quantity" >= "inventory_item_settings"."min_quantity"))
);
--> statement-breakpoint
CREATE TABLE "inventory_kanban" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"bin_id" text,
	"from_bin_id" text,
	"quantity" numeric(18, 6) NOT NULL,
	"level_quantity" numeric(18, 6),
	"action" text DEFAULT 'task' NOT NULL,
	"project_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"open_task_id" text,
	"open_document_id" text,
	"last_scanned_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_kanban_quantity_check" CHECK ("inventory_kanban"."quantity" > 0),
	CONSTRAINT "inventory_kanban_level_check" CHECK ("inventory_kanban"."level_quantity" is null or "inventory_kanban"."level_quantity" >= 0),
	CONSTRAINT "inventory_kanban_action_check" CHECK ("inventory_kanban"."action" in ('task', 'transfer', 'purchase'))
);
--> statement-breakpoint
CREATE TABLE "inventory_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"entry_number" bigint GENERATED ALWAYS AS IDENTITY (sequence name "inventory_ledger_entry_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"posting_date" date NOT NULL,
	"item_id" text NOT NULL,
	"site_id" text NOT NULL,
	"bin_id" text,
	"quantity" numeric(18, 6) NOT NULL,
	"entry_type" text NOT NULL,
	"document_id" text,
	"document_line_id" text,
	"count_id" text,
	"reason_id" text,
	"reverses_id" text,
	"comment" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_ledger_quantity_check" CHECK ("inventory_ledger"."quantity" <> 0),
	CONSTRAINT "inventory_ledger_entry_type_check" CHECK ("inventory_ledger"."entry_type" in ('receipt', 'shipment', 'move_out', 'move_in', 'adjust_in', 'adjust_out', 'count_in', 'count_out', 'scrap'))
);
--> statement-breakpoint
CREATE TABLE "inventory_location" (
	"register_item_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"site_id" text NOT NULL,
	"nettable" boolean DEFAULT true NOT NULL,
	"storage_types" text[] DEFAULT '{}' NOT NULL,
	"work_center_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"last_counted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inventory_reason" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_reason_kind_check" CHECK ("inventory_reason"."kind" in ('adjust', 'scrap'))
);
--> statement-breakpoint
CREATE TABLE "inventory_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"default_negative_stock" text DEFAULT 'block' NOT NULL,
	"over_shipment_tolerance_pct" numeric(7, 3) DEFAULT '0' NOT NULL,
	"over_shipment_within_tolerance" text DEFAULT 'warn' NOT NULL,
	"approval_project_id" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_settings_negative_check" CHECK ("inventory_settings"."default_negative_stock" in ('allow', 'warn', 'block')),
	CONSTRAINT "inventory_settings_tolerance_check" CHECK ("inventory_settings"."over_shipment_tolerance_pct" >= 0 and "inventory_settings"."over_shipment_tolerance_pct" <= 100 and "inventory_settings"."over_shipment_within_tolerance" in ('warn', 'silent'))
);
--> statement-breakpoint
CREATE TABLE "inventory_site_settings" (
	"site_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"negative_stock" text,
	"default_receiving_bin_id" text,
	"inspection_bin_id" text,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_site_settings_negative_check" CHECK ("inventory_site_settings"."negative_stock" is null or "inventory_site_settings"."negative_stock" in ('allow', 'warn', 'block'))
);
--> statement-breakpoint
CREATE TABLE "item_cost" (
	"item_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"unit_cost" numeric(18, 6) NOT NULL,
	"currency" text NOT NULL,
	"source" text NOT NULL,
	"source_id" text,
	"locked" boolean DEFAULT false NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_cost_values_check" CHECK ("item_cost"."unit_cost" >= 0),
	CONSTRAINT "item_cost_source_check" CHECK ("item_cost"."source" in ('manual', 'purchase'))
);
--> statement-breakpoint
CREATE TABLE "purchase_order_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"order_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"kind" text DEFAULT 'item' NOT NULL,
	"item_id" text,
	"description" text DEFAULT '' NOT NULL,
	"supplier_part_number" text,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_id" text,
	"conversion_factor" numeric(24, 12) DEFAULT '1' NOT NULL,
	"unit_price" numeric(18, 6) DEFAULT '0' NOT NULL,
	"setup_price" numeric(18, 4) DEFAULT '0' NOT NULL,
	"required_date" date,
	"promised_date" date,
	"received_quantity" numeric(18, 6) DEFAULT '0' NOT NULL,
	"last_received_at" timestamp with time zone,
	"short_closed_at" timestamp with time zone,
	"short_closed_by" text,
	"overdue_notified_for" date,
	"task_id" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_line_kind_check" CHECK ("purchase_order_line"."kind" in ('item', 'service', 'text') and ("purchase_order_line"."kind" <> 'item' or "purchase_order_line"."item_id" is not null)),
	CONSTRAINT "purchase_order_line_values_check" CHECK ("purchase_order_line"."quantity" > 0 and "purchase_order_line"."conversion_factor" > 0 and "purchase_order_line"."unit_price" >= 0 and "purchase_order_line"."setup_price" >= 0 and "purchase_order_line"."received_quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_order_revision" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"order_id" text NOT NULL,
	"revision" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"total" numeric(18, 4) NOT NULL,
	"reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_order" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"supplier_id" text NOT NULL,
	"contact_id" text,
	"location_id" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"order_date" date,
	"required_date" date,
	"promised_date" date,
	"supplier_reference" text,
	"ship_to_site_id" text,
	"ship_to_text" text,
	"payment_terms" text,
	"internal_notes" text,
	"supplier_notes" text,
	"shipping_cost" numeric(18, 4) DEFAULT '0' NOT NULL,
	"tax_amount" numeric(18, 4) DEFAULT '0' NOT NULL,
	"total" numeric(18, 4) DEFAULT '0' NOT NULL,
	"approved_total" numeric(18, 4),
	"revision" integer DEFAULT 0 NOT NULL,
	"amending" boolean DEFAULT false NOT NULL,
	"project_id" text,
	"approval_task_id" text,
	"approval_request_id" text,
	"change_reason" text,
	"request_task_id" text,
	"supplier_quote_id" text,
	"buyer_id" text,
	"sent_at" timestamp with time zone,
	"sent_to" text,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" text,
	"acknowledgement_note" text,
	"released_by" text,
	"released_at" timestamp with time zone,
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_order_status_check" CHECK ("purchase_order"."status" in ('draft', 'in_approval', 'released', 'partially_received', 'received', 'closed', 'cancelled')),
	CONSTRAINT "purchase_order_amounts_check" CHECK ("purchase_order"."shipping_cost" >= 0 and "purchase_order"."tax_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchasing_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"over_receipt_tolerance_pct" numeric(7, 3) DEFAULT '0' NOT NULL,
	"over_receipt_within_tolerance" text DEFAULT 'warn' NOT NULL,
	"require_promised_date" boolean DEFAULT false NOT NULL,
	"require_supplier_contact" boolean DEFAULT false NOT NULL,
	"require_approved_supplier" boolean DEFAULT false NOT NULL,
	"supplier_stages" text[] DEFAULT '{}' NOT NULL,
	"request_project_id" text,
	"approval_project_id" text,
	"default_terms" text,
	"share_link_days" integer DEFAULT 30 NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchasing_settings_tolerance_check" CHECK ("purchasing_settings"."over_receipt_tolerance_pct" >= 0 and "purchasing_settings"."over_receipt_tolerance_pct" <= 100 and "purchasing_settings"."over_receipt_within_tolerance" in ('warn', 'silent')),
	CONSTRAINT "purchasing_settings_link_days_check" CHECK ("purchasing_settings"."share_link_days" between 1 and 365)
);
--> statement-breakpoint
CREATE TABLE "rfq_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"rfq_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"item_id" text,
	"description" text DEFAULT '' NOT NULL,
	"unit_id" text,
	"quantities" text[] NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rfq_line_quantities_check" CHECK (cardinality("rfq_line"."quantities") between 1 and 5)
);
--> statement-breakpoint
CREATE TABLE "rfq" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"due_date" date,
	"required_date" date,
	"supplier_notes" text,
	"internal_notes" text,
	"project_id" text,
	"request_task_id" text,
	"sent_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rfq_status_check" CHECK ("rfq"."status" in ('draft', 'sent', 'closed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "share_link" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"record_type" text NOT NULL,
	"record_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"recipient_name" text,
	"recipient_email" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	"first_opened_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"open_count" integer DEFAULT 0 NOT NULL,
	"answered_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "share_link_kind_check" CHECK ("share_link"."kind" in ('supplier_quote', 'po_ack'))
);
--> statement-breakpoint
CREATE TABLE "supplier_contact" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"phone" text,
	"role" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_item_price" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"supplier_item_id" text NOT NULL,
	"min_quantity" numeric(18, 6) DEFAULT '1' NOT NULL,
	"unit_price" numeric(18, 6) NOT NULL,
	"currency" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_id" text,
	"valid_from" date,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_item_price_values_check" CHECK ("supplier_item_price"."min_quantity" > 0 and "supplier_item_price"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_item" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"item_id" text NOT NULL,
	"supplier_part_number" text,
	"purchase_unit_id" text,
	"conversion_factor" numeric(24, 12) DEFAULT '1' NOT NULL,
	"min_order_quantity" numeric(18, 6),
	"order_multiple" numeric(18, 6),
	"lead_time_days" integer,
	"preferred" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_item_quantities_check" CHECK ("supplier_item"."conversion_factor" > 0 and ("supplier_item"."min_order_quantity" is null or "supplier_item"."min_order_quantity" > 0) and ("supplier_item"."order_multiple" is null or "supplier_item"."order_multiple" > 0))
);
--> statement-breakpoint
CREATE TABLE "supplier_location" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"supplier_id" text NOT NULL,
	"name" text NOT NULL,
	"address_line1" text,
	"address_line2" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_quote_line" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"quote_id" text NOT NULL,
	"rfq_line_id" text,
	"position" integer DEFAULT 0 NOT NULL,
	"item_id" text,
	"description" text DEFAULT '' NOT NULL,
	"supplier_part_number" text,
	"unit_id" text,
	"conversion_factor" numeric(24, 12) DEFAULT '1' NOT NULL,
	"no_bid" boolean DEFAULT false NOT NULL,
	"supplier_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_quote_line_factor_check" CHECK ("supplier_quote_line"."conversion_factor" > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_quote_price" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"line_id" text NOT NULL,
	"quantity" numeric(18, 6) NOT NULL,
	"unit_price" numeric(18, 6),
	"setup_price" numeric(18, 4) DEFAULT '0' NOT NULL,
	"lead_time_days" integer,
	"selected" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_quote_price_values_check" CHECK ("supplier_quote_price"."quantity" > 0 and ("supplier_quote_price"."unit_price" is null or "supplier_quote_price"."unit_price" >= 0) and "supplier_quote_price"."setup_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "supplier_quote" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"rfq_id" text,
	"supplier_id" text NOT NULL,
	"contact_id" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text NOT NULL,
	"exchange_rate" numeric(24, 12) DEFAULT '1' NOT NULL,
	"supplier_reference" text,
	"valid_until" date,
	"shipping_cost" numeric(18, 4) DEFAULT '0' NOT NULL,
	"supplier_note" text,
	"internal_notes" text,
	"decline_reason" text,
	"submitted_at" timestamp with time zone,
	"submitted_by_name" text,
	"purchase_order_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_quote_status_check" CHECK ("supplier_quote"."status" in ('draft', 'requested', 'submitted', 'declined', 'active', 'ordered', 'cancelled')),
	CONSTRAINT "supplier_quote_amounts_check" CHECK ("supplier_quote"."shipping_cost" >= 0 and "supplier_quote"."exchange_rate" > 0)
);
--> statement-breakpoint
CREATE TABLE "supplier" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"number" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"stage" text,
	"currency" text NOT NULL,
	"website" text,
	"phone" text,
	"email" text,
	"payment_terms" text,
	"lead_time_days" integer,
	"account_number" text,
	"tax_id" text,
	"notes" text,
	"approval_task_id" text,
	"approval_request_id" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"external_ref" text,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_status_check" CHECK ("supplier"."status" in ('pending', 'active', 'inactive', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "workspace_company_profile" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"legal_name" text,
	"address_line1" text,
	"address_line2" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text,
	"phone" text,
	"email" text,
	"website" text,
	"tax_id" text,
	"currency" text DEFAULT 'USD' NOT NULL,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_category_id_item_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."item_category"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "guard_rule" ADD CONSTRAINT "guard_rule_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD CONSTRAINT "inventory_balance_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD CONSTRAINT "inventory_balance_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD CONSTRAINT "inventory_balance_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_balance" ADD CONSTRAINT "inventory_balance_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD CONSTRAINT "inventory_count_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD CONSTRAINT "inventory_count_line_count_id_inventory_count_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."inventory_count"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD CONSTRAINT "inventory_count_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD CONSTRAINT "inventory_count_line_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count_line" ADD CONSTRAINT "inventory_count_line_counted_by_user_id_fk" FOREIGN KEY ("counted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count" ADD CONSTRAINT "inventory_count_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count" ADD CONSTRAINT "inventory_count_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count" ADD CONSTRAINT "inventory_count_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count" ADD CONSTRAINT "inventory_count_approval_request_id_task_approval_request_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."task_approval_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count" ADD CONSTRAINT "inventory_count_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count" ADD CONSTRAINT "inventory_count_posted_by_user_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_count" ADD CONSTRAINT "inventory_count_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_document_id_inventory_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."inventory_document"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_entered_unit_id_unit_id_fk" FOREIGN KEY ("entered_unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_from_bin_id_register_item_id_fk" FOREIGN KEY ("from_bin_id") REFERENCES "public"."register_item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_to_bin_id_register_item_id_fk" FOREIGN KEY ("to_bin_id") REFERENCES "public"."register_item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_reason_id_inventory_reason_id_fk" FOREIGN KEY ("reason_id") REFERENCES "public"."inventory_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_inspection_run_id_inspection_run_id_fk" FOREIGN KEY ("inspection_run_id") REFERENCES "public"."inspection_run"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document_line" ADD CONSTRAINT "inventory_document_line_quality_issue_id_quality_issue_id_fk" FOREIGN KEY ("quality_issue_id") REFERENCES "public"."quality_issue"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_to_site_id_site_id_fk" FOREIGN KEY ("to_site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_approval_request_id_task_approval_request_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."task_approval_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_shipped_by_user_id_fk" FOREIGN KEY ("shipped_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_posted_by_user_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_voided_by_user_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_document" ADD CONSTRAINT "inventory_document_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_default_bin_id_register_item_id_fk" FOREIGN KEY ("default_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_reorder_project_id_project_id_fk" FOREIGN KEY ("reorder_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_reorder_task_id_task_id_fk" FOREIGN KEY ("reorder_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_inspection_checklist_id_inspection_checklist_id_fk" FOREIGN KEY ("inspection_checklist_id") REFERENCES "public"."inspection_checklist"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_item_settings" ADD CONSTRAINT "inventory_item_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_from_bin_id_register_item_id_fk" FOREIGN KEY ("from_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_open_task_id_task_id_fk" FOREIGN KEY ("open_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_open_document_id_inventory_document_id_fk" FOREIGN KEY ("open_document_id") REFERENCES "public"."inventory_document"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_kanban" ADD CONSTRAINT "inventory_kanban_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_bin_id_register_item_id_fk" FOREIGN KEY ("bin_id") REFERENCES "public"."register_item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_document_id_inventory_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."inventory_document"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_reason_id_inventory_reason_id_fk" FOREIGN KEY ("reason_id") REFERENCES "public"."inventory_reason"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_ledger" ADD CONSTRAINT "inventory_ledger_reverses_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."inventory_ledger"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_location" ADD CONSTRAINT "inventory_location_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_location" ADD CONSTRAINT "inventory_location_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_location" ADD CONSTRAINT "inventory_location_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_location" ADD CONSTRAINT "inventory_location_work_center_id_work_center_id_fk" FOREIGN KEY ("work_center_id") REFERENCES "public"."work_center"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_reason" ADD CONSTRAINT "inventory_reason_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_settings" ADD CONSTRAINT "inventory_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_settings" ADD CONSTRAINT "inventory_settings_approval_project_id_project_id_fk" FOREIGN KEY ("approval_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_settings" ADD CONSTRAINT "inventory_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_site_settings" ADD CONSTRAINT "inventory_site_settings_site_id_site_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."site"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_site_settings" ADD CONSTRAINT "inventory_site_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_site_settings" ADD CONSTRAINT "inventory_site_settings_default_receiving_bin_id_register_item_id_fk" FOREIGN KEY ("default_receiving_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_site_settings" ADD CONSTRAINT "inventory_site_settings_inspection_bin_id_register_item_id_fk" FOREIGN KEY ("inspection_bin_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inventory_site_settings" ADD CONSTRAINT "inventory_site_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_cost" ADD CONSTRAINT "item_cost_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_cost" ADD CONSTRAINT "item_cost_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "item_cost" ADD CONSTRAINT "item_cost_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_order_id_purchase_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_short_closed_by_user_id_fk" FOREIGN KEY ("short_closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_line" ADD CONSTRAINT "purchase_order_line_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_revision" ADD CONSTRAINT "purchase_order_revision_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_revision" ADD CONSTRAINT "purchase_order_revision_order_id_purchase_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."purchase_order"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order_revision" ADD CONSTRAINT "purchase_order_revision_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_contact_id_supplier_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."supplier_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_location_id_supplier_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."supplier_location"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_ship_to_site_id_site_id_fk" FOREIGN KEY ("ship_to_site_id") REFERENCES "public"."site"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_approval_task_id_task_id_fk" FOREIGN KEY ("approval_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_approval_request_id_task_approval_request_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."task_approval_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_request_task_id_task_id_fk" FOREIGN KEY ("request_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_buyer_id_user_id_fk" FOREIGN KEY ("buyer_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_released_by_user_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchasing_settings" ADD CONSTRAINT "purchasing_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchasing_settings" ADD CONSTRAINT "purchasing_settings_request_project_id_project_id_fk" FOREIGN KEY ("request_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchasing_settings" ADD CONSTRAINT "purchasing_settings_approval_project_id_project_id_fk" FOREIGN KEY ("approval_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "purchasing_settings" ADD CONSTRAINT "purchasing_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq_line" ADD CONSTRAINT "rfq_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq_line" ADD CONSTRAINT "rfq_line_rfq_id_rfq_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."rfq"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq_line" ADD CONSTRAINT "rfq_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq_line" ADD CONSTRAINT "rfq_line_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq" ADD CONSTRAINT "rfq_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq" ADD CONSTRAINT "rfq_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq" ADD CONSTRAINT "rfq_request_task_id_task_id_fk" FOREIGN KEY ("request_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "rfq" ADD CONSTRAINT "rfq_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_revoked_by_user_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_contact" ADD CONSTRAINT "supplier_contact_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_contact" ADD CONSTRAINT "supplier_contact_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_item_price" ADD CONSTRAINT "supplier_item_price_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_item_price" ADD CONSTRAINT "supplier_item_price_supplier_item_id_supplier_item_id_fk" FOREIGN KEY ("supplier_item_id") REFERENCES "public"."supplier_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_item_price" ADD CONSTRAINT "supplier_item_price_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_item" ADD CONSTRAINT "supplier_item_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_item" ADD CONSTRAINT "supplier_item_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_item" ADD CONSTRAINT "supplier_item_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_item" ADD CONSTRAINT "supplier_item_purchase_unit_id_unit_id_fk" FOREIGN KEY ("purchase_unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_location" ADD CONSTRAINT "supplier_location_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_location" ADD CONSTRAINT "supplier_location_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote_line" ADD CONSTRAINT "supplier_quote_line_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote_line" ADD CONSTRAINT "supplier_quote_line_quote_id_supplier_quote_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."supplier_quote"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote_line" ADD CONSTRAINT "supplier_quote_line_rfq_line_id_rfq_line_id_fk" FOREIGN KEY ("rfq_line_id") REFERENCES "public"."rfq_line"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote_line" ADD CONSTRAINT "supplier_quote_line_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote_line" ADD CONSTRAINT "supplier_quote_line_unit_id_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."unit"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote_price" ADD CONSTRAINT "supplier_quote_price_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote_price" ADD CONSTRAINT "supplier_quote_price_line_id_supplier_quote_line_id_fk" FOREIGN KEY ("line_id") REFERENCES "public"."supplier_quote_line"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_rfq_id_rfq_id_fk" FOREIGN KEY ("rfq_id") REFERENCES "public"."rfq"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_supplier_id_supplier_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."supplier"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_contact_id_supplier_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."supplier_contact"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_purchase_order_id_purchase_order_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_order"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_quote" ADD CONSTRAINT "supplier_quote_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_approval_task_id_task_id_fk" FOREIGN KEY ("approval_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_approval_request_id_task_approval_request_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."task_approval_request"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier" ADD CONSTRAINT "supplier_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_company_profile" ADD CONSTRAINT "workspace_company_profile_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "workspace_company_profile" ADD CONSTRAINT "workspace_company_profile_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "guard_rule_workspace_kind_idx" ON "guard_rule" USING btree ("workspace_id","kind");--> statement-breakpoint
CREATE INDEX "guard_rule_itemId_idx" ON "guard_rule" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "guard_rule_categoryId_idx" ON "guard_rule" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "guard_rule_createdBy_idx" ON "guard_rule" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_balance_item_site_bin_unique" ON "inventory_balance" USING btree ("item_id","site_id","bin_key");--> statement-breakpoint
CREATE INDEX "inventory_balance_workspace_site_item_idx" ON "inventory_balance" USING btree ("workspace_id","site_id","item_id");--> statement-breakpoint
CREATE INDEX "inventory_balance_siteId_idx" ON "inventory_balance" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "inventory_balance_binId_idx" ON "inventory_balance" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX "inventory_balance_negative_idx" ON "inventory_balance" USING btree ("workspace_id","item_id") WHERE "inventory_balance"."on_hand" < 0;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_count_line_unique" ON "inventory_count_line" USING btree ("count_id","item_id","bin_key");--> statement-breakpoint
CREATE INDEX "inventory_count_line_workspaceId_idx" ON "inventory_count_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "inventory_count_line_itemId_idx" ON "inventory_count_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "inventory_count_line_binId_idx" ON "inventory_count_line" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX "inventory_count_line_countedBy_idx" ON "inventory_count_line" USING btree ("counted_by");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_count_workspace_number_unique" ON "inventory_count" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "inventory_count_workspace_created_idx" ON "inventory_count" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "inventory_count_siteId_idx" ON "inventory_count" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "inventory_count_taskId_idx" ON "inventory_count" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "inventory_count_approvalRequestId_idx" ON "inventory_count" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "inventory_count_confirmedBy_idx" ON "inventory_count" USING btree ("confirmed_by");--> statement-breakpoint
CREATE INDEX "inventory_count_postedBy_idx" ON "inventory_count" USING btree ("posted_by");--> statement-breakpoint
CREATE INDEX "inventory_count_createdBy_idx" ON "inventory_count" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "inventory_document_line_document_idx" ON "inventory_document_line" USING btree ("document_id","position");--> statement-breakpoint
CREATE INDEX "inventory_document_line_workspaceId_idx" ON "inventory_document_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_itemId_idx" ON "inventory_document_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_fromBinId_idx" ON "inventory_document_line" USING btree ("from_bin_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_toBinId_idx" ON "inventory_document_line" USING btree ("to_bin_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_sourceLineId_idx" ON "inventory_document_line" USING btree ("source_line_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_reasonId_idx" ON "inventory_document_line" USING btree ("reason_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_unit_idx" ON "inventory_document_line" USING btree ("entered_unit_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_run_idx" ON "inventory_document_line" USING btree ("inspection_run_id");--> statement-breakpoint
CREATE INDEX "inventory_document_line_issue_idx" ON "inventory_document_line" USING btree ("quality_issue_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_document_workspace_number_unique" ON "inventory_document" USING btree ("workspace_id","kind",lower("number"));--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_document_import_unique" ON "inventory_document" USING btree ("workspace_id","import_hash") WHERE "inventory_document"."import_hash" is not null and "inventory_document"."status" <> 'voided';--> statement-breakpoint
CREATE INDEX "inventory_document_workspace_kind_created_idx" ON "inventory_document" USING btree ("workspace_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "inventory_document_workspace_created_idx" ON "inventory_document" USING btree ("workspace_id","created_at","id");--> statement-breakpoint
CREATE INDEX "inventory_document_source_idx" ON "inventory_document" USING btree ("workspace_id","source_type","source_id");--> statement-breakpoint
CREATE INDEX "inventory_document_siteId_idx" ON "inventory_document" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "inventory_document_toSiteId_idx" ON "inventory_document" USING btree ("to_site_id");--> statement-breakpoint
CREATE INDEX "inventory_document_taskId_idx" ON "inventory_document" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "inventory_document_approvalRequestId_idx" ON "inventory_document" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "inventory_document_createdBy_idx" ON "inventory_document" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "inventory_document_postedBy_idx" ON "inventory_document" USING btree ("posted_by");--> statement-breakpoint
CREATE INDEX "inventory_document_shippedBy_idx" ON "inventory_document" USING btree ("shipped_by");--> statement-breakpoint
CREATE INDEX "inventory_document_voidedBy_idx" ON "inventory_document" USING btree ("voided_by");--> statement-breakpoint
CREATE INDEX "inventory_item_settings_workspace_site_idx" ON "inventory_item_settings" USING btree ("workspace_id","site_id");--> statement-breakpoint
CREATE INDEX "inventory_item_settings_siteId_idx" ON "inventory_item_settings" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "inventory_item_settings_below_idx" ON "inventory_item_settings" USING btree ("workspace_id","item_id") WHERE "inventory_item_settings"."below_minimum_since" is not null;--> statement-breakpoint
CREATE INDEX "inventory_item_settings_defaultBinId_idx" ON "inventory_item_settings" USING btree ("default_bin_id");--> statement-breakpoint
CREATE INDEX "inventory_item_settings_reorderProjectId_idx" ON "inventory_item_settings" USING btree ("reorder_project_id");--> statement-breakpoint
CREATE INDEX "inventory_item_settings_reorderTaskId_idx" ON "inventory_item_settings" USING btree ("reorder_task_id");--> statement-breakpoint
CREATE INDEX "inventory_item_settings_checklist_idx" ON "inventory_item_settings" USING btree ("inspection_checklist_id");--> statement-breakpoint
CREATE INDEX "inventory_item_settings_updatedBy_idx" ON "inventory_item_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_kanban_workspace_number_unique" ON "inventory_kanban" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "inventory_kanban_itemId_idx" ON "inventory_kanban" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "inventory_kanban_siteId_idx" ON "inventory_kanban" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "inventory_kanban_binId_idx" ON "inventory_kanban" USING btree ("bin_id");--> statement-breakpoint
CREATE INDEX "inventory_kanban_fromBinId_idx" ON "inventory_kanban" USING btree ("from_bin_id");--> statement-breakpoint
CREATE INDEX "inventory_kanban_projectId_idx" ON "inventory_kanban" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "inventory_kanban_openTaskId_idx" ON "inventory_kanban" USING btree ("open_task_id");--> statement-breakpoint
CREATE INDEX "inventory_kanban_openDocumentId_idx" ON "inventory_kanban" USING btree ("open_document_id");--> statement-breakpoint
CREATE INDEX "inventory_kanban_createdBy_idx" ON "inventory_kanban" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "inventory_ledger_workspace_created_idx" ON "inventory_ledger" USING btree ("workspace_id","created_at","entry_number");--> statement-breakpoint
CREATE INDEX "inventory_ledger_item_created_idx" ON "inventory_ledger" USING btree ("item_id","created_at","entry_number");--> statement-breakpoint
CREATE INDEX "inventory_ledger_workspace_posting_idx" ON "inventory_ledger" USING btree ("workspace_id","posting_date");--> statement-breakpoint
CREATE INDEX "inventory_ledger_site_created_idx" ON "inventory_ledger" USING btree ("site_id","created_at","entry_number");--> statement-breakpoint
CREATE INDEX "inventory_ledger_bin_created_idx" ON "inventory_ledger" USING btree ("bin_id","created_at","entry_number");--> statement-breakpoint
CREATE INDEX "inventory_ledger_documentId_idx" ON "inventory_ledger" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "inventory_ledger_countId_idx" ON "inventory_ledger" USING btree ("count_id");--> statement-breakpoint
CREATE INDEX "inventory_ledger_reasonId_idx" ON "inventory_ledger" USING btree ("reason_id");--> statement-breakpoint
CREATE INDEX "inventory_ledger_createdBy_idx" ON "inventory_ledger" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_ledger_reverses_unique" ON "inventory_ledger" USING btree ("reverses_id");--> statement-breakpoint
CREATE INDEX "inventory_location_workspace_site_idx" ON "inventory_location" USING btree ("workspace_id","site_id");--> statement-breakpoint
CREATE INDEX "inventory_location_siteId_idx" ON "inventory_location" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "inventory_location_workCenterId_idx" ON "inventory_location" USING btree ("work_center_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_reason_workspace_name_unique" ON "inventory_reason" USING btree ("workspace_id","kind",lower("name"));--> statement-breakpoint
CREATE INDEX "inventory_settings_approvalProjectId_idx" ON "inventory_settings" USING btree ("approval_project_id");--> statement-breakpoint
CREATE INDEX "inventory_settings_updatedBy_idx" ON "inventory_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "inventory_site_settings_workspace_idx" ON "inventory_site_settings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "inventory_site_settings_receiving_idx" ON "inventory_site_settings" USING btree ("default_receiving_bin_id");--> statement-breakpoint
CREATE INDEX "inventory_site_settings_inspection_idx" ON "inventory_site_settings" USING btree ("inspection_bin_id");--> statement-breakpoint
CREATE INDEX "inventory_site_settings_updatedBy_idx" ON "inventory_site_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "item_cost_workspaceId_idx" ON "item_cost" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "item_cost_updatedBy_idx" ON "item_cost" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "purchase_order_line_order_idx" ON "purchase_order_line" USING btree ("order_id","position");--> statement-breakpoint
CREATE INDEX "purchase_order_line_workspaceId_idx" ON "purchase_order_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "purchase_order_line_itemId_idx" ON "purchase_order_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "purchase_order_line_unitId_idx" ON "purchase_order_line" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "purchase_order_line_taskId_idx" ON "purchase_order_line" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "purchase_order_line_shortClosedBy_idx" ON "purchase_order_line" USING btree ("short_closed_by");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_revision_unique" ON "purchase_order_revision" USING btree ("order_id","revision");--> statement-breakpoint
CREATE INDEX "purchase_order_revision_workspaceId_idx" ON "purchase_order_revision" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "purchase_order_revision_createdBy_idx" ON "purchase_order_revision" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_workspace_number_unique" ON "purchase_order" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "purchase_order_workspace_status_idx" ON "purchase_order" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "purchase_order_supplierId_idx" ON "purchase_order" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "purchase_order_contactId_idx" ON "purchase_order" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "purchase_order_locationId_idx" ON "purchase_order" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "purchase_order_shipToSiteId_idx" ON "purchase_order" USING btree ("ship_to_site_id");--> statement-breakpoint
CREATE INDEX "purchase_order_projectId_idx" ON "purchase_order" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "purchase_order_approvalTaskId_idx" ON "purchase_order" USING btree ("approval_task_id");--> statement-breakpoint
CREATE INDEX "purchase_order_approvalRequestId_idx" ON "purchase_order" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "purchase_order_requestTaskId_idx" ON "purchase_order" USING btree ("request_task_id");--> statement-breakpoint
CREATE INDEX "purchase_order_supplierQuoteId_idx" ON "purchase_order" USING btree ("supplier_quote_id");--> statement-breakpoint
CREATE INDEX "purchase_order_buyerId_idx" ON "purchase_order" USING btree ("buyer_id");--> statement-breakpoint
CREATE INDEX "purchase_order_releasedBy_idx" ON "purchase_order" USING btree ("released_by");--> statement-breakpoint
CREATE INDEX "purchase_order_closedBy_idx" ON "purchase_order" USING btree ("closed_by");--> statement-breakpoint
CREATE INDEX "purchase_order_createdBy_idx" ON "purchase_order" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "purchase_order_updatedBy_idx" ON "purchase_order" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "purchasing_settings_requestProjectId_idx" ON "purchasing_settings" USING btree ("request_project_id");--> statement-breakpoint
CREATE INDEX "purchasing_settings_approvalProjectId_idx" ON "purchasing_settings" USING btree ("approval_project_id");--> statement-breakpoint
CREATE INDEX "purchasing_settings_updatedBy_idx" ON "purchasing_settings" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "rfq_line_rfq_idx" ON "rfq_line" USING btree ("rfq_id","position");--> statement-breakpoint
CREATE INDEX "rfq_line_workspaceId_idx" ON "rfq_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "rfq_line_itemId_idx" ON "rfq_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "rfq_line_unitId_idx" ON "rfq_line" USING btree ("unit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rfq_workspace_number_unique" ON "rfq" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE INDEX "rfq_workspace_status_idx" ON "rfq" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "rfq_projectId_idx" ON "rfq" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "rfq_requestTaskId_idx" ON "rfq" USING btree ("request_task_id");--> statement-breakpoint
CREATE INDEX "rfq_createdBy_idx" ON "rfq" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "share_link_token_hash_unique" ON "share_link" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "share_link_record_idx" ON "share_link" USING btree ("workspace_id","record_type","record_id");--> statement-breakpoint
CREATE INDEX "share_link_revokedBy_idx" ON "share_link" USING btree ("revoked_by");--> statement-breakpoint
CREATE INDEX "share_link_createdBy_idx" ON "share_link" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "supplier_contact_workspaceId_idx" ON "supplier_contact" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "supplier_contact_supplierId_idx" ON "supplier_contact" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_contact_default_unique" ON "supplier_contact" USING btree ("supplier_id") WHERE "supplier_contact"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_item_price_break_unique" ON "supplier_item_price" USING btree ("supplier_item_id","currency","min_quantity");--> statement-breakpoint
CREATE INDEX "supplier_item_price_workspaceId_idx" ON "supplier_item_price" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "supplier_item_price_createdBy_idx" ON "supplier_item_price" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_item_supplier_item_unique" ON "supplier_item" USING btree ("supplier_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_item_preferred_unique" ON "supplier_item" USING btree ("item_id") WHERE "supplier_item"."preferred";--> statement-breakpoint
CREATE INDEX "supplier_item_workspaceId_idx" ON "supplier_item" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "supplier_item_itemId_idx" ON "supplier_item" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "supplier_item_unit_idx" ON "supplier_item" USING btree ("purchase_unit_id");--> statement-breakpoint
CREATE INDEX "supplier_location_workspaceId_idx" ON "supplier_location" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "supplier_location_supplierId_idx" ON "supplier_location" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_location_default_unique" ON "supplier_location" USING btree ("supplier_id") WHERE "supplier_location"."is_default";--> statement-breakpoint
CREATE INDEX "supplier_quote_line_quote_idx" ON "supplier_quote_line" USING btree ("quote_id","position");--> statement-breakpoint
CREATE INDEX "supplier_quote_line_workspaceId_idx" ON "supplier_quote_line" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "supplier_quote_line_rfqLineId_idx" ON "supplier_quote_line" USING btree ("rfq_line_id");--> statement-breakpoint
CREATE INDEX "supplier_quote_line_itemId_idx" ON "supplier_quote_line" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "supplier_quote_line_unitId_idx" ON "supplier_quote_line" USING btree ("unit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_quote_price_tier_unique" ON "supplier_quote_price" USING btree ("line_id","quantity");--> statement-breakpoint
CREATE INDEX "supplier_quote_price_workspaceId_idx" ON "supplier_quote_price" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_quote_workspace_number_unique" ON "supplier_quote" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_quote_rfq_supplier_unique" ON "supplier_quote" USING btree ("rfq_id","supplier_id");--> statement-breakpoint
CREATE INDEX "supplier_quote_workspace_status_idx" ON "supplier_quote" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "supplier_quote_supplierId_idx" ON "supplier_quote" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "supplier_quote_contactId_idx" ON "supplier_quote" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "supplier_quote_purchaseOrderId_idx" ON "supplier_quote" USING btree ("purchase_order_id");--> statement-breakpoint
CREATE INDEX "supplier_quote_createdBy_idx" ON "supplier_quote" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_workspace_number_unique" ON "supplier" USING btree ("workspace_id",lower("number"));--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_workspace_name_unique" ON "supplier" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "supplier_approvalTaskId_idx" ON "supplier" USING btree ("approval_task_id");--> statement-breakpoint
CREATE INDEX "supplier_approvalRequestId_idx" ON "supplier" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "supplier_approvedBy_idx" ON "supplier" USING btree ("approved_by");--> statement-breakpoint
CREATE INDEX "supplier_createdBy_idx" ON "supplier" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "supplier_updatedBy_idx" ON "supplier" USING btree ("updated_by");--> statement-breakpoint
CREATE INDEX "workspace_company_profile_updatedBy_idx" ON "workspace_company_profile" USING btree ("updated_by");