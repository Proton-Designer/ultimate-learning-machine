-- ============================================================================
-- ULM starting schema (single migration, drafted for an EMPTY database).
--
-- Written from the FINAL state of the database objects ULM uses in the app it is
-- being extracted from (a replay of that app's baseline + later migrations,
-- dumped and pruned), not from a replay of its migration history. Not carried over:
-- School (classes, exams, questions), daily tasks, life areas, reflection cards and
-- card-to-day links. Study sessions have their own table (study_sessions).
-- Nothing in this file names a deployment: the timer reads `app_url` and
-- `self_mastery_ingestion_secret` from the vault, which are left unset on purpose.
--
-- Conventions:
--   * Row-level security is on for every table. Review/verdict logs are append-only.
--   * Every foreign key to a user-owned table carries user_id; ON DELETE SET NULL is
--     always limited to the one nullable column (an unqualified SET NULL would try to
--     null user_id and make the parent undeletable).
--   * Nothing is executable by `anon`. Functions are closed by default and opened
--     explicitly in section 10.
--
-- Apply once to an empty Supabase database as the `postgres` role.
-- ============================================================================

begin;

-- pgvector may already be installed in `public` or in `extensions`: find its type and operators in either.
set local search_path = public, extensions, pg_temp;

-- 1. Extensions ---------------------------------------------------------------
create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema public;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;

-- 2. Types --------------------------------------------------------------------
CREATE TYPE public.book_status AS ENUM (
    'uploading',
    'processing',
    'ready',
    'failed'
);

CREATE TYPE public.confidence_level AS ENUM (
    'sure',
    'think_so',
    'guessing'
);

CREATE TYPE public.evidence_strength AS ENUM (
    'author_anecdote',
    'single_study',
    'strong_research'
);

CREATE TYPE public.extracted_by AS ENUM (
    'model',
    'heuristic',
    'seed'
);

CREATE TYPE public.fsrs_state AS ENUM (
    'new',
    'learning',
    'review',
    'relearning'
);

CREATE TYPE public.ingest_stage AS ENUM (
    'queued',
    'extracting_text',
    'parsing_structure',
    'chunking',
    'embedding',
    'extracting_lessons',
    'merging',
    'verifying_grounding',
    'generating_cards',
    'finalizing',
    'done',
    'failed'
);

CREATE TYPE public.lesson_status AS ENUM (
    'active',
    'archived',
    'rejected'
);

CREATE TYPE public.lesson_verdict AS ENUM (
    'adopted',
    'abandoned',
    'still_testing'
);

CREATE TYPE public.prompt_type AS ENUM (
    'free_recall',
    'application',
    'cloze',
    'why'
);

CREATE TYPE public.relevance_floor_status AS ENUM (
    'not_checked',
    'passed',
    'failed'
);


SET default_tablespace = '';

SET default_table_access_method = heap;

-- 3. Tables -------------------------------------------------------------------
-- books
CREATE TABLE public.books (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    author text,
    file_path text,
    file_size_bytes bigint,
    status public.book_status DEFAULT 'uploading'::public.book_status NOT NULL,
    stage public.ingest_stage DEFAULT 'queued'::public.ingest_stage NOT NULL,
    progress_pct integer DEFAULT 0 NOT NULL,
    page_count integer,
    lesson_count integer DEFAULT 0 NOT NULL,
    error_message text,
    cover_hue integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ready_at timestamp with time zone,
    deck_completed_at timestamp with time zone,
    deleted_at timestamp with time zone,
    ingestion_mode text DEFAULT 'standard'::text NOT NULL,
    milestone_80_at timestamp with time zone,
    reader_status text DEFAULT 'none'::text NOT NULL,
    reader_word_count integer,
    reader_source text,
    reader_source_url text,
    reader_error text,
    reader_doc_version smallint,
    CONSTRAINT books_file_size_bytes_range CHECK (((file_size_bytes IS NULL) OR ((file_size_bytes >= 0) AND (file_size_bytes <= 52428800)))),
    CONSTRAINT books_file_path_own_folder CHECK (((file_path IS NULL) OR (starts_with(file_path, (user_id)::text || '/') AND (POSITION(('..'::text) IN (file_path)) = 0)))),
    CONSTRAINT books_ingestion_mode_check CHECK ((ingestion_mode = ANY (ARRAY['standard'::text, 'batch'::text, 'reader'::text]))),
    CONSTRAINT books_progress_pct_check CHECK (((progress_pct >= 0) AND (progress_pct <= 100))),
    CONSTRAINT books_reader_source_check CHECK (((reader_source IS NULL) OR (reader_source = ANY (ARRAY['pdf'::text, 'epub'::text, 'paste'::text, 'text'::text, 'url'::text])))),
    CONSTRAINT books_reader_status_check CHECK ((reader_status = ANY (ARRAY['none'::text, 'preparing'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT books_reader_word_count_check CHECK (((reader_word_count IS NULL) OR (reader_word_count >= 0)))
);

-- book_sections
CREATE TABLE public.book_sections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    book_id uuid NOT NULL,
    user_id uuid NOT NULL,
    title text,
    sort_order integer DEFAULT 0 NOT NULL,
    page_start integer,
    page_end integer,
    level integer DEFAULT 1 NOT NULL,
    summary text,
    summarized_by public.extracted_by,
    summary_model text,
    summary_source_chunk_ids uuid[],
    summarized_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT book_sections_summary_provenance_pair CHECK (((summary IS NULL) = (summarized_by IS NULL)))
);

-- source_chunks
CREATE TABLE public.source_chunks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    book_id uuid NOT NULL,
    user_id uuid NOT NULL,
    section_id uuid,
    text text NOT NULL,
    page_start integer,
    page_end integer,
    token_count integer,
    sort_order integer DEFAULT 0 NOT NULL,
    embedding vector(384),
    embedding_model text
);

-- lessons
CREATE TABLE public.lessons (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    book_id uuid NOT NULL,
    user_id uuid NOT NULL,
    section_id uuid,
    source_chunk_id uuid,
    title text NOT NULL,
    core_claim text,
    mechanism text,
    action_template text,
    evidence_strength public.evidence_strength,
    provenance_quote text NOT NULL,
    page_ref integer,
    rank integer,
    status public.lesson_status DEFAULT 'active'::public.lesson_status NOT NULL,
    embedding vector(384),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    extracted_by public.extracted_by,
    relevance_floor public.relevance_floor_status DEFAULT 'not_checked'::public.relevance_floor_status NOT NULL,
    embedding_model text,
    CONSTRAINT lessons_provenance_quote_check CHECK ((length(btrim(provenance_quote)) > 0))
);

-- cards
CREATE TABLE public.cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lesson_id uuid NOT NULL,
    book_id uuid NOT NULL,
    user_id uuid NOT NULL,
    prompt_type public.prompt_type NOT NULL,
    prompt text NOT NULL,
    answer text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    suspended_at timestamp with time zone,
    suspended_reason text,
    CONSTRAINT cards_suspended_reason_known CHECK ((suspended_reason = 'promotion_adopted'::text)),
    CONSTRAINT cards_suspension_pair CHECK (((suspended_at IS NULL) = (suspended_reason IS NULL)))
);

-- sources
CREATE TABLE public.sources (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    book_id uuid NOT NULL,
    CONSTRAINT sources_kind_check CHECK ((kind = 'book'::text))
);

-- study_sessions
CREATE TABLE public.study_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    local_date date NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    cards_reviewed integer,
    new_cards_introduced integer,
    study_methods text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT study_sessions_study_methods_check CHECK ((study_methods <@ ARRAY['retrieval'::text, 'interleave'::text, 'draft'::text, 'recite'::text, 'compose'::text, 'cards'::text]))
);

-- card_states
CREATE TABLE public.card_states (
    card_id uuid NOT NULL,
    user_id uuid NOT NULL,
    book_id uuid NOT NULL,
    stability real,
    difficulty real,
    due_at timestamp with time zone,
    reps integer DEFAULT 0 NOT NULL,
    lapses integer DEFAULT 0 NOT NULL,
    state public.fsrs_state DEFAULT 'new'::public.fsrs_state NOT NULL,
    last_review_at timestamp with time zone,
    last_rating smallint,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learning_steps integer DEFAULT 0 NOT NULL,
    CONSTRAINT card_states_last_rating_check CHECK (((last_rating >= 1) AND (last_rating <= 4)))
);

-- reviews
CREATE TABLE public.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    card_id uuid NOT NULL,
    user_id uuid NOT NULL,
    book_id uuid NOT NULL,
    session_id uuid,
    rating smallint NOT NULL,
    confidence public.confidence_level,
    elapsed_ms integer,
    answered_text text,
    ai_feedback text,
    ai_suggested_rating smallint,
    state_before public.fsrs_state,
    stability_before real,
    difficulty_before real,
    stability_after real,
    difficulty_after real,
    scheduled_days real,
    reviewed_at timestamp with time zone DEFAULT now() NOT NULL,
    request_retention real NOT NULL,
    state_after public.fsrs_state NOT NULL,
    learning_steps_after integer NOT NULL,
    CONSTRAINT reviews_ai_suggested_rating_check CHECK (((ai_suggested_rating >= 1) AND (ai_suggested_rating <= 4))),
    CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 4)))
);

-- self_explanations
CREATE TABLE public.self_explanations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    lesson_id uuid NOT NULL,
    session_id uuid,
    prompt text NOT NULL,
    response text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- user_settings
CREATE TABLE public.user_settings (
    user_id uuid DEFAULT auth.uid() NOT NULL,
    daily_new_limit integer DEFAULT 5 NOT NULL,
    notification_enabled boolean DEFAULT true NOT NULL,
    notification_time time without time zone DEFAULT '19:00:00'::time without time zone NOT NULL,
    desired_retention numeric(3,2) DEFAULT 0.90 NOT NULL,
    ai_grading_enabled boolean DEFAULT true NOT NULL,
    session_target_minutes integer DEFAULT 8 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reader_wpm smallint DEFAULT 300 NOT NULL,
    reader_font_scale numeric(3,2) DEFAULT 1 NOT NULL,
    reader_theme text DEFAULT 'dark'::text NOT NULL,
    reader_voice_uri text,
    reader_speech_rate numeric(3,2) DEFAULT 1 NOT NULL,
    reader_focal_lines boolean DEFAULT true NOT NULL,
    reader_daily_word_goal integer,
    CONSTRAINT user_settings_daily_new_limit_check CHECK (((daily_new_limit >= 0) AND (daily_new_limit <= 50))),
    CONSTRAINT user_settings_desired_retention_check CHECK (((desired_retention >= 0.70) AND (desired_retention <= 0.99))),
    CONSTRAINT user_settings_reader_daily_word_goal_check CHECK (((reader_daily_word_goal IS NULL) OR (reader_daily_word_goal > 0))),
    CONSTRAINT user_settings_reader_font_scale_check CHECK (((reader_font_scale >= 0.75) AND (reader_font_scale <= (2)::numeric))),
    CONSTRAINT user_settings_reader_speech_rate_check CHECK (((reader_speech_rate >= 0.5) AND (reader_speech_rate <= (3)::numeric))),
    CONSTRAINT user_settings_reader_theme_check CHECK ((reader_theme = ANY (ARRAY['dark'::text, 'light'::text, 'sepia'::text, 'contrast'::text]))),
    CONSTRAINT user_settings_reader_wpm_check CHECK (((reader_wpm >= 100) AND (reader_wpm <= 1000)))
);

-- user_stats
CREATE TABLE public.user_stats (
    user_id uuid DEFAULT auth.uid() NOT NULL,
    current_streak integer DEFAULT 0 NOT NULL,
    longest_streak integer DEFAULT 0 NOT NULL,
    freezes_available integer DEFAULT 0 NOT NULL,
    last_session_date date,
    total_reviews integer DEFAULT 0 NOT NULL,
    week_start_date date,
    sessions_this_week integer DEFAULT 0 NOT NULL,
    freezes_used_total integer DEFAULT 0 NOT NULL,
    total_sessions integer DEFAULT 0 NOT NULL
);

-- fsrs_user_parameters
CREATE TABLE public.fsrs_user_parameters (
    user_id uuid NOT NULL,
    weights real[] NOT NULL,
    trained_at timestamp with time zone NOT NULL,
    review_count_at_train integer NOT NULL,
    loss real,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

-- ingestion_jobs
CREATE TABLE public.ingestion_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    book_id uuid NOT NULL,
    user_id uuid NOT NULL,
    stage public.ingest_stage DEFAULT 'queued'::public.ingest_stage NOT NULL,
    cursor_attempt integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 3 NOT NULL,
    leased_until timestamp with time zone,
    last_error text,
    reingest boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cursor_chunk_index integer,
    skipped_positions integer DEFAULT 0 NOT NULL,
    consecutive_skipped_positions integer DEFAULT 0 NOT NULL,
    waiting_on_agent_since timestamp with time zone
);

-- ingestion_job_stage_attempts
CREATE TABLE public.ingestion_job_stage_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    user_id uuid NOT NULL,
    stage public.ingest_stage NOT NULL,
    chunk_index integer,
    attempt integer DEFAULT 1 NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    succeeded boolean,
    tokens_in integer,
    tokens_out integer,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ingestion_job_stage_attempts_attempt_check CHECK ((attempt >= 1)),
    CONSTRAINT ingestion_job_stage_attempts_error_shape CHECK (((error IS NULL) OR (succeeded IS FALSE))),
    CONSTRAINT ingestion_job_stage_attempts_finish_shape CHECK ((((finished_at IS NULL) AND (succeeded IS NULL)) OR ((finished_at IS NOT NULL) AND (succeeded IS NOT NULL))))
);

-- ingestion_driver_heartbeats
CREATE TABLE public.ingestion_driver_heartbeats (
    id smallint NOT NULL,
    last_polled_at timestamp with time zone NOT NULL,
    last_kicked_at timestamp with time zone,
    CONSTRAINT ingestion_driver_heartbeats_singleton CHECK ((id = 1))
);

-- pending_storage_deletions
CREATE TABLE public.pending_storage_deletions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    storage_path text NOT NULL,
    user_id uuid NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pending_storage_deletions_path_own_folder CHECK ((starts_with(storage_path, (user_id)::text || '/') AND (POSITION(('..'::text) IN (storage_path)) = 0)))
);

-- lesson_promotions
CREATE TABLE public.lesson_promotions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    lesson_id uuid NOT NULL,
    accepted_text text NOT NULL,
    cadence text,
    cue text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    verdict_due_at timestamp with time zone DEFAULT (now() + '30 days'::interval) NOT NULL,
    retired_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lesson_promotions_accepted_text_check CHECK ((length(btrim(accepted_text)) > 0))
);

-- lesson_verdicts
CREATE TABLE public.lesson_verdicts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    promotion_id uuid NOT NULL,
    verdict public.lesson_verdict NOT NULL,
    reason text,
    verdict_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lesson_verdicts_abandoned_needs_reason CHECK (((verdict <> 'abandoned'::public.lesson_verdict) OR ((reason IS NOT NULL) AND (length(btrim(reason)) > 0))))
);

-- reader_positions
CREATE TABLE public.reader_positions (
    user_id uuid DEFAULT auth.uid() NOT NULL,
    book_id uuid NOT NULL,
    word_index integer NOT NULL,
    wpm smallint,
    client_updated_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reader_positions_word_index_check CHECK ((word_index >= 0)),
    CONSTRAINT reader_positions_wpm_check CHECK (((wpm IS NULL) OR ((wpm >= 50) AND (wpm <= 2000))))
);

-- reader_highlights
CREATE TABLE public.reader_highlights (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    book_id uuid NOT NULL,
    start_word integer NOT NULL,
    end_word integer NOT NULL,
    text text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reader_highlights_note_check CHECK (((note IS NULL) OR (length(note) <= 2000))),
    CONSTRAINT reader_highlights_range_check CHECK ((end_word >= start_word)),
    CONSTRAINT reader_highlights_start_word_check CHECK ((start_word >= 0)),
    CONSTRAINT reader_highlights_text_check CHECK (((length(text) >= 1) AND (length(text) <= 4000)))
);

-- reader_sessions
CREATE TABLE public.reader_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    book_id uuid NOT NULL,
    local_date date NOT NULL,
    started_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone NOT NULL,
    words_read integer NOT NULL,
    mode text NOT NULL,
    avg_wpm smallint,
    CONSTRAINT reader_sessions_avg_wpm_check CHECK (((avg_wpm IS NULL) OR ((avg_wpm >= 0) AND (avg_wpm <= 5000)))),
    CONSTRAINT reader_sessions_mode_check CHECK ((mode = ANY (ARRAY['rsvp'::text, 'page'::text, 'listen'::text]))),
    CONSTRAINT reader_sessions_time_check CHECK ((ended_at >= started_at)),
    CONSTRAINT reader_sessions_words_read_check CHECK ((words_read >= 0))
);

-- ulm_weekly_recaps
CREATE TABLE public.ulm_weekly_recaps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    week_start date NOT NULL,
    overall_retention_pct numeric(5,2) NOT NULL,
    trend text NOT NULL,
    strongest_book_id uuid,
    strongest_book_title text,
    weakest_book_id uuid,
    weakest_book_title text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ulm_weekly_recaps_overall_retention_pct_check CHECK (((overall_retention_pct >= (0)::numeric) AND (overall_retention_pct <= (100)::numeric))),
    CONSTRAINT ulm_weekly_recaps_trend_check CHECK ((trend = ANY (ARRAY['up'::text, 'down'::text, 'flat'::text, 'no_data'::text])))
);

-- ai_feedback_notes
CREATE TABLE public.ai_feedback_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    kind text NOT NULL,
    card_id uuid,
    lesson_id uuid,
    attempt_text text NOT NULL,
    feedback_text text NOT NULL,
    suggested_rating smallint,
    follow_up_questions jsonb,
    provider text DEFAULT 'mcp'::text NOT NULL,
    model text,
    agent_job_id uuid,
    seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_feedback_notes_attempt_text_check CHECK (((char_length(attempt_text) >= 1) AND (char_length(attempt_text) <= 4000))),
    CONSTRAINT ai_feedback_notes_feedback_text_check CHECK (((char_length(feedback_text) >= 1) AND (char_length(feedback_text) <= 1500))),
    CONSTRAINT ai_feedback_notes_follow_up_questions_check CHECK (((follow_up_questions IS NULL) OR ((jsonb_typeof(follow_up_questions) = 'array'::text) AND ((jsonb_array_length(follow_up_questions) >= 1) AND (jsonb_array_length(follow_up_questions) <= 3))))),
    CONSTRAINT ai_feedback_notes_kind_check CHECK ((kind = ANY (ARRAY['answer_feedback'::text, 'teach_back'::text]))),
    CONSTRAINT ai_feedback_notes_kind_subject CHECK ((((kind = 'answer_feedback'::text) AND (card_id IS NOT NULL)) OR ((kind = 'teach_back'::text) AND (lesson_id IS NOT NULL)))),
    CONSTRAINT ai_feedback_notes_one_subject CHECK (((card_id IS NULL) <> (lesson_id IS NULL))),
    CONSTRAINT ai_feedback_notes_suggested_rating_check CHECK (((suggested_rating IS NULL) OR ((suggested_rating >= 1) AND (suggested_rating <= 4))))
);

-- agent_jobs
CREATE TABLE public.agent_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    subject_type text,
    subject_id uuid,
    input jsonb NOT NULL,
    input_chars integer NOT NULL,
    result jsonb,
    error text,
    claimed_by uuid,
    claimed_at timestamp with time zone,
    lease_until timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    dedupe_key text,
    CONSTRAINT agent_jobs_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT agent_jobs_error_check CHECK (((error IS NULL) OR (char_length(error) <= 300))),
    CONSTRAINT agent_jobs_input_chars_check CHECK (((input_chars >= 0) AND (input_chars <= 30000))),
    CONSTRAINT agent_jobs_kind_check CHECK ((kind = ANY (ARRAY['self_mastery.answer_feedback'::text, 'self_mastery.teach_back_grade'::text, 'self_mastery.book_stage'::text]))),
    CONSTRAINT agent_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'claimed'::text, 'applying'::text, 'done'::text, 'failed'::text, 'cancelled'::text, 'expired'::text]))),
    CONSTRAINT agent_jobs_subject_type_check CHECK (((subject_type IS NULL) OR (subject_type = ANY (ARRAY['card'::text, 'lesson'::text, 'book'::text]))))
);

-- user_api_keys
CREATE TABLE public.user_api_keys (
    user_id uuid NOT NULL,
    provider text NOT NULL,
    encrypted_key text NOT NULL,
    key_last4 text NOT NULL,
    label text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_api_keys_key_last4_check CHECK ((length(key_last4) <= 8)),
    CONSTRAINT user_api_keys_provider_check CHECK ((provider = ANY (ARRAY['deepseek'::text, 'anthropic'::text, 'openai'::text, 'google'::text, 'moonshot'::text, 'xai'::text])))
);

-- user_ai_preferences
CREATE TABLE public.user_ai_preferences (
    user_id uuid NOT NULL,
    provider text DEFAULT 'deepseek'::text NOT NULL,
    model_tier text DEFAULT 'cheap'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_ai_preferences_model_tier_check CHECK ((model_tier = ANY (ARRAY['cheap'::text, 'capable'::text]))),
    CONSTRAINT user_ai_preferences_provider_check CHECK ((provider = ANY (ARRAY['deepseek'::text, 'anthropic'::text, 'openai'::text, 'google'::text, 'moonshot'::text, 'xai'::text])))
);

-- ai_usage_log
CREATE TABLE public.ai_usage_log (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    user_id uuid NOT NULL,
    feature text NOT NULL,
    provider text DEFAULT 'deepseek'::text NOT NULL,
    model text NOT NULL,
    key_source text NOT NULL,
    prompt_hash text NOT NULL,
    input_tokens integer DEFAULT 0 NOT NULL,
    cached_input_tokens integer DEFAULT 0 NOT NULL,
    completion_tokens integer DEFAULT 0 NOT NULL,
    reasoning_tokens integer DEFAULT 0 NOT NULL,
    cost_usd numeric(12,8) DEFAULT 0 NOT NULL,
    succeeded boolean NOT NULL,
    retry_count smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_usage_log_cached_le_input CHECK ((cached_input_tokens <= input_tokens)),
    CONSTRAINT ai_usage_log_key_source_check CHECK ((key_source = ANY (ARRAY['user'::text, 'server'::text]))),
    CONSTRAINT ai_usage_log_reasoning_le_completion CHECK ((reasoning_tokens <= completion_tokens))
);

-- push_subscriptions
CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- book_ready_notification_log
CREATE TABLE public.book_ready_notification_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    book_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- due_card_notification_log
CREATE TABLE public.due_card_notification_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid DEFAULT auth.uid() NOT NULL,
    sent_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- profiles
CREATE TABLE public.profiles (
    user_id uuid NOT NULL,
    display_name text,
    timezone text DEFAULT 'America/Chicago'::text NOT NULL,
    onboarding_completed boolean DEFAULT false NOT NULL,
    ai_monthly_spend_cap_usd numeric(10,2),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profiles_ai_monthly_spend_cap_usd_positive CHECK (((ai_monthly_spend_cap_usd IS NULL) OR (ai_monthly_spend_cap_usd > (0)::numeric)))
);

-- mcp_access_tokens
CREATE TABLE public.mcp_access_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    token_last4 text NOT NULL,
    label text,
    scopes text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    expires_at timestamp with time zone,
    client_kind text DEFAULT 'pat'::text NOT NULL,
    CONSTRAINT mcp_access_tokens_client_kind_check CHECK ((client_kind = ANY (ARRAY['pat'::text, 'mcp_oauth'::text, 'agent'::text]))),
    CONSTRAINT mcp_access_tokens_expires_after_created CHECK (((expires_at IS NULL) OR (expires_at > created_at))),
    CONSTRAINT mcp_access_tokens_scopes_check CHECK (((scopes <@ ARRAY['read'::text, 'write'::text, 'jobs'::text]) AND (cardinality(scopes) > 0))),
    CONSTRAINT mcp_access_tokens_token_last4_check CHECK ((length(token_last4) <= 8))
);

-- mcp_audit_log
CREATE TABLE public.mcp_audit_log (
    id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
    user_id uuid NOT NULL,
    token_id uuid,
    tool_name text NOT NULL,
    args jsonb NOT NULL,
    outcome text NOT NULL,
    result_summary text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    operation text NOT NULL,
    transport text DEFAULT 'mcp'::text NOT NULL,
    CONSTRAINT mcp_audit_log_outcome_check CHECK ((outcome = ANY (ARRAY['ok'::text, 'error'::text, 'denied'::text]))),
    CONSTRAINT mcp_audit_log_transport_check CHECK ((transport = ANY (ARRAY['mcp'::text, 'rest'::text, 'scheduler'::text])))
);

-- mcp_oauth_clients
CREATE TABLE public.mcp_oauth_clients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text NOT NULL,
    client_name text,
    redirect_uris text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    registration_ip_hash text,
    CONSTRAINT mcp_oauth_clients_redirect_uris_check CHECK (((cardinality(redirect_uris) > 0) AND (cardinality(redirect_uris) <= 10)))
);

-- mcp_oauth_codes
CREATE TABLE public.mcp_oauth_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code_hash text NOT NULL,
    client_id text NOT NULL,
    user_id uuid NOT NULL,
    redirect_uri text NOT NULL,
    code_challenge text NOT NULL,
    code_challenge_method text NOT NULL,
    resource text,
    scopes text[] NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mcp_oauth_codes_code_challenge_method_check CHECK ((code_challenge_method = 'S256'::text)),
    CONSTRAINT mcp_oauth_codes_scopes_check CHECK (((scopes <@ ARRAY['read'::text, 'write'::text, 'jobs'::text]) AND (cardinality(scopes) > 0)))
);

-- mcp_oauth_refresh_tokens
CREATE TABLE public.mcp_oauth_refresh_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash text NOT NULL,
    access_token_id uuid NOT NULL,
    client_id text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    rotated_at timestamp with time zone
);

-- mcp_rate_limit_buckets
CREATE TABLE public.mcp_rate_limit_buckets (
    bucket_key text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    hits integer DEFAULT 0 NOT NULL,
    CONSTRAINT mcp_rate_limit_buckets_hits_check CHECK ((hits >= 0))
);

-- 4. Primary keys and unique constraints --------------------------------------
ALTER TABLE ONLY public.books
    ADD CONSTRAINT books_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.book_sections
    ADD CONSTRAINT book_sections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.source_chunks
    ADD CONSTRAINT source_chunks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.lessons
    ADD CONSTRAINT lessons_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cards
    ADD CONSTRAINT cards_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sources
    ADD CONSTRAINT sources_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.study_sessions
    ADD CONSTRAINT study_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.card_states
    ADD CONSTRAINT card_states_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.self_explanations
    ADD CONSTRAINT self_explanations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.user_stats
    ADD CONSTRAINT user_stats_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.fsrs_user_parameters
    ADD CONSTRAINT fsrs_user_parameters_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.ingestion_jobs
    ADD CONSTRAINT ingestion_jobs_book_id_key UNIQUE (book_id);

ALTER TABLE ONLY public.ingestion_jobs
    ADD CONSTRAINT ingestion_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ingestion_job_stage_attempts
    ADD CONSTRAINT ingestion_job_stage_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ingestion_driver_heartbeats
    ADD CONSTRAINT ingestion_driver_heartbeats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pending_storage_deletions
    ADD CONSTRAINT pending_storage_deletions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.lesson_promotions
    ADD CONSTRAINT lesson_promotions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.lesson_verdicts
    ADD CONSTRAINT lesson_verdicts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.reader_positions
    ADD CONSTRAINT reader_positions_pkey PRIMARY KEY (user_id, book_id);

ALTER TABLE ONLY public.reader_highlights
    ADD CONSTRAINT reader_highlights_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.reader_highlights
    ADD CONSTRAINT reader_highlights_user_id_id_key UNIQUE (user_id, id);

ALTER TABLE ONLY public.reader_sessions
    ADD CONSTRAINT reader_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.reader_sessions
    ADD CONSTRAINT reader_sessions_user_id_id_key UNIQUE (user_id, id);

ALTER TABLE ONLY public.ulm_weekly_recaps
    ADD CONSTRAINT ulm_weekly_recaps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ulm_weekly_recaps
    ADD CONSTRAINT ulm_weekly_recaps_user_week_key UNIQUE (user_id, week_start);

ALTER TABLE ONLY public.ai_feedback_notes
    ADD CONSTRAINT ai_feedback_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.agent_jobs
    ADD CONSTRAINT agent_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.agent_jobs
    ADD CONSTRAINT agent_jobs_user_id_id_key UNIQUE (user_id, id);

ALTER TABLE ONLY public.user_api_keys
    ADD CONSTRAINT user_api_keys_pkey PRIMARY KEY (user_id, provider);

ALTER TABLE ONLY public.user_ai_preferences
    ADD CONSTRAINT user_ai_preferences_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.ai_usage_log
    ADD CONSTRAINT ai_usage_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.book_ready_notification_log
    ADD CONSTRAINT book_ready_notification_log_book_id_key UNIQUE (book_id);

ALTER TABLE ONLY public.book_ready_notification_log
    ADD CONSTRAINT book_ready_notification_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.due_card_notification_log
    ADD CONSTRAINT due_card_notification_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.due_card_notification_log
    ADD CONSTRAINT due_card_notification_log_user_date_key UNIQUE (user_id, sent_date);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.mcp_access_tokens
    ADD CONSTRAINT mcp_access_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_audit_log
    ADD CONSTRAINT mcp_audit_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_oauth_clients
    ADD CONSTRAINT mcp_oauth_clients_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_oauth_codes
    ADD CONSTRAINT mcp_oauth_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_oauth_refresh_tokens
    ADD CONSTRAINT mcp_oauth_refresh_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mcp_rate_limit_buckets
    ADD CONSTRAINT mcp_rate_limit_buckets_pkey PRIMARY KEY (bucket_key, window_start);

-- 5. Indexes (unique ones are the targets of the foreign keys below) ------------------------------------------------------------------
CREATE INDEX books_user_id ON public.books USING btree (user_id);

CREATE UNIQUE INDEX books_user_id_id_key ON public.books USING btree (user_id, id);

CREATE INDEX book_sections_book_id ON public.book_sections USING btree (book_id);

CREATE INDEX book_sections_user_id_book_id_fkx ON public.book_sections USING btree (user_id, book_id);

CREATE UNIQUE INDEX book_sections_user_id_id_key ON public.book_sections USING btree (user_id, id);

CREATE INDEX source_chunks_book_id ON public.source_chunks USING btree (book_id);

CREATE INDEX source_chunks_embedding_hnsw ON public.source_chunks USING hnsw (embedding vector_cosine_ops);

CREATE INDEX source_chunks_user_id_book_id_fkx ON public.source_chunks USING btree (user_id, book_id);

CREATE UNIQUE INDEX source_chunks_user_id_id_key ON public.source_chunks USING btree (user_id, id);

CREATE INDEX source_chunks_user_id_section_id_fkx ON public.source_chunks USING btree (user_id, section_id);

CREATE INDEX lessons_book_id ON public.lessons USING btree (book_id);

CREATE INDEX lessons_embedding_hnsw ON public.lessons USING hnsw (embedding vector_cosine_ops);

CREATE INDEX lessons_user_id_book_id_fkx ON public.lessons USING btree (user_id, book_id);

CREATE UNIQUE INDEX lessons_user_id_id_key ON public.lessons USING btree (user_id, id);

CREATE INDEX lessons_user_id_section_id_fkx ON public.lessons USING btree (user_id, section_id);

CREATE INDEX lessons_user_id_source_chunk_id_fkx ON public.lessons USING btree (user_id, source_chunk_id);

CREATE INDEX cards_book_sort_order ON public.cards USING btree (book_id, sort_order);

CREATE INDEX cards_lesson_id ON public.cards USING btree (lesson_id);

CREATE INDEX cards_user_id_book_id_fkx ON public.cards USING btree (user_id, book_id);

CREATE UNIQUE INDEX cards_user_id_id_key ON public.cards USING btree (user_id, id);

CREATE INDEX cards_user_id_lesson_id_fkx ON public.cards USING btree (user_id, lesson_id);

CREATE UNIQUE INDEX sources_book_id_unique ON public.sources USING btree (book_id) WHERE (book_id IS NOT NULL);

CREATE INDEX sources_user_id ON public.sources USING btree (user_id);

CREATE INDEX sources_user_id_book_id_fkx ON public.sources USING btree (user_id, book_id);

CREATE UNIQUE INDEX study_sessions_user_id_id_key ON public.study_sessions USING btree (user_id, id);

CREATE INDEX study_sessions_user_local_date ON public.study_sessions USING btree (user_id, local_date);

CREATE UNIQUE INDEX card_states_card_user_key ON public.card_states USING btree (card_id, user_id);

CREATE INDEX card_states_due_queue ON public.card_states USING btree (user_id, due_at) WHERE (state <> 'new'::public.fsrs_state);

CREATE INDEX card_states_user_id_book_id_fkx ON public.card_states USING btree (user_id, book_id);

CREATE INDEX card_states_user_id_card_id_fkx ON public.card_states USING btree (user_id, card_id);

CREATE INDEX reviews_card_id ON public.reviews USING btree (card_id);

CREATE INDEX reviews_user_id_book_id_fkx ON public.reviews USING btree (user_id, book_id);

CREATE INDEX reviews_user_id_card_id_fkx ON public.reviews USING btree (user_id, card_id);

CREATE INDEX reviews_user_id_session_id_fkx ON public.reviews USING btree (user_id, session_id);

CREATE INDEX reviews_user_reviewed_at ON public.reviews USING btree (user_id, reviewed_at);

CREATE INDEX self_explanations_user_id ON public.self_explanations USING btree (user_id);

CREATE INDEX self_explanations_user_id_lesson_id_fkx ON public.self_explanations USING btree (user_id, lesson_id);

CREATE INDEX self_explanations_user_id_session_id_fkx ON public.self_explanations USING btree (user_id, session_id);

CREATE INDEX ingestion_jobs_leased_until ON public.ingestion_jobs USING btree (leased_until) WHERE (leased_until IS NOT NULL);

CREATE INDEX ingestion_jobs_user_id_book_id_fkx ON public.ingestion_jobs USING btree (user_id, book_id);

CREATE UNIQUE INDEX ingestion_jobs_user_id_id_key ON public.ingestion_jobs USING btree (user_id, id);

CREATE INDEX ingestion_job_stage_attempts_job_timeline ON public.ingestion_job_stage_attempts USING btree (job_id, stage, started_at);

CREATE UNIQUE INDEX ingestion_job_stage_attempts_uniq_attempt ON public.ingestion_job_stage_attempts USING btree (job_id, stage, COALESCE(chunk_index, '-1'::integer), attempt);

CREATE INDEX ingestion_job_stage_attempts_user_id_job_id_fkx ON public.ingestion_job_stage_attempts USING btree (user_id, job_id);

CREATE INDEX ingestion_job_stage_attempts_user_tokens ON public.ingestion_job_stage_attempts USING btree (user_id, started_at);

CREATE INDEX pending_storage_deletions_sweep ON public.pending_storage_deletions USING btree (created_at) WHERE (attempts < max_attempts);

CREATE UNIQUE INDEX lesson_promotions_active_per_lesson ON public.lesson_promotions USING btree (user_id, lesson_id) WHERE (retired_at IS NULL);

CREATE INDEX lesson_promotions_due_idx ON public.lesson_promotions USING btree (user_id, verdict_due_at) WHERE (retired_at IS NULL);

CREATE UNIQUE INDEX lesson_promotions_user_id_id_key ON public.lesson_promotions USING btree (user_id, id);

CREATE INDEX lesson_verdicts_promotion_idx ON public.lesson_verdicts USING btree (promotion_id, verdict_at DESC);

CREATE INDEX lesson_verdicts_user_id_promotion_id_fkx ON public.lesson_verdicts USING btree (user_id, promotion_id);

CREATE INDEX reader_highlights_user_book_start_idx ON public.reader_highlights USING btree (user_id, book_id, start_word);

CREATE UNIQUE INDEX reader_sessions_stretch_key ON public.reader_sessions USING btree (user_id, book_id, started_at, ended_at);

CREATE INDEX reader_sessions_user_date_idx ON public.reader_sessions USING btree (user_id, local_date);

CREATE INDEX ai_feedback_notes_card_idx ON public.ai_feedback_notes USING btree (user_id, card_id, created_at DESC) WHERE (card_id IS NOT NULL);

CREATE INDEX ai_feedback_notes_lesson_idx ON public.ai_feedback_notes USING btree (user_id, lesson_id, created_at DESC) WHERE (lesson_id IS NOT NULL);

CREATE UNIQUE INDEX ai_feedback_notes_user_job_key ON public.ai_feedback_notes USING btree (user_id, agent_job_id) WHERE (agent_job_id IS NOT NULL);

CREATE UNIQUE INDEX agent_jobs_user_dedupe_key ON public.agent_jobs USING btree (user_id, dedupe_key) WHERE ((dedupe_key IS NOT NULL) AND (status = ANY (ARRAY['pending'::text, 'claimed'::text, 'applying'::text, 'done'::text])));

CREATE INDEX agent_jobs_user_status_idx ON public.agent_jobs USING btree (user_id, status, created_at);

CREATE INDEX user_api_keys_user_id_idx ON public.user_api_keys USING btree (user_id);

CREATE INDEX ai_usage_log_created_at_idx ON public.ai_usage_log USING btree (created_at);

CREATE INDEX ai_usage_log_key_source_idx ON public.ai_usage_log USING btree (key_source) WHERE (key_source = 'server'::text);

CREATE INDEX ai_usage_log_user_id_idx ON public.ai_usage_log USING btree (user_id);

CREATE INDEX push_subscriptions_user_id_idx ON public.push_subscriptions USING btree (user_id);

CREATE INDEX book_ready_notification_log_user_id_book_id_fkx ON public.book_ready_notification_log USING btree (user_id, book_id);

CREATE UNIQUE INDEX mcp_access_tokens_token_hash_key ON public.mcp_access_tokens USING btree (token_hash);

CREATE UNIQUE INDEX mcp_access_tokens_user_id_id_key ON public.mcp_access_tokens USING btree (user_id, id);

CREATE INDEX mcp_access_tokens_user_id_idx ON public.mcp_access_tokens USING btree (user_id);

CREATE INDEX mcp_audit_log_operation_created_at_idx ON public.mcp_audit_log USING btree (operation, created_at DESC);

CREATE INDEX mcp_audit_log_token_id_created_at_idx ON public.mcp_audit_log USING btree (token_id, created_at DESC);

CREATE INDEX mcp_audit_log_user_id_created_at_idx ON public.mcp_audit_log USING btree (user_id, created_at DESC);

CREATE INDEX mcp_audit_log_user_id_token_id_fkx ON public.mcp_audit_log USING btree (user_id, token_id);

CREATE UNIQUE INDEX mcp_oauth_clients_client_id_key ON public.mcp_oauth_clients USING btree (client_id);

CREATE INDEX mcp_oauth_clients_registration_ip_hash_created_at_idx ON public.mcp_oauth_clients USING btree (registration_ip_hash, created_at DESC) WHERE (registration_ip_hash IS NOT NULL);

CREATE INDEX mcp_oauth_codes_client_id_fkx ON public.mcp_oauth_codes USING btree (client_id);

CREATE UNIQUE INDEX mcp_oauth_codes_code_hash_key ON public.mcp_oauth_codes USING btree (code_hash);

CREATE INDEX mcp_oauth_refresh_tokens_access_token_id_idx ON public.mcp_oauth_refresh_tokens USING btree (access_token_id);

CREATE INDEX mcp_oauth_refresh_tokens_client_id_fkx ON public.mcp_oauth_refresh_tokens USING btree (client_id);

CREATE UNIQUE INDEX mcp_oauth_refresh_tokens_token_hash_key ON public.mcp_oauth_refresh_tokens USING btree (token_hash);

CREATE INDEX mcp_oauth_refresh_tokens_user_id_access_token_id_fkx ON public.mcp_oauth_refresh_tokens USING btree (user_id, access_token_id);

-- 6. Foreign keys (all carry user_id; SET NULL limited to its own column) -----
ALTER TABLE ONLY public.books
    ADD CONSTRAINT books_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.book_sections
    ADD CONSTRAINT book_sections_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.book_sections
    ADD CONSTRAINT book_sections_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.source_chunks
    ADD CONSTRAINT source_chunks_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.source_chunks
    ADD CONSTRAINT source_chunks_section_id_fkey FOREIGN KEY (user_id, section_id) REFERENCES public.book_sections(user_id, id) ON DELETE SET NULL (section_id);

ALTER TABLE ONLY public.source_chunks
    ADD CONSTRAINT source_chunks_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lessons
    ADD CONSTRAINT lessons_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lessons
    ADD CONSTRAINT lessons_section_id_fkey FOREIGN KEY (user_id, section_id) REFERENCES public.book_sections(user_id, id) ON DELETE SET NULL (section_id);

ALTER TABLE ONLY public.lessons
    ADD CONSTRAINT lessons_source_chunk_id_fkey FOREIGN KEY (user_id, source_chunk_id) REFERENCES public.source_chunks(user_id, id) ON DELETE SET NULL (source_chunk_id);

ALTER TABLE ONLY public.lessons
    ADD CONSTRAINT lessons_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cards
    ADD CONSTRAINT cards_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cards
    ADD CONSTRAINT cards_lesson_id_fkey FOREIGN KEY (user_id, lesson_id) REFERENCES public.lessons(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cards
    ADD CONSTRAINT cards_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sources
    ADD CONSTRAINT sources_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sources
    ADD CONSTRAINT sources_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.study_sessions
    ADD CONSTRAINT study_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.card_states
    ADD CONSTRAINT card_states_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.card_states
    ADD CONSTRAINT card_states_card_id_fkey FOREIGN KEY (user_id, card_id) REFERENCES public.cards(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.card_states
    ADD CONSTRAINT card_states_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_card_id_fkey FOREIGN KEY (user_id, card_id) REFERENCES public.cards(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_session_id_fkey FOREIGN KEY (user_id, session_id) REFERENCES public.study_sessions(user_id, id) ON DELETE SET NULL (session_id);

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.self_explanations
    ADD CONSTRAINT self_explanations_lesson_id_fkey FOREIGN KEY (user_id, lesson_id) REFERENCES public.lessons(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.self_explanations
    ADD CONSTRAINT self_explanations_session_id_fkey FOREIGN KEY (user_id, session_id) REFERENCES public.study_sessions(user_id, id) ON DELETE SET NULL (session_id);

ALTER TABLE ONLY public.self_explanations
    ADD CONSTRAINT self_explanations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_stats
    ADD CONSTRAINT user_stats_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.fsrs_user_parameters
    ADD CONSTRAINT fsrs_user_parameters_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ingestion_jobs
    ADD CONSTRAINT ingestion_jobs_book_id_fkey FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ingestion_jobs
    ADD CONSTRAINT ingestion_jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ingestion_job_stage_attempts
    ADD CONSTRAINT ingestion_job_stage_attempts_job_id_fkey FOREIGN KEY (user_id, job_id) REFERENCES public.ingestion_jobs(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ingestion_job_stage_attempts
    ADD CONSTRAINT ingestion_job_stage_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lesson_promotions
    ADD CONSTRAINT lesson_promotions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lesson_promotions
    ADD CONSTRAINT lesson_promotions_user_id_lesson_id_fkey FOREIGN KEY (user_id, lesson_id) REFERENCES public.lessons(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lesson_verdicts
    ADD CONSTRAINT lesson_verdicts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.lesson_verdicts
    ADD CONSTRAINT lesson_verdicts_user_id_promotion_id_fkey FOREIGN KEY (user_id, promotion_id) REFERENCES public.lesson_promotions(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reader_positions
    ADD CONSTRAINT reader_positions_book_fk FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reader_positions
    ADD CONSTRAINT reader_positions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reader_highlights
    ADD CONSTRAINT reader_highlights_book_fk FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reader_highlights
    ADD CONSTRAINT reader_highlights_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reader_sessions
    ADD CONSTRAINT reader_sessions_book_fk FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reader_sessions
    ADD CONSTRAINT reader_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ulm_weekly_recaps
    ADD CONSTRAINT ulm_weekly_recaps_strongest_book_same_user FOREIGN KEY (user_id, strongest_book_id) REFERENCES public.books(user_id, id) ON DELETE SET NULL (strongest_book_id);

ALTER TABLE ONLY public.ulm_weekly_recaps
    ADD CONSTRAINT ulm_weekly_recaps_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ulm_weekly_recaps
    ADD CONSTRAINT ulm_weekly_recaps_weakest_book_same_user FOREIGN KEY (user_id, weakest_book_id) REFERENCES public.books(user_id, id) ON DELETE SET NULL (weakest_book_id);

ALTER TABLE ONLY public.ai_feedback_notes
    ADD CONSTRAINT ai_feedback_notes_card_same_user FOREIGN KEY (user_id, card_id) REFERENCES public.cards(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_feedback_notes
    ADD CONSTRAINT ai_feedback_notes_job_same_user FOREIGN KEY (user_id, agent_job_id) REFERENCES public.agent_jobs(user_id, id) ON DELETE SET NULL (agent_job_id);

ALTER TABLE ONLY public.ai_feedback_notes
    ADD CONSTRAINT ai_feedback_notes_lesson_same_user FOREIGN KEY (user_id, lesson_id) REFERENCES public.lessons(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_feedback_notes
    ADD CONSTRAINT ai_feedback_notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.agent_jobs
    ADD CONSTRAINT agent_jobs_claimed_by_same_user FOREIGN KEY (user_id, claimed_by) REFERENCES public.mcp_access_tokens(user_id, id) ON DELETE SET NULL (claimed_by);

ALTER TABLE ONLY public.agent_jobs
    ADD CONSTRAINT agent_jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_api_keys
    ADD CONSTRAINT user_api_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_ai_preferences
    ADD CONSTRAINT user_ai_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ai_usage_log
    ADD CONSTRAINT ai_usage_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.book_ready_notification_log
    ADD CONSTRAINT book_ready_notification_log_book_same_user FOREIGN KEY (user_id, book_id) REFERENCES public.books(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.book_ready_notification_log
    ADD CONSTRAINT book_ready_notification_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.due_card_notification_log
    ADD CONSTRAINT due_card_notification_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_access_tokens
    ADD CONSTRAINT mcp_access_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_audit_log
    ADD CONSTRAINT mcp_audit_log_token_same_user FOREIGN KEY (user_id, token_id) REFERENCES public.mcp_access_tokens(user_id, id) ON DELETE SET NULL (token_id);

ALTER TABLE ONLY public.mcp_audit_log
    ADD CONSTRAINT mcp_audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_oauth_codes
    ADD CONSTRAINT mcp_oauth_codes_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_oauth_codes
    ADD CONSTRAINT mcp_oauth_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_oauth_refresh_tokens
    ADD CONSTRAINT mcp_oauth_refresh_tokens_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.mcp_oauth_clients(client_id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_oauth_refresh_tokens
    ADD CONSTRAINT mcp_oauth_refresh_tokens_token_same_user FOREIGN KEY (user_id, access_token_id) REFERENCES public.mcp_access_tokens(user_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY public.mcp_oauth_refresh_tokens
    ADD CONSTRAINT mcp_oauth_refresh_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- 7. Functions ----------------------------------------------------------------
CREATE FUNCTION public.apply_agent_feedback_note(p_job_id uuid, p_feedback text, p_rating integer, p_follow_ups jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_job public.agent_jobs;
  v_label text;
  v_attempt text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select * into v_job from public.agent_jobs
   where id = p_job_id and user_id = v_uid and status = 'applying' and kind in ('self_mastery.answer_feedback', 'self_mastery.teach_back_grade');
  if v_job.id is null then
    return 0;
  end if;
  if v_job.kind = 'self_mastery.answer_feedback' then
    v_attempt := v_job.input->>'attempt';
  else
    v_attempt := v_job.input->>'explanation';
  end if;
  if v_job.claimed_by is not null then
    select nullif(btrim(label), '') into v_label from public.mcp_access_tokens where id = v_job.claimed_by and user_id = v_uid;
  end if;
  insert into public.ai_feedback_notes (user_id, kind, card_id, lesson_id, attempt_text, feedback_text, suggested_rating, follow_up_questions, provider, model, agent_job_id)
  values (
    v_uid,
    case when v_job.kind = 'self_mastery.answer_feedback' then 'answer_feedback' else 'teach_back' end,
    case when v_job.subject_type = 'card' then v_job.subject_id end,
    case when v_job.subject_type = 'lesson' then v_job.subject_id end,
    left(coalesce(v_attempt, ''), 4000),
    btrim(p_feedback),
    p_rating,
    p_follow_ups,
    'mcp',
    left(coalesce(v_label, 'agent'), 80),
    v_job.id
  )
  on conflict (user_id, agent_job_id) where agent_job_id is not null do nothing;
  return 1;
end;
$$;

CREATE FUNCTION public.begin_agent_job_submit(p_id uuid, p_token_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_row public.agent_jobs;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.agent_jobs
     set status = 'applying'
   where id = p_id and user_id = v_uid and status = 'claimed' and lease_until > now()
     and (p_token_id is null or claimed_by = p_token_id)
  returning * into v_row;
  if v_row.id is null then
    return null;
  end if;
  return jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'subject_type', v_row.subject_type, 'subject_id', v_row.subject_id, 'input', v_row.input);
end;
$$;

CREATE FUNCTION public.book_is_deleted(p_book_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
  select deleted_at is not null from public.books
   where id = p_book_id and (auth.uid() is null or user_id = auth.uid());
$$;

CREATE FUNCTION public.cancel_agent_job(p_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.agent_jobs set status = 'cancelled', completed_at = now()
   where id = p_id and user_id = v_uid and status in ('pending', 'claimed');
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE FUNCTION public.cancel_book_agent_work(p_book_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not exists (select 1 from public.books where id = p_book_id and user_id = v_uid and status = 'processing') then
    return 0;
  end if;
  update public.agent_jobs
     set status = 'cancelled', completed_at = now()
   where user_id = v_uid and subject_type = 'book' and subject_id = p_book_id and kind = 'self_mastery.book_stage' and status in ('pending', 'claimed', 'applying');
  get diagnostics v_n = row_count;
  update public.ingestion_jobs
     set stage = 'failed', waiting_on_agent_since = null, leased_until = null, last_error = 'cancelled by the owner while waiting for the agent'
   where book_id = p_book_id and user_id = v_uid and stage not in ('done', 'failed');
  update public.books
     set status = 'failed', error_message = 'You cancelled your agent''s work on this book. Tap Try again to start it over.'
   where id = p_book_id and user_id = v_uid and status = 'processing';
  return v_n;
end;
$$;

CREATE FUNCTION public.claim_agent_jobs(p_kind text, p_limit integer, p_id uuid, p_token_id uuid) RETURNS TABLE(id uuid, kind text, subject_type text, subject_id uuid, input jsonb, attempts integer, lease_until timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_token_id is not null and not exists (select 1 from public.mcp_access_tokens t where t.id = p_token_id and t.user_id = v_uid) then
    raise exception 'token not found' using errcode = 'P0002';
  end if;
  return query
  with picked as (
    select j.id as jid
      from public.agent_jobs j
     where j.user_id = v_uid
       and j.expires_at > now()
       and j.attempts < 3
       and (j.status = 'pending' or (j.status = 'claimed' and j.lease_until < now()))
       and (p_kind is null or j.kind = p_kind)
       and (p_id is null or j.id = p_id)
     order by j.created_at
     limit greatest(1, least(coalesce(p_limit, 1), 10))
     for update skip locked
  )
  update public.agent_jobs a
     set status = 'claimed', claimed_by = p_token_id, claimed_at = now(), lease_until = now() + interval '30 minutes', attempts = a.attempts + 1, error = null
    from picked
   where a.id = picked.jid
  returning a.id, a.kind, a.subject_type, a.subject_id, a.input, a.attempts, a.lease_until;
end;
$$;

CREATE FUNCTION public.complete_agent_job(p_id uuid, p_result jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.agent_jobs set status = 'done', result = p_result, error = null, completed_at = now()
   where id = p_id and user_id = v_uid and status = 'applying';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE FUNCTION public.complete_session(p_session_id uuid, p_book_strengths jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    AS $_$
declare
  caller uuid := auth.uid();
  sess public.study_sessions;
  stats public.user_stats;
  gap_days int;
  used_freeze boolean := false;
  freeze_consumed jsonb := null;
  effortful_win jsonb := null;
  v_book record;
  v_review record;
  v_deck_hit boolean;
  v_book_id uuid;
  v_strength numeric;
  v_book_title text;
begin
  if caller is null then
    raise exception 'complete_session: no authenticated user';
  end if;

  insert into public.user_stats (user_id) values (caller) on conflict (user_id) do nothing;

  select * into sess from public.study_sessions
    where id = p_session_id and user_id = caller
    for update;

  if not found then
    raise exception 'complete_session: session % not found for caller', p_session_id;
  end if;

  if sess.ended_at is not null then
    select * into stats from public.user_stats where user_id = caller;
    return to_jsonb(stats) || jsonb_build_object('freeze_consumed', null, 'effortful_win', null);
  end if;

  update public.study_sessions set ended_at = now()
    where id = p_session_id;

  select * into stats from public.user_stats where user_id = caller for update;

  if stats.last_session_date is null then
    gap_days := null;
  else
    gap_days := sess.local_date - stats.last_session_date;
  end if;

  if gap_days is null or gap_days = 0 then
    if stats.current_streak = 0 then
      stats.current_streak := 1;
    end if;
  elsif gap_days = 1 then
    stats.current_streak := stats.current_streak + 1;
  elsif gap_days > 1 and stats.freezes_available > 0 and gap_days - 1 <= stats.freezes_available then
    stats.freezes_available := stats.freezes_available - (gap_days - 1);
    stats.freezes_used_total := stats.freezes_used_total + (gap_days - 1);
    stats.current_streak := stats.current_streak + 1;
    used_freeze := true;
  else
    stats.current_streak := 1;
  end if;

  stats.longest_streak := greatest(stats.longest_streak, stats.current_streak);

  stats.total_sessions := stats.total_sessions + 1;

  if gap_days is null or gap_days <> 0 then
    if stats.week_start_date is null or sess.local_date >= stats.week_start_date + 7 then
      stats.week_start_date := sess.local_date - extract(dow from sess.local_date)::int;
      stats.sessions_this_week := 1;
    else
      stats.sessions_this_week := stats.sessions_this_week + 1;
    end if;
  end if;

  stats.last_session_date := sess.local_date;

  if stats.sessions_this_week = 7 and stats.freezes_available < 3 then
    stats.freezes_available := stats.freezes_available + 1;
  end if;

  update public.user_stats set
    current_streak = stats.current_streak,
    longest_streak = stats.longest_streak,
    freezes_available = stats.freezes_available,
    freezes_used_total = stats.freezes_used_total,
    last_session_date = stats.last_session_date,
    total_sessions = stats.total_sessions,
    week_start_date = stats.week_start_date,
    sessions_this_week = stats.sessions_this_week
  where user_id = caller;

  if used_freeze then
    freeze_consumed := jsonb_build_object(
      'count', gap_days - 1,
      'freezesRemaining', stats.freezes_available
    );
  end if;

  if effortful_win is null then
    select r.card_id, c.lesson_id, c.prompt
      into v_review
      from public.reviews r
      join public.cards c on c.id = r.card_id
      where r.session_id = p_session_id
        and r.user_id = caller
        and r.rating in (3, 4)
        and exists (
          select 1 from public.reviews prior
          where prior.card_id = r.card_id
            and prior.user_id = caller
            and prior.rating = 1
            and prior.reviewed_at < r.reviewed_at
        )
      order by r.reviewed_at asc
      limit 1;
    if found then
      effortful_win := jsonb_build_object(
        'kind', 'recovered_card',
        'cardId', v_review.card_id,
        'lessonId', v_review.lesson_id,
        'prompt', v_review.prompt
      );
    end if;
  end if;

  if effortful_win is null and gap_days is not null and gap_days >= 2 then
    effortful_win := jsonb_build_object('kind', 'comeback', 'gapDays', gap_days);
  end if;

  if effortful_win is null then
    for v_book_id, v_strength in
      select key::uuid, value::numeric
      from jsonb_each_text(coalesce(p_book_strengths, '{}'::jsonb))
      where key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and value ~ '^[0-9]*\.?[0-9]+$'
    loop
      exit when effortful_win is not null;
      continue when v_strength < 0.8;
      v_book_title := null;
      update public.books set milestone_80_at = now()
        where id = v_book_id and user_id = caller and milestone_80_at is null
        returning title into v_book_title;
      if v_book_title is not null then
        effortful_win := jsonb_build_object(
          'kind', 'book_milestone',
          'bookId', v_book_id,
          'bookTitle', v_book_title,
          'strength', v_strength
        );
      end if;
    end loop;
  end if;

  if effortful_win is null then
    select r.card_id, c.lesson_id, c.prompt, r.elapsed_ms
      into v_review
      from public.reviews r
      join public.cards c on c.id = r.card_id
      where r.session_id = p_session_id
        and r.user_id = caller
        and r.rating in (3, 4)
        and r.elapsed_ms is not null
        and r.elapsed_ms > 30000
      order by r.elapsed_ms desc
      limit 1;
    if found then
      effortful_win := jsonb_build_object(
        'kind', 'hard_won_recall',
        'cardId', v_review.card_id,
        'lessonId', v_review.lesson_id,
        'prompt', v_review.prompt,
        'elapsedMs', v_review.elapsed_ms
      );
    end if;
  end if;

  if effortful_win is null then
    for v_book in
      select distinct b.id, b.title
      from public.reviews r
      join public.books b on b.id = r.book_id
      where r.session_id = p_session_id and r.user_id = caller
    loop
      exit when effortful_win is not null;
      if not exists (
        select 1 from public.cards c
        where c.book_id = v_book.id and c.user_id = caller
          and not exists (
            select 1 from public.card_states cs
            where cs.card_id = c.id and cs.user_id = caller and cs.reps > 0
          )
      ) then
        v_deck_hit := null;
        update public.books set deck_completed_at = now()
          where id = v_book.id and deck_completed_at is null
          returning true into v_deck_hit;
        if v_deck_hit then
          effortful_win := jsonb_build_object('kind', 'deck_complete', 'bookId', v_book.id, 'bookTitle', v_book.title);
        end if;
      end if;
    end loop;
  end if;


  return to_jsonb(stats) || jsonb_build_object('freeze_consumed', freeze_consumed, 'effortful_win', effortful_win);
end;
$_$;

CREATE FUNCTION public.confirm_storage_deleted(p_storage_path text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'confirm_storage_deleted: no authenticated user';
  end if;

  delete from public.pending_storage_deletions
    where storage_path = p_storage_path and user_id = caller;
end;
$$;

CREATE FUNCTION public.consume_agent_job(p_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.agent_jobs set consumed_at = now() where id = p_id and user_id = v_uid and status in ('done', 'failed', 'expired') and consumed_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE FUNCTION public.delete_book(p_book_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  caller uuid := auth.uid();
  target public.books;
  review_count int;
  hard_deleted boolean;
begin
  if caller is null then
    raise exception 'delete_book: no authenticated user';
  end if;

  select * into target from public.books where id = p_book_id for update;
  if not found or target.user_id <> caller then
    raise exception 'delete_book: book % not found for caller', p_book_id;
  end if;
  if target.deleted_at is not null then
    raise exception 'delete_book: book % is already deleted', p_book_id;
  end if;

  select count(*) into review_count from public.reviews where book_id = p_book_id;

  if review_count = 0
     and not exists (select 1 from public.lesson_promotions p join public.lessons l on l.id = p.lesson_id where l.book_id = p_book_id and l.user_id = caller)
     and not exists (select 1 from public.self_explanations s join public.lessons l on l.id = s.lesson_id where l.book_id = p_book_id and l.user_id = caller) then
    delete from public.books where id = p_book_id;
    hard_deleted := true;
  else
    update public.books set deleted_at = now() where id = p_book_id;
    hard_deleted := false;
  end if;

  return jsonb_build_object(
    'book_id', p_book_id,
    'hard_deleted', hard_deleted,
    'review_count', review_count,
    'storage_path', target.file_path
  );
end;
$$;

CREATE FUNCTION public.enqueue_agent_job(p_kind text, p_subject_type text, p_subject_id uuid, p_input jsonb, p_input_chars integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_live integer;
  v_id uuid;
  v_ok boolean;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_kind = 'self_mastery.book_stage' then
    raise exception 'book steps are queued by the ingestion pipeline' using errcode = '42501';
  end if;
  if (p_subject_id is null) <> (p_subject_type is null) then
    raise exception 'subject type and id go together' using errcode = '22023';
  end if;
  if p_subject_id is not null then
    if p_subject_type = 'card' then
      select exists (select 1 from public.cards where id = p_subject_id and user_id = v_uid) into v_ok;
    elsif p_subject_type = 'lesson' then
      select exists (select 1 from public.lessons where id = p_subject_id and user_id = v_uid) into v_ok;
    else
      v_ok := false;
    end if;
    if not v_ok then
      raise exception 'subject not found' using errcode = 'P0002';
    end if;
  end if;
  if p_input is null or octet_length(p_input::text) > 131072 then
    raise exception 'job input too large' using errcode = '22023';
  end if;
  select count(*) into v_live from public.agent_jobs
   where user_id = v_uid and status in ('pending', 'claimed', 'applying') and kind <> 'self_mastery.book_stage';
  if v_live >= 50 then
    raise exception 'too many jobs waiting for your agent' using errcode = '53400';
  end if;
  insert into public.agent_jobs (user_id, kind, subject_type, subject_id, input, input_chars)
  values (v_uid, p_kind, p_subject_type, p_subject_id, p_input, p_input_chars)
  returning id into v_id;
  return v_id;
end;
$$;

CREATE FUNCTION public.fail_agent_job(p_id uuid, p_reason text, p_token_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.agent_jobs set status = 'failed', error = left(coalesce(nullif(btrim(p_reason), ''), 'The agent could not do this.'), 300), completed_at = now()
   where id = p_id and user_id = v_uid and status = 'claimed' and (p_token_id is null or claimed_by = p_token_id);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE FUNCTION public.get_session_queue(p_limit_due integer, p_limit_new integer) RETURNS TABLE(card_id uuid, book_id uuid, queue_position integer, reason text)
    LANGUAGE plpgsql
    AS $$
#variable_conflict use_column
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'get_session_queue: no authenticated user';
  end if;

  return query
  with due_candidates as (
    select cs.id as state_id, cs.card_id, cs.book_id,
           s.id as source_id, cs.due_at, cs.stability
    from public.card_states cs
    join public.sources s on s.book_id = cs.book_id and s.kind = 'book'
    join public.books bk on bk.id = cs.book_id and bk.deleted_at is null
    join public.cards c on c.user_id = cs.user_id and c.id = cs.card_id
                       and c.suspended_at is null
    where cs.user_id = caller and cs.state <> 'new' and cs.due_at <= now()

  ),
  due as (
    select state_id, card_id, book_id, source_id, due_at, stability,
           row_number() over (partition by source_id order by due_at asc) as source_rank,
           row_number() over (order by due_at asc) as overall_rank
    from due_candidates
    order by due_at asc
    limit greatest(p_limit_due, 1) * 4
  ),
  warm_up as (
    select state_id, card_id, book_id, 0::int as queue_position, 'warm_up'::text as reason
    from due
    order by stability desc nulls last, due_at asc
    limit 1
  ),
  due_interleaved as (
    select card_id, book_id,
           (row_number() over (order by source_rank asc, overall_rank asc))::int as queue_position,
           'due'::text as reason
    from due
    where not exists (
      select 1 from warm_up w where w.state_id = due.state_id
    )
    limit greatest(p_limit_due - 1, 0)
  ),
  new_candidates as (
    select cs.id as state_id, cs.card_id, cs.book_id, s.id as source_id
    from public.card_states cs
    join public.sources s on s.book_id = cs.book_id and s.kind = 'book'
    join public.books bk on bk.id = cs.book_id and bk.deleted_at is null
    join public.cards c on c.user_id = cs.user_id and c.id = cs.card_id
                       and c.suspended_at is null
    where cs.user_id = caller and cs.state = 'new'

  ),
  new_ranked as (
    select state_id, card_id, book_id, source_id,
           row_number() over (partition by source_id order by state_id) as source_rank
    from new_candidates
  ),
  new_cards as (
    select card_id, book_id,
           (row_number() over (order by source_rank asc, source_id asc, state_id asc))::int as queue_position,
           'new'::text as reason
    from new_ranked
    order by source_rank asc, source_id asc, state_id asc
    limit greatest(p_limit_new, 0)
  )
  select card_id, book_id, queue_position, reason from warm_up
  union all
  select card_id, book_id, queue_position + 1, reason from due_interleaved
  union all
  select card_id, book_id, queue_position + 1000, reason from new_cards
  order by queue_position asc;
end;
$$;

CREATE FUNCTION public.mark_feedback_note_seen(p_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.ai_feedback_notes set seen_at = now() where id = p_id and user_id = v_uid and seen_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE FUNCTION public.match_source_chunks(p_query_embedding vector, p_embedding_model text, p_match_count integer DEFAULT 8) RETURNS TABLE(id uuid, book_id uuid, book_title text, text text, page_start integer, page_end integer, similarity double precision)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'extensions', 'pg_temp'
    AS $$
  select
    sc.id,
    sc.book_id,
    b.title,
    sc.text,
    sc.page_start,
    sc.page_end,
    (1 - (sc.embedding <=> p_query_embedding))::float8
  from public.source_chunks sc
  join public.books b on b.id = sc.book_id
  where sc.user_id = auth.uid()
    and b.deleted_at is null   -- a hidden (deleted) book is not searchable: this function is SECURITY DEFINER, so the row rule on books does not apply here
    and sc.embedding is not null
    and sc.embedding_model = p_embedding_model
  order by sc.embedding <=> p_query_embedding
  limit greatest(least(p_match_count, 50), 0);
$$;

CREATE FUNCTION public.purge_user_data(p_user_id uuid, p_paths text[] DEFAULT '{}') RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_path text;
begin
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'purge_user_data: caller may only purge their own account';
  end if;

  -- p_paths: the stored files the server found in this person's folder. They go on the clean-up list in THIS transaction, the one that
  -- deletes the account: if anything fails the whole call is rolled back and the list is not touched (a live account never has its files
  -- queued for deletion). Every path must lie inside the person's own folder.
  if coalesce(cardinality(p_paths), 0) > 50000 then
    raise exception 'purge_user_data: too many file paths (limit 50000)';
  end if;
  foreach v_path in array coalesce(p_paths, '{}') loop
    if v_path is null or length(v_path) > 1024 or not starts_with(v_path, p_user_id::text || '/') or position('..' in v_path) > 0 then
      raise exception 'purge_user_data: a file path is not inside the account''s own folder';
    end if;
  end loop;

  insert into public.pending_storage_deletions (storage_path, user_id)
    select distinct f.path, p_user_id
    from (select b.file_path as path from public.books b where b.user_id = p_user_id and b.file_path is not null
          union
          select unnest(coalesce(p_paths, '{}'))) f
    where not exists (select 1 from public.pending_storage_deletions d where d.storage_path = f.path and d.user_id = p_user_id);

  alter table public.reviews disable trigger reviews_no_update;
  alter table public.reviews disable trigger reviews_no_delete;
  alter table public.lesson_verdicts disable trigger lesson_verdicts_no_update;

  delete from auth.users where id = p_user_id;

  alter table public.reviews enable trigger reviews_no_update;
  alter table public.reviews enable trigger reviews_no_delete;
  alter table public.lesson_verdicts enable trigger lesson_verdicts_no_update;
end;
$$;

CREATE FUNCTION public.reader_save_position(p_book_id uuid, p_word_index integer, p_wpm smallint, p_client_updated_at timestamp with time zone) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_word integer;
begin
  insert into public.reader_positions as rp (user_id, book_id, word_index, wpm, client_updated_at)
  values (auth.uid(), p_book_id, p_word_index, p_wpm, p_client_updated_at)
  on conflict (user_id, book_id) do update
    set word_index = excluded.word_index,
        wpm = excluded.wpm,
        client_updated_at = excluded.client_updated_at
    where excluded.client_updated_at > rp.client_updated_at
  returning rp.word_index into v_word;

  if v_word is null then
    select word_index into v_word from public.reader_positions where user_id = auth.uid() and book_id = p_book_id;
  end if;
  return v_word;
end;
$$;

CREATE FUNCTION public.reject_agent_job_submit(p_id uuid, p_error text) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.agent_jobs
     set status = case when attempts >= 3 then 'failed' else 'claimed' end,
         error = left(coalesce(p_error, 'The result was not accepted.'), 300),
         completed_at = case when attempts >= 3 then now() else null end
   where id = p_id and user_id = v_uid and status = 'applying';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE FUNCTION public.restore_book(p_book_id uuid) RETURNS public.books
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  caller uuid := auth.uid();
  result public.books;
begin
  if caller is null then
    raise exception 'restore_book: no authenticated user';
  end if;

  update public.books set deleted_at = null
    where id = p_book_id and user_id = caller and deleted_at is not null
    returning * into result;

  if not found then
    raise exception 'restore_book: book % not found, not owned by caller, or not deleted', p_book_id;
  end if;

  return result;
end;
$$;

CREATE FUNCTION public.retry_book_ingestion(p_book_id uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_status public.book_status;
  v_file_path text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select b.status, b.file_path into v_status, v_file_path
    from public.books b
   where b.id = p_book_id and b.user_id = v_uid
   for update;
  if not found then
    return 'not_found';
  end if;
  if v_status <> 'failed' then
    return 'not_failed';
  end if;
  if v_file_path is null
     or not exists (select 1 from storage.objects o where o.bucket_id = 'books' and o.name = v_file_path) then
    return 'file_gone';
  end if;

  if exists (select 1 from public.reviews r where r.book_id = p_book_id and r.user_id = v_uid)
     or exists (select 1 from public.lesson_promotions p join public.lessons l on l.id = p.lesson_id where l.book_id = p_book_id and l.user_id = v_uid)
     or exists (select 1 from public.self_explanations s join public.lessons l on l.id = s.lesson_id where l.book_id = p_book_id and l.user_id = v_uid) then
    return 'has_history';
  end if;

  delete from public.lessons where book_id = p_book_id and user_id = v_uid;

  update public.agent_jobs
     set status = 'cancelled', completed_at = now()
   where user_id = v_uid and subject_type = 'book' and subject_id = p_book_id and kind = 'self_mastery.book_stage' and status in ('pending', 'claimed', 'applying');

  update public.ingestion_jobs
     set stage = 'queued',
         cursor_chunk_index = null,
         cursor_attempt = 0,
         skipped_positions = 0,
         consecutive_skipped_positions = 0,
         leased_until = null,
         waiting_on_agent_since = null,
         last_error = null
   where book_id = p_book_id and user_id = v_uid;
  if not found then
    insert into public.ingestion_jobs (book_id, user_id, stage) values (p_book_id, v_uid, 'queued');
  end if;

  update public.books
     set status = 'processing', stage = 'queued', progress_pct = 0, error_message = null, lesson_count = 0
   where id = p_book_id and user_id = v_uid;

  return 'retried';
end;
$$;

CREATE FUNCTION public.start_session(p_local_date date) RETURNS public.study_sessions
    LANGUAGE plpgsql
    AS $$
declare
  caller uuid := auth.uid();
  existing public.study_sessions;
  created public.study_sessions;
begin
  if caller is null then
    raise exception 'start_session: no authenticated user';
  end if;

  insert into public.user_stats (user_id) values (caller) on conflict (user_id) do nothing;
  insert into public.user_settings (user_id) values (caller) on conflict (user_id) do nothing;

  select * into existing from public.study_sessions
    where user_id = caller and local_date = p_local_date and ended_at is null
    order by started_at desc
    limit 1;

  if found then
    return existing;
  end if;

  insert into public.study_sessions (user_id, local_date)
    values (caller, p_local_date)
    returning * into created;

  return created;
end;
$$;

-- NOTE: the error wording in submit_review is matched by the app's offline queue
-- (lib/self-mastery/session/offline-queue.ts, isPermanentFailure): reword only together with that file.
CREATE FUNCTION public.submit_review(p_card_id uuid, p_session_id uuid, p_rating smallint, p_elapsed_ms integer, p_answered_text text, p_ai_feedback text, p_ai_suggested_rating smallint, p_next_state jsonb, p_confidence public.confidence_level DEFAULT NULL::public.confidence_level) RETURNS public.reviews
    LANGUAGE plpgsql
    AS $$
declare
  caller uuid := auth.uid();
  prev public.card_states;
  new_reps int;
  new_stability real;
  new_difficulty real;
  new_due_at timestamptz;
  new_state public.fsrs_state;
  new_learning_steps int;
  new_request_retention real;
  inserted public.reviews;
  book_deleted boolean;
begin
  if caller is null then
    raise exception 'submit_review: no authenticated user';
  end if;
  if p_rating not between 1 and 4 then
    raise exception 'submit_review: rating must be 1..4';
  end if;

  insert into public.user_stats (user_id) values (caller) on conflict (user_id) do nothing;

  select * into prev from public.card_states
    where card_id = p_card_id and user_id = caller
    for update;

  if not found then
    raise exception 'submit_review: no card_states row for card % / user %', p_card_id, caller;
  end if;

  book_deleted := public.book_is_deleted(prev.book_id);
  if book_deleted then
    raise exception 'submit_review: book for card % has been deleted', p_card_id;
  end if;

  new_reps       := coalesce((p_next_state->>'reps')::int, prev.reps + 1);
  new_stability  := (p_next_state->>'stability')::real;
  new_difficulty := (p_next_state->>'difficulty')::real;
  new_due_at     := (p_next_state->>'due_at')::timestamptz;
  new_state      := (p_next_state->>'state')::public.fsrs_state;

  if p_next_state ? 'learning_steps' then
    new_learning_steps := (p_next_state->>'learning_steps')::int;
  else
    raise exception 'submit_review: learning_steps is required in p_next_state';
  end if;

  insert into public.user_settings (user_id) values (caller)
    on conflict (user_id) do nothing;

  select desired_retention into new_request_retention
    from public.user_settings where user_id = caller;
  if new_request_retention is null then
    raise exception 'submit_review: no user_settings row for caller % -- cannot record request_retention', caller;
  end if;

  if new_reps <> prev.reps + 1 then
    raise exception 'submit_review: reps must increase by exactly 1 (was %, proposed %)',
      prev.reps, new_reps;
  end if;
  if new_stability is null or new_stability <= 0 then
    raise exception 'submit_review: stability must be > 0 (proposed %)', new_stability;
  end if;
  if new_due_at is null or new_due_at <= now() then
    raise exception 'submit_review: due_at must be in the future (proposed %)', new_due_at;
  end if;
  if new_state is null then
    raise exception 'submit_review: state is required';
  end if;
  if prev.state = 'new' and new_state not in ('learning', 'review') then
    raise exception 'submit_review: illegal transition new -> %', new_state;
  end if;

  insert into public.reviews (
    card_id, session_id, rating, confidence, elapsed_ms, answered_text, ai_feedback,
    ai_suggested_rating, state_before, stability_before, difficulty_before,
    stability_after, difficulty_after, scheduled_days,
    state_after, learning_steps_after, request_retention
  ) values (
    p_card_id, p_session_id, p_rating, p_confidence, p_elapsed_ms, p_answered_text, p_ai_feedback,
    p_ai_suggested_rating, prev.state, prev.stability, prev.difficulty,
    new_stability, new_difficulty,
    extract(epoch from (new_due_at - now())) / 86400.0,
    new_state, new_learning_steps, new_request_retention
  ) returning * into inserted;

  update public.card_states set
    stability = new_stability,
    difficulty = new_difficulty,
    due_at = new_due_at,
    reps = new_reps,
    lapses = case when p_rating = 1 and prev.state = 'review' then prev.lapses + 1 else prev.lapses end,
    state = new_state,
    learning_steps = new_learning_steps,
    last_review_at = now(),
    last_rating = p_rating
  where card_id = p_card_id and user_id = caller;

  if p_session_id is not null then
    update public.study_sessions set cards_reviewed = coalesce(cards_reviewed, 0) + 1
      where id = p_session_id and user_id = caller;
  end if;

  update public.user_stats set total_reviews = total_reviews + 1
    where user_id = caller;

  return inserted;
end;
$$;

CREATE FUNCTION public.unpark_ingestion_for_book(p_book_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.ingestion_jobs
     set waiting_on_agent_since = null
   where book_id = p_book_id and user_id = v_uid and waiting_on_agent_since is not null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

CREATE FUNCTION public.advance_ingestion_cursor(p_job_id uuid, p_expected_stage public.ingest_stage, p_expected_chunk_index integer, p_expected_attempt integer, p_next_stage public.ingest_stage, p_next_chunk_index integer) RETURNS public.ingestion_jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  advanced public.ingestion_jobs;
begin
  if not exists (
    select 1 from public.ingestion_job_stage_attempts
    where job_id = p_job_id
      and stage = p_expected_stage
      and chunk_index is not distinct from p_expected_chunk_index
      and attempt = p_expected_attempt
      and succeeded = true
  ) then
    raise exception
      'advance_ingestion_cursor: no successful attempt recorded for job % stage % chunk % attempt % -- refusing to advance a stage the telemetry does not show as finished',
      p_job_id, p_expected_stage, p_expected_chunk_index, p_expected_attempt;
  end if;

  update public.ingestion_jobs
  set stage = p_next_stage,
      cursor_chunk_index = p_next_chunk_index,
      cursor_attempt = 0,
      leased_until = null,
      consecutive_skipped_positions = 0
  where id = p_job_id
    and stage = p_expected_stage
    and cursor_chunk_index is not distinct from p_expected_chunk_index
    and cursor_attempt = p_expected_attempt
  returning * into advanced;

  return advanced;
end;
$$;

CREATE FUNCTION public.claim_ingestion_job() RETURNS public.ingestion_jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  claimed public.ingestion_jobs;
begin
  update public.ingestion_jobs
  set leased_until = now() + interval '6 minutes', -- the 300s step budget plus a margin; single-shot, never refreshed
      cursor_attempt = cursor_attempt + 1
  where id = (
    select id from public.ingestion_jobs
    where (leased_until is null or leased_until < now())
      and cursor_attempt < max_attempts
      and stage not in ('done', 'failed')
      and waiting_on_agent_since is null
    order by created_at asc
    limit 1
    for update skip locked
  )
  returning * into claimed;

  return claimed;
end;
$$;

CREATE FUNCTION public.enqueue_book_stage_jobs(p_user_id uuid, p_book_id uuid, p_stage text, p_units jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_live integer;
  v_room integer;
  v_unit jsonb;
  v_made integer := 0;
  v_n integer;
begin
  if not exists (select 1 from public.books where id = p_book_id and user_id = p_user_id) then
    raise exception 'book not found' using errcode = 'P0002';
  end if;
  if p_stage not in ('extracting_lessons', 'verifying_grounding', 'generating_cards') then
    raise exception 'not a model stage' using errcode = '22023';
  end if;
  if p_units is null or jsonb_typeof(p_units) <> 'array' then
    raise exception 'units must be an array' using errcode = '22023';
  end if;
  select count(*) into v_live from public.agent_jobs
   where user_id = p_user_id and kind = 'self_mastery.book_stage' and status in ('pending', 'claimed', 'applying');
  v_room := 60 - v_live;
  for v_unit in select * from jsonb_array_elements(p_units) loop
    exit when v_room <= 0;
    if octet_length((v_unit->'input')::text) > 131072 then
      raise exception 'job input too large' using errcode = '22023';
    end if;
    insert into public.agent_jobs (user_id, kind, subject_type, subject_id, input, input_chars, dedupe_key)
    values (
      p_user_id, 'self_mastery.book_stage', 'book', p_book_id,
      jsonb_set(v_unit->'input', '{stage}', to_jsonb(p_stage)),
      coalesce(char_length(v_unit->'input'->>'text'), 0),
      p_book_id::text || ':' || p_stage || ':' || (v_unit->>'unit_id')
    )
    on conflict (user_id, dedupe_key) where dedupe_key is not null and status in ('pending', 'claimed', 'applying', 'done') do nothing;
    get diagnostics v_n = row_count;
    v_made := v_made + v_n;
    v_room := v_room - v_n;
  end loop;
  return v_made;
end;
$$;

CREATE FUNCTION public.get_vault_secrets(secret_names text[]) RETURNS TABLE(name text, decrypted_secret text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select vault.decrypted_secrets.name, vault.decrypted_secrets.decrypted_secret
  from vault.decrypted_secrets
  where vault.decrypted_secrets.name = any(secret_names);
$$;

CREATE FUNCTION public.kick_ingestion_driver(p_hop integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_url text;
  v_secret text;
  v_claimed integer;
begin
  if p_hop is null or p_hop < 1 or p_hop > 30 then
    return false;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'self_mastery_ingestion_secret';
  if v_url is null or v_secret is null then
    return false; -- not configured here (a fresh environment): nothing to kick, the cron is the only driver
  end if;

  update public.ingestion_driver_heartbeats
     set last_kicked_at = now()
   where id = 1
     and (last_kicked_at is null or last_kicked_at < now() - interval '20 seconds');
  get diagnostics v_claimed = row_count;
  if v_claimed = 0 then
    return false;
  end if;

  perform net.http_post(
    url := v_url || '/api/self-mastery/ingestion/step',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_secret,
      'x-ingestion-hop', p_hop::text
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 290000
  );
  return true;
end;
$$;

CREATE FUNCTION public.mcp_oauth_prune_stale_clients() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_deleted integer;
begin
  delete from public.mcp_oauth_clients c
  where c.created_at < pg_catalog.now() - interval '24 hours'
    and not exists (select 1 from public.mcp_oauth_codes k where k.client_id = c.client_id)
    and not exists (select 1 from public.mcp_oauth_refresh_tokens r where r.client_id = c.client_id);
  get diagnostics v_deleted = row_count;

  update public.mcp_oauth_clients
  set registration_ip_hash = null
  where registration_ip_hash is not null
    and created_at < pg_catalog.now() - interval '24 hours';

  return v_deleted;
end;
$$;

CREATE FUNCTION public.mcp_oauth_refresh_grant(p_refresh_token_hash text, p_new_access_token_hash text, p_new_access_token_last4 text, p_new_refresh_token_hash text, p_label text, p_expires_at timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_row public.mcp_oauth_refresh_tokens%rowtype;
  v_old public.mcp_access_tokens%rowtype;
  v_live_ids uuid[];
  v_new_id uuid;
  v_burned integer;
  v_revoked integer;
begin
  if p_refresh_token_hash is null or p_new_access_token_hash is null or p_new_access_token_last4 is null
     or p_new_refresh_token_hash is null then
    raise exception 'mcp_oauth_refresh_grant: all token hashes are required' using errcode = '22023';
  end if;

  select * into v_row from public.mcp_oauth_refresh_tokens where token_hash = p_refresh_token_hash;
  if not found then
    return pg_catalog.jsonb_build_object('outcome', 'invalid');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('mcp_oauth_pair:' || v_row.user_id::text || ':' || v_row.client_id, 0)
  );

  select * into v_row from public.mcp_oauth_refresh_tokens where id = v_row.id for update;

  if v_row.rotated_at is not null then
    select coalesce(pg_catalog.array_agg(r.access_token_id), '{}'::uuid[]) into v_live_ids
    from public.mcp_oauth_refresh_tokens r
    where r.user_id = v_row.user_id and r.client_id = v_row.client_id and r.rotated_at is null;

    update public.mcp_oauth_refresh_tokens r
    set rotated_at = pg_catalog.now()
    where r.user_id = v_row.user_id and r.client_id = v_row.client_id and r.rotated_at is null;
    get diagnostics v_burned = row_count;

    update public.mcp_access_tokens t
    set revoked_at = pg_catalog.now()
    where t.user_id = v_row.user_id
      and t.revoked_at is null
      and (t.id = v_row.access_token_id or t.id = any (v_live_ids));
    get diagnostics v_revoked = row_count;

    return pg_catalog.jsonb_build_object(
      'outcome', 'reuse', 'user_id', v_row.user_id, 'client_id', v_row.client_id,
      'burned_refresh_tokens', v_burned, 'revoked_access_tokens', v_revoked
    );
  end if;

  update public.mcp_oauth_refresh_tokens set rotated_at = pg_catalog.now() where id = v_row.id;

  select * into v_old
  from public.mcp_access_tokens t
  where t.id = v_row.access_token_id and t.user_id = v_row.user_id
  for update;

  if not found or v_old.revoked_at is not null or pg_catalog.cardinality(v_old.scopes) = 0 then
    return pg_catalog.jsonb_build_object('outcome', 'revoked', 'user_id', v_row.user_id, 'client_id', v_row.client_id);
  end if;

  update public.mcp_access_tokens set revoked_at = pg_catalog.now() where id = v_old.id;

  insert into public.mcp_access_tokens (user_id, token_hash, token_last4, label, scopes, expires_at, client_kind)
  values (v_row.user_id, p_new_access_token_hash, p_new_access_token_last4, p_label, v_old.scopes, p_expires_at, 'mcp_oauth')
  returning id into v_new_id;

  insert into public.mcp_oauth_refresh_tokens (token_hash, access_token_id, client_id, user_id)
  values (p_new_refresh_token_hash, v_new_id, v_row.client_id, v_row.user_id);

  return pg_catalog.jsonb_build_object(
    'outcome', 'ok', 'user_id', v_row.user_id, 'client_id', v_row.client_id,
    'access_token_id', v_new_id, 'scopes', pg_catalog.to_jsonb(v_old.scopes)
  );
end;
$$;

CREATE FUNCTION public.mcp_rate_limit_consume(p_keys text[], p_limits integer[], p_window_seconds integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_window_start timestamptz;
  v_retry integer;
  v_key text;
  v_limit integer;
  v_hits integer;
  i integer;
  v_order integer[];
begin
  if p_keys is null or p_limits is null or pg_catalog.cardinality(p_keys) = 0
     or pg_catalog.cardinality(p_keys) <> pg_catalog.cardinality(p_limits)
     or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'mcp_rate_limit_consume: keys and limits must be non-empty, equal length; window >= 1s' using errcode = '22023';
  end if;

  v_window_start := pg_catalog.to_timestamp(
    pg_catalog.floor(extract(epoch from pg_catalog.now()) / p_window_seconds) * p_window_seconds
  );
  v_retry := greatest(1, pg_catalog.ceil(extract(epoch from (v_window_start + pg_catalog.make_interval(secs => p_window_seconds) - pg_catalog.now())))::integer);

  select pg_catalog.array_agg(o.idx order by o.k) into v_order
  from (select k, idx from pg_catalog.unnest(p_keys) with ordinality as u(k, idx)) o;

  foreach i in array v_order loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mcp_rate_limit:' || p_keys[i], 0));
  end loop;

  foreach i in array v_order loop
    v_key := p_keys[i];
    v_limit := p_limits[i];
    select b.hits into v_hits
    from public.mcp_rate_limit_buckets b
    where b.bucket_key = v_key and b.window_start = v_window_start;
    if coalesce(v_hits, 0) >= v_limit then
      return pg_catalog.jsonb_build_object('allowed', false, 'limited_key', v_key, 'retry_after_seconds', v_retry);
    end if;
  end loop;

  foreach i in array v_order loop
    insert into public.mcp_rate_limit_buckets (bucket_key, window_start, hits)
    values (p_keys[i], v_window_start, 1)
    on conflict (bucket_key, window_start) do update set hits = public.mcp_rate_limit_buckets.hits + 1;
  end loop;

  delete from public.mcp_rate_limit_buckets b
  where b.bucket_key = any (p_keys) and b.window_start < v_window_start;

  return pg_catalog.jsonb_build_object('allowed', true);
end;
$$;

CREATE FUNCTION public.mcp_rate_limit_note_failure(p_key text, p_limit integer, p_window_seconds integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_window_start timestamptz;
  v_hits integer;
begin
  if p_key is null or p_limit is null or p_limit < 1 or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'mcp_rate_limit_note_failure: key, limit >= 1 and window >= 1s are required' using errcode = '22023';
  end if;

  v_window_start := pg_catalog.to_timestamp(
    pg_catalog.floor(extract(epoch from pg_catalog.now()) / p_window_seconds) * p_window_seconds
  );

  insert into public.mcp_rate_limit_buckets (bucket_key, window_start, hits)
  values (p_key, v_window_start, 1)
  on conflict (bucket_key, window_start) do update set hits = public.mcp_rate_limit_buckets.hits + 1
  returning hits into v_hits;

  delete from public.mcp_rate_limit_buckets b
  where b.bucket_key = p_key and b.window_start < v_window_start;

  return pg_catalog.jsonb_build_object(
    'over_limit', v_hits > p_limit,
    'hits', v_hits,
    'retry_after_seconds',
    greatest(1, pg_catalog.ceil(extract(epoch from (v_window_start + pg_catalog.make_interval(secs => p_window_seconds) - pg_catalog.now())))::integer)
  );
end;
$$;

CREATE FUNCTION public.mcp_rate_limit_prune() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_deleted integer;
begin
  delete from public.mcp_rate_limit_buckets where window_start < pg_catalog.now() - interval '1 hour';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

CREATE FUNCTION public.park_ingestion_job(p_job_id uuid, p_expected_stage public.ingest_stage, p_expected_chunk_index integer, p_expected_attempt integer) RETURNS public.ingestion_jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  parked public.ingestion_jobs;
begin
  update public.ingestion_jobs
     set waiting_on_agent_since = coalesce(waiting_on_agent_since, now()),
         leased_until = null,
         cursor_attempt = greatest(cursor_attempt - 1, 0)
   where id = p_job_id
     and stage = p_expected_stage
     and cursor_chunk_index is not distinct from p_expected_chunk_index
     and cursor_attempt = p_expected_attempt
  returning * into parked;
  return parked;
end;
$$;

CREATE FUNCTION public.skip_ingestion_cursor_position(p_job_id uuid, p_expected_stage public.ingest_stage, p_expected_chunk_index integer, p_expected_attempt integer, p_next_stage public.ingest_stage, p_next_chunk_index integer, p_skip_reason text) RETURNS public.ingestion_jobs
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  advanced public.ingestion_jobs;
begin
  if not exists (
    select 1 from public.ingestion_jobs
    where id = p_job_id
      and stage = p_expected_stage
      and cursor_chunk_index is not distinct from p_expected_chunk_index
      and cursor_attempt = p_expected_attempt
      and cursor_attempt >= max_attempts
  ) then
    raise exception
      'skip_ingestion_cursor_position: job % is not at an exhausted position (stage %, chunk %, attempt %) -- refusing to skip a position that has not exhausted its attempts',
      p_job_id, p_expected_stage, p_expected_chunk_index, p_expected_attempt;
  end if;

  update public.ingestion_jobs
  set stage = p_next_stage,
      cursor_chunk_index = p_next_chunk_index,
      cursor_attempt = 0,
      leased_until = null,
      last_error = p_skip_reason,
      skipped_positions = skipped_positions + 1,
      consecutive_skipped_positions = consecutive_skipped_positions + 1
  where id = p_job_id
    and stage = p_expected_stage
    and cursor_chunk_index is not distinct from p_expected_chunk_index
    and cursor_attempt = p_expected_attempt
  returning * into advanced;

  return advanced;
end;
$$;

CREATE FUNCTION public.sweep_agent_jobs() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  v_n integer := 0;
  v_step integer;
begin
  update public.agent_jobs
     set status = case when attempts >= 3 then 'failed' else 'pending' end,
         error = case when attempts >= 3 then 'Your agent did not finish this in time.' else error end,
         completed_at = case when attempts >= 3 then now() else completed_at end
   where status in ('claimed', 'applying') and lease_until < now();
  get diagnostics v_step = row_count; v_n := v_n + v_step;
  update public.agent_jobs set status = 'expired', completed_at = now() where status in ('pending', 'claimed') and expires_at < now();
  get diagnostics v_step = row_count; v_n := v_n + v_step;
  delete from public.agent_jobs where status in ('done', 'failed', 'cancelled', 'expired') and coalesce(completed_at, created_at) < now() - interval '30 days';
  get diagnostics v_step = row_count; v_n := v_n + v_step;
  return v_n;
end;
$$;

CREATE FUNCTION public.card_states_derive_and_check() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  parent_book  uuid;
  parent_owner uuid;
begin
  if new.card_id is null then
    raise exception 'card_states: card_id must be set';
  end if;
  select book_id, user_id into parent_book, parent_owner
    from public.cards where id = new.card_id;
  if parent_book is null then
    raise exception 'card_states: card % not found', new.card_id;
  end if;

  if auth.uid() is not null then
    if parent_owner <> auth.uid() then
      raise exception 'card_states: item does not belong to the caller';
    end if;
    new.user_id := auth.uid();
  else
    if new.user_id is null or new.user_id <> parent_owner then
      raise exception
        'card_states: user_id must match the item''s owner (%) when set without a caller session',
        parent_owner;
    end if;
  end if;

  new.book_id := parent_book;
  return new;
end;
$$;

CREATE FUNCTION public.check_review_session_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  session_owner uuid;
begin
  if new.session_id is null then
    return new;
  end if;
  select user_id into session_owner from public.study_sessions where id = new.session_id;
  if session_owner is null then
    raise exception 'check_review_session_owner: session % not found', new.session_id;
  end if;
  if session_owner <> auth.uid() then
    raise exception 'check_review_session_owner: session % does not belong to the caller', new.session_id;
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.check_self_explanation_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  lesson_owner uuid;
begin
  select user_id into lesson_owner from public.lessons where id = new.lesson_id;
  if lesson_owner is null then
    raise exception 'check_self_explanation_owner: lesson % not found', new.lesson_id;
  end if;
  if lesson_owner <> auth.uid() then
    raise exception 'check_self_explanation_owner: lesson % does not belong to the caller', new.lesson_id;
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.create_book_source() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  insert into public.sources (user_id, kind, book_id) values (new.user_id, 'book', new.id);
  return new;
end;
$$;

CREATE FUNCTION public.mcp_access_tokens_enforce_live_cap() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  live_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mcp_access_tokens_cap:' || new.user_id::text, 0));

  select count(*) into live_count
  from public.mcp_access_tokens t
  where t.user_id = new.user_id
    and t.revoked_at is null
    and (t.expires_at is null or t.expires_at > pg_catalog.now());

  if live_count >= 20 then
    raise exception 'mcp_token_cap: this account already has % live tokens (limit 20). Revoke one in Settings before creating another.', live_count
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

CREATE FUNCTION public.reject_lesson_verdict_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  raise exception 'lesson_verdicts is append-only (attempted %)', tg_op;
end;
$$;

CREATE FUNCTION public.reject_review_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  raise exception 'reviews is append-only (attempted %)', tg_op;
end;
$$;

CREATE FUNCTION public.reject_verdict_on_retired_promotion() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  already_retired timestamptz;
begin
  select p.retired_at into already_retired
    from public.lesson_promotions p
   where p.id = new.promotion_id
     and p.user_id = new.user_id;

  if already_retired is not null then
    raise exception
      'lesson_verdicts: promotion % was retired at % and takes no further verdicts',
      new.promotion_id, already_retired
      using errcode = '55000';
  end if;

  return new;
end;
$$;

CREATE FUNCTION public.retire_promotion_on_terminal_verdict() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.verdict in ('adopted', 'abandoned') then
    update public.lesson_promotions
       set retired_at = coalesce(retired_at, new.verdict_at)
     where id = new.promotion_id and user_id = new.user_id;
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.set_review_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  parent_book  uuid;
  parent_owner uuid;
begin
  if new.card_id is null then
    raise exception 'reviews: card_id must be set';
  end if;
  select book_id, user_id into parent_book, parent_owner
    from public.cards where id = new.card_id;
  if parent_owner is null then
    raise exception 'reviews: card % not found', new.card_id;
  end if;

  if auth.uid() is null then
    raise exception 'reviews: no caller session (reviews are never written on a user''s behalf)';
  end if;
  if parent_owner <> auth.uid() then
    raise exception 'reviews: item does not belong to the caller';
  end if;

  new.user_id := auth.uid();
  new.book_id := parent_book;
  return new;
end;
$$;

CREATE FUNCTION public.set_user_id_from_book() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  owner uuid;
begin
  select user_id into owner from public.books where id = new.book_id;
  if owner is null then
    raise exception 'set_user_id_from_book: book % not found', new.book_id;
  end if;
  new.user_id := owner;
  return new;
end;
$$;

CREATE FUNCTION public.set_user_id_from_caller() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if auth.uid() is null then
    raise exception 'set_user_id_from_caller: no authenticated user';
  end if;
  new.user_id := auth.uid();
  return new;
end;
$$;

CREATE FUNCTION public.set_user_id_from_ingestion_job() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  owner uuid;
begin
  select user_id into owner from public.ingestion_jobs where id = new.job_id;
  if owner is null then
    raise exception 'ingestion_job_stage_attempts: ingestion job % not found', new.job_id;
  end if;
  new.user_id := owner;
  return new;
end;
$$;

CREATE FUNCTION public.suspend_cards_on_adopted_verdict() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  if new.verdict = 'adopted' then
    update public.cards c
       set suspended_at     = new.verdict_at,
           suspended_reason = 'promotion_adopted'
      from public.lesson_promotions p
     where p.id      = new.promotion_id
       and p.user_id = new.user_id
       and c.user_id = new.user_id
       and c.lesson_id = p.lesson_id
       and c.suspended_at is null;
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.suspend_new_card_if_lesson_adopted() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare adopted_at timestamptz;
begin
  select min(v.verdict_at) into adopted_at
    from public.lesson_promotions p
    join public.lesson_verdicts v on v.promotion_id = p.id and v.user_id = p.user_id
   where p.user_id = new.user_id and p.lesson_id = new.lesson_id and v.verdict = 'adopted';

  if adopted_at is not null and new.suspended_at is null then
    new.suspended_at     := adopted_at;
    new.suspended_reason := 'promotion_adopted';
  end if;
  return new;
end;
$$;

CREATE FUNCTION public.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $mk$
begin
  if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'rls_auto_enable') then
    execute $fn$
CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;
$fn$;
    revoke all on function public.rls_auto_enable() from public, anon, authenticated, service_role;
  end if;
end
$mk$;

-- 8. Triggers -----------------------------------------------------------------
CREATE TRIGGER books_create_source AFTER INSERT ON public.books FOR EACH ROW EXECUTE FUNCTION public.create_book_source();

CREATE TRIGGER books_set_user_id BEFORE INSERT ON public.books FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_caller();

CREATE TRIGGER book_sections_set_user_id BEFORE INSERT OR UPDATE OF book_id ON public.book_sections FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_book();

CREATE TRIGGER book_sections_touch_updated_at BEFORE UPDATE ON public.book_sections FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER source_chunks_set_user_id BEFORE INSERT OR UPDATE OF book_id ON public.source_chunks FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_book();

CREATE TRIGGER lessons_set_user_id BEFORE INSERT OR UPDATE OF book_id ON public.lessons FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_book();

CREATE TRIGGER cards_set_user_id BEFORE INSERT OR UPDATE OF book_id ON public.cards FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_book();

CREATE TRIGGER trg_suspend_new_card_if_lesson_adopted BEFORE INSERT ON public.cards FOR EACH ROW EXECUTE FUNCTION public.suspend_new_card_if_lesson_adopted();

CREATE TRIGGER study_sessions_touch_updated_at BEFORE UPDATE ON public.study_sessions FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER card_states_derive_and_check BEFORE INSERT OR UPDATE OF card_id ON public.card_states FOR EACH ROW EXECUTE FUNCTION public.card_states_derive_and_check();

CREATE TRIGGER reviews_check_session_owner BEFORE INSERT ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.check_review_session_owner();

CREATE TRIGGER reviews_no_delete BEFORE DELETE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.reject_review_mutation();

CREATE TRIGGER reviews_no_update BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.reject_review_mutation();

CREATE TRIGGER reviews_set_owner BEFORE INSERT ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.set_review_owner();

CREATE TRIGGER self_explanations_check_owner BEFORE INSERT OR UPDATE OF lesson_id ON public.self_explanations FOR EACH ROW EXECUTE FUNCTION public.check_self_explanation_owner();

CREATE TRIGGER self_explanations_set_user_id BEFORE INSERT ON public.self_explanations FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_caller();

CREATE TRIGGER user_settings_touch_updated_at BEFORE UPDATE ON public.user_settings FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER fsrs_user_parameters_touch_updated_at BEFORE UPDATE ON public.fsrs_user_parameters FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER ingestion_jobs_set_user_id BEFORE INSERT OR UPDATE OF book_id ON public.ingestion_jobs FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_book();

CREATE TRIGGER ingestion_jobs_touch_updated_at BEFORE UPDATE ON public.ingestion_jobs FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER ingestion_job_stage_attempts_set_user_id BEFORE INSERT OR UPDATE OF job_id ON public.ingestion_job_stage_attempts FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_ingestion_job();

CREATE TRIGGER lesson_promotions_set_user_id BEFORE INSERT ON public.lesson_promotions FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_caller();

CREATE TRIGGER lesson_verdicts_no_update BEFORE DELETE OR UPDATE ON public.lesson_verdicts FOR EACH ROW EXECUTE FUNCTION public.reject_lesson_verdict_mutation();

CREATE TRIGGER lesson_verdicts_set_user_id BEFORE INSERT ON public.lesson_verdicts FOR EACH ROW EXECUTE FUNCTION public.set_user_id_from_caller();

CREATE TRIGGER trg_reject_verdict_on_retired_promotion BEFORE INSERT ON public.lesson_verdicts FOR EACH ROW EXECUTE FUNCTION public.reject_verdict_on_retired_promotion();

CREATE TRIGGER trg_retire_promotion_on_terminal_verdict AFTER INSERT ON public.lesson_verdicts FOR EACH ROW EXECUTE FUNCTION public.retire_promotion_on_terminal_verdict();

CREATE TRIGGER trg_suspend_cards_on_adopted_verdict AFTER INSERT ON public.lesson_verdicts FOR EACH ROW EXECUTE FUNCTION public.suspend_cards_on_adopted_verdict();

CREATE TRIGGER reader_positions_touch_updated_at BEFORE UPDATE ON public.reader_positions FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER user_ai_preferences_touch_updated_at BEFORE UPDATE ON public.user_ai_preferences FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER profiles_touch_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE TRIGGER mcp_access_tokens_enforce_live_cap BEFORE INSERT ON public.mcp_access_tokens FOR EACH ROW EXECUTE FUNCTION public.mcp_access_tokens_enforce_live_cap();

-- 9. Row-level security -------------------------------------------------------
ALTER TABLE public.books ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.book_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.study_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.card_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.self_explanations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fsrs_user_parameters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ingestion_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ingestion_job_stage_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ingestion_driver_heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pending_storage_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_verdicts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reader_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reader_highlights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reader_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ulm_weekly_recaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_feedback_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_ai_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.book_ready_notification_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.due_card_notification_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_rate_limit_buckets ENABLE ROW LEVEL SECURITY;

CREATE POLICY books_own_row ON public.books TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) AND (deleted_at IS NULL))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY book_sections_own_row ON public.book_sections TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY source_chunks_own_row ON public.source_chunks TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY lessons_own_row ON public.lessons TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY cards_own_row ON public.cards TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY sources_own_row ON public.sources TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY study_sessions_own_row ON public.study_sessions TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY card_states_own_row ON public.card_states TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reviews_insert ON public.reviews FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reviews_select ON public.reviews FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY self_explanations_own_row ON public.self_explanations TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY user_settings_own_row ON public.user_settings TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY user_stats_own_row ON public.user_stats TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY fsrs_user_parameters_select_own ON public.fsrs_user_parameters FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY ingestion_jobs_select_own ON public.ingestion_jobs FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY ingestion_jobs_insert_own_queued ON public.ingestion_jobs FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (stage = 'queued'::public.ingest_stage) AND (cursor_attempt = 0) AND (max_attempts = 3) AND (leased_until IS NULL) AND (last_error IS NULL) AND (NOT reingest) AND (cursor_chunk_index IS NULL) AND (skipped_positions = 0) AND (consecutive_skipped_positions = 0) AND (waiting_on_agent_since IS NULL)));

CREATE POLICY ingestion_job_stage_attempts_select_own ON public.ingestion_job_stage_attempts FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY pending_storage_deletions_deny_authenticated ON public.pending_storage_deletions TO authenticated USING (false) WITH CHECK (false);

CREATE POLICY lesson_promotions_own_row ON public.lesson_promotions TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY lesson_verdicts_own_row ON public.lesson_verdicts TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

CREATE POLICY reader_positions_delete_own ON public.reader_positions FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_positions_insert_own ON public.reader_positions FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_positions_select_own ON public.reader_positions FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_positions_update_own ON public.reader_positions FOR UPDATE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_highlights_delete_own ON public.reader_highlights FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_highlights_insert_own ON public.reader_highlights FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_highlights_select_own ON public.reader_highlights FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_highlights_update_own ON public.reader_highlights FOR UPDATE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_sessions_delete_own ON public.reader_sessions FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_sessions_insert_own ON public.reader_sessions FOR INSERT TO authenticated WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_sessions_select_own ON public.reader_sessions FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY reader_sessions_update_own ON public.reader_sessions FOR UPDATE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY ulm_weekly_recaps_select_own ON public.ulm_weekly_recaps FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY ai_feedback_notes_select_own ON public.ai_feedback_notes FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY agent_jobs_select_own ON public.agent_jobs FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY user_api_keys_delete_own ON public.user_api_keys FOR DELETE TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY user_api_keys_insert_own ON public.user_api_keys FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));

CREATE POLICY user_api_keys_select_own ON public.user_api_keys FOR SELECT TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY user_api_keys_update_own ON public.user_api_keys FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY user_ai_preferences_delete_own ON public.user_ai_preferences FOR DELETE TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY user_ai_preferences_insert_own ON public.user_ai_preferences FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));

CREATE POLICY user_ai_preferences_select_own ON public.user_ai_preferences FOR SELECT TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY user_ai_preferences_update_own ON public.user_ai_preferences FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY ai_usage_log_select_own ON public.ai_usage_log FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY push_subscriptions_own_row ON public.push_subscriptions TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY book_ready_notification_log_select_own ON public.book_ready_notification_log FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY due_card_notification_log_select_own ON public.due_card_notification_log FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY profiles_own_row ON public.profiles TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY mcp_access_tokens_delete_own ON public.mcp_access_tokens FOR DELETE TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY mcp_access_tokens_insert_own ON public.mcp_access_tokens FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));

CREATE POLICY mcp_access_tokens_select_own ON public.mcp_access_tokens FOR SELECT TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY mcp_access_tokens_update_own ON public.mcp_access_tokens FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

CREATE POLICY mcp_audit_log_select_own ON public.mcp_audit_log FOR SELECT TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY mcp_oauth_codes_insert_own ON public.mcp_oauth_codes FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));

CREATE POLICY mcp_oauth_codes_select_own ON public.mcp_oauth_codes FOR SELECT TO authenticated USING ((auth.uid() = user_id));

CREATE POLICY mcp_oauth_refresh_tokens_select_own ON public.mcp_oauth_refresh_tokens FOR SELECT TO authenticated USING ((auth.uid() = user_id));

-- 10. Privileges ---------------------------------------------------------------
-- Row-level security is the main wall. These grants are the second one: nobody
-- anonymous gets anything, and signed-in users cannot TRUNCATE (which ignores RLS).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke truncate, references, trigger, maintain on all tables in schema public from authenticated;
-- A signed-in person never updates or deletes an ingestion job directly (no policy allows it either): stage, attempts and lease belong to the worker.
revoke update, delete on public.ingestion_jobs from authenticated;

-- Supabase's default privileges hand every new object to anon/authenticated. Close them.
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke truncate, references, trigger, maintain on tables from authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;

-- Functions: close every function this file created, then open exactly the ones named below.
-- Only functions this file owns AND names are touched: anything else already in `public`
-- (another app's functions, extension functions such as pgvector's, a platform-provided
-- rls_auto_enable) is left alone. A failure on one of OUR functions is not hidden.
do $$
declare
  r record;
  n text;
  v_signed_in constant text[] := array[
    'apply_agent_feedback_note', 'begin_agent_job_submit', 'book_is_deleted', 'cancel_agent_job',
    'cancel_book_agent_work', 'claim_agent_jobs', 'complete_agent_job', 'complete_session',
    'confirm_storage_deleted', 'consume_agent_job', 'delete_book', 'enqueue_agent_job', 'fail_agent_job',
    'get_session_queue', 'mark_feedback_note_seen', 'match_source_chunks',
    'reader_save_position', 'reject_agent_job_submit', 'restore_book', 'retry_book_ingestion',
    'start_session', 'submit_review', 'unpark_ingestion_for_book'];
  v_server_only constant text[] := array[
    'advance_ingestion_cursor', 'claim_ingestion_job', 'enqueue_book_stage_jobs', 'get_vault_secrets',
    'kick_ingestion_driver', 'mcp_oauth_prune_stale_clients', 'mcp_oauth_refresh_grant',
    'mcp_rate_limit_consume', 'mcp_rate_limit_note_failure', 'mcp_rate_limit_prune',
    'park_ingestion_job', 'purge_user_data', 'skip_ingestion_cursor_position', 'sweep_agent_jobs'];
  v_internal constant text[] := array[
    'card_states_derive_and_check', 'check_review_session_owner', 'check_self_explanation_owner',
    'create_book_source', 'mcp_access_tokens_enforce_live_cap', 'reject_lesson_verdict_mutation',
    'reject_review_mutation', 'reject_verdict_on_retired_promotion', 'retire_promotion_on_terminal_verdict',
    'set_review_owner', 'set_user_id_from_book', 'set_user_id_from_caller', 'set_user_id_from_ingestion_job',
    'suspend_cards_on_adopted_verdict', 'suspend_new_card_if_lesson_adopted', 'touch_updated_at'];
begin
  -- every function we mean to open must exist and be ours (a typo here would otherwise open nothing, silently)
  foreach n in array v_signed_in || v_server_only || v_internal loop
    if not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = n
                     and pg_get_userbyid(p.proowner) = current_user) then
      raise exception 'privileges: function public.% is not defined by this file (or not owned by %)', n, current_user;
    end if;
  end loop;
  for r in
    select p.oid::regprocedure as sig, p.proname
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and pg_get_userbyid(p.proowner) = current_user
      and p.proname = any (v_signed_in || v_server_only || v_internal)
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.sig);
    if r.proname = any (v_signed_in) then
      execute format('grant execute on function %s to authenticated, service_role', r.sig);
    elsif r.proname = any (v_server_only) then
      execute format('grant execute on function %s to service_role', r.sig);
    end if;
  end loop;
end $$;

-- 11. Storage: private `books` bucket, each user limited to their own folder ---
-- A bucket named `books` that already exists is left exactly as it is (its size limit and file types
-- stay), but only if it is private: a public one makes this file stop, so nothing is applied.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('books', 'books', false, 52428800, array[
  'application/pdf', 'application/epub+zip', 'text/plain', 'text/markdown',
  'text/html', 'application/xhtml+xml', 'application/json'])
on conflict (id) do nothing;

do $$
begin
  if (select public from storage.buckets where id = 'books') then
    raise exception 'storage bucket "books" already exists and is PUBLIC: make it private first (nothing was applied)';
  end if;
end $$;

-- The four folder rules are created only when a rule of that name is not already there. An existing rule is left
-- alone ONLY if it is exactly ours (same command, permissive/restrictive, roles, USING and WITH CHECK): ours is
-- created under a probe name, read back from the catalog, dropped, and compared. Any difference stops the file
-- (nothing is applied), so a rule that says `true` can never be mistaken for ours.
do $$
declare
  v_name text;
  v_def text;
  v_defs constant text[][] := array[
    ['books_own_folder_select', $p$create policy "books_own_folder_select" on storage.objects for select to authenticated
       using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$],
    ['books_own_folder_insert', $p$create policy "books_own_folder_insert" on storage.objects for insert to authenticated
       with check (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$],
    ['books_own_folder_update', $p$create policy "books_own_folder_update" on storage.objects for update to authenticated
       using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text)
       with check (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$],
    ['books_own_folder_delete', $p$create policy "books_own_folder_delete" on storage.objects for delete to authenticated
       using (bucket_id = 'books' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$]];
  v_probe text;
  e record;
  o record;
  i int;
begin
  for i in 1 .. array_length(v_defs, 1) loop
    v_name := v_defs[i][1];
    v_def := v_defs[i][2];
    select * into e from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = v_name;
    if e.policyname is null then
      execute v_def;
    else
      v_probe := v_name || '_ulm_probe';
      execute replace(v_def, '"' || v_name || '"', '"' || v_probe || '"');
      select * into o from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = v_probe;
      execute format('drop policy %I on storage.objects', v_probe);
      if e.cmd is distinct from o.cmd
         or e.permissive is distinct from o.permissive
         or e.roles::text is distinct from o.roles::text
         or e.qual is distinct from o.qual
         or e.with_check is distinct from o.with_check then
        raise exception 'storage rule "%" already exists and differs from the ULM one (command, permissive/restrictive, roles, USING or WITH CHECK): nothing was applied; review or drop it, then run this file again', v_name;
      end if;
    end if;
  end loop;
end $$;

-- Any OTHER rule on storage.objects is not ours and is not changed, but it matters: permissive rules are OR-ed, so one that lets
-- people into each other's folders would defeat ours. List them so they get looked at (a warning, not a stop).
do $$
declare r record;
begin
  for r in
    select policyname, cmd, roles::text as roles from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname not in ('books_own_folder_select', 'books_own_folder_insert', 'books_own_folder_update', 'books_own_folder_delete')
    order by policyname
  loop
    raise warning 'storage.objects has another rule "%" (command %, roles %): it is not ours and was left as it is; permissive rules are OR-ed with ours, so check it does not let anyone into another person''s folder', r.policyname, r.cmd, r.roles;
  end loop;
end $$;

-- 12. Seed row ---------------------------------------------------------------
-- The ingestion driver's liveness row (the table allows exactly one row, id = 1).
insert into public.ingestion_driver_heartbeats (id, last_polled_at)
values (1, 'epoch'::timestamptz)
on conflict (id) do nothing;

-- 13. Safety net: any table created later in `public` gets row-level security -
-- A new Supabase project already has rls_auto_enable() and the ensure_rls event trigger (possibly owned by
-- another role). Existing ones are left alone; they are created here only when missing.
do $$
begin
  if not exists (select 1 from pg_event_trigger where evtname = 'ensure_rls') then
    create event trigger ensure_rls
      on ddl_command_end
      when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      execute function public.rls_auto_enable();
  end if;
exception when insufficient_privilege then
  raise warning 'ensure_rls NOT installed (needs superuser): every new table must declare its own row-level security.';
end $$;

-- 14. Book-processing timer ---------------------------------------------------
-- Every minute: ask the app to run the next processing step, but only when a job is open
-- (plus a liveness ping every 10th minute). It reads the app address and the shared secret
-- from the vault, and does NOTHING until both are set:
--   select vault.create_secret('<https://your-app-address>', 'app_url');
--   select vault.create_secret('<long random secret>', 'self_mastery_ingestion_secret');
-- The same secret goes into the app as SELF_MASTERY_INGESTION_SECRET.
select cron.schedule(
  'ulm-ingestion-driver-every-1min',
  '* * * * *',
  $cmd$select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/self-mastery/ingestion/step',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'self_mastery_ingestion_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 290000) as request_id
where exists (select 1 from vault.decrypted_secrets where name = 'app_url')
  and exists (select 1 from vault.decrypted_secrets where name = 'self_mastery_ingestion_secret')
  and (extract(minute from now())::int % 10 = 0
       or exists (select 1 from public.ingestion_jobs j
                   where j.cursor_attempt < j.max_attempts
                     and j.stage not in ('done', 'failed')
                     and j.waiting_on_agent_since is null));$cmd$);

commit;
