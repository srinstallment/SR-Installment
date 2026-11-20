ALTER TABLE "devices" ADD COLUMN "offline_release_password_hash" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "offline_release_password_encrypted" text;--> statement-breakpoint
CREATE UNIQUE INDEX "devices_offline_release_password_hash_unique" ON "devices" USING btree ("offline_release_password_hash");