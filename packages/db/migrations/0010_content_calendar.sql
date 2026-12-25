CREATE TABLE "content_item" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"type" text DEFAULT 'post' NOT NULL,
	"title" text NOT NULL,
	"brand" text,
	"format" text,
	"date" text,
	"stage" text DEFAULT 'todo' NOT NULL,
	"assignee" text,
	"brief" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"external_id" text,
	"source" "actor_via" DEFAULT 'ui' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_post" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"platform" text NOT NULL,
	"time" text,
	"text" text DEFAULT '' NOT NULL,
	"media" text,
	"note" text,
	"link" text,
	"who" text,
	"status" text DEFAULT 'todo' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_version" (
	"id" text PRIMARY KEY NOT NULL,
	"item_id" text NOT NULL,
	"revision" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"replaced_by_user_id" text,
	"replaced_via" "actor_via" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "content_item" ADD CONSTRAINT "content_item_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_post" ADD CONSTRAINT "content_post_item_id_content_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_version" ADD CONSTRAINT "content_version_item_id_content_item_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."content_item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_version" ADD CONSTRAINT "content_version_replaced_by_user_id_user_id_fk" FOREIGN KEY ("replaced_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_item_org_date_idx" ON "content_item" USING btree ("organization_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "content_item_external_uq" ON "content_item" USING btree ("organization_id","external_id");--> statement-breakpoint
CREATE INDEX "content_post_item_idx" ON "content_post" USING btree ("item_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "content_version_item_revision_uq" ON "content_version" USING btree ("item_id","revision");