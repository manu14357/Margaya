ALTER TABLE "task_template" ADD COLUMN "custom_field_values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "task_template" ADD COLUMN "recurrence" jsonb;