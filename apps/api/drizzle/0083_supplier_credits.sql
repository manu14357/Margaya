ALTER TABLE "supplier_bill_line" ADD COLUMN "credit_reason" text;--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD COLUMN "kind" text DEFAULT 'bill' NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD COLUMN "credited_bill_id" text;--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD COLUMN "supplier_return_id" text;--> statement-breakpoint
ALTER TABLE "task_approval_request" ADD COLUMN "policy_id" text;--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_credited_bill_id_supplier_bill_id_fk" FOREIGN KEY ("credited_bill_id") REFERENCES "public"."supplier_bill"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_supplier_return_id_supplier_return_id_fk" FOREIGN KEY ("supplier_return_id") REFERENCES "public"."supplier_return"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "task_approval_request" ADD CONSTRAINT "task_approval_request_policy_id_approval_policy_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."approval_policy"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "supplier_bill_creditedBillId_idx" ON "supplier_bill" USING btree ("credited_bill_id");--> statement-breakpoint
CREATE INDEX "supplier_bill_supplierReturnId_idx" ON "supplier_bill" USING btree ("supplier_return_id");--> statement-breakpoint
CREATE INDEX "task_approval_request_policyId_idx" ON "task_approval_request" USING btree ("policy_id");--> statement-breakpoint
ALTER TABLE "supplier_bill_line" ADD CONSTRAINT "supplier_bill_line_credit_reason_check" CHECK ("supplier_bill_line"."credit_reason" is null or "supplier_bill_line"."credit_reason" in ('returned', 'not_received', 'price', 'fee'));--> statement-breakpoint
ALTER TABLE "supplier_bill" ADD CONSTRAINT "supplier_bill_kind_check" CHECK ("supplier_bill"."kind" in ('bill', 'credit') and ("supplier_bill"."kind" = 'credit' or ("supplier_bill"."credited_bill_id" is null and "supplier_bill"."supplier_return_id" is null)));