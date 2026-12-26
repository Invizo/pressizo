ALTER TABLE "ideas" ADD COLUMN "planned_on" date;--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "planned_exact" boolean DEFAULT false NOT NULL;