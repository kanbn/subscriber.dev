ALTER TYPE "public"."workflowBroadcastStatus" ADD VALUE 'draft' BEFORE 'pending';--> statement-breakpoint
CREATE TABLE "broadcast_dispatches" (
	"broadcastId" bigint PRIMARY KEY NOT NULL,
	"subscriberIds" jsonb NOT NULL,
	"enqueuedAt" timestamp
);
--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD COLUMN "updatedAt" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD COLUMN "deletedAt" timestamp;--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD COLUMN "deletedBy" bigint;--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD COLUMN "idempotencyKey" text;--> statement-breakpoint
ALTER TABLE "broadcast_dispatches" ADD CONSTRAINT "broadcast_dispatches_broadcastId_workflow_broadcasts_id_fk" FOREIGN KEY ("broadcastId") REFERENCES "public"."workflow_broadcasts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD CONSTRAINT "workflow_broadcasts_deletedBy_users_id_fk" FOREIGN KEY ("deletedBy") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD CONSTRAINT "broadcasts_environment_idempotency" UNIQUE("environmentId","idempotencyKey");