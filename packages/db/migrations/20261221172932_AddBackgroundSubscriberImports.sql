CREATE TABLE "import_object_cleanup" (
	"publicId" text PRIMARY KEY NOT NULL,
	"retryAt" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriber_import_rows" (
	"importId" bigint NOT NULL,
	"line" integer NOT NULL,
	"data" jsonb NOT NULL,
	"expected" text,
	"revision" text,
	"error" text,
	CONSTRAINT "subscriber_import_rows_importId_line_pk" PRIMARY KEY("importId","line")
);
--> statement-breakpoint
CREATE TABLE "subscriber_imports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"environmentId" bigint NOT NULL,
	"createdBy" bigint,
	"filename" text NOT NULL,
	"size" integer NOT NULL,
	"fields" jsonb NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"invalid" integer DEFAULT 0 NOT NULL,
	"created" integer DEFAULT 0 NOT NULL,
	"optedIn" integer DEFAULT 0 NOT NULL,
	"optOuts" integer DEFAULT 0 NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"processed" integer DEFAULT 0 NOT NULL,
	"cursor" integer DEFAULT 0 NOT NULL,
	"message" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"expiresAt" timestamp with time zone DEFAULT now() + interval '24 hours' NOT NULL,
	"cleanedAt" timestamp with time zone,
	CONSTRAINT "subscriber_imports_publicId_unique" UNIQUE("publicId")
);
--> statement-breakpoint
ALTER TABLE "subscriber_import_rows" ADD CONSTRAINT "subscriber_import_rows_importId_subscriber_imports_id_fk" FOREIGN KEY ("importId") REFERENCES "public"."subscriber_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriber_imports" ADD CONSTRAINT "subscriber_imports_environmentId_environments_id_fk" FOREIGN KEY ("environmentId") REFERENCES "public"."environments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriber_imports" ADD CONSTRAINT "subscriber_imports_createdBy_users_id_fk" FOREIGN KEY ("createdBy") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_object_cleanup_due" ON "import_object_cleanup" USING btree ("retryAt");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriber_imports_active" ON "subscriber_imports" USING btree ("environmentId") WHERE status in ('uploading','checking','ready','importing');--> statement-breakpoint
CREATE INDEX "subscriber_imports_history" ON "subscriber_imports" USING btree ("environmentId","createdAt");--> statement-breakpoint
CREATE INDEX "subscriber_imports_cleanup" ON "subscriber_imports" USING btree ("expiresAt") WHERE "cleanedAt" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "subscribers_environment_email_lower" ON "subscribers" USING btree ("environmentId",lower("email")) WHERE "subscribers"."deletedAt" is null;