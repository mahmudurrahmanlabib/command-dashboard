CREATE TABLE "person_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"created_in_ui" boolean DEFAULT false NOT NULL,
	"profile_in_ui" boolean DEFAULT false NOT NULL,
	"access_in_ui" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connection" ADD COLUMN "managed_in_ui" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "created_in_ui" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "details_in_ui" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "members_in_ui" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "person_settings" ADD CONSTRAINT "person_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;