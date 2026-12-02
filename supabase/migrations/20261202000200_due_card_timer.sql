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

commit;
