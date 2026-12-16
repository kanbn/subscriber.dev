CREATE TABLE "broadcast_setup_failures" (
	"broadcastId" bigint NOT NULL,
	"subscriberId" bigint NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "broadcast_setup_failures_broadcastId_subscriberId_pk" PRIMARY KEY("broadcastId","subscriberId")
);
--> statement-breakpoint
ALTER TABLE "workflow_broadcasts" ADD COLUMN "setupFailedCount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workflow_run_steps" ADD COLUMN "deliveryToken" text;--> statement-breakpoint
ALTER TABLE "broadcast_setup_failures" ADD CONSTRAINT "broadcast_setup_failures_broadcastId_workflow_broadcasts_id_fk" FOREIGN KEY ("broadcastId") REFERENCES "public"."workflow_broadcasts"("id") ON DELETE cascade ON UPDATE no action;