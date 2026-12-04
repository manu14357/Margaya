ALTER TABLE "automation_rule" ADD COLUMN "next_run_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "inspections_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "automation_rule_next_run_idx" ON "automation_rule" USING btree ("next_run_at") WHERE "automation_rule"."next_run_at" is not null;