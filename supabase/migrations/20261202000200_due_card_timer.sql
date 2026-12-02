-- ============================================================================
-- The "cards are due" timer. Apply AFTER 20261202000000_ulm_schema.sql (it needs pg_cron, pg_net and the vault from that
-- file, and public.push_subscriptions). Written and tested locally; NOT applied to any project by the card that wrote it.
--
-- Every 15 minutes: ask the app to send today's "cards are due" notifications (POST /api/notifications/due). The app decides
-- who is told: only people with a device, whose reminder is on, whose reminder time has come, with something due, once a day.
-- The timer itself:
--   * does NOTHING until the vault has both secrets (same pattern as the book-processing timer):
--       select vault.create_secret('<https://your-app-address>', 'app_url');     -- already set for the processing timer
--       select vault.create_secret('<long random secret>', 'cron_secret');       -- the same value as the app's CRON_SECRET
--   * does nothing while nobody has a notification device (no call is made for an app that has no subscribers);
--   * hard-codes no address and no secret.
--
-- It also holds the limit of 10 notification devices per person as a DATABASE rule (a trigger on push_subscriptions), so two saves that
-- arrive at the same moment cannot both pass it: they take one lock per person, one at a time, and the second counts again.
-- ============================================================================
begin;

select cron.schedule(
  'ulm-due-cards-every-15min',
  '*/15 * * * *',
  $cmd$select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'app_url') || '/api/notifications/due',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000) as request_id
where exists (select 1 from vault.decrypted_secrets where name = 'app_url')
  and exists (select 1 from vault.decrypted_secrets where name = 'cron_secret')
  and exists (select 1 from public.push_subscriptions);$cmd$);

-- At most 10 devices per person. Runs for every insert (and for a row moved to another person), whoever the caller is, signed in or not:
-- the function is SECURITY DEFINER so it counts the person's real rows, not only the ones row security shows the caller.
create function public.push_subscriptions_device_limit() returns trigger
    language plpgsql security definer
    set search_path to 'public', 'pg_temp'
    as $$
declare
  v_max constant integer := 10;
begin
  if new.user_id is null then
    return new;  -- the table's NOT NULL refuses it
  end if;
  if tg_op = 'UPDATE' and old.user_id is not distinct from new.user_id then
    return new;  -- a refresh of the keys of a device the person already has
  end if;

  -- one save per person at a time: the second waits here, then counts again and sees the first
  perform pg_advisory_xact_lock(hashtextextended('push_devices:' || new.user_id::text, 0));

  if (select count(*) from public.push_subscriptions where user_id = new.user_id) >= v_max then
    raise exception 'at most % notification devices per person', v_max using errcode = '53400';
  end if;
  return new;
end;
$$;

-- a trigger function needs no one to be allowed to call it
revoke all on function public.push_subscriptions_device_limit() from public, anon, authenticated, service_role;

create trigger push_subscriptions_device_limit
    before insert or update of user_id on public.push_subscriptions
    for each row execute function public.push_subscriptions_device_limit();

commit;
