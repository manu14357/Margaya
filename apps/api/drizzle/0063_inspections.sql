CREATE TABLE "inspection_amendment" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"item_id" text NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"reason" text NOT NULL,
	"score_before" integer,
	"score_after" integer,
	"outcome_before" text,
	"outcome_after" text,
	"user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inspection_answer" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"item_id" text NOT NULL,
	"result" text,
	"number_value" double precision,
	"text_value" text,
	"photo_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"comment" text,
	"follow_up_task_id" text,
	"answered_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_answer_run_item_unique" UNIQUE("run_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "inspection_checklist" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"current_version" integer DEFAULT 1 NOT NULL,
	"pass_score" integer DEFAULT 100 NOT NULL,
	"follow_up_mode" text DEFAULT 'manual' NOT NULL,
	"follow_up_project_id" text,
	"follow_up_assignee_id" text,
	"follow_up_due_days" integer,
	"archived_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inspection_checklist_version" (
	"id" text PRIMARY KEY NOT NULL,
	"checklist_id" text NOT NULL,
	"version" integer NOT NULL,
	"sections" jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_checklist_version_unique" UNIQUE("checklist_id","version")
);
--> statement-breakpoint
CREATE TABLE "inspection_run" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"task_id" text NOT NULL,
	"checklist_id" text NOT NULL,
	"version_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"location" text,
	"performed_by" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"score" integer,
	"outcome" text,
	"critical_failed" boolean DEFAULT false NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"sign_off_by" text,
	"sign_off_at" timestamp with time zone,
	"sign_off_statement" text,
	"amended_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inspection_amendment" ADD CONSTRAINT "inspection_amendment_run_id_inspection_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."inspection_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_amendment" ADD CONSTRAINT "inspection_amendment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_answer" ADD CONSTRAINT "inspection_answer_run_id_inspection_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."inspection_run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_answer" ADD CONSTRAINT "inspection_answer_follow_up_task_id_task_id_fk" FOREIGN KEY ("follow_up_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_answer" ADD CONSTRAINT "inspection_answer_answered_by_user_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_checklist" ADD CONSTRAINT "inspection_checklist_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_checklist" ADD CONSTRAINT "inspection_checklist_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_checklist" ADD CONSTRAINT "inspection_checklist_follow_up_project_id_project_id_fk" FOREIGN KEY ("follow_up_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_checklist" ADD CONSTRAINT "inspection_checklist_follow_up_assignee_id_user_id_fk" FOREIGN KEY ("follow_up_assignee_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_checklist" ADD CONSTRAINT "inspection_checklist_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_checklist_version" ADD CONSTRAINT "inspection_checklist_version_checklist_id_inspection_checklist_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."inspection_checklist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_checklist_version" ADD CONSTRAINT "inspection_checklist_version_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_checklist_id_inspection_checklist_id_fk" FOREIGN KEY ("checklist_id") REFERENCES "public"."inspection_checklist"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_version_id_inspection_checklist_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."inspection_checklist_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_performed_by_user_id_fk" FOREIGN KEY ("performed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_sign_off_by_user_id_fk" FOREIGN KEY ("sign_off_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_amendment_runId_idx" ON "inspection_amendment" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE INDEX "inspection_answer_followUpTaskId_idx" ON "inspection_answer" USING btree ("follow_up_task_id") WHERE "inspection_answer"."follow_up_task_id" is not null;--> statement-breakpoint
CREATE INDEX "inspection_checklist_projectId_idx" ON "inspection_checklist" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "inspection_checklist_workspaceId_idx" ON "inspection_checklist" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "inspection_run_taskId_idx" ON "inspection_run" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "inspection_run_checklistId_idx" ON "inspection_run" USING btree ("checklist_id");--> statement-breakpoint
CREATE INDEX "inspection_run_project_created_idx" ON "inspection_run" USING btree ("project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "inspection_run_performedBy_idx" ON "inspection_run" USING btree ("performed_by");