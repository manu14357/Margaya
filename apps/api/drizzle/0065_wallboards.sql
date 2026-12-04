CREATE TABLE "wallboard" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"theme" text DEFAULT 'dark' NOT NULL,
	"show_clock" boolean DEFAULT true NOT NULL,
	"slides" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"owner_id" text,
	"token_hash" text,
	"token_start" text,
	"token_created_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallboard_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "wallboard_theme_check" CHECK ("wallboard"."theme" in ('dark', 'light'))
);
--> statement-breakpoint
CREATE TABLE "wallboard_tile" (
	"id" text PRIMARY KEY NOT NULL,
	"wallboard_id" text NOT NULL,
	"position" integer NOT NULL,
	"label" text NOT NULL,
	"kind" text NOT NULL,
	"column_id" text,
	"label_name" text,
	"value" double precision,
	"value_updated_at" timestamp with time zone,
	"unit" text DEFAULT '' NOT NULL,
	"target" double precision,
	"good_when" text DEFAULT 'above' NOT NULL,
	"warn_at" double precision,
	"alert_at" double precision,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallboard_tile_kind_check" CHECK ("wallboard_tile"."kind" in ('manual', 'column', 'overdue', 'label')),
	CONSTRAINT "wallboard_tile_good_when_check" CHECK ("wallboard_tile"."good_when" in ('above', 'below'))
);
--> statement-breakpoint
ALTER TABLE "wallboard" ADD CONSTRAINT "wallboard_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallboard" ADD CONSTRAINT "wallboard_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallboard" ADD CONSTRAINT "wallboard_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallboard_tile" ADD CONSTRAINT "wallboard_tile_wallboard_id_wallboard_id_fk" FOREIGN KEY ("wallboard_id") REFERENCES "public"."wallboard"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallboard_tile" ADD CONSTRAINT "wallboard_tile_column_id_column_id_fk" FOREIGN KEY ("column_id") REFERENCES "public"."column"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wallboard_projectId_idx" ON "wallboard" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "wallboard_workspaceId_idx" ON "wallboard" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "wallboard_ownerId_idx" ON "wallboard" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "wallboard_tile_wallboardId_idx" ON "wallboard_tile" USING btree ("wallboard_id","position");--> statement-breakpoint
CREATE INDEX "wallboard_tile_columnId_idx" ON "wallboard_tile" USING btree ("column_id");