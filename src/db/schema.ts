/**
 * Database schema (Drizzle). Two Postgres schemas, two roles (ADR 0007/0008):
 *
 *   auth.*    Better Auth's tables. Only the hisaab_auth role can touch them.
 *   public.*  Domain tables. hisaab_app reads them through row-level security
 *             and writes through checked SECURITY DEFINER functions.
 *
 * Roles, RLS policies, functions and triggers are hand-written SQL in
 * drizzle/0002_*.sql: Drizzle describes the tables, SQL describes the rules.
 *
 * Column names are written out in snake_case for the auth tables, because
 * Better Auth's adapter addresses fields by their TypeScript key and the
 * database should still read like Postgres.
 */
import { sql } from "drizzle-orm";
import { CURRENCIES, type Currency } from "../domain/currency";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const tz = { withTimezone: true } as const;

/* ------------------------------------------------------------------ auth */

export const authSchema = pgSchema("auth");

export const user = authSchema.table("user", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", tz).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
});

export const session = authSchema.table(
  "session",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = authSchema.table(
  "account",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", tz),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", tz),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [index("account_user_id_idx").on(t.userId)],
);

export const verification = authSchema.table(
  "verification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", tz).notNull(),
    createdAt: timestamp("created_at", tz).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", tz).notNull().defaultNow(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const rateLimit = authSchema.table("rate_limit", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

/* ---------------------------------------------------------------- public */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export { CURRENCIES, type Currency };

export const groups = pgTable(
  "groups",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    currency: text().$type<Currency>().notNull().default("PKR"),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    check("groups_name_length", sql`char_length(btrim(${t.name})) between 1 and 60`),
    check(
      "groups_currency_valid",
      sql.raw(`currency in (${CURRENCIES.map((c) => `'${c}'`).join(", ")})`),
    ),
  ],
);

export const MEMBER_ROLES = ["admin", "member"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const groupMembers = pgTable(
  "group_members",
  {
    id: uuid().primaryKey().defaultRandom(),
    groupId: uuid()
      .notNull()
      .references(() => groups.id),
    /** Null for a ghost member: someone added by name who hasn't signed up. */
    userId: uuid().references(() => user.id, { onDelete: "set null" }),
    displayName: text().notNull(),
    role: text().$type<MemberRole>().notNull().default("member"),
    joinedAt: timestamp(tz).notNull().defaultNow(),
    /** Soft leave: ledger rows (M3) keep pointing at this member. */
    leftAt: timestamp(tz),
  },
  (t) => [
    check(
      "group_members_display_name_length",
      sql`char_length(btrim(${t.displayName})) between 1 and 40`,
    ),
    check("group_members_role_valid", sql`${t.role} in ('admin', 'member')`),
    check("group_members_ghost_is_member", sql`${t.userId} is not null or ${t.role} = 'member'`),
    uniqueIndex("group_members_group_user_uq")
      .on(t.groupId, t.userId)
      .where(sql`${t.userId} is not null`),
    // Target for composite foreign keys: "this member, in this group".
    unique("group_members_id_group_uq").on(t.id, t.groupId),
    index("group_members_group_idx").on(t.groupId),
    index("group_members_user_idx").on(t.userId),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: uuid().primaryKey().defaultRandom(),
    groupId: uuid()
      .notNull()
      .references(() => groups.id),
    /** SHA-256 of the link token. The token itself is never stored. */
    tokenHash: bytea().notNull().unique(),
    createdByMemberId: uuid()
      .notNull()
      .references(() => groupMembers.id),
    /** Set for an invite that lets someone claim a specific ghost member. */
    targetMemberId: uuid().references(() => groupMembers.id),
    maxUses: integer().notNull(),
    useCount: integer().notNull().default(0),
    expiresAt: timestamp(tz).notNull(),
    revokedAt: timestamp(tz),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    check("invites_token_hash_length", sql`octet_length(${t.tokenHash}) = 32`),
    check("invites_max_uses_range", sql`${t.maxUses} between 1 and 50`),
    check("invites_use_count_range", sql`${t.useCount} between 0 and ${t.maxUses}`),
    check("invites_target_single_use", sql`${t.targetMemberId} is null or ${t.maxUses} = 1`),
    index("invites_group_idx").on(t.groupId),
  ],
);

/* ---------------------------------------------------------------- ledger */
/*
 * ADR 0009. All four tables are INSERT-only: hisaab_app has no UPDATE or
 * DELETE, and a trigger (drizzle/0006_*.sql) refuses both even for the owner.
 * Composite foreign keys make "belongs to this group" a declarative fact:
 * a payer or split member from another group is rejected by Postgres itself.
 */

const money = (name?: string) =>
  name ? bigint(name, { mode: "number" }) : bigint({ mode: "number" });

/** Rs 10 crore in paisa; mirrors MAX_EXPENSE_PAISA in src/domain/splits.ts. */
const MAX_PAISA = 10_000_000_000;

export const SPLIT_TYPES = ["equal", "shares", "percentages", "exact"] as const;

export const expenses = pgTable(
  "expenses",
  {
    /** Chosen by the client: the idempotency key for a create. */
    id: uuid().primaryKey(),
    groupId: uuid()
      .notNull()
      .references(() => groups.id),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    unique("expenses_id_group_uq").on(t.id, t.groupId),
    index("expenses_group_idx").on(t.groupId),
  ],
);

export const expenseVersions = pgTable(
  "expense_versions",
  {
    expenseId: uuid().notNull(),
    version: integer().notNull(),
    groupId: uuid().notNull(),
    description: text().notNull(),
    amount: money().notNull(),
    payerMemberId: uuid().notNull(),
    splitType: text().$type<(typeof SPLIT_TYPES)[number]>().notNull(),
    spentOn: date({ mode: "string" }).notNull(),
    deleted: boolean().notNull().default(false),
    authorMemberId: uuid().notNull(),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "expense_versions_pk", columns: [t.expenseId, t.version] }),
    // Needed as a target by expense_splits' composite key.
    unique("expense_versions_id_version_group_uq").on(t.expenseId, t.version, t.groupId),
    foreignKey({
      name: "expense_versions_expense_fk",
      columns: [t.expenseId, t.groupId],
      foreignColumns: [expenses.id, expenses.groupId],
    }),
    foreignKey({
      name: "expense_versions_payer_fk",
      columns: [t.payerMemberId, t.groupId],
      foreignColumns: [groupMembers.id, groupMembers.groupId],
    }),
    foreignKey({
      name: "expense_versions_author_fk",
      columns: [t.authorMemberId, t.groupId],
      foreignColumns: [groupMembers.id, groupMembers.groupId],
    }),
    check("expense_versions_version_positive", sql`${t.version} >= 1`),
    check("expense_versions_amount_range", sql.raw(`amount between 1 and ${MAX_PAISA}`)),
    check(
      "expense_versions_description_length",
      sql`char_length(btrim(${t.description})) between 1 and 100`,
    ),
    check(
      "expense_versions_split_type_valid",
      sql.raw(`split_type in (${SPLIT_TYPES.map((s) => `'${s}'`).join(", ")})`),
    ),
    check("expense_versions_spent_on_range", sql`${t.spentOn} >= date '2000-01-01'`),
    check("expense_versions_first_not_deleted", sql`not (${t.deleted} and ${t.version} = 1)`),
    index("expense_versions_group_idx").on(t.groupId),
  ],
);

export const expenseSplits = pgTable(
  "expense_splits",
  {
    expenseId: uuid().notNull(),
    version: integer().notNull(),
    groupId: uuid().notNull(),
    memberId: uuid().notNull(),
    /** What this member owes for this version, in paisa. */
    amount: money().notNull(),
    /** The input that produced it: 1 for equal, shares, or basis points; null for exact. */
    weight: integer(),
  },
  (t) => [
    primaryKey({
      name: "expense_splits_pk",
      columns: [t.expenseId, t.version, t.memberId],
    }),
    foreignKey({
      name: "expense_splits_version_fk",
      columns: [t.expenseId, t.version, t.groupId],
      foreignColumns: [expenseVersions.expenseId, expenseVersions.version, expenseVersions.groupId],
    }),
    foreignKey({
      name: "expense_splits_member_fk",
      columns: [t.memberId, t.groupId],
      foreignColumns: [groupMembers.id, groupMembers.groupId],
    }),
    check("expense_splits_amount_range", sql.raw(`amount between 0 and ${MAX_PAISA}`)),
    check("expense_splits_weight_positive", sql`${t.weight} is null or ${t.weight} > 0`),
    index("expense_splits_group_idx").on(t.groupId),
  ],
);

/* ----------------------------------------------------------- settlements */
/*
 * ADR 0010. A payment between two members, in the same append-only shape as
 * expenses: a client-chosen id, then immutable versions. Rules in
 * drizzle/0008_*.sql.
 */

export const PAYMENT_METHODS = ["cash", "bank", "jazzcash", "easypaisa", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const settlements = pgTable(
  "settlements",
  {
    /** Chosen by the client: the idempotency key for recording a payment. */
    id: uuid().primaryKey(),
    groupId: uuid()
      .notNull()
      .references(() => groups.id),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    unique("settlements_id_group_uq").on(t.id, t.groupId),
    index("settlements_group_idx").on(t.groupId),
  ],
);

export const settlementVersions = pgTable(
  "settlement_versions",
  {
    settlementId: uuid().notNull(),
    version: integer().notNull(),
    groupId: uuid().notNull(),
    /** Who paid the money back. */
    fromMemberId: uuid().notNull(),
    /** Who received it. */
    toMemberId: uuid().notNull(),
    amount: money().notNull(),
    settledOn: date({ mode: "string" }).notNull(),
    method: text().$type<PaymentMethod>(),
    note: text(),
    deleted: boolean().notNull().default(false),
    authorMemberId: uuid().notNull(),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "settlement_versions_pk", columns: [t.settlementId, t.version] }),
    unique("settlement_versions_id_version_group_uq").on(t.settlementId, t.version, t.groupId),
    foreignKey({
      name: "settlement_versions_settlement_fk",
      columns: [t.settlementId, t.groupId],
      foreignColumns: [settlements.id, settlements.groupId],
    }),
    foreignKey({
      name: "settlement_versions_from_fk",
      columns: [t.fromMemberId, t.groupId],
      foreignColumns: [groupMembers.id, groupMembers.groupId],
    }),
    foreignKey({
      name: "settlement_versions_to_fk",
      columns: [t.toMemberId, t.groupId],
      foreignColumns: [groupMembers.id, groupMembers.groupId],
    }),
    foreignKey({
      name: "settlement_versions_author_fk",
      columns: [t.authorMemberId, t.groupId],
      foreignColumns: [groupMembers.id, groupMembers.groupId],
    }),
    check("settlement_versions_version_positive", sql`${t.version} >= 1`),
    check("settlement_versions_amount_range", sql.raw(`amount between 1 and ${MAX_PAISA}`)),
    check("settlement_versions_two_people", sql`${t.fromMemberId} <> ${t.toMemberId}`),
    check("settlement_versions_settled_on_range", sql`${t.settledOn} >= date '2000-01-01'`),
    check(
      "settlement_versions_method_valid",
      sql.raw(`method is null or method in (${PAYMENT_METHODS.map((m) => `'${m}'`).join(", ")})`),
    ),
    check(
      "settlement_versions_note_length",
      sql`${t.note} is null or char_length(${t.note}) between 1 and 100`,
    ),
    check("settlement_versions_first_not_deleted", sql`not (${t.deleted} and ${t.version} = 1)`),
    index("settlement_versions_group_idx").on(t.groupId),
  ],
);

export const LEDGER_EVENT_KINDS = [
  "expense.created",
  "expense.revised",
  "expense.deleted",
  "settlement.recorded",
  "settlement.revised",
  "settlement.deleted",
] as const;

/**
 * One row per change, numbered gaplessly per group. `seq` is assigned by a
 * trigger from internal.group_counters (row-locked), never by the writer.
 * M6's sync pulls "events after seq N" per group. Each event points at
 * exactly one expense version or exactly one settlement version.
 */
export const ledgerEvents = pgTable(
  "ledger_events",
  {
    groupId: uuid()
      .notNull()
      .references(() => groups.id),
    seq: bigint({ mode: "number" }).notNull(),
    kind: text().$type<(typeof LEDGER_EVENT_KINDS)[number]>().notNull(),
    expenseId: uuid(),
    settlementId: uuid(),
    version: integer().notNull(),
    actorMemberId: uuid().notNull(),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "ledger_events_pk", columns: [t.groupId, t.seq] }),
    unique("ledger_events_version_uq").on(t.expenseId, t.version),
    unique("ledger_events_settlement_version_uq").on(t.settlementId, t.version),
    foreignKey({
      name: "ledger_events_version_fk",
      columns: [t.expenseId, t.version, t.groupId],
      foreignColumns: [expenseVersions.expenseId, expenseVersions.version, expenseVersions.groupId],
    }),
    foreignKey({
      name: "ledger_events_settlement_version_fk",
      columns: [t.settlementId, t.version, t.groupId],
      foreignColumns: [
        settlementVersions.settlementId,
        settlementVersions.version,
        settlementVersions.groupId,
      ],
    }),
    foreignKey({
      name: "ledger_events_actor_fk",
      columns: [t.actorMemberId, t.groupId],
      foreignColumns: [groupMembers.id, groupMembers.groupId],
    }),
    check(
      "ledger_events_kind_valid",
      sql.raw(`kind in (${LEDGER_EVENT_KINDS.map((k) => `'${k}'`).join(", ")})`),
    ),
    check(
      "ledger_events_one_subject",
      sql`(${t.expenseId} is null) <> (${t.settlementId} is null)
        and (${t.kind} like 'expense.%') = (${t.expenseId} is not null)`,
    ),
  ],
);
