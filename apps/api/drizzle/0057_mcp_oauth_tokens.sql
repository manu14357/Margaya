CREATE TABLE "mcp_oauth_grant" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text,
	"client_host" text,
	"resource" text NOT NULL,
	"scope" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "mcp_oauth_grant_resource_check" CHECK ("mcp_oauth_grant"."resource" in ('mcp', 'a2a'))
);
--> statement-breakpoint
CREATE TABLE "mcp_oauth_token" (
	"id" text PRIMARY KEY NOT NULL,
	"grant_id" text NOT NULL,
	"kind" text NOT NULL,
	"token_hash" text NOT NULL,
	"scope" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_oauth_token_kind_check" CHECK ("mcp_oauth_token"."kind" in ('access', 'refresh'))
);
--> statement-breakpoint
ALTER TABLE "mcp_oauth_grant" ADD CONSTRAINT "mcp_oauth_grant_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "mcp_oauth_token" ADD CONSTRAINT "mcp_oauth_token_grant_id_mcp_oauth_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."mcp_oauth_grant"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "mcp_oauth_grant_user_id_idx" ON "mcp_oauth_grant" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mcp_oauth_grant_expires_at_idx" ON "mcp_oauth_grant" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_token_token_hash_uidx" ON "mcp_oauth_token" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_token_grant_id_idx" ON "mcp_oauth_token" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "mcp_oauth_token_expires_at_idx" ON "mcp_oauth_token" USING btree ("expires_at");