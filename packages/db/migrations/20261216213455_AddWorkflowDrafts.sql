ALTER TYPE "public"."workflowStatus" ADD VALUE 'draft';--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "draftRevision" integer DEFAULT 0 NOT NULL;