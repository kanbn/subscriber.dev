CREATE TABLE "managed_audit" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"workspaceId" bigint NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"detail" text NOT NULL,
	CONSTRAINT "managed_audit_publicId_unique" UNIQUE("publicId")
);
--> statement-breakpoint
CREATE TABLE "managed_deliveries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"workspaceId" bigint NOT NULL,
	"environmentId" bigint NOT NULL,
	"runStepId" bigint,
	"recipient" text NOT NULL,
	"messageId" text,
	"feedback" text,
	"rejectedAt" timestamp with time zone,
	CONSTRAINT "managed_deliveries_publicId_unique" UNIQUE("publicId"),
	CONSTRAINT "managed_deliveries_runStepId_unique" UNIQUE("runStepId"),
	CONSTRAINT "managed_deliveries_messageId_unique" UNIQUE("messageId")
);
--> statement-breakpoint
CREATE TABLE "managed_domains" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"workspaceId" bigint NOT NULL,
	"environmentId" bigint NOT NULL,
	"domain" text NOT NULL,
	"fromEmail" text,
	"fromName" text,
	"replyTo" text,
	"records" jsonb,
	"dmarc" text,
	"verifiedAt" timestamp with time zone,
	"checkedAt" timestamp with time zone,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "managed_domains_publicId_unique" UNIQUE("publicId"),
	CONSTRAINT "managed_domains_environmentId_unique" UNIQUE("environmentId"),
	CONSTRAINT "managed_domains_domain_unique" UNIQUE("domain")
);
--> statement-breakpoint
CREATE TABLE "managed_plans" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"workspaceId" bigint NOT NULL,
	"monthlyLimit" integer NOT NULL,
	"paused" text,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "managed_plans_publicId_unique" UNIQUE("publicId"),
	CONSTRAINT "managed_plans_workspaceId_unique" UNIQUE("workspaceId")
);
--> statement-breakpoint
ALTER TABLE "managed_audit" ADD CONSTRAINT "managed_audit_workspaceId_workspaces_id_fk" FOREIGN KEY ("workspaceId") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_deliveries" ADD CONSTRAINT "managed_deliveries_workspaceId_workspaces_id_fk" FOREIGN KEY ("workspaceId") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_deliveries" ADD CONSTRAINT "managed_deliveries_environmentId_environments_id_fk" FOREIGN KEY ("environmentId") REFERENCES "public"."environments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_deliveries" ADD CONSTRAINT "managed_deliveries_runStepId_workflow_run_steps_id_fk" FOREIGN KEY ("runStepId") REFERENCES "public"."workflow_run_steps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_domains" ADD CONSTRAINT "managed_domains_workspaceId_workspaces_id_fk" FOREIGN KEY ("workspaceId") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_domains" ADD CONSTRAINT "managed_domains_environmentId_environments_id_fk" FOREIGN KEY ("environmentId") REFERENCES "public"."environments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_plans" ADD CONSTRAINT "managed_plans_workspaceId_workspaces_id_fk" FOREIGN KEY ("workspaceId") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "managed_workspace_history" ON "managed_audit" USING btree ("workspaceId","createdAt");--> statement-breakpoint
CREATE INDEX "managed_usage" ON "managed_deliveries" USING btree ("workspaceId","createdAt");--> statement-breakpoint
CREATE INDEX "managed_recipient" ON "managed_deliveries" USING btree ("workspaceId","recipient");