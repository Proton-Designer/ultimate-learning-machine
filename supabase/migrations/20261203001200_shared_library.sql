-- Shared library and leaderboard (card F24, part 2): a person joins a group by a secret code and chooses what its members see.
--
-- WHY THIS SHAPE: nobody ever reads another person's books, lessons, cards or answers. No row rule of an earlier table changes. What is shared is a COPY the
-- person made on a press: a book's title with its ideas, and their points as they were when they last opened the page with "show my points" on.
--
-- TABLES: study_groups (name, join code, owner), group_members (who, the name they chose to be shown by, their points if shown), group_books (the copies).
--
-- WHO: a member reads the rows of their own groups, and nobody else's. Nothing is written to these tables except through the functions below, each of which
-- takes WHO from the session. The join code is read only by the group's owner (column right plus group_code()). A connector session (claim
-- `ulm_connector: true`) and a signed-out visitor can neither read nor change anything here
-- (the helper in_group answers a connector about its own person's groups; it gives no data).
--
-- DELETION: leaving removes the person's row and copies; a copy goes with its book; everything of a person goes with their account
-- (public.purge_user_data deletes the auth user; every foreign key here cascades). When the owner leaves or is deleted, the group goes with all its copies.
--
-- Safe to apply twice. Changes no earlier file and no row rule. The one thing added to an earlier table: a trigger on books that ends the sharing of a book
-- put in the bin.

create table if not exists public.study_groups (
  id uuid not null default gen_random_uuid(),
  owner_id uuid not null,
  name text not null,
  code text not null,
  made_at timestamptz not null default now(),
  constraint study_groups_pkey primary key (id),
  constraint study_groups_code_key unique (code),
  constraint study_groups_name_length check (length(btrim(name, E' \t\r\n')) > 0 and length(name) <= 60),
  constraint study_groups_owner_fkey foreign key (owner_id) references auth.users (id) on delete cascade
);
create index if not exists study_groups_owner_idx on public.study_groups (owner_id);

create table if not exists public.group_members (
  group_id uuid not null,
  user_id uuid not null,
  shown_name text not null,
  show_points boolean not null default false,
  points integer,
  points_week integer,
  joined_at timestamptz not null default now(),
  constraint group_members_pkey primary key (group_id, user_id),
  constraint group_members_name_length check (length(btrim(shown_name, E' \t\r\n')) > 0 and length(shown_name) <= 40),
  constraint group_members_points check ((show_points or (points is null and points_week is null)) and points >= 0 and points_week >= 0),
  constraint group_members_group_fkey foreign key (group_id) references public.study_groups (id) on delete cascade,
  constraint group_members_user_fkey foreign key (user_id) references auth.users (id) on delete cascade
);
create index if not exists group_members_user_idx on public.group_members (user_id);

create table if not exists public.group_books (
  group_id uuid not null,
  user_id uuid not null,
  book_id uuid not null,
  title text not null,
  ideas jsonb not null,
  shared_at timestamptz not null default now(),
  constraint group_books_pkey primary key (group_id, user_id, book_id),
  constraint group_books_member_fkey foreign key (group_id, user_id) references public.group_members (group_id, user_id) on delete cascade,
  constraint group_books_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);
create index if not exists group_books_user_book_idx on public.group_books (user_id, book_id);

-- tries of a wrong code, so that codes cannot be guessed one after another
create table if not exists public.group_join_tries (
  id bigint generated always as identity,
  user_id uuid not null,
  tried_at timestamptz not null default now(),
  constraint group_join_tries_pkey primary key (id),
  constraint group_join_tries_user_fkey foreign key (user_id) references auth.users (id) on delete cascade
);
create index if not exists group_join_tries_user_idx on public.group_join_tries (user_id, tried_at desc);

alter table public.study_groups enable row level security;
alter table public.group_members enable row level security;
alter table public.group_books enable row level security;
alter table public.group_join_tries enable row level security;

revoke all on public.study_groups, public.group_members, public.group_books, public.group_join_tries from anon, authenticated;
grant select (id, owner_id, name, made_at) on public.study_groups to authenticated;
grant select on public.group_members, public.group_books to authenticated;
grant select, insert, update, delete on public.study_groups, public.group_members, public.group_books, public.group_join_tries to service_role;

-- Is this the session of an app connected by the person (which may do nothing here)?
create or replace function public.group_caller() returns uuid
  language plpgsql stable security invoker
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'groups: not allowed' using errcode = '42501';
  end if;
  return caller;
end;
$$;

-- True when the signed-in person is in the group. It reads past the row rules (a rule on group_members that read group_members would never end), and says
-- nothing about anybody else.
create or replace function public.in_group(p_group uuid) returns boolean
  language sql stable security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$ select exists (select 1 from public.group_members m where m.group_id = p_group and m.user_id = auth.uid()) $$;

drop policy if exists study_groups_members_read on public.study_groups;
create policy study_groups_members_read on public.study_groups for select to authenticated using (public.in_group(id));
drop policy if exists group_members_members_read on public.group_members;
create policy group_members_members_read on public.group_members for select to authenticated using (public.in_group(group_id));
drop policy if exists group_books_members_read on public.group_books;
create policy group_books_members_read on public.group_books for select to authenticated using (public.in_group(group_id));

do $$
declare t text;
begin
  foreach t in array array['study_groups', 'group_members', 'group_books', 'group_join_tries'] loop
    execute format('drop policy if exists %I on public.%I', t || '_no_connector', t);
    execute format($f$create policy %I on public.%I as restrictive for all to authenticated
      using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
      with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')$f$, t || '_no_connector', t);
  end loop;
end $$;

-- A code of 20 letters and digits (100 random bits; no I, L, O, U).
create or replace function public.new_group_code() returns text
  language sql volatile security invoker
  set search_path to 'pg_catalog', 'pg_temp'
as $$ select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ', (get_byte(b, i) & 31) + 1, 1), '' order by i)
      from (select uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) as b) r, unnest(array[0,1,2,3,4,5,9,10,11,12,13,14,15,16,17,18,19,20,21,25]) as i $$;

create or replace function public.make_group(p_name text, p_shown_name text) returns uuid
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
  made uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('groups:' || caller::text, 0));
  if (select count(*) from public.group_members where user_id = caller) >= 10 then
    raise exception 'groups: too many groups' using errcode = 'P0001';
  end if;
  insert into public.study_groups (owner_id, name, code) values (caller, btrim(p_name), public.new_group_code()) returning id into made;
  insert into public.group_members (group_id, user_id, shown_name) values (made, caller, btrim(p_shown_name));
  return made;
end;
$$;

-- The group joined; null: no such code (counted: 10 wrong ones an hour at most, then 'too many tries').
create or replace function public.join_group(p_code text, p_shown_name text) returns uuid
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
  found uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('groups:' || caller::text, 0));
  if (select count(*) from public.group_join_tries where user_id = caller and tried_at > now() - interval '1 hour') >= 10 then
    raise exception 'groups: too many tries' using errcode = 'P0001';
  end if;
  -- for share: a code that is being changed at this moment no longer lets anyone in
  select id into found from public.study_groups where code = upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g')) for share;
  if found is null then
    insert into public.group_join_tries (user_id) values (caller);
    delete from public.group_join_tries where user_id = caller and tried_at < now() - interval '1 day';
    return null;
  end if;
  if exists (select 1 from public.group_members where group_id = found and user_id = caller) then
    return found;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('group:' || found::text, 0));
  if (select count(*) from public.group_members where user_id = caller) >= 10 then
    raise exception 'groups: too many groups' using errcode = 'P0001';
  end if;
  if (select count(*) from public.group_members where group_id = found) >= 50 then
    raise exception 'groups: group is full' using errcode = 'P0001';
  end if;
  insert into public.group_members (group_id, user_id, shown_name) values (found, caller, btrim(p_shown_name));
  return found;
end;
$$;

-- The owner leaving ends the group for everybody.
create or replace function public.leave_group(p_group uuid) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  delete from public.study_groups where id = p_group and owner_id = caller;
  delete from public.group_members where group_id = p_group and user_id = caller;
end;
$$;

-- The join code, for the owner only.
create or replace function public.group_code(p_group uuid) returns text
  language plpgsql stable security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  return (select code from public.study_groups where id = p_group and owner_id = caller);
end;
$$;

-- A new join code: the old one stops working. Owner only.
create or replace function public.change_group_code(p_group uuid) returns text
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
  made text;
begin
  update public.study_groups set code = public.new_group_code() where id = p_group and owner_id = caller returning code into made;
  if made is null then
    raise exception 'groups: not allowed' using errcode = '42501';
  end if;
  return made;
end;
$$;

-- The owner takes somebody (never themselves) out of the group, with what they shared there.
create or replace function public.remove_group_member(p_group uuid, p_user uuid) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  if not exists (select 1 from public.study_groups where id = p_group and owner_id = caller) or p_user = caller then
    raise exception 'groups: not allowed' using errcode = '42501';
  end if;
  delete from public.group_members where group_id = p_group and user_id = p_user;
end;
$$;

-- "Show my points" of the caller in one of their groups. Points that aren't shown are not kept.
create or replace function public.set_group_points(p_group uuid, p_show boolean, p_points integer, p_points_week integer) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  update public.group_members
    set show_points = p_show, points = case when p_show then p_points end, points_week = case when p_show then p_points_week end
    where group_id = p_group and user_id = caller;
  if not found then
    raise exception 'groups: not allowed' using errcode = '42501';
  end if;
end;
$$;

-- Brings the caller's points up to date in the groups where they are shown, and nowhere else.
create or replace function public.refresh_group_points(p_points integer, p_points_week integer) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  update public.group_members set points = p_points, points_week = p_points_week where user_id = caller and show_points;
end;
$$;

-- Copies the title and the active ideas of one of the caller's own ready books into one of their groups (again: the copy is replaced).
create or replace function public.share_group_book(p_group uuid, p_book uuid) returns integer
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
  book_title text;
  copied jsonb;
begin
  if not exists (select 1 from public.group_members where group_id = p_group and user_id = caller) then
    raise exception 'groups: not allowed' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('groups:' || caller::text, 0));
  select b.title into book_title from public.books b where b.id = p_book and b.user_id = caller and b.status = 'ready' and b.deleted_at is null
    for share; -- a deletion under way is waited for, and one that comes later finds the copy and removes it
  if book_title is null then
    raise exception 'groups: book not available' using errcode = '42501';
  end if;
  if (select count(*) from public.group_books where group_id = p_group and user_id = caller and book_id <> p_book) >= 50 then
    raise exception 'groups: too many books' using errcode = 'P0001';
  end if;
  select jsonb_agg(jsonb_build_object('title', left(l.title, 300), 'claim', left(coalesce(l.core_claim, ''), 1000)) order by l.rank nulls last, l.id)
    into copied
    from (select * from public.lessons where user_id = caller and book_id = p_book and status = 'active' order by rank nulls last, id limit 200) l;
  if copied is null then
    raise exception 'groups: this book has no ideas' using errcode = 'P0001';
  end if;
  insert into public.group_books (group_id, user_id, book_id, title, ideas) values (p_group, caller, p_book, left(book_title, 300), copied)
    on conflict (group_id, user_id, book_id) do update set title = excluded.title, ideas = excluded.ideas, shared_at = now();
  return jsonb_array_length(copied);
end;
$$;

create or replace function public.unshare_group_book(p_group uuid, p_book uuid) returns void
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
declare
  caller uuid := public.group_caller();
begin
  delete from public.group_books where group_id = p_group and user_id = caller and book_id = p_book;
end;
$$;

-- A book put in the bin stops being shared at once.
create or replace function public.unshare_binned_book() returns trigger
  language plpgsql security definer
  set search_path to 'pg_catalog', 'pg_temp'
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    delete from public.group_books where user_id = new.user_id and book_id = new.id;
  end if;
  return new;
end;
$$;
drop trigger if exists books_unshare_binned on public.books;
create trigger books_unshare_binned after update of deleted_at on public.books for each row execute function public.unshare_binned_book();

do $$
declare f text;
begin
  foreach f in array array['group_caller()', 'in_group(uuid)', 'new_group_code()', 'make_group(text, text)', 'join_group(text, text)', 'leave_group(uuid)', 'group_code(uuid)', 'change_group_code(uuid)',
    'remove_group_member(uuid, uuid)', 'set_group_points(uuid, boolean, integer, integer)', 'refresh_group_points(integer, integer)', 'share_group_book(uuid, uuid)', 'unshare_group_book(uuid, uuid)', 'unshare_binned_book()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['in_group(uuid)', 'make_group(text, text)', 'join_group(text, text)', 'leave_group(uuid)', 'group_code(uuid)', 'change_group_code(uuid)',
    'remove_group_member(uuid, uuid)', 'set_group_points(uuid, boolean, integer, integer)', 'refresh_group_points(integer, integer)', 'share_group_book(uuid, uuid)', 'unshare_group_book(uuid, uuid)'] loop
    execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end $$;
