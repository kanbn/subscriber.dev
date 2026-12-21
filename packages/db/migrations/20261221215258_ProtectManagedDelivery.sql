CREATE TABLE "managed_cleanup" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"grant" text NOT NULL,
	"domain" text NOT NULL,
	"workspace" text NOT NULL,
	"actor" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"retryAt" timestamp with time zone DEFAULT now() NOT NULL,
	"completedAt" timestamp with time zone,
	"lastError" text,
	CONSTRAINT "managed_cleanup_publicId_unique" UNIQUE("publicId"),
	CONSTRAINT "managed_cleanup_grant_unique" UNIQUE("grant")
);
--> statement-breakpoint
CREATE TABLE "managed_holds" (
	"workspaceId" bigint NOT NULL,
	"broadcastId" bigint NOT NULL,
	"subscriberId" bigint NOT NULL,
	CONSTRAINT "managed_holds_broadcastId_subscriberId_pk" PRIMARY KEY("broadcastId","subscriberId")
);
--> statement-breakpoint
CREATE TABLE "managed_throttle" (
	"scope" text PRIMARY KEY NOT NULL,
	"nextAt" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "managed_domains" ADD COLUMN "checkErrorAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "managed_holds" ADD CONSTRAINT "managed_holds_workspaceId_workspaces_id_fk" FOREIGN KEY ("workspaceId") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_holds" ADD CONSTRAINT "managed_holds_broadcastId_workflow_broadcasts_id_fk" FOREIGN KEY ("broadcastId") REFERENCES "public"."workflow_broadcasts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "managed_cleanup_due" ON "managed_cleanup" USING btree ("completedAt","retryAt");--> statement-breakpoint
CREATE INDEX "managed_held" ON "managed_holds" USING btree ("workspaceId");