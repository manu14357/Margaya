CREATE TABLE "comment_thread" (
	"id" text PRIMARY KEY NOT NULL,
	"page_id" text,
	"whiteboard_id" text,
	"anchor_kind" text DEFAULT 'page' NOT NULL,
	"anchor" jsonb,
	"quote" text,
	"created_by_id" text,
	"resolved_at" timestamp with time zone,
	"resolved_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_thread_one_target" CHECK (("comment_thread"."page_id" is null) <> ("comment_thread"."whiteboard_id" is null))
);
--> statement-breakpoint
CREATE TABLE "page_collection" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"included_page_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"excluded_page_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "page_tag" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"color" text DEFAULT 'gray' NOT NULL,
	"created_by_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "page_view_preference" (
	"page_id" text NOT NULL,
	"user_id" text NOT NULL,
	"mode" text DEFAULT 'page' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "page_view_preference_page_id_user_id_pk" PRIMARY KEY("page_id","user_id"),
	CONSTRAINT "page_view_preference_mode_check" CHECK ("page_view_preference"."mode" in ('page', 'canvas'))
);
--> statement-breakpoint
CREATE TABLE "thread_comment_reaction" (
	"id" text PRIMARY KEY NOT NULL,
	"comment_id" text NOT NULL,
	"user_id" text NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "thread_comment" (
	"id" text PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"user_id" text,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whiteboard_version" (
	"id" text PRIMARY KEY NOT NULL,
	"whiteboard_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"kind" text DEFAULT 'auto' NOT NULL,
	"name" text,
	"created_by_id" text,
	"contributor_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"content_json" jsonb NOT NULL,
	"content_hash" text DEFAULT '' NOT NULL,
	"element_count" integer DEFAULT 0 NOT NULL,
	"restored_from_id" text,
	"saved_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "canvas_whiteboard_id" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "tag_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "journal_date" date;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_whiteboard_id_whiteboard_id_fk" FOREIGN KEY ("whiteboard_id") REFERENCES "public"."whiteboard"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_resolved_by_id_user_id_fk" FOREIGN KEY ("resolved_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "page_collection" ADD CONSTRAINT "page_collection_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "page_collection" ADD CONSTRAINT "page_collection_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "page_tag" ADD CONSTRAINT "page_tag_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "page_tag" ADD CONSTRAINT "page_tag_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "page_view_preference" ADD CONSTRAINT "page_view_preference_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "page_view_preference" ADD CONSTRAINT "page_view_preference_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "thread_comment_reaction" ADD CONSTRAINT "thread_comment_reaction_comment_id_thread_comment_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."thread_comment"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "thread_comment_reaction" ADD CONSTRAINT "thread_comment_reaction_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "thread_comment" ADD CONSTRAINT "thread_comment_thread_id_comment_thread_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."comment_thread"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "thread_comment" ADD CONSTRAINT "thread_comment_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "whiteboard_version" ADD CONSTRAINT "whiteboard_version_whiteboard_id_whiteboard_id_fk" FOREIGN KEY ("whiteboard_id") REFERENCES "public"."whiteboard"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "whiteboard_version" ADD CONSTRAINT "whiteboard_version_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "whiteboard_version" ADD CONSTRAINT "whiteboard_version_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "comment_thread_page_created_idx" ON "comment_thread" USING btree ("page_id","created_at");--> statement-breakpoint
CREATE INDEX "comment_thread_whiteboard_created_idx" ON "comment_thread" USING btree ("whiteboard_id","created_at");--> statement-breakpoint
CREATE INDEX "comment_thread_created_by_idx" ON "comment_thread" USING btree ("created_by_id");--> statement-breakpoint
CREATE INDEX "comment_thread_resolved_by_idx" ON "comment_thread" USING btree ("resolved_by_id");--> statement-breakpoint
CREATE INDEX "page_collection_workspace_owner_idx" ON "page_collection" USING btree ("workspace_id","owner_id","position");--> statement-breakpoint
CREATE INDEX "page_collection_ownerId_idx" ON "page_collection" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "page_tag_workspace_name_unique" ON "page_tag" USING btree ("workspace_id",lower("name"));--> statement-breakpoint
CREATE INDEX "page_tag_createdById_idx" ON "page_tag" USING btree ("created_by_id");--> statement-breakpoint
CREATE INDEX "page_view_preference_user_idx" ON "page_view_preference" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "thread_comment_reaction_unique" ON "thread_comment_reaction" USING btree ("comment_id","user_id","emoji");--> statement-breakpoint
CREATE INDEX "thread_comment_reaction_user_idx" ON "thread_comment_reaction" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "thread_comment_thread_created_idx" ON "thread_comment" USING btree ("thread_id","created_at");--> statement-breakpoint
CREATE INDEX "thread_comment_user_idx" ON "thread_comment" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "whiteboard_version_whiteboard_created_idx" ON "whiteboard_version" USING btree ("whiteboard_id","created_at");--> statement-breakpoint
CREATE INDEX "whiteboard_version_workspace_idx" ON "whiteboard_version" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "whiteboard_version_createdById_idx" ON "whiteboard_version" USING btree ("created_by_id");--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_canvas_whiteboard_id_whiteboard_id_fk" FOREIGN KEY ("canvas_whiteboard_id") REFERENCES "public"."whiteboard"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "page_tag_ids_idx" ON "page" USING gin ("tag_ids");--> statement-breakpoint
CREATE INDEX "page_journal_idx" ON "page" USING btree ("project_id","owner_id","journal_date") WHERE "page"."journal_date" is not null;--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_canvas_whiteboard_id_unique" UNIQUE("canvas_whiteboard_id");--> statement-breakpoint
-- Existing flat page comments become page-level threads with one comment each.
-- Ids are reused (thread id = comment id = old page_comment id) so existing
-- notifications still resolve; ON CONFLICT makes a re-run harmless.
INSERT INTO "comment_thread" ("id", "page_id", "anchor_kind", "created_by_id", "created_at", "updated_at")
SELECT pc."id", pc."page_id", 'page', pc."user_id",
       pc."created_at" AT TIME ZONE 'UTC', pc."updated_at" AT TIME ZONE 'UTC'
FROM "page_comment" pc
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "thread_comment" ("id", "thread_id", "user_id", "content", "created_at", "updated_at")
SELECT pc."id", pc."id", pc."user_id", pc."content",
       pc."created_at" AT TIME ZONE 'UTC', pc."updated_at" AT TIME ZONE 'UTC'
FROM "page_comment" pc
WHERE EXISTS (SELECT 1 FROM "comment_thread" t WHERE t."id" = pc."id")
ON CONFLICT ("id") DO NOTHING;
