CREATE TABLE "settlement_versions" (
	"settlement_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"group_id" uuid NOT NULL,
	"from_member_id" uuid NOT NULL,
	"to_member_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"settled_on" date NOT NULL,
	"method" text,
	"note" text,
	"deleted" boolean DEFAULT false NOT NULL,
	"author_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlement_versions_pk" PRIMARY KEY("settlement_id","version"),
	CONSTRAINT "settlement_versions_id_version_group_uq" UNIQUE("settlement_id","version","group_id"),
	CONSTRAINT "settlement_versions_version_positive" CHECK ("settlement_versions"."version" >= 1),
	CONSTRAINT "settlement_versions_amount_range" CHECK (amount between 1 and 10000000000),
	CONSTRAINT "settlement_versions_two_people" CHECK ("settlement_versions"."from_member_id" <> "settlement_versions"."to_member_id"),
	CONSTRAINT "settlement_versions_settled_on_range" CHECK ("settlement_versions"."settled_on" >= date '2000-01-01'),
	CONSTRAINT "settlement_versions_method_valid" CHECK (method is null or method in ('cash', 'bank', 'jazzcash', 'easypaisa', 'other')),
	CONSTRAINT "settlement_versions_note_length" CHECK ("settlement_versions"."note" is null or char_length("settlement_versions"."note") between 1 and 100),
	CONSTRAINT "settlement_versions_first_not_deleted" CHECK (not ("settlement_versions"."deleted" and "settlement_versions"."version" = 1))
);
--> statement-breakpoint
CREATE TABLE "settlements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"group_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settlements_id_group_uq" UNIQUE("id","group_id")
);
--> statement-breakpoint
ALTER TABLE "ledger_events" DROP CONSTRAINT "ledger_events_kind_valid";--> statement-breakpoint
ALTER TABLE "ledger_events" ALTER COLUMN "expense_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_events" ADD COLUMN "settlement_id" uuid;--> statement-breakpoint
ALTER TABLE "settlement_versions" ADD CONSTRAINT "settlement_versions_settlement_fk" FOREIGN KEY ("settlement_id","group_id") REFERENCES "public"."settlements"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_versions" ADD CONSTRAINT "settlement_versions_from_fk" FOREIGN KEY ("from_member_id","group_id") REFERENCES "public"."group_members"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_versions" ADD CONSTRAINT "settlement_versions_to_fk" FOREIGN KEY ("to_member_id","group_id") REFERENCES "public"."group_members"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlement_versions" ADD CONSTRAINT "settlement_versions_author_fk" FOREIGN KEY ("author_member_id","group_id") REFERENCES "public"."group_members"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "settlement_versions_group_idx" ON "settlement_versions" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "settlements_group_idx" ON "settlements" USING btree ("group_id");--> statement-breakpoint
ALTER TABLE "ledger_events" ADD CONSTRAINT "ledger_events_settlement_version_fk" FOREIGN KEY ("settlement_id","version","group_id") REFERENCES "public"."settlement_versions"("settlement_id","version","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_events" ADD CONSTRAINT "ledger_events_settlement_version_uq" UNIQUE("settlement_id","version");--> statement-breakpoint
ALTER TABLE "ledger_events" ADD CONSTRAINT "ledger_events_one_subject" CHECK (("ledger_events"."expense_id" is null) <> ("ledger_events"."settlement_id" is null)
        and ("ledger_events"."kind" like 'expense.%') = ("ledger_events"."expense_id" is not null));--> statement-breakpoint
ALTER TABLE "ledger_events" ADD CONSTRAINT "ledger_events_kind_valid" CHECK (kind in ('expense.created', 'expense.revised', 'expense.deleted', 'settlement.recorded', 'settlement.revised', 'settlement.deleted'));