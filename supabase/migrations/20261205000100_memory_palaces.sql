-- Memory palaces (the journey method, Unlimited Memory chapter 9): a person's own routes of places, and palaces that put one item on each place.
--
-- WHY: so a person can store a book's top ideas, or any list of their own, on places they already know, walk them, and be asked "what is on the fridge?".
--
-- WHAT: five tables.
--   routes        a set of places in walking order: the person's own (kind 'own'), the book's Body List and Car List ('body', 'car'), or a fixed 3D house
--                 ('house', with the house's version: a house is never changed after people learn it, so a new house is a new version).
--   route_places  one place on a route. Its position is unique per route but checked only at the end of the transaction, so a whole route can be put in a
--                 new order in one statement.
--   palaces       one palace: a route plus a list. The list comes from a book (book_id set) or the person typed it (source 'own'). ladder_step and due_at are
--                 its place on the review ladder; keep = the route is kept for this palace only.
--   palace_spots  one item of a palace, on one place of the palace's route. An item stays when its place is removed (place_id becomes null: the item waits
--                 for a new place) and when its lesson goes (lesson_id becomes null: the text stays). One item per place.
--   palace_walks  one walk through a palace: learning it (forward or backward) or recalling it, with how many places were recalled and which were missed.
--
-- WHO: a signed-in person reads and changes only their own rows, held twice: by the row rule (user_id = the caller) and by foreign keys that carry user_id
-- (a palace's route, a spot's palace, place and lesson, a walk's palace must all be the same person's), which no session, not even the server key, can get
-- around. A spot's place must be on its palace's route (foreign key over route_id). A connector session (claim `ulm_connector: true`) can neither read nor
-- change these tables. Signed-out people have no access.
--
-- DELETION: everything goes with the account (public.purge_user_data deletes the auth user; every foreign key to it cascades) and a palace made from a
-- book goes with the book. A route that still holds a palace cannot be deleted on its own: remove or move the palaces first. Nothing to add to the purge.
--
-- ALSO: the list of pages counted as opened (feature_opens, file 20261203001500) gains the seven palace pages, so opening them can be counted. A person has at most one route per ULM House version.
--
-- Safe to apply twice. Changes no other table but that list, and no earlier file. Until it is applied, the app says palaces are not set up and everything else works.

create table if not exists public.routes (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  name text not null,
  kind text not null default 'own',
  scene_version integer,
  learned_at timestamptz,
  created_at timestamptz not null default now(),
  constraint routes_pkey primary key (id),
  constraint routes_user_id_id_key unique (user_id, id),
  constraint routes_name_length check (length(btrim(name)) > 0 and length(name) <= 80),
  constraint routes_kind check (kind in ('own', 'body', 'car', 'house')),
  constraint routes_scene_version check ((kind = 'house') = (scene_version is not null) and (scene_version is null or scene_version > 0)),
  constraint routes_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade
);

create table if not exists public.route_places (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  route_id uuid not null,
  position smallint not null,
  name text not null,
  note text not null default '',
  constraint route_places_pkey primary key (id),
  constraint route_places_user_route_id_key unique (user_id, route_id, id),
  constraint route_places_route_position_key unique (route_id, position) deferrable initially deferred,
  constraint route_places_position_range check (position between 1 and 200),
  constraint route_places_name_length check (length(btrim(name)) > 0 and length(name) <= 80),
  constraint route_places_note_length check (length(note) <= 300),
  constraint route_places_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint route_places_route_fkey foreign key (user_id, route_id) references public.routes (user_id, id) on delete cascade
);

create table if not exists public.palaces (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  route_id uuid not null,
  title text not null,
  source text not null,
  book_id uuid,
  keep boolean not null default false,
  ladder_step smallint not null default 0,
  due_at timestamptz,
  last_walk_at timestamptz,
  created_at timestamptz not null default now(),
  constraint palaces_pkey primary key (id),
  constraint palaces_user_id_id_key unique (user_id, id),
  constraint palaces_user_id_route_key unique (user_id, id, route_id),
  constraint palaces_title_length check (length(btrim(title)) > 0 and length(title) <= 120),
  constraint palaces_source check (source in ('book', 'own')),
  constraint palaces_book_matches_source check ((source = 'book') = (book_id is not null)),
  constraint palaces_ladder_step_range check (ladder_step between 0 and 10),
  constraint palaces_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  -- not cascade: deleting a route never silently deletes the palaces on it. Checked at the end of the transaction, so deleting the account (which removes
  -- the routes and the palaces in one go, in no set order) passes, while deleting a route that still holds a palace fails.
  constraint palaces_route_fkey foreign key (user_id, route_id) references public.routes (user_id, id) deferrable initially deferred,
  constraint palaces_book_fkey foreign key (user_id, book_id) references public.books (user_id, id) on delete cascade
);

create table if not exists public.palace_spots (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  palace_id uuid not null,
  route_id uuid not null,
  place_id uuid,
  lesson_id uuid,
  item text not null,
  detail text not null default '',
  image text not null default '',
  image_by text,
  constraint palace_spots_pkey primary key (id),
  constraint palace_spots_place_key unique (palace_id, place_id) deferrable initially deferred,
  constraint palace_spots_item_length check (length(btrim(item)) > 0 and length(item) <= 200),
  constraint palace_spots_detail_length check (length(detail) <= 1000),
  constraint palace_spots_image_length check (length(image) <= 600),
  -- written so that no part can be null (a null check passes in Postgres)
  constraint palace_spots_image_by check ((image_by is null and length(btrim(image)) = 0) or (image_by is not null and image_by in ('ai', 'me') and length(btrim(image)) > 0)),
  constraint palace_spots_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  -- route_id follows the palace's route (on update cascade); the place must be on that route, the same person's
  constraint palace_spots_palace_fkey foreign key (user_id, palace_id, route_id) references public.palaces (user_id, id, route_id) on delete cascade on update cascade,
  constraint palace_spots_place_fkey foreign key (user_id, route_id, place_id) references public.route_places (user_id, route_id, id) on delete set null (place_id),
  constraint palace_spots_lesson_fkey foreign key (user_id, lesson_id) references public.lessons (user_id, id) on delete set null (lesson_id)
);

create table if not exists public.palace_walks (
  id uuid not null default gen_random_uuid(),
  user_id uuid not null,
  palace_id uuid not null,
  walked_at timestamptz not null default now(),
  mode text not null,
  direction text not null default 'forward',
  total smallint not null,
  recalled smallint,
  missed uuid[] not null default '{}',
  constraint palace_walks_pkey primary key (id),
  constraint palace_walks_mode check (mode in ('learn', 'recall')),
  constraint palace_walks_direction check (direction in ('forward', 'backward')),
  constraint palace_walks_total_range check (total between 1 and 200),
  constraint palace_walks_recalled check ((mode = 'learn' and recalled is null) or (mode = 'recall' and recalled is not null and recalled between 0 and total)),
  constraint palace_walks_user_id_fkey foreign key (user_id) references auth.users (id) on delete cascade,
  constraint palace_walks_missed_size check (cardinality(missed) <= 200),
  constraint palace_walks_palace_fkey foreign key (user_id, palace_id) references public.palaces (user_id, id) on delete cascade
);

-- the palaces list and "walks due" read a person's palaces by due date; a route's places, a palace's spots and its walks are read together
create index if not exists routes_user_idx on public.routes (user_id, created_at);
-- one route per person per house version (the ULM House is learned once)
create unique index if not exists routes_one_house_idx on public.routes (user_id, scene_version) where kind = 'house';
create index if not exists palaces_user_due_idx on public.palaces (user_id, due_at);
create index if not exists palaces_route_idx on public.palaces (user_id, route_id);
create index if not exists palaces_book_idx on public.palaces (user_id, book_id) where book_id is not null;
create index if not exists palace_spots_palace_idx on public.palace_spots (user_id, palace_id);
create index if not exists palace_spots_place_idx on public.palace_spots (user_id, route_id, place_id) where place_id is not null;
create index if not exists palace_spots_lesson_idx on public.palace_spots (user_id, lesson_id) where lesson_id is not null;
create index if not exists palace_walks_palace_idx on public.palace_walks (user_id, palace_id, walked_at desc);

-- the same rules on all five tables
do $rules$
declare t text;
begin
  foreach t in array array['routes', 'route_places', 'palaces', 'palace_spots', 'palace_walks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_own_row', t);
    execute format('create policy %I on public.%I to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_own_row', t);
    execute format('drop policy if exists %I on public.%I', t || '_no_connector', t);
    execute format($p$create policy %I on public.%I as restrictive for all to authenticated
      using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
      with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')$p$, t || '_no_connector', t);
  end loop;
end
$rules$;

comment on table public.routes is 'Memory palaces: a person''s set of places in walking order (own, the Body List, the Car List, or a fixed 3D house).';
comment on table public.route_places is 'Memory palaces: one place on a route, in order.';
comment on table public.palaces is 'Memory palaces: a route plus a list (a book''s ideas or the person''s own), with its place on the review ladder.';
comment on table public.palace_spots is 'Memory palaces: one item of a palace on one place of its route, with the image that links them.';
comment on table public.palace_walks is 'Memory palaces: one walk through a palace, learning or recalling it.';

-- the seven palace pages join the list of pages counted as opened (lib/usage/features.ts)
alter table public.feature_opens drop constraint if exists feature_opens_feature;
alter table public.feature_opens add constraint feature_opens_feature check (feature in ('home', 'library', 'book', 'reader', 'speed_test', 'review', 'weak_spots', 'feed', 'ask', 'concept_map', 'two_authors', 'stories', 'shared_library', 'book_test', 'recall', 'podcast', 'palaces', 'palace_new', 'palace', 'palace_walk', 'route_new', 'route', 'house_tour', 'settings'));
