--
-- PostgreSQL database dump
--

\restrict otG6oOHXQJbBsRLeHlmpg3UE0qLb6oeOVXhkMVGzNd5rlHPAEzsIJP4UPB7Mihj

-- Dumped from database version 16.10
-- Dumped by pg_dump version 16.10

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA public;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new._updated_at = now();
  return NEW;
end;
$$;


--
-- Name: set_updated_at_metadata(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at_metadata() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return NEW;
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: admin_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_actions (
    id text DEFAULT gen_random_uuid() NOT NULL,
    admin_id text NOT NULL,
    target_player_id text NOT NULL,
    action_type text NOT NULL,
    reason text NOT NULL,
    before_state jsonb,
    after_state jsonb,
    metadata jsonb,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: analytics_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.analytics_events (
    id integer NOT NULL,
    event_type text NOT NULL,
    player_id text NOT NULL,
    mode text,
    duration_ms integer,
    event_date text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    properties jsonb,
    platform text,
    app_version text
);


--
-- Name: analytics_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.analytics_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: analytics_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.analytics_events_id_seq OWNED BY public.analytics_events.id;


--
-- Name: blocked_players; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.blocked_players (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    blocker_id text NOT NULL,
    blocked_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: bust_rescue_offers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bust_rescue_offers (
    player_id text NOT NULL,
    issued_at timestamp without time zone NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    claimed_at timestamp without time zone
);


--
-- Name: championship_daily; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.championship_daily (
    week_key text NOT NULL,
    day_key text NOT NULL,
    player_id text NOT NULL,
    points integer DEFAULT 0 NOT NULL,
    hands integer DEFAULT 0 NOT NULL,
    wins integer DEFAULT 0 NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: chip_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.chip_transactions (
    id integer NOT NULL,
    player_id text NOT NULL,
    before_balance integer NOT NULL,
    amount_change integer NOT NULL,
    after_balance integer NOT NULL,
    reason text NOT NULL,
    game_id text,
    hand_id text,
    source text NOT NULL,
    metadata jsonb,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: chip_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.chip_transactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: chip_transactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.chip_transactions_id_seq OWNED BY public.chip_transactions.id;


--
-- Name: club_chip_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.club_chip_requests (
    id integer NOT NULL,
    crew_id text NOT NULL,
    player_id text NOT NULL,
    amount integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_at timestamp without time zone DEFAULT now() NOT NULL,
    resolved_at timestamp without time zone,
    resolved_by text
);


--
-- Name: club_chip_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.club_chip_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: club_chip_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.club_chip_requests_id_seq OWNED BY public.club_chip_requests.id;


--
-- Name: cosmetic_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cosmetic_items (
    id character varying(64) NOT NULL,
    category character varying(32) NOT NULL,
    display_name character varying(128) NOT NULL,
    description character varying(512) NOT NULL,
    stripes_cost integer,
    asset_path character varying(256) NOT NULL,
    color_value character varying(16),
    active boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: cosmetic_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cosmetic_purchases (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    cosmetic_item_id character varying(64) NOT NULL,
    stripes_spent integer NOT NULL,
    purchased_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: crew_chat_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crew_chat_messages (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    crew_id text NOT NULL,
    player_id text NOT NULL,
    message character varying(500) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: crew_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crew_events (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    crew_id text NOT NULL,
    player_id text NOT NULL,
    event_type character varying(32) NOT NULL,
    event_data jsonb,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: crew_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crew_members (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    crew_id text NOT NULL,
    player_id text NOT NULL,
    role character varying(16) DEFAULT 'member'::character varying NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    total_chips_won integer DEFAULT 0 NOT NULL
);


--
-- Name: crews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crews (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    name character varying(30) NOT NULL,
    description character varying(200),
    invite_code character varying(6) NOT NULL,
    captain_id text NOT NULL,
    member_count integer DEFAULT 1 NOT NULL,
    disbanded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    chip_bank integer DEFAULT 0 NOT NULL,
    is_public boolean DEFAULT true NOT NULL,
    club_id text DEFAULT ''::text NOT NULL,
    CONSTRAINT crews_chip_bank_nonneg CHECK ((chip_bank >= 0))
);


--
-- Name: daily_bonus_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.daily_bonus_claims (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    claimed_at timestamp without time zone DEFAULT now() NOT NULL,
    streak_day integer NOT NULL,
    chips_granted integer NOT NULL,
    stripes_granted integer DEFAULT 0 NOT NULL
);


--
-- Name: first_purchase_offers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.first_purchase_offers (
    player_id text NOT NULL,
    issued_at timestamp without time zone NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    claimed_at timestamp without time zone
);


--
-- Name: friend_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.friend_requests (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    requester_id text NOT NULL,
    recipient_id text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT friend_requests_check CHECK ((requester_id <> recipient_id)),
    CONSTRAINT friend_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text])))
);


--
-- Name: game_table_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.game_table_snapshots (
    persist_key text NOT NULL,
    mode_id text NOT NULL,
    table_id text NOT NULL,
    hand_id integer NOT NULL,
    data_json jsonb NOT NULL,
    saved_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: hand_xp_awards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hand_xp_awards (
    player_id text NOT NULL,
    game_id text NOT NULL,
    hand_id text NOT NULL,
    xp_granted integer NOT NULL
);


--
-- Name: house_rake_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.house_rake_logs (
    id integer NOT NULL,
    table_id text NOT NULL,
    game_mode text NOT NULL,
    hand_or_race_id text,
    gross_pot integer NOT NULL,
    rake_amount integer NOT NULL,
    net_pot integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: house_rake_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.house_rake_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: house_rake_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.house_rake_logs_id_seq OWNED BY public.house_rake_logs.id;


--
-- Name: ladyluck_race_results; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ladyluck_race_results (
    id integer NOT NULL,
    table_id text NOT NULL,
    room_type text NOT NULL,
    winning_suit text NOT NULL,
    flipped_cards jsonb NOT NULL,
    seat_results jsonb NOT NULL,
    played_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ladyluck_race_results_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ladyluck_race_results_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ladyluck_race_results_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ladyluck_race_results_id_seq OWNED BY public.ladyluck_race_results.id;


--
-- Name: notification_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_claims (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    event_key character varying(128) NOT NULL,
    claimed_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: notification_devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_devices (
    token character varying(4096) NOT NULL,
    player_id text NOT NULL,
    platform character varying(8) NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    installation_id character varying(128) NOT NULL,
    CONSTRAINT notification_devices_platform_check CHECK (((platform)::text = ANY ((ARRAY['android'::character varying, 'ios'::character varying])::text[])))
);


--
-- Name: notification_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_preferences (
    player_id text NOT NULL,
    streak_at_risk boolean DEFAULT true NOT NULL,
    hourly_ready boolean DEFAULT true NOT NULL,
    win_back boolean DEFAULT true NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: personal_chip_gifts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.personal_chip_gifts (
    id text NOT NULL,
    sender_id text NOT NULL,
    recipient_id text NOT NULL,
    table_id text NOT NULL,
    amount integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT personal_chip_gifts_amount_check CHECK ((amount = 100))
);


--
-- Name: player_collectibles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_collectibles (
    player_id text NOT NULL,
    collectible_id text NOT NULL,
    earned_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: player_inventory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_inventory (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    cosmetic_item_id character varying(64) NOT NULL,
    acquired_at timestamp without time zone DEFAULT now() NOT NULL,
    equipped boolean DEFAULT false NOT NULL
);


--
-- Name: player_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_profiles (
    id text NOT NULL,
    display_name text DEFAULT 'Guest'::text NOT NULL,
    chip_balance integer DEFAULT 1000 NOT NULL,
    active_table_id text,
    active_seat_id text,
    active_mode_id text,
    hands_played integer DEFAULT 0 NOT NULL,
    hands_won integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    lifetime_profit integer DEFAULT 0 NOT NULL,
    email text,
    password_hash text,
    avatar_id text,
    last_name_change_at timestamp without time zone,
    last_reset_at timestamp without time zone,
    stripes integer DEFAULT 0 NOT NULL,
    last_bonus_claimed_at timestamp without time zone,
    bonus_streak_day integer DEFAULT 1 NOT NULL,
    total_bonus_claims integer DEFAULT 0 NOT NULL,
    equipped_avatar_id text,
    equipped_frame_id text,
    equipped_name_color_id text,
    active_subscription_tier text,
    subscription_expires_at timestamp with time zone,
    subscription_last_stripes_grant_at timestamp with time zone,
    current_crew_id text,
    time_bank_free_uses_remaining integer DEFAULT 2 NOT NULL,
    time_bank_purchased_uses integer DEFAULT 0 NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    welcome_kit_claimed boolean DEFAULT false NOT NULL,
    banned_at timestamp without time zone,
    ban_expires_at timestamp without time zone,
    ban_reason text,
    is_deleted boolean DEFAULT false NOT NULL,
    hands_played_badugi integer DEFAULT 0 NOT NULL,
    hands_played_dead7 integer DEFAULT 0 NOT NULL,
    hands_played_1535 integer DEFAULT 0 NOT NULL,
    hands_played_suits integer DEFAULT 0 NOT NULL,
    daily_win_stripes integer DEFAULT 0 NOT NULL,
    daily_win_stripes_reset_at timestamp without time zone,
    chip_loan_balance integer DEFAULT 0 NOT NULL,
    chip_loan_granted_at timestamp without time zone,
    password_reset_token text,
    password_reset_expires timestamp without time zone,
    equipped_lobby_track text,
    equipped_game_track text,
    equipped_lady_luck_track text,
    xp integer DEFAULT 0 NOT NULL,
    xp_win_streak integer DEFAULT 0 NOT NULL,
    xp_loss_streak integer DEFAULT 0 NOT NULL,
    xp_biggest_pot integer DEFAULT 0 NOT NULL,
    xp_badugis_won integer DEFAULT 0 NOT NULL,
    xp_modes_played jsonb DEFAULT '[]'::jsonb NOT NULL,
    xp_achievements jsonb DEFAULT '[]'::jsonb NOT NULL,
    last_daily_reward_at timestamp without time zone,
    daily_reward_streak integer DEFAULT 0 NOT NULL,
    last_hourly_reward_at timestamp without time zone,
    xp_backfilled boolean DEFAULT false NOT NULL,
    referral_code character varying(16) DEFAULT upper(substr(replace((gen_random_uuid())::text, '-'::text, ''::text), 1, 16)) NOT NULL,
    referred_by_player_id text,
    last_activity_at timestamp without time zone,
    has_rated boolean DEFAULT false NOT NULL,
    last_review_prompt_at timestamp without time zone,
    hands_played_flushed_up integer DEFAULT 0 NOT NULL,
    hands_played_lady_luck integer DEFAULT 0 NOT NULL,
    hands_played_box_chevy integer DEFAULT 0 NOT NULL,
    xp_achievements_backfilled boolean DEFAULT false NOT NULL,
    guest_secret_hash text,
    last_rescue_claim_at timestamp without time zone,
    tutorials_completed jsonb DEFAULT '[]'::jsonb NOT NULL,
    hands_won_badugi integer DEFAULT 0 NOT NULL,
    hands_won_flushed_up integer DEFAULT 0 NOT NULL,
    hands_won_lady_luck integer DEFAULT 0 NOT NULL,
    hands_won_box_chevy integer DEFAULT 0 NOT NULL,
    CONSTRAINT player_profiles_chip_balance_nonneg CHECK ((chip_balance >= 0)),
    CONSTRAINT player_profiles_stripes_nonneg CHECK ((stripes >= 0))
);


--
-- Name: player_referrals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_referrals (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    referrer_player_id text NOT NULL,
    referee_player_id text NOT NULL,
    code_used character varying(16) NOT NULL,
    referee_rewarded_at timestamp without time zone,
    referrer_rewarded_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: player_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.player_reports (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    reporter_id text NOT NULL,
    reported_id text NOT NULL,
    reason text NOT NULL,
    context text,
    context_type text,
    notes text,
    status text DEFAULT 'pending'::text NOT NULL,
    resolution text,
    reviewed_by text,
    reviewed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: pubsub_processed_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pubsub_processed_messages (
    message_id text NOT NULL,
    subscription text NOT NULL,
    processed_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: purchase_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_transactions (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    product_id text NOT NULL,
    stripes_granted integer NOT NULL,
    price_usd_cents integer NOT NULL,
    purchase_token text NOT NULL,
    verification_status text DEFAULT 'pending'::text NOT NULL,
    google_order_id text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    verified_at timestamp without time zone,
    chips_granted integer DEFAULT 0 NOT NULL,
    verification_lease_until timestamp without time zone,
    crew_id text
);


--
-- Name: quest_progress; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quest_progress (
    id integer NOT NULL,
    player_id text NOT NULL,
    quest_id text NOT NULL,
    claimed_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: quest_progress_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.quest_progress_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: quest_progress_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.quest_progress_id_seq OWNED BY public.quest_progress.id;


--
-- Name: recent_co_seated_players; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recent_co_seated_players (
    player_id text NOT NULL,
    other_player_id text NOT NULL,
    last_played_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT recent_co_seated_players_check CHECK ((player_id <> other_player_id))
);


--
-- Name: rewarded_ad_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewarded_ad_sessions (
    id text NOT NULL,
    player_id text NOT NULL,
    ad_unit_id text NOT NULL,
    test_mode boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    completed_at timestamp without time zone,
    transaction_id text,
    bust_event_id text,
    reward_requested_at timestamp without time zone
);


--
-- Name: sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sessions (
    token text NOT NULL,
    player_id text NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: stripe_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stripe_transactions (
    id integer NOT NULL,
    player_id text NOT NULL,
    amount integer NOT NULL,
    reason text NOT NULL,
    balance_after integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: stripe_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stripe_transactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stripe_transactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stripe_transactions_id_seq OWNED BY public.stripe_transactions.id;


--
-- Name: subscription_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscription_events (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    subscription_id text,
    event_type character varying(32) NOT NULL,
    event_data jsonb,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: subscription_period_credits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscription_period_credits (
    credit_key text NOT NULL,
    subscription_id text NOT NULL,
    player_id text NOT NULL,
    stripes_granted integer NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscriptions (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    tier character varying(32) NOT NULL,
    billing_period character varying(16) NOT NULL,
    product_id character varying(64) NOT NULL,
    purchase_token text NOT NULL,
    status character varying(32) DEFAULT 'active'::character varying NOT NULL,
    expires_at timestamp with time zone,
    auto_renewing boolean DEFAULT true NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    last_verified_at timestamp with time zone DEFAULT now() NOT NULL,
    canceled_at timestamp with time zone,
    previous_frame_id text,
    stripes_granted_current_cycle integer DEFAULT 0 NOT NULL
);


--
-- Name: time_bank_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.time_bank_events (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    player_id text NOT NULL,
    event_type character varying(32) NOT NULL,
    table_id text,
    stripes_cost integer,
    occurred_at timestamp without time zone DEFAULT now() NOT NULL
);


--
-- Name: analytics_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.analytics_events ALTER COLUMN id SET DEFAULT nextval('public.analytics_events_id_seq'::regclass);


--
-- Name: chip_transactions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chip_transactions ALTER COLUMN id SET DEFAULT nextval('public.chip_transactions_id_seq'::regclass);


--
-- Name: club_chip_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.club_chip_requests ALTER COLUMN id SET DEFAULT nextval('public.club_chip_requests_id_seq'::regclass);


--
-- Name: house_rake_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.house_rake_logs ALTER COLUMN id SET DEFAULT nextval('public.house_rake_logs_id_seq'::regclass);


--
-- Name: ladyluck_race_results id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ladyluck_race_results ALTER COLUMN id SET DEFAULT nextval('public.ladyluck_race_results_id_seq'::regclass);


--
-- Name: quest_progress id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_progress ALTER COLUMN id SET DEFAULT nextval('public.quest_progress_id_seq'::regclass);


--
-- Name: stripe_transactions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_transactions ALTER COLUMN id SET DEFAULT nextval('public.stripe_transactions_id_seq'::regclass);


--
-- Name: admin_actions admin_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_pkey PRIMARY KEY (id);


--
-- Name: analytics_events analytics_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.analytics_events
    ADD CONSTRAINT analytics_events_pkey PRIMARY KEY (id);


--
-- Name: blocked_players blocked_players_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_players
    ADD CONSTRAINT blocked_players_pkey PRIMARY KEY (id);


--
-- Name: bust_rescue_offers bust_rescue_offers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bust_rescue_offers
    ADD CONSTRAINT bust_rescue_offers_pkey PRIMARY KEY (player_id);


--
-- Name: championship_daily championship_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.championship_daily
    ADD CONSTRAINT championship_daily_pkey PRIMARY KEY (day_key, player_id);


--
-- Name: chip_transactions chip_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chip_transactions
    ADD CONSTRAINT chip_transactions_pkey PRIMARY KEY (id);


--
-- Name: club_chip_requests club_chip_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.club_chip_requests
    ADD CONSTRAINT club_chip_requests_pkey PRIMARY KEY (id);


--
-- Name: cosmetic_items cosmetic_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cosmetic_items
    ADD CONSTRAINT cosmetic_items_pkey PRIMARY KEY (id);


--
-- Name: cosmetic_purchases cosmetic_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cosmetic_purchases
    ADD CONSTRAINT cosmetic_purchases_pkey PRIMARY KEY (id);


--
-- Name: crew_chat_messages crew_chat_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_chat_messages
    ADD CONSTRAINT crew_chat_messages_pkey PRIMARY KEY (id);


--
-- Name: crew_events crew_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_events
    ADD CONSTRAINT crew_events_pkey PRIMARY KEY (id);


--
-- Name: crew_members crew_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_members
    ADD CONSTRAINT crew_members_pkey PRIMARY KEY (id);


--
-- Name: crews crews_invite_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crews
    ADD CONSTRAINT crews_invite_code_key UNIQUE (invite_code);


--
-- Name: crews crews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crews
    ADD CONSTRAINT crews_pkey PRIMARY KEY (id);


--
-- Name: daily_bonus_claims daily_bonus_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_bonus_claims
    ADD CONSTRAINT daily_bonus_claims_pkey PRIMARY KEY (id);


--
-- Name: first_purchase_offers first_purchase_offers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.first_purchase_offers
    ADD CONSTRAINT first_purchase_offers_pkey PRIMARY KEY (player_id);


--
-- Name: friend_requests friend_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_requests
    ADD CONSTRAINT friend_requests_pkey PRIMARY KEY (id);


--
-- Name: game_table_snapshots game_table_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.game_table_snapshots
    ADD CONSTRAINT game_table_snapshots_pkey PRIMARY KEY (persist_key);


--
-- Name: hand_xp_awards hand_xp_awards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hand_xp_awards
    ADD CONSTRAINT hand_xp_awards_pkey PRIMARY KEY (player_id, game_id, hand_id);


--
-- Name: house_rake_logs house_rake_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.house_rake_logs
    ADD CONSTRAINT house_rake_logs_pkey PRIMARY KEY (id);


--
-- Name: ladyluck_race_results ladyluck_race_results_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ladyluck_race_results
    ADD CONSTRAINT ladyluck_race_results_pkey PRIMARY KEY (id);


--
-- Name: notification_claims notification_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_claims
    ADD CONSTRAINT notification_claims_pkey PRIMARY KEY (id);


--
-- Name: notification_claims notification_claims_player_event_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_claims
    ADD CONSTRAINT notification_claims_player_event_unique UNIQUE (player_id, event_key);


--
-- Name: notification_devices notification_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_devices
    ADD CONSTRAINT notification_devices_pkey PRIMARY KEY (token);


--
-- Name: notification_preferences notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (player_id);


--
-- Name: personal_chip_gifts personal_chip_gifts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.personal_chip_gifts
    ADD CONSTRAINT personal_chip_gifts_pkey PRIMARY KEY (id);


--
-- Name: player_collectibles player_collectibles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_collectibles
    ADD CONSTRAINT player_collectibles_pkey PRIMARY KEY (player_id, collectible_id);


--
-- Name: player_inventory player_inventory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_inventory
    ADD CONSTRAINT player_inventory_pkey PRIMARY KEY (id);


--
-- Name: player_inventory player_inventory_player_id_cosmetic_item_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_inventory
    ADD CONSTRAINT player_inventory_player_id_cosmetic_item_id_key UNIQUE (player_id, cosmetic_item_id);


--
-- Name: player_profiles player_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_profiles
    ADD CONSTRAINT player_profiles_pkey PRIMARY KEY (id);


--
-- Name: player_referrals player_referrals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_referrals
    ADD CONSTRAINT player_referrals_pkey PRIMARY KEY (id);


--
-- Name: player_referrals player_referrals_referee_player_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_referrals
    ADD CONSTRAINT player_referrals_referee_player_id_key UNIQUE (referee_player_id);


--
-- Name: player_reports player_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_reports
    ADD CONSTRAINT player_reports_pkey PRIMARY KEY (id);


--
-- Name: pubsub_processed_messages pubsub_processed_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pubsub_processed_messages
    ADD CONSTRAINT pubsub_processed_messages_pkey PRIMARY KEY (message_id);


--
-- Name: purchase_transactions purchase_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_transactions
    ADD CONSTRAINT purchase_transactions_pkey PRIMARY KEY (id);


--
-- Name: purchase_transactions purchase_transactions_purchase_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_transactions
    ADD CONSTRAINT purchase_transactions_purchase_token_key UNIQUE (purchase_token);


--
-- Name: quest_progress quest_progress_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_progress
    ADD CONSTRAINT quest_progress_pkey PRIMARY KEY (id);


--
-- Name: recent_co_seated_players recent_co_seated_players_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recent_co_seated_players
    ADD CONSTRAINT recent_co_seated_players_pkey PRIMARY KEY (player_id, other_player_id);


--
-- Name: rewarded_ad_sessions rewarded_ad_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewarded_ad_sessions
    ADD CONSTRAINT rewarded_ad_sessions_pkey PRIMARY KEY (id);


--
-- Name: rewarded_ad_sessions rewarded_ad_sessions_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewarded_ad_sessions
    ADD CONSTRAINT rewarded_ad_sessions_transaction_id_key UNIQUE (transaction_id);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (token);


--
-- Name: stripe_transactions stripe_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_transactions
    ADD CONSTRAINT stripe_transactions_pkey PRIMARY KEY (id);


--
-- Name: subscription_events subscription_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_events
    ADD CONSTRAINT subscription_events_pkey PRIMARY KEY (id);


--
-- Name: subscription_period_credits subscription_period_credits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_period_credits
    ADD CONSTRAINT subscription_period_credits_pkey PRIMARY KEY (credit_key);


--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);


--
-- Name: subscriptions subscriptions_purchase_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_purchase_token_key UNIQUE (purchase_token);


--
-- Name: time_bank_events time_bank_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_bank_events
    ADD CONSTRAINT time_bank_events_pkey PRIMARY KEY (id);


--
-- Name: admin_actions_admin_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX admin_actions_admin_idx ON public.admin_actions USING btree (admin_id);


--
-- Name: admin_actions_target_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX admin_actions_target_idx ON public.admin_actions USING btree (target_player_id);


--
-- Name: admin_actions_type_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX admin_actions_type_created_idx ON public.admin_actions USING btree (action_type, created_at);


--
-- Name: analytics_events_date_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX analytics_events_date_event_idx ON public.analytics_events USING btree (event_date, event_type);


--
-- Name: analytics_events_player_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX analytics_events_player_event_idx ON public.analytics_events USING btree (player_id, event_type);


--
-- Name: blocked_players_blocker_blocked_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX blocked_players_blocker_blocked_uniq ON public.blocked_players USING btree (blocker_id, blocked_id);


--
-- Name: blocked_players_blocker_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX blocked_players_blocker_idx ON public.blocked_players USING btree (blocker_id);


--
-- Name: championship_daily_player_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX championship_daily_player_idx ON public.championship_daily USING btree (player_id);


--
-- Name: championship_daily_week_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX championship_daily_week_idx ON public.championship_daily USING btree (week_key);


--
-- Name: chip_tx_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX chip_tx_created_at_idx ON public.chip_transactions USING btree (created_at);


--
-- Name: chip_tx_player_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX chip_tx_player_created_idx ON public.chip_transactions USING btree (player_id, created_at);


--
-- Name: chip_tx_reason_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX chip_tx_reason_idx ON public.chip_transactions USING btree (reason);


--
-- Name: chip_tx_source_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX chip_tx_source_created_idx ON public.chip_transactions USING btree (source, created_at);


--
-- Name: friend_requests_pair_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX friend_requests_pair_uniq ON public.friend_requests USING btree (LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id));


--
-- Name: friend_requests_recipient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX friend_requests_recipient_idx ON public.friend_requests USING btree (recipient_id, status);


--
-- Name: friend_requests_requester_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX friend_requests_requester_idx ON public.friend_requests USING btree (requester_id, status);


--
-- Name: game_table_snapshots_mode_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX game_table_snapshots_mode_idx ON public.game_table_snapshots USING btree (mode_id);


--
-- Name: game_table_snapshots_saved_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX game_table_snapshots_saved_idx ON public.game_table_snapshots USING btree (saved_at);


--
-- Name: house_rake_logs_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX house_rake_logs_created_idx ON public.house_rake_logs USING btree (created_at);


--
-- Name: house_rake_logs_mode_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX house_rake_logs_mode_idx ON public.house_rake_logs USING btree (game_mode);


--
-- Name: idx_cosmetic_purchases_player_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cosmetic_purchases_player_id ON public.cosmetic_purchases USING btree (player_id);


--
-- Name: idx_crew_chat_crew_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_crew_chat_crew_time ON public.crew_chat_messages USING btree (crew_id, created_at DESC);


--
-- Name: idx_crew_events_crew; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_crew_events_crew ON public.crew_events USING btree (crew_id, occurred_at DESC);


--
-- Name: idx_crew_members_crew_player; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_crew_members_crew_player ON public.crew_members USING btree (crew_id, player_id);


--
-- Name: idx_crew_members_player; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_crew_members_player ON public.crew_members USING btree (player_id);


--
-- Name: idx_crews_captain; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_crews_captain ON public.crews USING btree (captain_id);


--
-- Name: idx_crews_name_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_crews_name_ci ON public.crews USING btree (lower((name)::text)) WHERE (disbanded_at IS NULL);


--
-- Name: idx_daily_bonus_claims_player_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_daily_bonus_claims_player_id ON public.daily_bonus_claims USING btree (player_id);


--
-- Name: idx_player_inventory_player_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_player_inventory_player_id ON public.player_inventory USING btree (player_id);


--
-- Name: idx_player_profiles_current_crew_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_player_profiles_current_crew_id ON public.player_profiles USING btree (current_crew_id) WHERE (current_crew_id IS NOT NULL);


--
-- Name: idx_pt_player; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pt_player ON public.purchase_transactions USING btree (player_id);


--
-- Name: idx_sessions_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sessions_expires ON public.sessions USING btree (expires_at);


--
-- Name: idx_sessions_player; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sessions_player ON public.sessions USING btree (player_id);


--
-- Name: idx_sub_events_player; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sub_events_player ON public.subscription_events USING btree (player_id);


--
-- Name: idx_sub_events_sub; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sub_events_sub ON public.subscription_events USING btree (subscription_id);


--
-- Name: idx_subscriptions_player_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subscriptions_player_id ON public.subscriptions USING btree (player_id);


--
-- Name: idx_subscriptions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subscriptions_status ON public.subscriptions USING btree (status);


--
-- Name: idx_tbe_occurred; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tbe_occurred ON public.time_bank_events USING btree (occurred_at DESC);


--
-- Name: idx_tbe_player; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tbe_player ON public.time_bank_events USING btree (player_id);


--
-- Name: ll_race_results_played_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ll_race_results_played_idx ON public.ladyluck_race_results USING btree (played_at);


--
-- Name: ll_race_results_room_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ll_race_results_room_idx ON public.ladyluck_race_results USING btree (room_type);


--
-- Name: notification_devices_installation_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX notification_devices_installation_unique ON public.notification_devices USING btree (installation_id);


--
-- Name: notification_devices_player_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notification_devices_player_idx ON public.notification_devices USING btree (player_id);


--
-- Name: personal_chip_gifts_cooldown_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX personal_chip_gifts_cooldown_idx ON public.personal_chip_gifts USING btree (table_id, sender_id, recipient_id, created_at);


--
-- Name: player_profiles_email_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX player_profiles_email_unique ON public.player_profiles USING btree (email) WHERE (email IS NOT NULL);


--
-- Name: player_profiles_referral_code_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX player_profiles_referral_code_uidx ON public.player_profiles USING btree (referral_code);


--
-- Name: player_referrals_referrer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_referrals_referrer_idx ON public.player_referrals USING btree (referrer_player_id);


--
-- Name: player_reports_reported_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_reports_reported_idx ON public.player_reports USING btree (reported_id);


--
-- Name: player_reports_reporter_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_reports_reporter_idx ON public.player_reports USING btree (reporter_id);


--
-- Name: player_reports_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX player_reports_status_idx ON public.player_reports USING btree (status);


--
-- Name: pubsub_processed_messages_processed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pubsub_processed_messages_processed_idx ON public.pubsub_processed_messages USING btree (processed_at);


--
-- Name: quest_progress_player_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX quest_progress_player_idx ON public.quest_progress USING btree (player_id);


--
-- Name: quest_progress_player_quest_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX quest_progress_player_quest_uniq ON public.quest_progress USING btree (player_id, quest_id);


--
-- Name: recent_co_seated_players_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recent_co_seated_players_recent_idx ON public.recent_co_seated_players USING btree (player_id, last_played_at DESC);


--
-- Name: rewarded_ad_player_bust_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX rewarded_ad_player_bust_idx ON public.rewarded_ad_sessions USING btree (player_id, bust_event_id);


--
-- Name: rewarded_ad_sessions_player_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewarded_ad_sessions_player_created_idx ON public.rewarded_ad_sessions USING btree (player_id, created_at);


--
-- Name: subscription_period_credits_sub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscription_period_credits_sub_idx ON public.subscription_period_credits USING btree (subscription_id);


--
-- Name: admin_actions admin_actions_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.player_profiles(id);


--
-- Name: admin_actions admin_actions_target_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_target_player_id_fkey FOREIGN KEY (target_player_id) REFERENCES public.player_profiles(id);


--
-- Name: blocked_players blocked_players_blocked_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_players
    ADD CONSTRAINT blocked_players_blocked_id_fkey FOREIGN KEY (blocked_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: blocked_players blocked_players_blocker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_players
    ADD CONSTRAINT blocked_players_blocker_id_fkey FOREIGN KEY (blocker_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: bust_rescue_offers bust_rescue_offers_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bust_rescue_offers
    ADD CONSTRAINT bust_rescue_offers_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: championship_daily championship_daily_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.championship_daily
    ADD CONSTRAINT championship_daily_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: chip_transactions chip_transactions_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chip_transactions
    ADD CONSTRAINT chip_transactions_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: club_chip_requests club_chip_requests_crew_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.club_chip_requests
    ADD CONSTRAINT club_chip_requests_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES public.crews(id);


--
-- Name: club_chip_requests club_chip_requests_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.club_chip_requests
    ADD CONSTRAINT club_chip_requests_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id);


--
-- Name: cosmetic_purchases cosmetic_purchases_cosmetic_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cosmetic_purchases
    ADD CONSTRAINT cosmetic_purchases_cosmetic_item_id_fkey FOREIGN KEY (cosmetic_item_id) REFERENCES public.cosmetic_items(id);


--
-- Name: cosmetic_purchases cosmetic_purchases_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cosmetic_purchases
    ADD CONSTRAINT cosmetic_purchases_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: crew_chat_messages crew_chat_messages_crew_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_chat_messages
    ADD CONSTRAINT crew_chat_messages_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES public.crews(id) ON DELETE CASCADE;


--
-- Name: crew_chat_messages crew_chat_messages_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_chat_messages
    ADD CONSTRAINT crew_chat_messages_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: crew_events crew_events_crew_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_events
    ADD CONSTRAINT crew_events_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES public.crews(id) ON DELETE CASCADE;


--
-- Name: crew_events crew_events_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_events
    ADD CONSTRAINT crew_events_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: crew_members crew_members_crew_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_members
    ADD CONSTRAINT crew_members_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES public.crews(id) ON DELETE CASCADE;


--
-- Name: crew_members crew_members_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crew_members
    ADD CONSTRAINT crew_members_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: crews crews_captain_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crews
    ADD CONSTRAINT crews_captain_id_fkey FOREIGN KEY (captain_id) REFERENCES public.player_profiles(id);


--
-- Name: daily_bonus_claims daily_bonus_claims_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_bonus_claims
    ADD CONSTRAINT daily_bonus_claims_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: first_purchase_offers first_purchase_offers_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.first_purchase_offers
    ADD CONSTRAINT first_purchase_offers_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: friend_requests friend_requests_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_requests
    ADD CONSTRAINT friend_requests_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: friend_requests friend_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.friend_requests
    ADD CONSTRAINT friend_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: hand_xp_awards hand_xp_awards_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hand_xp_awards
    ADD CONSTRAINT hand_xp_awards_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: notification_claims notification_claims_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_claims
    ADD CONSTRAINT notification_claims_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: notification_devices notification_devices_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_devices
    ADD CONSTRAINT notification_devices_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: notification_preferences notification_preferences_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: personal_chip_gifts personal_chip_gifts_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.personal_chip_gifts
    ADD CONSTRAINT personal_chip_gifts_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: personal_chip_gifts personal_chip_gifts_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.personal_chip_gifts
    ADD CONSTRAINT personal_chip_gifts_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: player_collectibles player_collectibles_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_collectibles
    ADD CONSTRAINT player_collectibles_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: player_inventory player_inventory_cosmetic_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_inventory
    ADD CONSTRAINT player_inventory_cosmetic_item_id_fkey FOREIGN KEY (cosmetic_item_id) REFERENCES public.cosmetic_items(id);


--
-- Name: player_inventory player_inventory_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_inventory
    ADD CONSTRAINT player_inventory_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: player_profiles player_profiles_referred_by_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_profiles
    ADD CONSTRAINT player_profiles_referred_by_player_id_fkey FOREIGN KEY (referred_by_player_id) REFERENCES public.player_profiles(id) ON DELETE SET NULL;


--
-- Name: player_referrals player_referrals_referee_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_referrals
    ADD CONSTRAINT player_referrals_referee_player_id_fkey FOREIGN KEY (referee_player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: player_referrals player_referrals_referrer_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_referrals
    ADD CONSTRAINT player_referrals_referrer_player_id_fkey FOREIGN KEY (referrer_player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: player_reports player_reports_reported_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_reports
    ADD CONSTRAINT player_reports_reported_id_fkey FOREIGN KEY (reported_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: player_reports player_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_reports
    ADD CONSTRAINT player_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: player_reports player_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.player_reports
    ADD CONSTRAINT player_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.player_profiles(id);


--
-- Name: purchase_transactions purchase_transactions_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_transactions
    ADD CONSTRAINT purchase_transactions_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: quest_progress quest_progress_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quest_progress
    ADD CONSTRAINT quest_progress_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: recent_co_seated_players recent_co_seated_players_other_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recent_co_seated_players
    ADD CONSTRAINT recent_co_seated_players_other_player_id_fkey FOREIGN KEY (other_player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: recent_co_seated_players recent_co_seated_players_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recent_co_seated_players
    ADD CONSTRAINT recent_co_seated_players_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: rewarded_ad_sessions rewarded_ad_sessions_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewarded_ad_sessions
    ADD CONSTRAINT rewarded_ad_sessions_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: sessions sessions_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: stripe_transactions stripe_transactions_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stripe_transactions
    ADD CONSTRAINT stripe_transactions_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: subscription_events subscription_events_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_events
    ADD CONSTRAINT subscription_events_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: subscription_events subscription_events_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_events
    ADD CONSTRAINT subscription_events_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON DELETE SET NULL;


--
-- Name: subscription_period_credits subscription_period_credits_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_period_credits
    ADD CONSTRAINT subscription_period_credits_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id);


--
-- Name: subscription_period_credits subscription_period_credits_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_period_credits
    ADD CONSTRAINT subscription_period_credits_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id);


--
-- Name: subscriptions subscriptions_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- Name: time_bank_events time_bank_events_player_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.time_bank_events
    ADD CONSTRAINT time_bank_events_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.player_profiles(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict otG6oOHXQJbBsRLeHlmpg3UE0qLb6oeOVXhkMVGzNd5rlHPAEzsIJP4UPB7Mihj

