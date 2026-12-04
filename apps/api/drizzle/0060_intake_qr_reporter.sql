CREATE TABLE "intake_form_preset" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"locked_field_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "intake_form" ADD COLUMN "photo_field" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "intake_item" ADD COLUMN "status_token" text;--> statement-breakpoint
ALTER TABLE "intake_item" ADD COLUMN "reporter_email" text;--> statement-breakpoint
ALTER TABLE "intake_item" ADD COLUMN "reporter_locale" text;--> statement-breakpoint
ALTER TABLE "intake_item" ADD COLUMN "reporter_note" text;--> statement-breakpoint
ALTER TABLE "intake_item" ADD COLUMN "reporter_notified" text;--> statement-breakpoint
ALTER TABLE "intake_form_preset" ADD CONSTRAINT "intake_form_preset_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "intake_form_preset" ADD CONSTRAINT "intake_form_preset_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "intake_form_preset_project_idx" ON "intake_form_preset" USING btree ("project_id","name");--> statement-breakpoint
CREATE INDEX "intake_form_preset_created_by_idx" ON "intake_form_preset" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "intake_item" ADD CONSTRAINT "intake_item_status_token_unique" UNIQUE("status_token");