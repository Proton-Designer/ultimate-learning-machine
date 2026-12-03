-- Connector sessions cannot make, change or delete access tokens or authorization codes.
--
-- WHY: the AI connector acts as one person with a short signed session (role authenticated, sub = the person; lib/mcp/session.ts).
-- The row rules of the first file let ANY signed-in session add rows for itself in mcp_access_tokens and mcp_oauth_codes (the settings
-- screen needs that for a person's own browser session). So a connector session with only the read permission could have made
-- itself a token or a code with more permissions. That session carries the claim `ulm_connector: true`; the policies below refuse
-- insert, update and delete on both tables for any session with it. Reading (select) is left as it was.
--
-- HOW: RESTRICTIVE policies. A restrictive policy is ANDed with the permissive ones, so no later permissive policy can open this again.
-- Normal signed-in people (no claim) and the server's service key (bypasses the row rules) work as before. The claim is read from the
-- request's own token claims, which PostgREST sets for every request; with no claims at all (a plain database connection) nothing
-- is refused, and those connections bypass the row rules anyway.
--
-- Safe to apply twice (the schema test applies every file on top of itself). Does not touch the first three files.

drop policy if exists mcp_access_tokens_no_connector_insert on public.mcp_access_tokens;
create policy mcp_access_tokens_no_connector_insert on public.mcp_access_tokens as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

drop policy if exists mcp_access_tokens_no_connector_update on public.mcp_access_tokens;
create policy mcp_access_tokens_no_connector_update on public.mcp_access_tokens as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

drop policy if exists mcp_access_tokens_no_connector_delete on public.mcp_access_tokens;
create policy mcp_access_tokens_no_connector_delete on public.mcp_access_tokens as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

drop policy if exists mcp_oauth_codes_no_connector_insert on public.mcp_oauth_codes;
create policy mcp_oauth_codes_no_connector_insert on public.mcp_oauth_codes as restrictive for insert to authenticated
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

drop policy if exists mcp_oauth_codes_no_connector_update on public.mcp_oauth_codes;
create policy mcp_oauth_codes_no_connector_update on public.mcp_oauth_codes as restrictive for update to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true')
  with check (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');

drop policy if exists mcp_oauth_codes_no_connector_delete on public.mcp_oauth_codes;
create policy mcp_oauth_codes_no_connector_delete on public.mcp_oauth_codes as restrictive for delete to authenticated
  using (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') <> 'true');
