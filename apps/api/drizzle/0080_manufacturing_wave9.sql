-- Wave 9. Every statement can run again, so a database that picked parts of
-- this up early migrates cleanly. Same objects as the generated snapshot.
CREATE TABLE IF NOT EXISTS "document_reading" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"object_key" text,
	"source_file_id" text,
	"page_count" integer,
	"pages" jsonb,
	"answer" jsonb,
	"result_record_type" text,
	"result_record_id" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_reading_kind_check" CHECK ("document_reading"."kind" in ('supplier_bill', 'supplier_quote', 'customer_request', 'customer_order', 'certificate', 'packing_slip')),
	CONSTRAINT "document_reading_status_check" CHECK ("document_reading"."status" in ('uploaded', 'read', 'drafting', 'done'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "drawing_balloon" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"drawing_id" text NOT NULL,
	"key" text NOT NULL,
	"number" integer NOT NULL,
	"state" text DEFAULT 'kept' NOT NULL,
	"source" text DEFAULT 'hand' NOT NULL,
	"confidence" double precision,
	"page" integer,
	"x" double precision,
	"y" double precision,
	"boxes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"name" text,
	"feature" text DEFAULT 'linear' NOT NULL,
	"kind" text DEFAULT 'number' NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"nominal" double precision,
	"lower_limit" double precision,
	"upper_limit" double precision,
	"unit" text,
	"note" text,
	"change" text,
	"previous" jsonb,
	"source_ref" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_balloon_state_check" CHECK ("drawing_balloon"."state" in ('proposed', 'kept', 'removed')),
	CONSTRAINT "drawing_balloon_source_check" CHECK ("drawing_balloon"."source" in ('hand', 'text', 'ai', 'model')),
	CONSTRAINT "drawing_balloon_kind_check" CHECK ("drawing_balloon"."kind" in ('number', 'pass_fail')),
	CONSTRAINT "drawing_balloon_change_check" CHECK ("drawing_balloon"."change" is null or "drawing_balloon"."change" in ('added', 'changed', 'removed', 'check')),
	CONSTRAINT "drawing_balloon_place_check" CHECK (num_nonnulls("drawing_balloon"."page", "drawing_balloon"."x", "drawing_balloon"."y") in (0, 3)),
	CONSTRAINT "drawing_balloon_limits_check" CHECK ("drawing_balloon"."lower_limit" is null or "drawing_balloon"."upper_limit" is null or "drawing_balloon"."lower_limit" <= "drawing_balloon"."upper_limit")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "drawing" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"family_id" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"number" text NOT NULL,
	"title" text NOT NULL,
	"revision_label" text,
	"item_id" text,
	"file_id" text,
	"pages" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"unit" text DEFAULT 'mm' NOT NULL,
	"tolerance_class" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "drawing_unit_check" CHECK ("drawing"."unit" in ('mm', 'in')),
	CONSTRAINT "drawing_tolerance_class_check" CHECK ("drawing"."tolerance_class" is null or "drawing"."tolerance_class" in ('f', 'm', 'c', 'v'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "geometry_model" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"file_id" text,
	"asset_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"run_id" text,
	"locked_until" timestamp with time zone,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"folder_key" text,
	"web_bytes" bigint,
	"poster_bytes" bigint,
	"tree_bytes" bigint,
	"pmi_bytes" bigint,
	"summary" jsonb,
	CONSTRAINT "geometry_model_status_check" CHECK ("geometry_model"."status" in ('queued', 'running', 'ready', 'failed')),
	CONSTRAINT "geometry_model_source_check" CHECK (num_nonnulls("geometry_model"."file_id", "geometry_model"."asset_id") <= 1)
);--> statement-breakpoint
ALTER TABLE "ai_translation" DROP CONSTRAINT IF EXISTS "ai_translation_one_source_check";--> statement-breakpoint
ALTER TABLE "ai_translation" ADD COLUMN IF NOT EXISTS "work_instruction_version_id" text;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN IF NOT EXISTS "app" text;--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" ADD COLUMN IF NOT EXISTS "balloon_number" integer;--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" ADD COLUMN IF NOT EXISTS "drawing_id" text;--> statement-breakpoint
ALTER TABLE "item" ADD COLUMN IF NOT EXISTS "weight_kg" numeric(16, 6);--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD COLUMN IF NOT EXISTS "rework_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD COLUMN IF NOT EXISTS "rework_done_by" text;--> statement-breakpoint
ALTER TABLE "training_course" ADD COLUMN IF NOT EXISTS "retrain_on_revision" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "work_instruction_step" ADD COLUMN IF NOT EXISTS "model" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD COLUMN IF NOT EXISTS "disabled_apps" jsonb;--> statement-breakpoint
ALTER TABLE "document_reading" DROP CONSTRAINT IF EXISTS "document_reading_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "document_reading" ADD CONSTRAINT "document_reading_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "document_reading" DROP CONSTRAINT IF EXISTS "document_reading_source_file_id_record_attachment_id_fk";--> statement-breakpoint
ALTER TABLE "document_reading" ADD CONSTRAINT "document_reading_source_file_id_record_attachment_id_fk" FOREIGN KEY ("source_file_id") REFERENCES "public"."record_attachment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "document_reading" DROP CONSTRAINT IF EXISTS "document_reading_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "document_reading" ADD CONSTRAINT "document_reading_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "drawing_balloon" DROP CONSTRAINT IF EXISTS "drawing_balloon_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "drawing_balloon" ADD CONSTRAINT "drawing_balloon_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "drawing_balloon" DROP CONSTRAINT IF EXISTS "drawing_balloon_drawing_id_drawing_id_fk";--> statement-breakpoint
ALTER TABLE "drawing_balloon" ADD CONSTRAINT "drawing_balloon_drawing_id_drawing_id_fk" FOREIGN KEY ("drawing_id") REFERENCES "public"."drawing"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "drawing_balloon" DROP CONSTRAINT IF EXISTS "drawing_balloon_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "drawing_balloon" ADD CONSTRAINT "drawing_balloon_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "drawing" DROP CONSTRAINT IF EXISTS "drawing_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "drawing" ADD CONSTRAINT "drawing_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "drawing" DROP CONSTRAINT IF EXISTS "drawing_item_id_item_id_fk";--> statement-breakpoint
ALTER TABLE "drawing" ADD CONSTRAINT "drawing_item_id_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "drawing" DROP CONSTRAINT IF EXISTS "drawing_file_id_record_attachment_id_fk";--> statement-breakpoint
ALTER TABLE "drawing" ADD CONSTRAINT "drawing_file_id_record_attachment_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."record_attachment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "drawing" DROP CONSTRAINT IF EXISTS "drawing_created_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "drawing" ADD CONSTRAINT "drawing_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "geometry_model" DROP CONSTRAINT IF EXISTS "geometry_model_workspace_id_workspace_id_fk";--> statement-breakpoint
ALTER TABLE "geometry_model" ADD CONSTRAINT "geometry_model_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "geometry_model" DROP CONSTRAINT IF EXISTS "geometry_model_file_id_record_attachment_id_fk";--> statement-breakpoint
ALTER TABLE "geometry_model" ADD CONSTRAINT "geometry_model_file_id_record_attachment_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."record_attachment"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "geometry_model" DROP CONSTRAINT IF EXISTS "geometry_model_asset_id_asset_id_fk";--> statement-breakpoint
ALTER TABLE "geometry_model" ADD CONSTRAINT "geometry_model_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_reading_workspace_sha_idx" ON "document_reading" USING btree ("workspace_id","sha256");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_reading_creator_idx" ON "document_reading" USING btree ("created_by","workspace_id","updated_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_reading_source_file_idx" ON "document_reading" USING btree ("source_file_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_reading_updated_idx" ON "document_reading" USING btree ("updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "drawing_balloon_drawing_key_unique" ON "drawing_balloon" USING btree ("drawing_id","key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drawing_balloon_drawing_number_idx" ON "drawing_balloon" USING btree ("drawing_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drawing_balloon_workspaceId_idx" ON "drawing_balloon" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drawing_balloon_createdBy_idx" ON "drawing_balloon" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "drawing_family_revision_unique" ON "drawing" USING btree ("family_id","revision");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drawing_workspace_number_idx" ON "drawing" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drawing_itemId_idx" ON "drawing" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drawing_fileId_idx" ON "drawing" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "drawing_createdBy_idx" ON "drawing" USING btree ("created_by");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "geometry_model_file_id_unique" ON "geometry_model" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "geometry_model_asset_id_unique" ON "geometry_model" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "geometry_model_workspace_idx" ON "geometry_model" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "geometry_model_folder_idx" ON "geometry_model" USING btree ("folder_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "geometry_model_queue_idx" ON "geometry_model" USING btree ("available_at") WHERE "geometry_model"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "geometry_model_orphan_idx" ON "geometry_model" USING btree ("requested_at") WHERE "geometry_model"."file_id" is null and "geometry_model"."asset_id" is null;--> statement-breakpoint
ALTER TABLE "ai_translation" DROP CONSTRAINT IF EXISTS "ai_translation_instruction_version_fk";--> statement-breakpoint
ALTER TABLE "ai_translation" ADD CONSTRAINT "ai_translation_instruction_version_fk" FOREIGN KEY ("work_instruction_version_id") REFERENCES "public"."work_instruction_version"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" DROP CONSTRAINT IF EXISTS "inspection_plan_characteristic_drawing_id_drawing_id_fk";--> statement-breakpoint
ALTER TABLE "inspection_plan_characteristic" ADD CONSTRAINT "inspection_plan_characteristic_drawing_id_drawing_id_fk" FOREIGN KEY ("drawing_id") REFERENCES "public"."drawing"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "quality_issue_line" DROP CONSTRAINT IF EXISTS "quality_issue_line_rework_done_by_user_id_fk";--> statement-breakpoint
ALTER TABLE "quality_issue_line" ADD CONSTRAINT "quality_issue_line_rework_done_by_user_id_fk" FOREIGN KEY ("rework_done_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inspection_plan_characteristic_drawingId_idx" ON "inspection_plan_characteristic" USING btree ("drawing_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "quality_issue_line_reworkDoneBy_idx" ON "quality_issue_line" USING btree ("rework_done_by");--> statement-breakpoint
ALTER TABLE "ai_translation" DROP CONSTRAINT IF EXISTS "ai_translation_instruction_version_locale_unique";--> statement-breakpoint
ALTER TABLE "ai_translation" ADD CONSTRAINT "ai_translation_instruction_version_locale_unique" UNIQUE("work_instruction_version_id","target_locale");--> statement-breakpoint
ALTER TABLE "ai_translation" DROP CONSTRAINT IF EXISTS "ai_translation_one_source_check";--> statement-breakpoint
ALTER TABLE "ai_translation" ADD CONSTRAINT "ai_translation_one_source_check" CHECK (num_nonnulls("ai_translation"."comment_id", "ai_translation"."task_id", "ai_translation"."page_id", "ai_translation"."work_instruction_version_id") = 1);--> statement-breakpoint
UPDATE "user" SET "timezone" = m.new FROM (VALUES ('Africa/Asmera','Africa/Asmara'),('America/Argentina/ComodRivadavia','America/Argentina/Catamarca'),('America/Buenos_Aires','America/Argentina/Buenos_Aires'),('America/Catamarca','America/Argentina/Catamarca'),('America/Cordoba','America/Argentina/Cordoba'),('America/Fort_Wayne','America/Indiana/Indianapolis'),('America/Godthab','America/Nuuk'),('America/Indianapolis','America/Indiana/Indianapolis'),('America/Jujuy','America/Argentina/Jujuy'),('America/Knox_IN','America/Indiana/Knox'),('America/Louisville','America/Kentucky/Louisville'),('America/Mendoza','America/Argentina/Mendoza'),('America/Rosario','America/Argentina/Cordoba'),('Antarctica/South_Pole','Antarctica/McMurdo'),('Asia/Ashkhabad','Asia/Ashgabat'),('Asia/Calcutta','Asia/Kolkata'),('Asia/Choibalsan','Asia/Ulaanbaatar'),('Asia/Chungking','Asia/Shanghai'),('Asia/Dacca','Asia/Dhaka'),('Asia/Katmandu','Asia/Kathmandu'),('Asia/Macao','Asia/Macau'),('Asia/Rangoon','Asia/Yangon'),('Asia/Saigon','Asia/Ho_Chi_Minh'),('Asia/Thimbu','Asia/Thimphu'),('Asia/Ujung_Pandang','Asia/Makassar'),('Asia/Ulan_Bator','Asia/Ulaanbaatar'),('Atlantic/Faeroe','Atlantic/Faroe'),('Australia/ACT','Australia/Sydney'),('Australia/LHI','Australia/Lord_Howe'),('Australia/NSW','Australia/Sydney'),('Australia/North','Australia/Darwin'),('Australia/Queensland','Australia/Brisbane'),('Australia/South','Australia/Adelaide'),('Australia/Tasmania','Australia/Hobart'),('Australia/Victoria','Australia/Melbourne'),('Australia/West','Australia/Perth'),('Brazil/Acre','America/Rio_Branco'),('Brazil/DeNoronha','America/Noronha'),('Brazil/East','America/Sao_Paulo'),('Brazil/West','America/Manaus'),('CET','Europe/Brussels'),('CST6CDT','America/Chicago'),('Canada/Atlantic','America/Halifax'),('Canada/Central','America/Winnipeg'),('Canada/Eastern','America/Toronto'),('Canada/Mountain','America/Edmonton'),('Canada/Newfoundland','America/St_Johns'),('Canada/Pacific','America/Vancouver'),('Canada/Saskatchewan','America/Regina'),('Canada/Yukon','America/Whitehorse'),('Chile/Continental','America/Santiago'),('Chile/EasterIsland','Pacific/Easter'),('Cuba','America/Havana'),('EET','Europe/Athens'),('EST','America/Panama'),('EST5EDT','America/New_York'),('Egypt','Africa/Cairo'),('Eire','Europe/Dublin'),('Europe/Kiev','Europe/Kyiv'),('Europe/Uzhgorod','Europe/Kyiv'),('Europe/Zaporozhye','Europe/Kyiv'),('GB','Europe/London'),('GB-Eire','Europe/London'),('GMT+0','UTC'),('GMT-0','UTC'),('GMT0','UTC'),('Greenwich','UTC'),('HST','Pacific/Honolulu'),('Hongkong','Asia/Hong_Kong'),('Iceland','Atlantic/Reykjavik'),('Iran','Asia/Tehran'),('Israel','Asia/Jerusalem'),('Jamaica','America/Jamaica'),('Japan','Asia/Tokyo'),('Kwajalein','Pacific/Kwajalein'),('Libya','Africa/Tripoli'),('MET','Europe/Brussels'),('MST','America/Phoenix'),('MST7MDT','America/Denver'),('Mexico/BajaNorte','America/Tijuana'),('Mexico/BajaSur','America/Mazatlan'),('Mexico/General','America/Mexico_City'),('NZ','Pacific/Auckland'),('NZ-CHAT','Pacific/Chatham'),('Navajo','America/Denver'),('PRC','Asia/Shanghai'),('PST8PDT','America/Los_Angeles'),('Pacific/Enderbury','Pacific/Kanton'),('Pacific/Ponape','Pacific/Pohnpei'),('Pacific/Truk','Pacific/Chuuk'),('Poland','Europe/Warsaw'),('Portugal','Europe/Lisbon'),('ROC','Asia/Taipei'),('ROK','Asia/Seoul'),('Singapore','Asia/Singapore'),('Turkey','Europe/Istanbul'),('UCT','UTC'),('US/Alaska','America/Anchorage'),('US/Aleutian','America/Adak'),('US/Arizona','America/Phoenix'),('US/Central','America/Chicago'),('US/East-Indiana','America/Indiana/Indianapolis'),('US/Eastern','America/New_York'),('US/Hawaii','Pacific/Honolulu'),('US/Indiana-Starke','America/Indiana/Knox'),('US/Michigan','America/Detroit'),('US/Mountain','America/Denver'),('US/Pacific','America/Los_Angeles'),('US/Samoa','Pacific/Pago_Pago'),('Universal','UTC'),('W-SU','Europe/Moscow'),('WET','Europe/Lisbon'),('Zulu','UTC')) AS m(old, new) WHERE "user"."timezone" = m.old;--> statement-breakpoint
UPDATE "workspace" SET "timezone" = m.new FROM (VALUES ('Africa/Asmera','Africa/Asmara'),('America/Argentina/ComodRivadavia','America/Argentina/Catamarca'),('America/Buenos_Aires','America/Argentina/Buenos_Aires'),('America/Catamarca','America/Argentina/Catamarca'),('America/Cordoba','America/Argentina/Cordoba'),('America/Fort_Wayne','America/Indiana/Indianapolis'),('America/Godthab','America/Nuuk'),('America/Indianapolis','America/Indiana/Indianapolis'),('America/Jujuy','America/Argentina/Jujuy'),('America/Knox_IN','America/Indiana/Knox'),('America/Louisville','America/Kentucky/Louisville'),('America/Mendoza','America/Argentina/Mendoza'),('America/Rosario','America/Argentina/Cordoba'),('Antarctica/South_Pole','Antarctica/McMurdo'),('Asia/Ashkhabad','Asia/Ashgabat'),('Asia/Calcutta','Asia/Kolkata'),('Asia/Choibalsan','Asia/Ulaanbaatar'),('Asia/Chungking','Asia/Shanghai'),('Asia/Dacca','Asia/Dhaka'),('Asia/Katmandu','Asia/Kathmandu'),('Asia/Macao','Asia/Macau'),('Asia/Rangoon','Asia/Yangon'),('Asia/Saigon','Asia/Ho_Chi_Minh'),('Asia/Thimbu','Asia/Thimphu'),('Asia/Ujung_Pandang','Asia/Makassar'),('Asia/Ulan_Bator','Asia/Ulaanbaatar'),('Atlantic/Faeroe','Atlantic/Faroe'),('Australia/ACT','Australia/Sydney'),('Australia/LHI','Australia/Lord_Howe'),('Australia/NSW','Australia/Sydney'),('Australia/North','Australia/Darwin'),('Australia/Queensland','Australia/Brisbane'),('Australia/South','Australia/Adelaide'),('Australia/Tasmania','Australia/Hobart'),('Australia/Victoria','Australia/Melbourne'),('Australia/West','Australia/Perth'),('Brazil/Acre','America/Rio_Branco'),('Brazil/DeNoronha','America/Noronha'),('Brazil/East','America/Sao_Paulo'),('Brazil/West','America/Manaus'),('CET','Europe/Brussels'),('CST6CDT','America/Chicago'),('Canada/Atlantic','America/Halifax'),('Canada/Central','America/Winnipeg'),('Canada/Eastern','America/Toronto'),('Canada/Mountain','America/Edmonton'),('Canada/Newfoundland','America/St_Johns'),('Canada/Pacific','America/Vancouver'),('Canada/Saskatchewan','America/Regina'),('Canada/Yukon','America/Whitehorse'),('Chile/Continental','America/Santiago'),('Chile/EasterIsland','Pacific/Easter'),('Cuba','America/Havana'),('EET','Europe/Athens'),('EST','America/Panama'),('EST5EDT','America/New_York'),('Egypt','Africa/Cairo'),('Eire','Europe/Dublin'),('Europe/Kiev','Europe/Kyiv'),('Europe/Uzhgorod','Europe/Kyiv'),('Europe/Zaporozhye','Europe/Kyiv'),('GB','Europe/London'),('GB-Eire','Europe/London'),('GMT+0','UTC'),('GMT-0','UTC'),('GMT0','UTC'),('Greenwich','UTC'),('HST','Pacific/Honolulu'),('Hongkong','Asia/Hong_Kong'),('Iceland','Atlantic/Reykjavik'),('Iran','Asia/Tehran'),('Israel','Asia/Jerusalem'),('Jamaica','America/Jamaica'),('Japan','Asia/Tokyo'),('Kwajalein','Pacific/Kwajalein'),('Libya','Africa/Tripoli'),('MET','Europe/Brussels'),('MST','America/Phoenix'),('MST7MDT','America/Denver'),('Mexico/BajaNorte','America/Tijuana'),('Mexico/BajaSur','America/Mazatlan'),('Mexico/General','America/Mexico_City'),('NZ','Pacific/Auckland'),('NZ-CHAT','Pacific/Chatham'),('Navajo','America/Denver'),('PRC','Asia/Shanghai'),('PST8PDT','America/Los_Angeles'),('Pacific/Enderbury','Pacific/Kanton'),('Pacific/Ponape','Pacific/Pohnpei'),('Pacific/Truk','Pacific/Chuuk'),('Poland','Europe/Warsaw'),('Portugal','Europe/Lisbon'),('ROC','Asia/Taipei'),('ROK','Asia/Seoul'),('Singapore','Asia/Singapore'),('Turkey','Europe/Istanbul'),('UCT','UTC'),('US/Alaska','America/Anchorage'),('US/Aleutian','America/Adak'),('US/Arizona','America/Phoenix'),('US/Central','America/Chicago'),('US/East-Indiana','America/Indiana/Indianapolis'),('US/Eastern','America/New_York'),('US/Hawaii','Pacific/Honolulu'),('US/Indiana-Starke','America/Indiana/Knox'),('US/Michigan','America/Detroit'),('US/Mountain','America/Denver'),('US/Pacific','America/Los_Angeles'),('US/Samoa','Pacific/Pago_Pago'),('Universal','UTC'),('W-SU','Europe/Moscow'),('WET','Europe/Lisbon'),('Zulu','UTC')) AS m(old, new) WHERE "workspace"."timezone" = m.old;--> statement-breakpoint
UPDATE "agent_schedule" SET "timezone" = m.new FROM (VALUES ('Africa/Asmera','Africa/Asmara'),('America/Argentina/ComodRivadavia','America/Argentina/Catamarca'),('America/Buenos_Aires','America/Argentina/Buenos_Aires'),('America/Catamarca','America/Argentina/Catamarca'),('America/Cordoba','America/Argentina/Cordoba'),('America/Fort_Wayne','America/Indiana/Indianapolis'),('America/Godthab','America/Nuuk'),('America/Indianapolis','America/Indiana/Indianapolis'),('America/Jujuy','America/Argentina/Jujuy'),('America/Knox_IN','America/Indiana/Knox'),('America/Louisville','America/Kentucky/Louisville'),('America/Mendoza','America/Argentina/Mendoza'),('America/Rosario','America/Argentina/Cordoba'),('Antarctica/South_Pole','Antarctica/McMurdo'),('Asia/Ashkhabad','Asia/Ashgabat'),('Asia/Calcutta','Asia/Kolkata'),('Asia/Choibalsan','Asia/Ulaanbaatar'),('Asia/Chungking','Asia/Shanghai'),('Asia/Dacca','Asia/Dhaka'),('Asia/Katmandu','Asia/Kathmandu'),('Asia/Macao','Asia/Macau'),('Asia/Rangoon','Asia/Yangon'),('Asia/Saigon','Asia/Ho_Chi_Minh'),('Asia/Thimbu','Asia/Thimphu'),('Asia/Ujung_Pandang','Asia/Makassar'),('Asia/Ulan_Bator','Asia/Ulaanbaatar'),('Atlantic/Faeroe','Atlantic/Faroe'),('Australia/ACT','Australia/Sydney'),('Australia/LHI','Australia/Lord_Howe'),('Australia/NSW','Australia/Sydney'),('Australia/North','Australia/Darwin'),('Australia/Queensland','Australia/Brisbane'),('Australia/South','Australia/Adelaide'),('Australia/Tasmania','Australia/Hobart'),('Australia/Victoria','Australia/Melbourne'),('Australia/West','Australia/Perth'),('Brazil/Acre','America/Rio_Branco'),('Brazil/DeNoronha','America/Noronha'),('Brazil/East','America/Sao_Paulo'),('Brazil/West','America/Manaus'),('CET','Europe/Brussels'),('CST6CDT','America/Chicago'),('Canada/Atlantic','America/Halifax'),('Canada/Central','America/Winnipeg'),('Canada/Eastern','America/Toronto'),('Canada/Mountain','America/Edmonton'),('Canada/Newfoundland','America/St_Johns'),('Canada/Pacific','America/Vancouver'),('Canada/Saskatchewan','America/Regina'),('Canada/Yukon','America/Whitehorse'),('Chile/Continental','America/Santiago'),('Chile/EasterIsland','Pacific/Easter'),('Cuba','America/Havana'),('EET','Europe/Athens'),('EST','America/Panama'),('EST5EDT','America/New_York'),('Egypt','Africa/Cairo'),('Eire','Europe/Dublin'),('Europe/Kiev','Europe/Kyiv'),('Europe/Uzhgorod','Europe/Kyiv'),('Europe/Zaporozhye','Europe/Kyiv'),('GB','Europe/London'),('GB-Eire','Europe/London'),('GMT+0','UTC'),('GMT-0','UTC'),('GMT0','UTC'),('Greenwich','UTC'),('HST','Pacific/Honolulu'),('Hongkong','Asia/Hong_Kong'),('Iceland','Atlantic/Reykjavik'),('Iran','Asia/Tehran'),('Israel','Asia/Jerusalem'),('Jamaica','America/Jamaica'),('Japan','Asia/Tokyo'),('Kwajalein','Pacific/Kwajalein'),('Libya','Africa/Tripoli'),('MET','Europe/Brussels'),('MST','America/Phoenix'),('MST7MDT','America/Denver'),('Mexico/BajaNorte','America/Tijuana'),('Mexico/BajaSur','America/Mazatlan'),('Mexico/General','America/Mexico_City'),('NZ','Pacific/Auckland'),('NZ-CHAT','Pacific/Chatham'),('Navajo','America/Denver'),('PRC','Asia/Shanghai'),('PST8PDT','America/Los_Angeles'),('Pacific/Enderbury','Pacific/Kanton'),('Pacific/Ponape','Pacific/Pohnpei'),('Pacific/Truk','Pacific/Chuuk'),('Poland','Europe/Warsaw'),('Portugal','Europe/Lisbon'),('ROC','Asia/Taipei'),('ROK','Asia/Seoul'),('Singapore','Asia/Singapore'),('Turkey','Europe/Istanbul'),('UCT','UTC'),('US/Alaska','America/Anchorage'),('US/Aleutian','America/Adak'),('US/Arizona','America/Phoenix'),('US/Central','America/Chicago'),('US/East-Indiana','America/Indiana/Indianapolis'),('US/Eastern','America/New_York'),('US/Hawaii','Pacific/Honolulu'),('US/Indiana-Starke','America/Indiana/Knox'),('US/Michigan','America/Detroit'),('US/Mountain','America/Denver'),('US/Pacific','America/Los_Angeles'),('US/Samoa','Pacific/Pago_Pago'),('Universal','UTC'),('W-SU','Europe/Moscow'),('WET','Europe/Lisbon'),('Zulu','UTC')) AS m(old, new) WHERE "agent_schedule"."timezone" = m.old;--> statement-breakpoint
UPDATE "site" SET "timezone" = m.new FROM (VALUES ('Africa/Asmera','Africa/Asmara'),('America/Argentina/ComodRivadavia','America/Argentina/Catamarca'),('America/Buenos_Aires','America/Argentina/Buenos_Aires'),('America/Catamarca','America/Argentina/Catamarca'),('America/Cordoba','America/Argentina/Cordoba'),('America/Fort_Wayne','America/Indiana/Indianapolis'),('America/Godthab','America/Nuuk'),('America/Indianapolis','America/Indiana/Indianapolis'),('America/Jujuy','America/Argentina/Jujuy'),('America/Knox_IN','America/Indiana/Knox'),('America/Louisville','America/Kentucky/Louisville'),('America/Mendoza','America/Argentina/Mendoza'),('America/Rosario','America/Argentina/Cordoba'),('Antarctica/South_Pole','Antarctica/McMurdo'),('Asia/Ashkhabad','Asia/Ashgabat'),('Asia/Calcutta','Asia/Kolkata'),('Asia/Choibalsan','Asia/Ulaanbaatar'),('Asia/Chungking','Asia/Shanghai'),('Asia/Dacca','Asia/Dhaka'),('Asia/Katmandu','Asia/Kathmandu'),('Asia/Macao','Asia/Macau'),('Asia/Rangoon','Asia/Yangon'),('Asia/Saigon','Asia/Ho_Chi_Minh'),('Asia/Thimbu','Asia/Thimphu'),('Asia/Ujung_Pandang','Asia/Makassar'),('Asia/Ulan_Bator','Asia/Ulaanbaatar'),('Atlantic/Faeroe','Atlantic/Faroe'),('Australia/ACT','Australia/Sydney'),('Australia/LHI','Australia/Lord_Howe'),('Australia/NSW','Australia/Sydney'),('Australia/North','Australia/Darwin'),('Australia/Queensland','Australia/Brisbane'),('Australia/South','Australia/Adelaide'),('Australia/Tasmania','Australia/Hobart'),('Australia/Victoria','Australia/Melbourne'),('Australia/West','Australia/Perth'),('Brazil/Acre','America/Rio_Branco'),('Brazil/DeNoronha','America/Noronha'),('Brazil/East','America/Sao_Paulo'),('Brazil/West','America/Manaus'),('CET','Europe/Brussels'),('CST6CDT','America/Chicago'),('Canada/Atlantic','America/Halifax'),('Canada/Central','America/Winnipeg'),('Canada/Eastern','America/Toronto'),('Canada/Mountain','America/Edmonton'),('Canada/Newfoundland','America/St_Johns'),('Canada/Pacific','America/Vancouver'),('Canada/Saskatchewan','America/Regina'),('Canada/Yukon','America/Whitehorse'),('Chile/Continental','America/Santiago'),('Chile/EasterIsland','Pacific/Easter'),('Cuba','America/Havana'),('EET','Europe/Athens'),('EST','America/Panama'),('EST5EDT','America/New_York'),('Egypt','Africa/Cairo'),('Eire','Europe/Dublin'),('Europe/Kiev','Europe/Kyiv'),('Europe/Uzhgorod','Europe/Kyiv'),('Europe/Zaporozhye','Europe/Kyiv'),('GB','Europe/London'),('GB-Eire','Europe/London'),('GMT+0','UTC'),('GMT-0','UTC'),('GMT0','UTC'),('Greenwich','UTC'),('HST','Pacific/Honolulu'),('Hongkong','Asia/Hong_Kong'),('Iceland','Atlantic/Reykjavik'),('Iran','Asia/Tehran'),('Israel','Asia/Jerusalem'),('Jamaica','America/Jamaica'),('Japan','Asia/Tokyo'),('Kwajalein','Pacific/Kwajalein'),('Libya','Africa/Tripoli'),('MET','Europe/Brussels'),('MST','America/Phoenix'),('MST7MDT','America/Denver'),('Mexico/BajaNorte','America/Tijuana'),('Mexico/BajaSur','America/Mazatlan'),('Mexico/General','America/Mexico_City'),('NZ','Pacific/Auckland'),('NZ-CHAT','Pacific/Chatham'),('Navajo','America/Denver'),('PRC','Asia/Shanghai'),('PST8PDT','America/Los_Angeles'),('Pacific/Enderbury','Pacific/Kanton'),('Pacific/Ponape','Pacific/Pohnpei'),('Pacific/Truk','Pacific/Chuuk'),('Poland','Europe/Warsaw'),('Portugal','Europe/Lisbon'),('ROC','Asia/Taipei'),('ROK','Asia/Seoul'),('Singapore','Asia/Singapore'),('Turkey','Europe/Istanbul'),('UCT','UTC'),('US/Alaska','America/Anchorage'),('US/Aleutian','America/Adak'),('US/Arizona','America/Phoenix'),('US/Central','America/Chicago'),('US/East-Indiana','America/Indiana/Indianapolis'),('US/Eastern','America/New_York'),('US/Hawaii','Pacific/Honolulu'),('US/Indiana-Starke','America/Indiana/Knox'),('US/Michigan','America/Detroit'),('US/Mountain','America/Denver'),('US/Pacific','America/Los_Angeles'),('US/Samoa','Pacific/Pago_Pago'),('Universal','UTC'),('W-SU','Europe/Moscow'),('WET','Europe/Lisbon'),('Zulu','UTC')) AS m(old, new) WHERE "site"."timezone" = m.old;
