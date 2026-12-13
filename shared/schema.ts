import { sql } from "drizzle-orm";
import { pgTable, text, varchar, serial, integer, timestamp, boolean, jsonb, index, uniqueIndex, primaryKey, check, type AnyPgColumn } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// ─── Player Profiles ──────────────────────────────────────────────────────────
export const playerProfiles = pgTable("player_profiles", {
  id:                   text("id").primaryKey(),
  referralCode:         varchar("referral_code", { length: 16 }).notNull()
    .default(sql`upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16))`).unique(),
  // Signup attribution is immutable once the referral relationship is created.
  referredByPlayerId:   text("referred_by_player_id").references((): AnyPgColumn => playerProfiles.id, { onDelete: "set null" }),
  displayName:          text("display_name").notNull().default("Guest"),
  chipBalance:          integer("chip_balance").notNull().default(1000),
  stripes:              integer("stripes").notNull().default(0),
  activeTableId:        text("active_table_id"),
  activeSeatId:         text("active_seat_id"),
  activeModeId:         text("active_mode_id"),
  handsPlayed:          integer("hands_played").notNull().default(0),
  handsPlayedBadugi:    integer("hands_played_badugi").notNull().default(0),
  handsPlayedFlushedUp: integer("hands_played_flushed_up").notNull().default(0),
  handsPlayedLadyLuck:  integer("hands_played_lady_luck").notNull().default(0),
  handsPlayedBoxChevy:  integer("hands_played_box_chevy").notNull().default(0),
  handsPlayedDead7:     integer("hands_played_dead7").notNull().default(0),
  handsPlayed1535:      integer("hands_played_1535").notNull().default(0),
  handsPlayedSuits:     integer("hands_played_suits").notNull().default(0),
  handsWon:             integer("hands_won").notNull().default(0),
  // Mode Mastery (Dot P1): per-mode wins, mirrors hands_played_*. Badugi is
  // seeded from xp_badugis_won in sql/p1_mastery_wins.sql; other modes had
  // no historical per-mode win counter and accrue from deploy.
  handsWonBadugi:       integer("hands_won_badugi").notNull().default(0),
  handsWonFlushedUp:    integer("hands_won_flushed_up").notNull().default(0),
  handsWonLadyLuck:     integer("hands_won_lady_luck").notNull().default(0),
  handsWonBoxChevy:     integer("hands_won_box_chevy").notNull().default(0),
  xp:                   integer("xp").notNull().default(0),
  xpBackfilled:         boolean("xp_backfilled").notNull().default(false),
  xpAchievementsBackfilled: boolean("xp_achievements_backfilled").notNull().default(false),
  xpWinStreak:          integer("xp_win_streak").notNull().default(0),
  xpLossStreak:         integer("xp_loss_streak").notNull().default(0),
  xpBiggestPot:         integer("xp_biggest_pot").notNull().default(0),
  xpBadugisWon:         integer("xp_badugis_won").notNull().default(0),
  xpModesPlayed:        jsonb("xp_modes_played").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  // Dot P0 WS3: tutorial completion per mode, server-persisted (mirrors xp_modes_played).
  tutorialsCompleted:   jsonb("tutorials_completed").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  xpAchievements:       jsonb("xp_achievements").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  lastHourlyRewardAt:   timestamp("last_hourly_reward_at"),
  lastRescueClaimAt:    timestamp("last_rescue_claim_at"),   // Broke rescue (Batch 2): 24h cooldown anchor, mirrors last_hourly_reward_at
  // Daily reward tracking: both columns exist in production (Q3-verified) but were previously missing from this schema.
  lastDailyRewardAt:    timestamp("last_daily_reward_at"),
  dailyRewardStreak:    integer("daily_reward_streak").notNull().default(0),
  lastActivityAt:       timestamp("last_activity_at"),
  hasRated:             boolean("has_rated").notNull().default(false),
  lastReviewPromptAt:   timestamp("last_review_prompt_at"),
  lifetimeProfit:       integer("lifetime_profit").notNull().default(0),
  email:                text("email").unique(),
  passwordHash:         text("password_hash"),
  // ── Avatar & customisation ──────────────────────────────────────────────────
  avatarId:             text("avatar_id"),                    // null → use initials
  // ── Equipped cosmetics ──────────────────────────────────────────────────────
  equippedAvatarId:     text("equipped_avatar_id"),           // premium avatar override
  equippedFrameId:      text("equipped_frame_id"),            // decorative border
  equippedNameColorId:  text("equipped_name_color_id"),       // colored display name
  // ── Equipped music tracks (per context) ────────────────────────────────────
  equippedLobbyTrack:    text("equipped_lobby_track"),         // cosmetic_item id of track
  equippedGameTrack:     text("equipped_game_track"),
  equippedLadyLuckTrack: text("equipped_lady_luck_track"),
  // ── Name change cooldown (90 days) ─────────────────────────────────────────
  lastNameChangeAt:     timestamp("last_name_change_at"),     // null → never changed
  // ── Guest reset tracking ────────────────────────────────────────────────────
  lastResetAt:          timestamp("last_reset_at"),           // null → never reset
  // ── Daily bonus streak tracking ─────────────────────────────────────────────
  lastBonusClaimedAt:   timestamp("last_bonus_claimed_at"),   // null → never claimed
  bonusStreakDay:       integer("bonus_streak_day").notNull().default(1),
  totalBonusClaims:    integer("total_bonus_claims").notNull().default(0),
  // ── Subscription tier (denormalized for fast lookups) ──────────────────────
  activeSubscriptionTier:          text("active_subscription_tier"),          // null | "gold_pro" | "diamond_elite"
  subscriptionExpiresAt:           timestamp("subscription_expires_at"),      // null if no active sub
  subscriptionLastStripesGrantAt:  timestamp("subscription_last_stripes_grant_at"), // last monthly Stripes drop
  // ── Crew (denormalized for fast lookup; source of truth is crew_members) ──
  currentCrewId:        text("current_crew_id"),                             // null if not in a Crew
  // ── Time Bank ───────────────────────────────────────────────────────────────
  timeBankFreeUsesRemaining: integer("time_bank_free_uses_remaining").notNull().default(2),
  timeBankPurchasedUses:     integer("time_bank_purchased_uses").notNull().default(0),
  // ── Admin flag ──────────────────────────────────────────────────────────────
  isAdmin:              boolean("is_admin").notNull().default(false),
  // ── Welcome kit (new player advantage pack) ─────────────────────────────────
  welcomeKitClaimed:    boolean("welcome_kit_claimed").notNull().default(false),
  // ── Daily win Stripes tracking ───────────────────────────────────────────────
  dailyWinStripes:        integer("daily_win_stripes").notNull().default(0),
  dailyWinStripesResetAt: timestamp("daily_win_stripes_reset_at"),
  // ── Account status ───────────────────────────────────────────────────────────
  bannedAt:             timestamp("banned_at"),
  banExpiresAt:         timestamp("ban_expires_at"),
  banReason:            text("ban_reason"),
  isDeleted:            boolean("is_deleted").notNull().default(false),
  // ── Chip loan ───────────────────────────────────────────────────────────────
  chipLoanBalance:      integer("chip_loan_balance").notNull().default(0),
  chipLoanGrantedAt:    timestamp("chip_loan_granted_at"),
  // ── Password reset ──────────────────────────────────────────────────────────
  passwordResetToken:   text("password_reset_token"),   // SHA-256 of the reset token (raw tokens accepted until they expire)
  // ── Guest proof (guest-takeover fix) ────────────────────────────────────────
  guestSecretHash:      text("guest_secret_hash"),            // SHA-256 of the guest secret; null = legacy guest, no secret issued yet
  passwordResetExpires: timestamp("password_reset_expires"),
  createdAt:            timestamp("created_at").defaultNow().notNull(),
  updatedAt:            timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  // P1 fix 20: balances can never go negative, whatever the code path.
  check("player_profiles_chip_balance_nonneg", sql`${table.chipBalance} >= 0`),
  check("player_profiles_stripes_nonneg", sql`${table.stripes} >= 0`),
]);

export const insertPlayerProfileSchema = createInsertSchema(playerProfiles).omit({
  lastNameChangeAt:               true,
  lastResetAt:                    true,
  lastBonusClaimedAt:             true,
  bonusStreakDay:                 true,
  totalBonusClaims:              true,
  equippedAvatarId:               true,
  equippedFrameId:                true,
  equippedNameColorId:            true,
  equippedLobbyTrack:             true,
  equippedGameTrack:              true,
  equippedLadyLuckTrack:          true,
  activeSubscriptionTier:         true,
  subscriptionExpiresAt:          true,
  subscriptionLastStripesGrantAt: true,
  currentCrewId:                  true,
  timeBankFreeUsesRemaining:      true,
  timeBankPurchasedUses:          true,
  welcomeKitClaimed:              true,
  bannedAt:                       true,
  banExpiresAt:                   true,
  banReason:                      true,
  isDeleted:                      true,
  chipLoanBalance:                true,
  chipLoanGrantedAt:              true,
  passwordResetToken:             true,
  passwordResetExpires:           true,
  hasRated:                       true,
  lastReviewPromptAt:             true,
  createdAt:                      true,
  updatedAt:                      true,
});

export type InsertPlayerProfile = z.infer<typeof insertPlayerProfileSchema>;
export type PlayerProfile = typeof playerProfiles.$inferSelect;

// ─── Weekly Yard Championship (Dot P1 retention) ─────────────────────────────
// One row per player per ET day; points are stored already daily-capped.
// Standings aggregate by week_key (the Monday's ET date), so week rollover
// is computed from the key — no cron, no snapshot job. Guests earn and
// appear like registered players (guest identity persists since WS2);
// bots/house never get rows. Identity only, no currency.
export const championshipDaily = pgTable("championship_daily", {
  weekKey:   text("week_key").notNull(),
  dayKey:    text("day_key").notNull(),
  playerId:  text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  points:    integer("points").notNull().default(0),
  hands:     integer("hands").notNull().default(0),
  wins:      integer("wins").notNull().default(0),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  primaryKey({ name: "championship_daily_pkey", columns: [table.dayKey, table.playerId] }),
  index("championship_daily_week_idx").on(table.weekKey),
  index("championship_daily_player_idx").on(table.playerId),
]);

export type ChampionshipDailyRow = typeof championshipDaily.$inferSelect;

// ─── Collectibles (Dot P1 retention) ────────────────────────────────────────
// Earn-only trophies (shared/collectibles.ts catalog). One row per player
// per collectible; the primary key is the idempotency — award inserts use
// ON CONFLICT DO NOTHING, so hooks and the lazy profile-read backfill can
// evaluate as often as they like. No purchase path, no currency value.
export const playerCollectibles = pgTable("player_collectibles", {
  playerId:      text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  collectibleId: text("collectible_id").notNull(),
  earnedAt:      timestamp("earned_at").defaultNow().notNull(),
}, (table) => [
  primaryKey({ name: "player_collectibles_pkey", columns: [table.playerId, table.collectibleId] }),
]);

export type PlayerCollectibleRow = typeof playerCollectibles.$inferSelect;

export const handXpAwards = pgTable("hand_xp_awards", {
  playerId: text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  gameId: text("game_id").notNull(),
  handId: text("hand_id").notNull(),
  xpGranted: integer("xp_granted").notNull(),
}, (table) => [
  // P1 fix 20: the settlement idempotency key is now the primary key
  // (promoted from the former unique index hand_xp_awards_unique).
  primaryKey({ name: "hand_xp_awards_pkey", columns: [table.playerId, table.gameId, table.handId] }),
]);

// ─── Sessions ─────────────────────────────────────────────────────────────────
export const sessions = pgTable("sessions", {
  token:     text("token").primaryKey(),
  playerId:  text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type Session = typeof sessions.$inferSelect;

// ─── Player referral rewards ─────────────────────────────────────────────────
export const playerReferrals = pgTable("player_referrals", {
  id:                   text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  referrerPlayerId:     text("referrer_player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  refereePlayerId:      text("referee_player_id").notNull().unique().references(() => playerProfiles.id, { onDelete: "cascade" }),
  codeUsed:             varchar("code_used", { length: 16 }).notNull(),
  refereeRewardedAt:    timestamp("referee_rewarded_at"),
  referrerRewardedAt:   timestamp("referrer_rewarded_at"),
  createdAt:            timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("player_referrals_referrer_idx").on(table.referrerPlayerId),
]);
export type PlayerReferral = typeof playerReferrals.$inferSelect;

// ─── Stripe Transactions (audit log) ─────────────────────────────────────────
export const stripeTransactions = pgTable("stripe_transactions", {
  id:           serial("id").primaryKey(),
  playerId:     text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  amount:       integer("amount").notNull(),
  reason:       text("reason").notNull(),
  balanceAfter: integer("balance_after").notNull(),
  createdAt:    timestamp("created_at").defaultNow().notNull(),
});

export type StripeTransaction = typeof stripeTransactions.$inferSelect;

// ─── Purchase Transactions (real-money billing) ───────────────────────────────
export const purchaseTransactions = pgTable("purchase_transactions", {
  id:                 text("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId:           text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  productId:          text("product_id").notNull(),
  stripesGranted:     integer("stripes_granted").notNull(),
  chipsGranted:       integer("chips_granted").notNull().default(0),
  priceUsdCents:      integer("price_usd_cents").notNull(),
  purchaseToken:      text("purchase_token").notNull().unique(),
  verificationStatus: text("verification_status").notNull().default("pending"),
  googleOrderId:      text("google_order_id"),
  verificationLeaseUntil: timestamp("verification_lease_until"),
  crewId:             text("crew_id"),
  createdAt:          timestamp("created_at").defaultNow().notNull(),
  verifiedAt:         timestamp("verified_at"),
});

// A bust-rescue offer is issued once per account and cannot be renewed by reopening the modal.
export const bustRescueOffers = pgTable("bust_rescue_offers", {
  playerId:  text("player_id").primaryKey().references(() => playerProfiles.id, { onDelete: "cascade" }),
  issuedAt:  timestamp("issued_at").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  claimedAt: timestamp("claimed_at"),
});

// Server-issued rewarded-ad sessions are credited only by a verified AdMob SSV
// callback, except for explicitly enabled non-production test-ad sessions.
export const rewardedAdSessions = pgTable("rewarded_ad_sessions", {
  id:            text("id").primaryKey(),
  playerId:      text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  adUnitId:      text("ad_unit_id").notNull(),
  testMode:      boolean("test_mode").notNull().default(false),
  createdAt:     timestamp("created_at").notNull().defaultNow(),
  expiresAt:     timestamp("expires_at").notNull(),
  completedAt:   timestamp("completed_at"),
  transactionId: text("transaction_id").unique(),
  bustEventId:   text("bust_event_id"),
  rewardRequestedAt: timestamp("reward_requested_at"),
}, (table) => [
  uniqueIndex("rewarded_ad_player_bust_idx").on(table.playerId, table.bustEventId),
]);

// First-purchase bundle exposure is durable and account-level, never browser-local.
export const firstPurchaseOffers = pgTable("first_purchase_offers", {
  playerId:  text("player_id").primaryKey().references(() => playerProfiles.id, { onDelete: "cascade" }),
  issuedAt:  timestamp("issued_at").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  claimedAt: timestamp("claimed_at"),
});

export const insertPurchaseTransactionSchema = createInsertSchema(purchaseTransactions).omit({
  id: true,
  createdAt: true,
  verifiedAt: true,
});

export type InsertPurchaseTransaction = z.infer<typeof insertPurchaseTransactionSchema>;
export type PurchaseTransaction = typeof purchaseTransactions.$inferSelect;

// ─── Daily Bonus Claims (audit log) ──────────────────────────────────────────
export const dailyBonusClaims = pgTable("daily_bonus_claims", {
  id:             text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  playerId:       text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  claimedAt:      timestamp("claimed_at").defaultNow().notNull(),
  streakDay:      integer("streak_day").notNull(),
  chipsGranted:   integer("chips_granted").notNull(),
  stripesGranted: integer("stripes_granted").notNull().default(0),
});

export const insertDailyBonusClaimSchema = createInsertSchema(dailyBonusClaims).omit({
  id: true,
  claimedAt: true,
});

export type InsertDailyBonusClaim = z.infer<typeof insertDailyBonusClaimSchema>;
export type DailyBonusClaim = typeof dailyBonusClaims.$inferSelect;

// ─── Push notification preferences, devices, and idempotency claims ────────────
export const notificationPreferences = pgTable("notification_preferences", {
  playerId:    text("player_id").primaryKey().references(() => playerProfiles.id, { onDelete: "cascade" }),
  streakAtRisk: boolean("streak_at_risk").notNull().default(true),
  hourlyReady:  boolean("hourly_ready").notNull().default(true),
  winBack:      boolean("win_back").notNull().default(true),
  updatedAt:    timestamp("updated_at").notNull().defaultNow(),
});

export const notificationDevices = pgTable("notification_devices", {
  token:      varchar("token", { length: 4096 }).primaryKey(),
  installationId: varchar("installation_id", { length: 128 }).notNull(),
  playerId:   text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  platform:   varchar("platform", { length: 8 }).notNull(),
  createdAt:  timestamp("created_at").notNull().defaultNow(),
  updatedAt:  timestamp("updated_at").notNull().defaultNow(),
}, table => ({
  playerIdx: index("notification_devices_player_idx").on(table.playerId),
  installationUnique: uniqueIndex("notification_devices_installation_unique").on(table.installationId),
}));

export const notificationClaims = pgTable("notification_claims", {
  id:        text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  playerId:  text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  eventKey:  varchar("event_key", { length: 128 }).notNull(),
  claimedAt: timestamp("claimed_at").notNull().defaultNow(),
}, table => ({
  playerEventUnique: uniqueIndex("notification_claims_player_event_unique").on(table.playerId, table.eventKey),
}));

// ─── Cosmetic Items (server-controlled catalog) ───────────────────────────────
export const cosmeticItems = pgTable("cosmetic_items", {
  id:          varchar("id", { length: 64 }).primaryKey(),
  category:    varchar("category", { length: 32 }).notNull(),
  displayName: varchar("display_name", { length: 128 }).notNull(),
  description: varchar("description", { length: 512 }).notNull(),
  stripesCost: integer("stripes_cost"),   // null = subscription_exclusive (not directly purchasable)
  assetPath:   varchar("asset_path", { length: 256 }).notNull(),
  colorValue:  varchar("color_value", { length: 16 }),
  active:      boolean("active").notNull().default(true),
  createdAt:   timestamp("created_at").defaultNow().notNull(),
});

export type CosmeticItem = typeof cosmeticItems.$inferSelect;

// ─── Player Inventory (owned cosmetics) ──────────────────────────────────────
// UNIQUE (player_id, cosmetic_item_id) enforced at DB level in migration.
export const playerInventory = pgTable("player_inventory", {
  id:             text("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId:       text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  cosmeticItemId: varchar("cosmetic_item_id", { length: 64 }).notNull().references(() => cosmeticItems.id),
  acquiredAt:     timestamp("acquired_at").defaultNow().notNull(),
  equipped:       boolean("equipped").notNull().default(false),
});

export type PlayerInventoryRow = typeof playerInventory.$inferSelect;

// ─── Cosmetic Purchases (audit log) ──────────────────────────────────────────
export const cosmeticPurchases = pgTable("cosmetic_purchases", {
  id:             text("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId:       text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  cosmeticItemId: varchar("cosmetic_item_id", { length: 64 }).notNull().references(() => cosmeticItems.id),
  stripesSpent:   integer("stripes_spent").notNull(),
  purchasedAt:    timestamp("purchased_at").defaultNow().notNull(),
});

export type CosmeticPurchase = typeof cosmeticPurchases.$inferSelect;

// ─── Subscriptions ────────────────────────────────────────────────────────────
// One row per active/historical subscription purchase token.
export const subscriptions = pgTable("subscriptions", {
  id:                         text("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId:                   text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  tier:                       varchar("tier", { length: 32 }).notNull(),           // "gold_pro" | "diamond_elite"
  billingPeriod:              varchar("billing_period", { length: 16 }).notNull(), // "monthly" | "yearly"
  productId:                  varchar("product_id", { length: 64 }).notNull(),     // Play Console product ID
  purchaseToken:              text("purchase_token").notNull().unique(),
  status:                     varchar("status", { length: 32 }).notNull().default("active"),
  // ^ "active" | "in_grace_period" | "on_hold" | "paused" | "canceled" | "expired" | "revoked"
  expiresAt:                  timestamp("expires_at"),
  autoRenewing:               boolean("auto_renewing").notNull().default(true),
  startedAt:                  timestamp("started_at").notNull().defaultNow(),
  lastVerifiedAt:             timestamp("last_verified_at").notNull().defaultNow(),
  canceledAt:                 timestamp("canceled_at"),
  previousFrameId:            text("previous_frame_id"),   // frame to restore on expiry
  stripesGrantedCurrentCycle: integer("stripes_granted_current_cycle").notNull().default(0),
});

// ─── Subscription period credits (P0 fixes 2 + 3, Dec 2026) ─────────────────
// One row per credited renewal period. The primary key IS the idempotency key:
//   Google: "google:<purchaseToken>:<expiryTime ISO>"
//   Apple:  "apple:<transactionId>"
// A redelivered webhook, a replayed client verify, or the sweeper re-finding
// the same period can never credit Stripes twice. Created by hand-run SQL
// (sql/p0_001_subscription_period_credits.sql) — never by drizzle push.
export const subscriptionPeriodCredits = pgTable("subscription_period_credits", {
  creditKey:      text("credit_key").primaryKey(),
  subscriptionId: text("subscription_id").notNull().references(() => subscriptions.id),
  playerId:       text("player_id").notNull().references(() => playerProfiles.id),
  stripesGranted: integer("stripes_granted").notNull(),
  createdAt:      timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("subscription_period_credits_sub_idx").on(table.subscriptionId),
]);
export type SubscriptionPeriodCredit = typeof subscriptionPeriodCredits.$inferSelect;

// ─── Pub/Sub processed messages (P1 fix 13) ──────────────────────────────────
// Google Pub/Sub delivers at least once. A messageId seen with a 2xx answer is
// acknowledged again without re-processing. Pruned after 30 days (Pub/Sub's
// maximum retention is 7). Created by sql/p1_001_*.sql — never drizzle push.
export const pubsubProcessedMessages = pgTable("pubsub_processed_messages", {
  messageId:    text("message_id").primaryKey(),
  subscription: text("subscription").notNull(),
  processedAt:  timestamp("processed_at").notNull().defaultNow(),
}, (table) => [
  index("pubsub_processed_messages_processed_idx").on(table.processedAt),
]);

export const insertSubscriptionSchema = createInsertSchema(subscriptions).omit({
  id: true,
  startedAt: true,
  lastVerifiedAt: true,
});

export type InsertSubscription = z.infer<typeof insertSubscriptionSchema>;
export type Subscription = typeof subscriptions.$inferSelect;

// ─── Subscription Events (audit log) ─────────────────────────────────────────
export const subscriptionEvents = pgTable("subscription_events", {
  id:             text("id").primaryKey().default(sql`gen_random_uuid()`),
  playerId:       text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  subscriptionId: text("subscription_id").references(() => subscriptions.id, { onDelete: "set null" }),
  eventType:      varchar("event_type", { length: 32 }).notNull(),
  // ^ "purchased" | "renewed" | "canceled" | "grace_period_entered" |
  //   "on_hold" | "recovered" | "expired" | "refunded" | "stripes_granted"
  eventData:      jsonb("event_data"),
  occurredAt:     timestamp("occurred_at").notNull().defaultNow(),
});

export type SubscriptionEvent = typeof subscriptionEvents.$inferSelect;

// ─── Crews / Clubs ────────────────────────────────────────────────────────────
export const crews = pgTable("crews", {
  id:          text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  name:        varchar("name", { length: 30 }).notNull(),
  description: varchar("description", { length: 200 }),
  inviteCode:  varchar("invite_code", { length: 6 }).notNull().unique(),
  captainId:   text("captain_id").notNull().references(() => playerProfiles.id),
  memberCount: integer("member_count").notNull().default(1),
  disbandedAt: timestamp("disbanded_at"),
  createdAt:   timestamp("created_at").notNull().defaultNow(),
  chipBank:    integer("chip_bank").notNull().default(0),
  isPublic:    boolean("is_public").notNull().default(true),
  clubId:      text("club_id").notNull().default(''),
}, (table) => [
  check("crews_chip_bank_nonneg", sql`${table.chipBank} >= 0`),   // P1 fix 20
]);

export type Crew = typeof crews.$inferSelect;

// ─── Crew Members ─────────────────────────────────────────────────────────────
// UNIQUE (crew_id, player_id) and UNIQUE (player_id) enforced at DB level (migration).
export const crewMembers = pgTable("crew_members", {
  id:            text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  crewId:        text("crew_id").notNull().references(() => crews.id, { onDelete: "cascade" }),
  playerId:      text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  role:          varchar("role", { length: 16 }).notNull().default("member"), // "captain" | "member"
  joinedAt:      timestamp("joined_at").notNull().defaultNow(),
  totalChipsWon: integer("total_chips_won").notNull().default(0),
});

export type CrewMember = typeof crewMembers.$inferSelect;

// ─── Crew Chat Messages ───────────────────────────────────────────────────────
export const crewChatMessages = pgTable("crew_chat_messages", {
  id:        text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  crewId:    text("crew_id").notNull().references(() => crews.id, { onDelete: "cascade" }),
  playerId:  text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  message:   varchar("message", { length: 500 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type CrewChatMessage = typeof crewChatMessages.$inferSelect;

// ─── Crew Events (audit log) ──────────────────────────────────────────────────
export const crewEvents = pgTable("crew_events", {
  id:         text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  crewId:     text("crew_id").notNull().references(() => crews.id, { onDelete: "cascade" }),
  playerId:   text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  eventType:  varchar("event_type", { length: 32 }).notNull(),
  // ^ "created" | "joined" | "left" | "kicked" | "captain_transferred" |
  //   "disbanded" | "renamed" | "invite_regenerated" | "stripes_paid"
  eventData:  jsonb("event_data"),
  occurredAt: timestamp("occurred_at").notNull().defaultNow(),
});

export type CrewEvent = typeof crewEvents.$inferSelect;

// ─── Club Chip Requests ───────────────────────────────────────────────────────
export const clubChipRequests = pgTable("club_chip_requests", {
  id:          serial("id").primaryKey(),
  crewId:      text("crew_id").notNull().references(() => crews.id),
  playerId:    text("player_id").notNull().references(() => playerProfiles.id),
  amount:      integer("amount").notNull(),
  status:      text("status").notNull().default('pending'),
  requestedAt: timestamp("requested_at").defaultNow().notNull(),
  resolvedAt:  timestamp("resolved_at"),
  resolvedBy:  text("resolved_by"),
});

export type ClubChipRequest = typeof clubChipRequests.$inferSelect;

// ─── Time Bank Events (audit log) ────────────────────────────────────────────
export const timeBankEvents = pgTable("time_bank_events", {
  id:          text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  playerId:    text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  eventType:   varchar("event_type", { length: 32 }).notNull(),
  // ^ "used_free" | "used_subscription" | "used_purchased" | "purchased"
  tableId:     text("table_id"),      // null for non-table events (purchases)
  stripesCost: integer("stripes_cost"), // null unless eventType === "purchased"
  occurredAt:  timestamp("occurred_at").notNull().defaultNow(),
});

export type TimeBankEvent = typeof timeBankEvents.$inferSelect;

// ─── Chip Transactions (immutable audit ledger) ───────────────────────────────
// Every virtual chip movement writes one row here. Balance updates and ledger
// inserts always share the same database transaction — both commit or neither.
export type ChipTxReason =
  | 'hand_win'
  | 'daily_bonus'
  | 'subscription_grant'
  | 'rewarded_ad'
  | 'buy_in'
  | 'guest_reset'
  | 'admin_grant'
  | 'admin_debit'
  | 'refund'
  | 'iap_purchase'   // Fix B: Google Play IAP audit (amountChange=0; Stripes credited separately)
  | 'club_distribution'
  | 'personal_gift'
  | 'friend_bonus'   // Detroit 2026-10-11: two-sided reward when friend request accepted
  | 'other';

export const chipTransactions = pgTable("chip_transactions", {
  id:            serial("id").primaryKey(),
  playerId:      text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  beforeBalance: integer("before_balance").notNull(),
  amountChange:  integer("amount_change").notNull(),
  afterBalance:  integer("after_balance").notNull(),
  reason:        text("reason").$type<ChipTxReason>().notNull(),
  gameId:        text("game_id"),
  handId:        text("hand_id"),
  source:        text("source").notNull(),
  metadata:      jsonb("metadata").$type<Record<string, any>>(),
  createdAt:     timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("chip_tx_player_created_idx").on(table.playerId, table.createdAt),
  index("chip_tx_reason_idx").on(table.reason),
  index("chip_tx_created_at_idx").on(table.createdAt),
  // P1 fix 20: economy reports and the Lady Luck float alert filter by source.
  index("chip_tx_source_created_idx").on(table.source, table.createdAt),
]);

export const insertChipTransactionSchema = createInsertSchema(chipTransactions).omit({
  id:        true,
  createdAt: true,
});

export type InsertChipTransaction = z.infer<typeof insertChipTransactionSchema>;
export type ChipTransaction = typeof chipTransactions.$inferSelect;

// Durable idempotency and cooldown record for one fixed-amount table gift.
export const personalChipGifts = pgTable("personal_chip_gifts", {
  id:          text("id").primaryKey(),
  senderId:    text("sender_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  recipientId: text("recipient_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  tableId:     text("table_id").notNull(),
  amount:      integer("amount").notNull(),
  createdAt:   timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("personal_chip_gifts_cooldown_idx").on(table.tableId, table.senderId, table.recipientId, table.createdAt),
]);

// A directional request represents a pending invitation or an accepted friendship.
// The expression index prevents duplicate requests in either direction.
export const friendRequests = pgTable("friend_requests", {
  id:          text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  requesterId: text("requester_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  recipientId: text("recipient_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  status:      text("status").notNull().default("pending"),
  createdAt:   timestamp("created_at").notNull().defaultNow(),
  updatedAt:   timestamp("updated_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("friend_requests_pair_uniq").on(
    sql`LEAST(${table.requesterId}, ${table.recipientId})`,
    sql`GREATEST(${table.requesterId}, ${table.recipientId})`,
  ),
  index("friend_requests_requester_idx").on(table.requesterId, table.status),
  index("friend_requests_recipient_idx").on(table.recipientId, table.status),
]);

export const recentCoSeatedPlayers = pgTable("recent_co_seated_players", {
  playerId:       text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  otherPlayerId:  text("other_player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  lastPlayedAt:   timestamp("last_played_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("recent_co_seated_players_pair_uniq").on(table.playerId, table.otherPlayerId),
  index("recent_co_seated_players_recent_idx").on(table.playerId, table.lastPlayedAt),
]);

// P1 fix 20: the legacy `users` table (username/password, never used by the
// app) was dropped by sql/p1_002_schema_hygiene.sql.

// ─── Analytics ────────────────────────────────────────────────────────────────
export const analyticsEvents = pgTable("analytics_events", {
  id: serial("id").primaryKey(),
  eventType: text("event_type").notNull(),
  playerId: text("player_id").notNull(),
  mode: text("mode"),
  durationMs: integer("duration_ms"),
  properties: jsonb("properties").$type<Record<string, unknown>>(),
  platform: text("platform"),
  appVersion: text("app_version"),
  eventDate: text("event_date").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("analytics_events_player_event_idx").on(table.playerId, table.eventType),
  index("analytics_events_date_event_idx").on(table.eventDate, table.eventType),
]);

export const insertAnalyticsEventSchema = createInsertSchema(analyticsEvents).omit({
  id: true,
  createdAt: true,
});

export type InsertAnalyticsEvent = z.infer<typeof insertAnalyticsEventSchema>;
export type AnalyticsEvent = typeof analyticsEvents.$inferSelect;

// ─── Blocked Players ─────────────────────────────────────────────────────────
export const blockedPlayers = pgTable("blocked_players", {
  id:        text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  blockerId: text("blocker_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  blockedId: text("blocked_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  uniqueIndex("blocked_players_blocker_blocked_uniq").on(table.blockerId, table.blockedId),
  index("blocked_players_blocker_idx").on(table.blockerId),
]);

export type BlockedPlayer = typeof blockedPlayers.$inferSelect;

// ─── Player Reports ──────────────────────────────────────────────────────────
export const playerReports = pgTable("player_reports", {
  id:          text("id").primaryKey().default(sql`gen_random_uuid()::text`),
  reporterId:  text("reporter_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  reportedId:  text("reported_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  reason:      text("reason").notNull(),
  context:     text("context"),
  contextType: text("context_type"),
  notes:       text("notes"),
  status:      text("status").notNull().default("pending"),
  resolution:  text("resolution"),
  reviewedBy:  text("reviewed_by").references(() => playerProfiles.id),
  reviewedAt:  timestamp("reviewed_at"),
  createdAt:   timestamp("created_at").notNull().defaultNow(),
}, (table) => [
  index("player_reports_reporter_idx").on(table.reporterId),
  index("player_reports_reported_idx").on(table.reportedId),
  index("player_reports_status_idx").on(table.status),
]);

export type PlayerReport = typeof playerReports.$inferSelect;

// ─── Admin Actions (append-only audit log) ────────────────────────────────────
// One row per admin action. beforeState and afterState are snapshots of the
// relevant fields on the target player. metadata holds action-specific extras
// (e.g. ban duration, cosmetic IDs, chip amount). Append-only — never deleted.
export const adminActions = pgTable("admin_actions", {
  id:             text("id").primaryKey().default(sql`gen_random_uuid()`),
  adminId:        text("admin_id").notNull().references(() => playerProfiles.id),
  targetPlayerId: text("target_player_id").notNull().references(() => playerProfiles.id),
  actionType:     text("action_type").notNull(),
  // ^ grant_chips | debit_chips | grant_stripes | debit_stripes | grant_cosmetic |
  //   revoke_cosmetic | grant_subscription | revoke_subscription | ban | unban |
  //   delete_account | reset_password
  reason:         text("reason").notNull(),
  beforeState:    jsonb("before_state").$type<Record<string, any>>(),
  afterState:     jsonb("after_state").$type<Record<string, any>>(),
  metadata:       jsonb("metadata").$type<Record<string, any>>(),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("admin_actions_target_idx").on(table.targetPlayerId),
  index("admin_actions_admin_idx").on(table.adminId),
  index("admin_actions_type_created_idx").on(table.actionType, table.createdAt),
]);

export type AdminAction = typeof adminActions.$inferSelect;

// ─── Quest Progress ───────────────────────────────────────────────────────────
export const questProgress = pgTable("quest_progress", {
  id:        serial("id").primaryKey(),
  playerId:  text("player_id").notNull().references(() => playerProfiles.id, { onDelete: "cascade" }),
  questId:   text("quest_id").notNull(),
  claimedAt: timestamp("claimed_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("quest_progress_player_quest_uniq").on(table.playerId, table.questId),
  index("quest_progress_player_idx").on(table.playerId),
]);

export type QuestProgressRow = typeof questProgress.$inferSelect;

// ─── House Rake Log (append-only) ─────────────────────────────────────────────
// One row per hand/race where rake was collected. Never deleted.
export const houseRakeLogs = pgTable("house_rake_logs", {
  id:           serial("id").primaryKey(),
  tableId:      text("table_id").notNull(),
  gameMode:     text("game_mode").notNull(),
  handOrRaceId: text("hand_or_race_id"),
  grossPot:     integer("gross_pot").notNull(),
  rakeAmount:   integer("rake_amount").notNull(),
  netPot:       integer("net_pot").notNull(),
  createdAt:    timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("house_rake_logs_mode_idx").on(table.gameMode),
  index("house_rake_logs_created_idx").on(table.createdAt),
]);

export const insertHouseRakeLogSchema = createInsertSchema(houseRakeLogs).omit({
  id: true,
  createdAt: true,
});

export type InsertHouseRakeLog = z.infer<typeof insertHouseRakeLogSchema>;
export type HouseRakeLog = typeof houseRakeLogs.$inferSelect;

// ─── Lady Luck Race Results (append-only) ─────────────────────────────────────
export interface LLSeatResult {
  playerId:   string;
  playerName: string;
  pickedSuit: string;
  wager:      number;
  won:        boolean;
  chipChange: number;
}

export const ladyluckRaceResults = pgTable("ladyluck_race_results", {
  id:           serial("id").primaryKey(),
  tableId:      text("table_id").notNull(),
  roomType:     text("room_type").notNull(),
  winningSuit:  text("winning_suit").notNull(),
  flippedCards: jsonb("flipped_cards").notNull().$type<{ rank: string; suit: string }[]>(),
  seatResults:  jsonb("seat_results").notNull().$type<LLSeatResult[]>(),
  playedAt:     timestamp("played_at").defaultNow().notNull(),
}, (table) => [
  index("ll_race_results_played_idx").on(table.playedAt),
  index("ll_race_results_room_idx").on(table.roomType),
]);

export type LadyLuckRaceResult = typeof ladyluckRaceResults.$inferSelect;

// ─── Game Table Snapshots (durable hand/pot state) ────────────────────────────
// Written to Postgres immediately after every player action across all 9 game
// modes (fire-and-forget, non-blocking). On restart, whichever source (Postgres
// or .data/*.json) has the newer savedAt wins per-table.
//
// persistKey:
//   Badugi       → tableId
//   Generic modes → "modeId:tableId"
//   Lady Luck    → "ll:tableId"

export const gameTableSnapshots = pgTable("game_table_snapshots", {
  persistKey: text("persist_key").primaryKey(),
  modeId:     text("mode_id").notNull(),
  tableId:    text("table_id").notNull(),
  handId:     integer("hand_id").notNull(),
  dataJson:   jsonb("data_json").notNull().$type<Record<string, unknown>>(),
  savedAt:    timestamp("saved_at").defaultNow().notNull(),
}, (table) => [
  index("game_table_snapshots_mode_idx").on(table.modeId),
  index("game_table_snapshots_saved_idx").on(table.savedAt),
]);

export type GameTableSnapshot = typeof gameTableSnapshots.$inferSelect;
