ALTER TABLE "inspection_run" ADD COLUMN "asset_id" text;--> statement-breakpoint
ALTER TABLE "inspection_run" ADD CONSTRAINT "inspection_run_asset_id_register_item_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."register_item"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_run_assetId_idx" ON "inspection_run" USING btree ("asset_id");