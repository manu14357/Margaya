CREATE TABLE "shared_device_session" (
	"session_id" text PRIMARY KEY NOT NULL,
	"device_id" text NOT NULL,
	"user_id" text NOT NULL,
	"workspace_id" text NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_device_settings" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"pin_required" boolean DEFAULT false NOT NULL,
	"idle_minutes" integer DEFAULT 2 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shared_device" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"location" text,
	"project_ids" jsonb,
	"secret_hash" text,
	"setup_code_hash" text,
	"setup_expires_at" timestamp with time zone,
	"created_by" text,
	"enrolled_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_device_secret_hash_unique" UNIQUE("secret_hash"),
	CONSTRAINT "shared_device_setup_code_hash_unique" UNIQUE("setup_code_hash")
);
--> statement-breakpoint
CREATE TABLE "user_device_pin" (
	"user_id" text PRIMARY KEY NOT NULL,
	"pin_hash" text NOT NULL,
	"badge_code_hash" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shared_device_session" ADD CONSTRAINT "shared_device_session_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_device_session" ADD CONSTRAINT "shared_device_session_device_id_shared_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."shared_device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_device_session" ADD CONSTRAINT "shared_device_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_device_session" ADD CONSTRAINT "shared_device_session_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_device_settings" ADD CONSTRAINT "shared_device_settings_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_device" ADD CONSTRAINT "shared_device_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_device" ADD CONSTRAINT "shared_device_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_device_pin" ADD CONSTRAINT "user_device_pin_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shared_device_session_deviceId_idx" ON "shared_device_session" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "shared_device_session_userId_idx" ON "shared_device_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "shared_device_workspaceId_idx" ON "shared_device" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "user_device_pin_badgeCodeHash_idx" ON "user_device_pin" USING btree ("badge_code_hash");