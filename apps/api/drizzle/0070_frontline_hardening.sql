CREATE INDEX "inspection_amendment_userId_idx" ON "inspection_amendment" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "inspection_answer_answeredBy_idx" ON "inspection_answer" USING btree ("answered_by");--> statement-breakpoint
CREATE INDEX "inspection_run_signOffBy_idx" ON "inspection_run" USING btree ("sign_off_by");--> statement-breakpoint
CREATE INDEX "inspection_run_createdBy_idx" ON "inspection_run" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "task_approval_approver_userId_idx" ON "task_approval_approver" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "intake_form" ADD CONSTRAINT "intake_form_photo_field_check" CHECK ("intake_form"."photo_field" in ('off', 'optional', 'required'));