-- Text search in the activity log. pg_trgm comes with Postgres, and the owner of a database may switch it on.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX "activity_log_app_idx" ON "activity_log" USING btree ("app_slug","at");--> statement-breakpoint
CREATE INDEX "activity_log_app_member_idx" ON "activity_log" USING btree ("app_slug","member_id","at");--> statement-breakpoint
CREATE INDEX "activity_log_app_action_idx" ON "activity_log" USING btree ("app_slug","action","at");--> statement-breakpoint
CREATE INDEX "activity_log_target_idx" ON "activity_log" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "activity_log_words_idx" ON "activity_log" USING gin (((coalesce("target_label", '') || ' ' || coalesce("actor_name", '') || ' ' || coalesce("actor_email", '') || ' ' || coalesce("ip", ''))) gin_trgm_ops);