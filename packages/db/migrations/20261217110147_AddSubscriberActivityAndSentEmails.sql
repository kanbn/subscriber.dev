CREATE TABLE "removed_subscriber_tags" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"subscriberId" bigint NOT NULL,
	"tag" varchar(100) NOT NULL,
	"addedAt" timestamp NOT NULL,
	"removedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "removed_subscriber_tags_publicId_unique" UNIQUE("publicId")
);
--> statement-breakpoint
CREATE TABLE "sent_emails" (
	"runStepId" bigint PRIMARY KEY NOT NULL,
	"encryptedSubject" text NOT NULL,
	"encryptedHtml" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "removed_subscriber_tags" ADD CONSTRAINT "removed_subscriber_tags_subscriberId_subscribers_id_fk" FOREIGN KEY ("subscriberId") REFERENCES "public"."subscribers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sent_emails" ADD CONSTRAINT "sent_emails_runStepId_workflow_run_steps_id_fk" FOREIGN KEY ("runStepId") REFERENCES "public"."workflow_run_steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "removed_subscriber_tags_subscriberId_idx" ON "removed_subscriber_tags" USING btree ("subscriberId");