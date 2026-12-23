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
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  pgSchema,
  pgTable,
  text,
  timestamp,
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

export const groups = pgTable(
  "groups",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    createdAt: timestamp(tz).notNull().defaultNow(),
  },
  (t) => [check("groups_name_length", sql`char_length(btrim(${t.name})) between 1 and 60`)],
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
