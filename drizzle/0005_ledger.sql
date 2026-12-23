CREATE TABLE "expense_splits" (
	"expense_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"weight" integer,
	CONSTRAINT "expense_splits_pk" PRIMARY KEY("expense_id","version","member_id"),
	CONSTRAINT "expense_splits_amount_range" CHECK (amount between 0 and 10000000000),
	CONSTRAINT "expense_splits_weight_positive" CHECK ("expense_splits"."weight" is null or "expense_splits"."weight" > 0)
);
--> statement-breakpoint
CREATE TABLE "expense_versions" (
	"expense_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"group_id" uuid NOT NULL,
	"description" text NOT NULL,
	"amount" bigint NOT NULL,
	"payer_member_id" uuid NOT NULL,
	"split_type" text NOT NULL,
	"spent_on" date NOT NULL,
	"deleted" boolean DEFAULT false NOT NULL,
	"author_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_versions_pk" PRIMARY KEY("expense_id","version"),
	CONSTRAINT "expense_versions_id_version_group_uq" UNIQUE("expense_id","version","group_id"),
	CONSTRAINT "expense_versions_version_positive" CHECK ("expense_versions"."version" >= 1),
	CONSTRAINT "expense_versions_amount_range" CHECK (amount between 1 and 10000000000),
	CONSTRAINT "expense_versions_description_length" CHECK (char_length(btrim("expense_versions"."description")) between 1 and 100),
	CONSTRAINT "expense_versions_split_type_valid" CHECK (split_type in ('equal', 'shares', 'percentages', 'exact')),
	CONSTRAINT "expense_versions_spent_on_range" CHECK ("expense_versions"."spent_on" >= date '2000-01-01'),
	CONSTRAINT "expense_versions_first_not_deleted" CHECK (not ("expense_versions"."deleted" and "expense_versions"."version" = 1))
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"group_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_id_group_uq" UNIQUE("id","group_id")
);
--> statement-breakpoint
CREATE TABLE "ledger_events" (
	"group_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"kind" text NOT NULL,
	"expense_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"actor_member_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_events_pk" PRIMARY KEY("group_id","seq"),
	CONSTRAINT "ledger_events_version_uq" UNIQUE("expense_id","version"),
	CONSTRAINT "ledger_events_kind_valid" CHECK (kind in ('expense.created', 'expense.revised', 'expense.deleted'))
);
--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "currency" text DEFAULT 'PKR' NOT NULL;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_id_group_uq" UNIQUE("id","group_id");--> statement-breakpoint
ALTER TABLE "expense_splits" ADD CONSTRAINT "expense_splits_version_fk" FOREIGN KEY ("expense_id","version","group_id") REFERENCES "public"."expense_versions"("expense_id","version","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_splits" ADD CONSTRAINT "expense_splits_member_fk" FOREIGN KEY ("member_id","group_id") REFERENCES "public"."group_members"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_versions" ADD CONSTRAINT "expense_versions_expense_fk" FOREIGN KEY ("expense_id","group_id") REFERENCES "public"."expenses"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_versions" ADD CONSTRAINT "expense_versions_payer_fk" FOREIGN KEY ("payer_member_id","group_id") REFERENCES "public"."group_members"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_versions" ADD CONSTRAINT "expense_versions_author_fk" FOREIGN KEY ("author_member_id","group_id") REFERENCES "public"."group_members"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_events" ADD CONSTRAINT "ledger_events_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_events" ADD CONSTRAINT "ledger_events_version_fk" FOREIGN KEY ("expense_id","version","group_id") REFERENCES "public"."expense_versions"("expense_id","version","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_events" ADD CONSTRAINT "ledger_events_actor_fk" FOREIGN KEY ("actor_member_id","group_id") REFERENCES "public"."group_members"("id","group_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_splits_group_idx" ON "expense_splits" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "expense_versions_group_idx" ON "expense_versions" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "expenses_group_idx" ON "expenses" USING btree ("group_id");--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_currency_valid" CHECK (currency in ('PKR', 'USD', 'EUR', 'GBP', 'AED', 'SAR', 'CAD', 'AUD'));
