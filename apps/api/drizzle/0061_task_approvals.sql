CREATE TABLE "task_approval_approver" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"user_id" text,
	"user_name" text NOT NULL,
	"position" integer NOT NULL,
	"decision" text,
	"comment" text,
	"decided_at" timestamp,
	"fingerprint" jsonb,
	"status_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "task_approval_approver_request_user_unique" UNIQUE("request_id","user_id"),
	CONSTRAINT "task_approval_approver_decision_check" CHECK ("task_approval_approver"."decision" is null or "task_approval_approver"."decision" in ('approved', 'rejected', 'changes_requested'))
);
--> statement-breakpoint
CREATE TABLE "task_approval_request" (
	"id" text PRIMARY KEY NOT NULL,
	"task_id" text NOT NULL,
	"requested_by" text,
	"reason" text NOT NULL,
	"required_count" integer NOT NULL,
	"ordered" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"fingerprint" jsonb NOT NULL,
	"approved_fingerprint" jsonb,
	"resolved_at" timestamp,
	"cancelled_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "task_approval_request_status_check" CHECK ("task_approval_request"."status" in ('pending', 'approved', 'rejected', 'changes_requested', 'cancelled')),
	CONSTRAINT "task_approval_request_required_count_check" CHECK ("task_approval_request"."required_count" >= 1)
);
--> statement-breakpoint
ALTER TABLE "column" ADD COLUMN "requires_approval" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "column" ADD COLUMN "locks_tasks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_approval_approver" ADD CONSTRAINT "task_approval_approver_request_id_task_approval_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."task_approval_request"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_approval_approver" ADD CONSTRAINT "task_approval_approver_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_approval_request" ADD CONSTRAINT "task_approval_request_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_approval_request" ADD CONSTRAINT "task_approval_request_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_approval_request" ADD CONSTRAINT "task_approval_request_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "task_approval_approver_request_idx" ON "task_approval_approver" USING btree ("request_id","position");--> statement-breakpoint
CREATE INDEX "task_approval_approver_user_open_idx" ON "task_approval_approver" USING btree ("user_id") WHERE "task_approval_approver"."decision" is null;--> statement-breakpoint
CREATE INDEX "task_approval_request_task_created_idx" ON "task_approval_request" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "task_approval_request_task_pending_unique" ON "task_approval_request" USING btree ("task_id") WHERE "task_approval_request"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "task_approval_request_requestedBy_idx" ON "task_approval_request" USING btree ("requested_by");