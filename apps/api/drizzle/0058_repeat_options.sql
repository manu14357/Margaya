ALTER TABLE "task_recurrence" ADD COLUMN "month_week" integer;--> statement-breakpoint
ALTER TABLE "task_recurrence" ADD COLUMN "month_weekday" integer;--> statement-breakpoint
ALTER TABLE "task_recurrence" ADD COLUMN "skip_non_working_days" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_recurrence" ADD COLUMN "reset_subtasks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_recurrence" ADD COLUMN "moved_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "working_days" integer[] DEFAULT '{1,2,3,4,5}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "holidays" date[] DEFAULT '{}'::date[] NOT NULL;