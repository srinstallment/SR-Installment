ALTER TABLE "customers" ADD COLUMN "father_name" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "guarantor_name" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "guarantor_father_name" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "guarantor_cnic" text;--> statement-breakpoint
ALTER TABLE "other_item_plans" ADD COLUMN "guarantor_name" text;--> statement-breakpoint
ALTER TABLE "other_item_plans" ADD COLUMN "guarantor_father_name" text;--> statement-breakpoint
ALTER TABLE "other_item_plans" ADD COLUMN "guarantor_cnic" text;