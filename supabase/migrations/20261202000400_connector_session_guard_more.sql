-- Connector sessions cannot change a person's AI key, AI choice, settings, profile or push addresses, and cannot read the AI key rows or push addresses.
--
-- WHY: the AI connector acts as one person with a short signed session (role authenticated, sub = the person; lib/mcp/session.ts) that
-- carries the claim `ulm_connector: true`. The first file's row rules let ANY signed-in session of a person write these five tables for
-- that person (the settings screens need that for the person's own browser session). A stolen or misused connector token could then:
--   user_api_keys        replace the person's saved AI key with the attacker's key (the app would send the person's book text to the provider
--                        under the attacker's account), delete it, or read which providers have a key;
--   user_ai_preferences  choose another provider or model (cost, where text goes);
--   user_settings        switch reminders off, change limits and the study time zone;
--   profiles             change the time zone, the monthly AI spend cap, the display name;
--   push_subscriptions   add the attacker's push address (it would receive "N cards due"), or read the person's push addresses and keys.
-- The policies below refuse insert, update and delete on all five tables for a session with the claim, and also select on user_api_keys
-- and push_subscriptions. Select on user_settings, user_ai_preferences and profiles is LEFT (the read tools read profiles.timezone for dates).
--
-- HOW: RESTRICTIVE policies, ANDed with the permissive ones, so no later permissive policy can open this again. Normal signed-in
-- people (no claim) and the server's service key (bypasses the row rules; the reminder sender, the settings routes) work as before. The
-- claim is read from the request's own token claims, which PostgREST sets for every request; with no claims at all (a plain database
-- connection) nothing is refused, and those connections bypass the row rules anyway. Same pattern as 20261202000300 (tokens and codes).
--
-- KNOWN EFFECT: public.start_session and public.submit_review (security INVOKER) do `insert into user_settings ... on conflict do nothing`
-- for the caller. The insert check of a row rule runs before the conflict is noticed, so a CONNECTOR session calling either function
-- is now refused even when the settings row exists. The app's own browser sessions are not affected. See RUN/card14c1-notes.md.
--
-- Safe to apply twice (drop policy if exists, then create). Does not touch the first four files.

-- user_api_keys
drop policy if exists user_api_keys_no_connector_insert on public.user_api_keys;
create policy user_api_keys_no_connector_insert on public.user_api_keys as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_api_keys_no_connector_update on public.user_api_keys;
create policy user_api_keys_no_connector_update on public.user_api_keys as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_api_keys_no_connector_delete on public.user_api_keys;
create policy user_api_keys_no_connector_delete on public.user_api_keys as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_api_keys_no_connector_select on public.user_api_keys;
create policy user_api_keys_no_connector_select on public.user_api_keys as restrictive for select to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- user_ai_preferences
drop policy if exists user_ai_preferences_no_connector_insert on public.user_ai_preferences;
create policy user_ai_preferences_no_connector_insert on public.user_ai_preferences as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_ai_preferences_no_connector_update on public.user_ai_preferences;
create policy user_ai_preferences_no_connector_update on public.user_ai_preferences as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_ai_preferences_no_connector_delete on public.user_ai_preferences;
create policy user_ai_preferences_no_connector_delete on public.user_ai_preferences as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- user_settings
drop policy if exists user_settings_no_connector_insert on public.user_settings;
create policy user_settings_no_connector_insert on public.user_settings as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_settings_no_connector_update on public.user_settings;
create policy user_settings_no_connector_update on public.user_settings as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists user_settings_no_connector_delete on public.user_settings;
create policy user_settings_no_connector_delete on public.user_settings as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- profiles
drop policy if exists profiles_no_connector_insert on public.profiles;
create policy profiles_no_connector_insert on public.profiles as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists profiles_no_connector_update on public.profiles;
create policy profiles_no_connector_update on public.profiles as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists profiles_no_connector_delete on public.profiles;
create policy profiles_no_connector_delete on public.profiles as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

-- push_subscriptions
drop policy if exists push_subscriptions_no_connector_insert on public.push_subscriptions;
create policy push_subscriptions_no_connector_insert on public.push_subscriptions as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists push_subscriptions_no_connector_update on public.push_subscriptions;
create policy push_subscriptions_no_connector_update on public.push_subscriptions as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists push_subscriptions_no_connector_delete on public.push_subscriptions;
create policy push_subscriptions_no_connector_delete on public.push_subscriptions as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
drop policy if exists push_subscriptions_no_connector_select on public.push_subscriptions;
create policy push_subscriptions_no_connector_select on public.push_subscriptions as restrictive for select to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
