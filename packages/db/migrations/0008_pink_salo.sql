ALTER TABLE "dashboard" ADD COLUMN "overview_of" text;--> statement-breakpoint
ALTER TABLE "dashboard" ADD CONSTRAINT "dashboard_overview_of_unique" UNIQUE("overview_of");