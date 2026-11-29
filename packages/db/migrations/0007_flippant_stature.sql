ALTER TYPE "public"."resource_type" ADD VALUE 'agent';--> statement-breakpoint
CREATE TABLE "activity_item" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text,
	"product_id" text,
	"resource_id" text,
	"connection_id" text,
	"external_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"url" text,
	"actor" text,
	"amount" double precision,
	"currency" text,
	"sensitive" boolean DEFAULT false NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_model" (
	"id" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL,
	"external_id" text NOT NULL,
	"display_name" text,
	"owned_by" text,
	"context_window" integer,
	"max_output_tokens" integer,
	"provider_created_at" timestamp with time zone,
	"capabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar" (
	"id" text PRIMARY KEY NOT NULL,
	"connection_id" text NOT NULL,
	"organization_id" text,
	"external_id" text NOT NULL,
	"kind" text DEFAULT 'calendar' NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"color" text,
	"time_zone" text,
	"is_primary" boolean DEFAULT false NOT NULL,
	"access_role" text DEFAULT 'reader' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"included" boolean DEFAULT true NOT NULL,
	"color_override" text,
	"category" text,
	"context_organization_id" text,
	"context_product_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_event" (
	"id" text PRIMARY KEY NOT NULL,
	"calendar_id" text NOT NULL,
	"connection_id" text NOT NULL,
	"organization_id" text,
	"external_id" text NOT NULL,
	"ical_uid" text,
	"series_id" text,
	"source" text DEFAULT 'event' NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"location" text,
	"html_url" text,
	"meeting_url" text,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"all_day" boolean DEFAULT false NOT NULL,
	"start_date" text,
	"end_date" text,
	"time_zone" text,
	"busy" boolean DEFAULT true NOT NULL,
	"organizer_email" text,
	"organizer_name" text,
	"attendees" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attendee_count" integer DEFAULT 0 NOT NULL,
	"self_response" text,
	"context_organization_id" text,
	"context_product_id" text,
	"category" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"provider_updated_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard_share" (
	"id" text PRIMARY KEY NOT NULL,
	"dashboard_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"label" text,
	"allow_embed" boolean DEFAULT false NOT NULL,
	"include_financial" boolean DEFAULT false NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	CONSTRAINT "dashboard_share_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "metric_point" (
	"series_id" text NOT NULL,
	"day" timestamp with time zone NOT NULL,
	"value" double precision NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metric_point_series_id_day_pk" PRIMARY KEY("series_id","day")
);
--> statement-breakpoint
CREATE TABLE "metric_series" (
	"id" text PRIMARY KEY NOT NULL,
	"series_key" text NOT NULL,
	"organization_id" text,
	"product_id" text,
	"key" text NOT NULL,
	"dimension" text DEFAULT '' NOT NULL,
	"label" text,
	"unit" text NOT NULL,
	"currency" text,
	"sensitive" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"connection_id" text,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metric_series_series_key_unique" UNIQUE("series_key")
);
--> statement-breakpoint
CREATE TABLE "oauth_state" (
	"id" text PRIMARY KEY NOT NULL,
	"state_hash" text NOT NULL,
	"provider" text NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" text,
	"product_id" text,
	"connection_id" text,
	"name" text,
	"code_verifier_ciphertext" text NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "oauth_state_state_hash_unique" UNIQUE("state_hash")
);
--> statement-breakpoint
ALTER TABLE "connection" ALTER COLUMN "provider" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "connection" ADD COLUMN "product_id" text;--> statement-breakpoint
ALTER TABLE "connection" ADD COLUMN "created_by_user_id" text;--> statement-breakpoint
ALTER TABLE "connection" ADD COLUMN "last_sync_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "connection" ADD COLUMN "last_sync_duration_ms" integer;--> statement-breakpoint
ALTER TABLE "connection" ADD COLUMN "state" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "business" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "activity_item" ADD CONSTRAINT "activity_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_item" ADD CONSTRAINT "activity_item_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_item" ADD CONSTRAINT "activity_item_resource_id_resource_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resource"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_item" ADD CONSTRAINT "activity_item_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_model" ADD CONSTRAINT "ai_model_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar" ADD CONSTRAINT "calendar_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar" ADD CONSTRAINT "calendar_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar" ADD CONSTRAINT "calendar_context_organization_id_organization_id_fk" FOREIGN KEY ("context_organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar" ADD CONSTRAINT "calendar_context_product_id_product_id_fk" FOREIGN KEY ("context_product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event" ADD CONSTRAINT "calendar_event_calendar_id_calendar_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."calendar"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event" ADD CONSTRAINT "calendar_event_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event" ADD CONSTRAINT "calendar_event_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event" ADD CONSTRAINT "calendar_event_context_organization_id_organization_id_fk" FOREIGN KEY ("context_organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_event" ADD CONSTRAINT "calendar_event_context_product_id_product_id_fk" FOREIGN KEY ("context_product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_share" ADD CONSTRAINT "dashboard_share_dashboard_id_dashboard_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "public"."dashboard"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_share" ADD CONSTRAINT "dashboard_share_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_point" ADD CONSTRAINT "metric_point_series_id_metric_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."metric_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_series" ADD CONSTRAINT "metric_series_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_series" ADD CONSTRAINT "metric_series_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_series" ADD CONSTRAINT "metric_series_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metric_series" ADD CONSTRAINT "metric_series_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_state" ADD CONSTRAINT "oauth_state_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_state" ADD CONSTRAINT "oauth_state_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_state" ADD CONSTRAINT "oauth_state_connection_id_connection_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connection"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activity_connection_external_uq" ON "activity_item" USING btree ("connection_id","external_id");--> statement-breakpoint
CREATE INDEX "activity_org_at_idx" ON "activity_item" USING btree ("organization_id","occurred_at");--> statement-breakpoint
CREATE INDEX "activity_resource_idx" ON "activity_item" USING btree ("resource_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_model_connection_external_uq" ON "ai_model" USING btree ("connection_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_connection_external_uq" ON "calendar" USING btree ("connection_id","external_id");--> statement-breakpoint
CREATE INDEX "calendar_org_idx" ON "calendar" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_event_calendar_external_uq" ON "calendar_event" USING btree ("calendar_id","external_id");--> statement-breakpoint
CREATE INDEX "calendar_event_org_start_idx" ON "calendar_event" USING btree ("organization_id","starts_at");--> statement-breakpoint
CREATE INDEX "calendar_event_connection_start_idx" ON "calendar_event" USING btree ("connection_id","starts_at");--> statement-breakpoint
CREATE INDEX "calendar_event_ical_idx" ON "calendar_event" USING btree ("ical_uid");--> statement-breakpoint
CREATE INDEX "dashboard_share_dashboard_idx" ON "dashboard_share" USING btree ("dashboard_id");--> statement-breakpoint
CREATE INDEX "metric_series_org_key_idx" ON "metric_series" USING btree ("organization_id","key");--> statement-breakpoint
CREATE INDEX "metric_series_connection_idx" ON "metric_series" USING btree ("connection_id");--> statement-breakpoint
ALTER TABLE "connection" ADD CONSTRAINT "connection_product_id_product_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."product"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connection" ADD CONSTRAINT "connection_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
DROP TYPE "public"."connection_provider";