CREATE TABLE "register_item" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text DEFAULT 'asset' NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"parent_id" text,
	"status" text DEFAULT 'in_service' NOT NULL,
	"properties" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"external_ref" text,
	"external_url" text,
	"project_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "register_item_kind_check" CHECK ("register_item"."kind" in ('asset', 'location')),
	CONSTRAINT "register_item_status_check" CHECK ("register_item"."status" in ('in_service', 'out_of_service', 'retired'))
);
--> statement-breakpoint
CREATE TABLE "task_register_item" (
	"task_id" text NOT NULL,
	"register_item_id" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_register_item_task_id_register_item_id_pk" PRIMARY KEY("task_id","register_item_id")
);
--> statement-breakpoint
ALTER TABLE "intake_form_preset" ADD COLUMN "register_item_id" text;--> statement-breakpoint
ALTER TABLE "register_item" ADD CONSTRAINT "register_item_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "register_item" ADD CONSTRAINT "register_item_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "register_item" ADD CONSTRAINT "register_item_parent_id_register_item_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_register_item" ADD CONSTRAINT "task_register_item_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_register_item" ADD CONSTRAINT "task_register_item_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_register_item" ADD CONSTRAINT "task_register_item_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "register_item_workspace_code_unique" ON "register_item" USING btree ("workspace_id",lower("code"));--> statement-breakpoint
CREATE INDEX "register_item_workspace_name_idx" ON "register_item" USING btree ("workspace_id","kind","name");--> statement-breakpoint
CREATE INDEX "register_item_parentId_idx" ON "register_item" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "register_item_createdBy_idx" ON "register_item" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "task_register_item_registerItemId_idx" ON "task_register_item" USING btree ("register_item_id");--> statement-breakpoint
CREATE INDEX "task_register_item_createdBy_idx" ON "task_register_item" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "intake_form_preset" ADD CONSTRAINT "intake_form_preset_register_item_id_register_item_id_fk" FOREIGN KEY ("register_item_id") REFERENCES "public"."register_item"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "intake_form_preset_registerItemId_idx" ON "intake_form_preset" USING btree ("register_item_id");