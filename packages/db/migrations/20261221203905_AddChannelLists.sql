CREATE TABLE "list_dispatches" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"eventId" bigint NOT NULL,
	"triggerId" bigint NOT NULL,
	"retryAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "list_dispatches_publicId_unique" UNIQUE("publicId"),
	CONSTRAINT "list_dispatch_event_trigger" UNIQUE("eventId","triggerId")
);
--> statement-breakpoint
CREATE TABLE "list_subscription_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"listId" bigint NOT NULL,
	"subscriberId" bigint NOT NULL,
	"channel" text NOT NULL,
	"subscribed" boolean NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "list_subscription_events_publicId_unique" UNIQUE("publicId")
);
--> statement-breakpoint
CREATE TABLE "list_subscriptions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"listId" bigint NOT NULL,
	"subscriberId" bigint NOT NULL,
	"channel" text NOT NULL,
	"subscribed" boolean NOT NULL,
	"revision" text NOT NULL,
	CONSTRAINT "list_subscriptions_publicId_unique" UNIQUE("publicId"),
	CONSTRAINT "subscription_identity" UNIQUE("listId","subscriberId","channel")
);
--> statement-breakpoint
CREATE TABLE "lists" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"publicId" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"environmentId" bigint NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" varchar(500) DEFAULT '' NOT NULL,
	"visible" boolean DEFAULT true NOT NULL,
	"archivedAt" timestamp with time zone,
	CONSTRAINT "lists_publicId_unique" UNIQUE("publicId")
);
--> statement-breakpoint
ALTER TABLE "subscriber_imports" ADD COLUMN "listId" text;--> statement-breakpoint
ALTER TABLE "list_dispatches" ADD CONSTRAINT "list_dispatches_eventId_list_subscription_events_id_fk" FOREIGN KEY ("eventId") REFERENCES "public"."list_subscription_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_dispatches" ADD CONSTRAINT "list_dispatches_triggerId_workflow_triggers_id_fk" FOREIGN KEY ("triggerId") REFERENCES "public"."workflow_triggers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_subscription_events" ADD CONSTRAINT "list_subscription_events_listId_lists_id_fk" FOREIGN KEY ("listId") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_subscription_events" ADD CONSTRAINT "list_subscription_events_subscriberId_subscribers_id_fk" FOREIGN KEY ("subscriberId") REFERENCES "public"."subscribers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_subscriptions" ADD CONSTRAINT "list_subscriptions_listId_lists_id_fk" FOREIGN KEY ("listId") REFERENCES "public"."lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_subscriptions" ADD CONSTRAINT "list_subscriptions_subscriberId_subscribers_id_fk" FOREIGN KEY ("subscriberId") REFERENCES "public"."subscribers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lists" ADD CONSTRAINT "lists_environmentId_environments_id_fk" FOREIGN KEY ("environmentId") REFERENCES "public"."environments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "list_dispatch_retry" ON "list_dispatches" USING btree ("retryAt");--> statement-breakpoint
CREATE INDEX "subscription_history" ON "list_subscription_events" USING btree ("subscriberId","createdAt");--> statement-breakpoint
CREATE INDEX "subscriber_lists" ON "list_subscriptions" USING btree ("subscriberId");--> statement-breakpoint
CREATE UNIQUE INDEX "list_name" ON "lists" USING btree ("environmentId",lower("name")) WHERE "lists"."archivedAt" is null;