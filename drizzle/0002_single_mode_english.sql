ALTER TABLE "remittances" ALTER COLUMN "kind" SET DEFAULT 'salary';--> statement-breakpoint
ALTER TABLE "families" DROP COLUMN "mode";--> statement-breakpoint
DROP TYPE "public"."family_mode";