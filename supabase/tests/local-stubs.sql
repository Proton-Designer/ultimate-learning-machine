-- Local test database only. The Supabase Postgres image has no storage schema (the
-- storage service creates it in a real project), so the schema test adds a minimal
-- stand-in for `storage.buckets`, `storage.objects` and `storage.foldername()`.
-- Never apply this to a real project.
grant all on schema storage to postgres;
create table if not exists storage.buckets (id text primary key, name text not null, public boolean default false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now(), updated_at timestamptz default now());
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now());
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create or replace function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on all tables in schema storage to anon, authenticated, service_role, postgres;

-- count function calls so the coverage test can prove every function ran
alter system set track_functions = 'all';
select pg_reload_conf();
