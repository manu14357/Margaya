ALTER TABLE "workspace_ai_setting" ADD COLUMN "allowed_providers" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD COLUMN "allowed_models" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD COLUMN "data_routes" jsonb;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD COLUMN "run_retention_days" integer;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD COLUMN "prompt_retention_days" integer;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD COLUMN "conversation_retention_days" integer;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD COLUMN "prompts_cleared_to" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_ai_setting" ADD CONSTRAINT "workspace_ai_setting_retention_check" CHECK (("workspace_ai_setting"."run_retention_days" is null or "workspace_ai_setting"."run_retention_days" >= 1) and ("workspace_ai_setting"."prompt_retention_days" is null or "workspace_ai_setting"."prompt_retention_days" >= 1) and ("workspace_ai_setting"."conversation_retention_days" is null or "workspace_ai_setting"."conversation_retention_days" >= 1));
