-- Video routes: a route made from a short video the person recorded while walking a place they know, with a stop marked at each place.
--
-- WHY: the journey method works best on places a person already knows. A real walk through their own room, on real footage, gives each place for free.
--
-- WHAT:
--   routes        kind may also be 'video'. A video route has video_path (its file in the `walks` bucket, inside the person's own folder), video_type and
--                 video_ms (its length); every other route has none of the three.
--   route_places  at_ms (where the place is in the video) and still_path (a JPEG frame of it, in the person's own folder): both set or both empty.
--   storage       a private bucket `walks` (50 MB a file: video and JPEG only). A signed-in person reads and writes only the folder named by their own id.
--
-- WHO: the row rules of file 20261205000100 are unchanged. The file paths must start with the person's own id, so a row can't point at another person's file.
--
-- DELETION: the rows go as before (with the route, or with the account). The FILES are removed by the app: when a route is removed, and when the account is
-- deleted (lib/account/delete-account-server.ts empties the person's `walks` folder as it does for `books`).
--
-- ALSO: the page that records a walk joins the list of pages counted as opened ('route_record').
--
-- Safe to apply twice. Needs file 20261205000100.

alter table public.routes add column if not exists video_path text;
alter table public.routes add column if not exists video_type text;
alter table public.routes add column if not exists video_ms integer;

alter table public.routes drop constraint if exists routes_kind;
alter table public.routes add constraint routes_kind check (kind in ('own', 'body', 'car', 'house', 'video'));

alter table public.routes drop constraint if exists routes_video;
alter table public.routes add constraint routes_video check (
  (kind = 'video') = (video_path is not null)
  and (video_path is null) = (video_type is null)
  and (video_path is null) = (video_ms is null)
  and (video_path is null or (
    video_path like user_id::text || '/%'
    and length(video_path) <= 200
    and video_type in ('video/mp4', 'video/webm', 'video/quicktime')
    and video_ms between 1000 and 600000)));

alter table public.route_places add column if not exists at_ms integer;
alter table public.route_places add column if not exists still_path text;

alter table public.route_places drop constraint if exists route_places_video_stop;
alter table public.route_places add constraint route_places_video_stop check (
  (at_ms is null) = (still_path is null)
  and (at_ms is null or (at_ms between 0 and 600000 and still_path like user_id::text || '/%' and length(still_path) <= 200)));

-- the walks bucket: private; a bucket of that name that is public stops the file
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('walks', 'walks', false, 52428800, array['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg'])
on conflict (id) do nothing;

do $$
begin
  if (select public from storage.buckets where id = 'walks') then
    raise exception 'storage bucket "walks" already exists and is PUBLIC: make it private first (nothing was applied)';
  end if;
end $$;

-- each person reads and writes only their own folder (same rules as the books bucket)
do $$
declare
  v_defs constant text[][] := array[
    ['walks_own_folder_select', $p$create policy "walks_own_folder_select" on storage.objects for select to authenticated
       using (bucket_id = 'walks' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$],
    ['walks_own_folder_insert', $p$create policy "walks_own_folder_insert" on storage.objects for insert to authenticated
       with check (bucket_id = 'walks' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$],
    ['walks_own_folder_update', $p$create policy "walks_own_folder_update" on storage.objects for update to authenticated
       using (bucket_id = 'walks' and (storage.foldername(name))[1] = (select auth.uid())::text)
       with check (bucket_id = 'walks' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$],
    ['walks_own_folder_delete', $p$create policy "walks_own_folder_delete" on storage.objects for delete to authenticated
       using (bucket_id = 'walks' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$]];
  i int;
begin
  for i in 1 .. array_length(v_defs, 1) loop
    if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = v_defs[i][1]) then
      execute v_defs[i][2];
    end if;
  end loop;
end $$;

-- the record page joins the list of pages counted as opened (lib/usage/features.ts)
alter table public.feature_opens drop constraint if exists feature_opens_feature;
alter table public.feature_opens add constraint feature_opens_feature check (feature in ('home', 'library', 'book', 'reader', 'speed_test', 'review', 'weak_spots', 'feed', 'ask', 'concept_map', 'two_authors', 'stories', 'shared_library', 'book_test', 'recall', 'podcast', 'palaces', 'palace_new', 'palace', 'palace_walk', 'route_new', 'route', 'route_record', 'house_tour', 'settings'));
