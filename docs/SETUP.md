# Setting up ULM

Written for Ayman. Plain steps, in order. No setting value is written anywhere in this file: only the names.
Nothing here has been done for you: no hosting account exists, nothing is deployed, and no real project was touched while this was written.

## 1. What you need

| What | What it is for | What it costs |
|---|---|---|
| A Supabase project | The database, sign-in and file storage | Check the price |
| A place to run the app (any service that runs a Next.js 16 app on Node, 22 or newer) | Serves the web pages | Check the price |
| A web address for the app (a domain, or the one the hosting service gives you) | Where people open it, and where the timer calls | Check the price |
| An email sending service (only if the free email Supabase sends is too limited for you) | Confirm-your-email and reset-password emails | Check the price |
| An AI provider key for each person who uses the AI features | Each person adds their own key inside the app; it is stored encrypted | Check the price with that provider |

**Put the app and the database in the same place.** Every page reads the database several times, one after another, so the distance between them is paid on each read. `vercel.json` runs the app in Vercel's `pdx1` (Oregon), next to a Supabase project in AWS `us-west-2`. If your Supabase project is in another region, change `pdx1` to the Vercel region closest to it.

You also need, on the computer you set up from: Node 22 or newer, `openssl` (to make secrets), and the database editor page of your Supabase project.

## 2. The settings (names only)

Put these in the hosting service's settings page (and, to run on your own computer, in a file called `.env.local` that is never committed). Start from `.env.example`.
Change a setting later and you must restart the app; the three that start with `NEXT_PUBLIC_` are baked in when the app is built, so set them before building and build again after changing one.

**Required (the app is not set up properly without all five):**

- `NEXT_PUBLIC_SUPABASE_URL`: the project's web address (starts with https://). From the Supabase dashboard, Project Settings, API.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: the public key of that project. Same page. Safe to be seen by browsers.
- `SUPABASE_SERVICE_ROLE_KEY`: the powerful key of that project. Same page. **Never** share it, never put it in a message, never give it a `NEXT_PUBLIC_` name. It must not be the same as the public key.
- `API_KEY_ENCRYPTION_SECRET`: a secret you make (section 3). At least 32 characters. It locks the AI keys people store. **If you change it, every stored AI key stops working** and people must enter theirs again.
- `SELF_MASTERY_INGESTION_SECRET`: a second secret you make. At least 32 characters, and not the same as the first. The database timer proves it is allowed to call the app with this (section 5). Without it the app refuses the timer.

**Optional (leave the line out completely if you do not need it; an empty line counts as a mistake):**

- `BOOK_MAX_UPLOAD_BYTES`: biggest book, in bytes. Standard is 52428800 (50 MB). The database also stops anything above 50 MB, so raising this alone changes nothing.
- `SELF_MASTERY_INGESTION_CONCURRENCY`: how many book jobs run at once. Standard is 3. A whole number, 1 or more.
- `SELF_MASTERY_GC_BOOK_PDF`: `true` or `false`. Whether the stored PDF file is deleted once the book is ready (its text is kept). Standard is `true`.
- Notifications ("your book is ready" and "cards are due" messages). Leave all four out and Settings says notifications are not set up; nothing is sent. To turn them on, set the first three together:
  - `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`: a key pair for web push (made once, for example with `npx web-push generate-vapid-keys`). Never share the private one.
  - `VAPID_SUBJECT`: `mailto:you@example.com` or the https address of your app. It names you to the push services.
  - `CRON_SECRET`: a third secret you make (at least 32 characters, not the same as the other two). The "cards are due" timer (database file `20261202000200_due_card_timer.sql`) proves it may call `/api/notifications/due` with it; put the same value in the database vault as `cron_secret`. Without it the app refuses that call. The settings check (`npm run check:settings`, and at start-up in production) names a problem when only some of the three VAPID settings are set, when a key or the subject has the wrong shape, when `CRON_SECRET` is under 32 characters, or when it is the same as another secret; it never prints a value.

- The AI connector (lets an AI app such as Claude read your ULM, only after you say yes on a consent screen). It is OFF unless you switch it on. Leave all three out and it stays off; Settings then says so. To turn it on set all three:
  - `ULM_CONNECTOR_ENABLED`: exactly `true` to switch it on (`false` or left out = off).
  - `ULM_PUBLIC_URL`: the app's own public address, `https://` plus the host name and nothing after it (for example `https://ulm.example.com`). The connector tells AI apps to sign in at this address and trusts no other, so a wrong one counts as missing and the connector stays off.
  - `SUPABASE_LEGACY_JWT_SECRET`: the project's legacy JWT secret (Supabase dashboard, Project Settings, API, JWT Settings). At least 32 characters. It signs the short session the connector uses to read ONLY your own rows, so keep it as secret as the server key, and never set it to the same value as another secret here. If Supabase retires the legacy secret the connector stops working (nothing else does).
  The settings check (`npm run check:settings`, and at start-up in production) names a problem when the switch is not exactly `true` or `false`, when the switch is on and the address or the key is missing, when the address has anything after the host name or is not `https://` (`http://localhost` is accepted only on your own computer), or when the key is under 32 characters or the same as another secret. It never prints a value.
- **The host must overwrite `X-Forwarded-For`.** The connector counts failed sign-in tries and app registrations per visitor address, and it reads that address from the `X-Forwarded-For` header. If your host passes along whatever the visitor sends, a visitor can write any address there and never reach the limit. The host (or the proxy in front of the app) must REPLACE the header with the real address of the visitor, not add to it. Check this before switching the connector on; the limit is only as honest as that header.

**Names in `.env.example` that the app does not read yet (leave them out):** `AI_SHARED_KEY_POLICY`, `AI_SHARED_KEY_ALLOWED_USER_IDS`.

**Never set `NODE_ENV` by hand.** `npm run dev`, `npm run build` and `npm run start` set it correctly. A hand-set value switches on the wrong behaviour (for example, the start-up settings check only runs when the app is in production mode).

## 3. How to make each secret

In a terminal, once per secret (run it twice and use the two answers for the two different secrets):

```
openssl rand -base64 48
```

That prints a 64-character secret with no spaces. Copy it straight into the hosting service's settings page. Do not paste it into chat, email, an issue or a file that is committed. Keep a copy in your password manager, because you cannot read it back from the database vault later without the dashboard.
The keys for the three Supabase settings are not made by you: copy them from the Supabase dashboard (section 2).

## 4. The database files, in order

The files are in `supabase/migrations/`. Run them in the Supabase SQL editor, as the `postgres` role, one after the other:

1. `20261202000000_ulm_schema.sql`
2. `20261202000100_key_check_limit.sql`
3. `20261202000200_due_card_timer.sql` (the timer for the "cards are due" notifications, see section 5, and the database rule that one person can have at most 10 notification devices)
4. `20261202000300_connector_session_guard.sql` (the AI connector's sign-in tables cannot be written by a connector session)
5. `20261202000400_connector_session_guard_more.sql` (a connector session also cannot change a person's AI key, AI choice, settings, profile or notification devices, and cannot read the AI key rows or the notification addresses)
6. `20261202000500_connector_function_guards.sql` (a connector session cannot call the database functions that delete, restore or finish things, restart book processing or use up allowances)
7. `20261203000100_concept_matches.sql` (the table that remembers which ideas of the concept map are or are not the same; until it is applied the concept map works and the "Find matching ideas" button is not offered; safe to run twice)
8. `20261203000200_own_context.sql` ("About you" in Settings and the examples from the person's own world on lessons; until it is applied neither is offered and everything else works; safe to run twice)
9. `20261203000300_lesson_stories.sql` (the stories made from lessons; until it is applied "Make a story" is not offered and everything else works; safe to run twice)
10. `20261203000400_book_tests.sql` (the final test of a book; until it is applied no final test is offered and everything else works; safe to run twice)
11. `20261203000500_podcast_episodes.sql` (the parts of a book's podcast; until it is applied the Podcast page says it is not set up and everything else works; safe to run twice)
12. `20261203000600_book_recalls.sql` (free recall of a book; safe to run twice)
13. `20261203000700_book_rankings.sql` ("Rank this book's ideas": a person's own AI sorts a book's ideas into core, useful and nice to know; until it is applied the book page says ranking isn't set up and everything else works; safe to run twice)
14. `20261203000800_lesson_angles.sql` ("More on this idea" on lessons: full lesson, analogy, worked example, limits; until it is applied that menu says it is not set up and everything else works; safe to run twice)
15. `20261203000900_book_goals.sql` (a goal per book; until it is applied the goal isn't offered and everything else works; safe to run twice)
16. `20261203001000_prerequisites_and_comparisons.sql` ("Find what builds on what" on a book and "Do these books agree?" on the concept map; until it is applied both say they are not set up and everything else works; safe to run twice)
17. `20261203001200_shared_library.sql` (the shared library and leaderboard; until it is applied that screen says it isn't set up and everything else works; safe to run twice)
18. `20261203001300_session_default_12.sql` (a new person's daily session starts at 12 minutes instead of 8; only the column default changes, saved numbers stay; apply it BEFORE releasing the app that goes with it, or a new person's first screen estimates with 12 while their session is built with 8; safe to run twice)
19. `20261203001400_session_queue_new_order.sql` (the review queue starts new cards core ideas first and after the ideas they build on; until it is applied new cards come in the earlier order and everything else works; safe to run twice)
20. `20261203001500_feed_seen_and_opens.sql` (the feed remembers which ideas you moved on from, and Settings counts which features you opened; until it is applied the feed works as before and Settings says counting isn't set up; safe to run twice)
21. `20261203001600_test_answer_confidence.sql` (a final test's answer keeps how sure you said you were; until it is applied the test asks and goes on, and the answer is saved without it; safe to run twice)
22. `20261203001700_pair_comparisons.sql` (agree or clash across books: your AI's answers about pairs of ideas from different books; until it is applied the concept map works as before and says this isn't set up; safe to run twice)
23. `20261203001800_lesson_ai_example.sql` (a short example with each new idea, written by your AI in the request that writes its questions; until it is applied no example is kept or shown; safe to run twice)
24. `20261203001900_offline_reviews.sql` (ratings given without internet are saved as reviews when the person is back online: a column on reviews and one function; until it is applied the ratings stay in the browser and ULM says they can't be saved on this server yet; safe to run twice)
25. `20261205000100_memory_palaces.sql` (memory palaces: your routes of places and the palaces that put one item on each place; until it is applied ULM says palaces are not set up and everything else works; safe to run twice)

**Already applied to the real project: files 1 to 24 (file 25 is not applied yet). Do not run them again there.** Files 1 to 3 are meant for an empty project only; running the first one again on the real project is not safe. When a new file is added to this list, run only that one there. You only need them all, in order, for a new empty project (for example a practice one).
Each file is one transaction: if it fails, nothing is applied. Read any `WARNING` lines it prints; `supabase/README.md` says what to do about each. Afterwards, check the safety net is in place: `select evtname from pg_event_trigger where evtname = 'ensure_rls';` must return one row.

## 5. The timer secrets and the timers

Books are processed by a timer inside the database. Every minute it calls the app at `<your app address>/api/self-mastery/ingestion/step` and proves who it is with a secret. The timer itself is created by the first database file. It reads two secrets from the database vault, **and the names must be exactly these**:

- `app_url`: your app's address, for example the https address of your hosting service, **with no slash at the end**.
- `self_mastery_ingestion_secret`: **exactly the same text** as the app's `SELF_MASTERY_INGESTION_SECRET` setting.

Set them in the SQL editor (put your own values in place of the angle brackets; do not keep this text anywhere):

```
select vault.create_secret('<your app address>', 'app_url');
select vault.create_secret('<the ingestion secret>', 'self_mastery_ingestion_secret');
```

**What happens without them: nothing runs.** The timer quietly does nothing, no error is shown, and uploaded books wait forever. If the app's setting is missing the app answers the timer with "not configured" (503); if the two texts differ it answers 401; in both cases books also wait. A secret that already exists cannot be created a second time: change it on the Vault page of the dashboard instead.
The app must be reachable from the internet at `app_url` for the timer to reach it.

**The second timer ("cards are due" notifications) comes from the third database file, 20261202000200 (applied to the real project). The same message also counts check-ins that are due ("try a lesson").** Every 15 minutes it calls `<your app address>/api/notifications/due` and proves who it is with a third secret, in the vault under exactly this name:

- `cron_secret`: **exactly the same text** as the app's `CRON_SECRET` setting. At least 32 characters, and **not the same** as `SELF_MASTERY_INGESTION_SECRET` or `API_KEY_ENCRYPTION_SECRET`. (`app_url` is the same one as above.)

```
select vault.create_secret('<the cron secret>', 'cron_secret');
```

**What happens without it: nothing runs.** The timer does nothing while `app_url` or `cron_secret` is missing, and also while nobody has turned notifications on. If the app's `CRON_SECRET` is missing the app answers "not configured" (503); if the two texts differ it answers 401. Notifications also need the three VAPID settings (section 2); without them Settings says notifications are not set up and nothing is sent.

## 6. Storage (the `books` bucket)

The first file creates a private bucket called `books`, where each person can only reach their own folder, and it is allowed to hold PDF, EPUB, plain text, markdown, HTML and JSON files up to 50 MB. A bucket called `books` that already existed is left as it was.
**In the real project, the `books` bucket allows PDF, EPUB, plain text and markdown files up to 50 MB (52428800 bytes), set on 2026-12-03.** It must stay private. A project whose bucket allows less refuses those uploads: Supabase dashboard, Storage, the `books` bucket, edit, allowed MIME types; add `application/epub+zip`, `text/plain` and `text/markdown`. The app sends only those four types: a web page and the reader's prepared copy go as plain text. The app's own limit is still 50 MB per book whatever the bucket allows (section 2). Supabase lists 50 MB as the largest file upload on its free plan. A bigger limit on another plan would not make the app take bigger books without the changes in section 2.

## 7. Sign-in settings (Supabase dashboard, Authentication)

- **Confirm email: on.** (Sign In / Providers, Email.) New people must click the link in an email before they can sign in. (The one exception: the team-only option below.)
- **Site URL:** your app's address. Add the same address under Redirect URLs.
- **Email templates**, so the links land on the app's own page, `/auth/confirm`:
  - Confirm signup: link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup`
  - Reset password: link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery`
- **Minimum password length: 8.** The app also asks for it, so the two should agree.
- Consider turning on **Secure password change** (it asks for a recent sign-in before a password is changed). Optional.
- **Supabase's own free email sends only a few emails per hour** (for the whole project, not per person). When the limit is reached, sign-up says "We can't send the confirmation email right now. Try again in an hour.", and the server log has the line `[auth] sign-up refused: code=over_email_send_rate_limit` (the log has the code only, never the address). Two ways out:
  - Set up your own email sending service (SMTP) in the Supabase dashboard, which lifts the limit (check the price).
  - **For a team-only copy of ULM:** turn **Confirm email off** (Sign In / Providers, Email) so no email is needed at sign-up, let the people of your team create their accounts, then **turn off new sign-ups** (same place, "Allow new users to sign up"). Keep it in that order, and do not leave sign-ups open with confirmation off: anyone who finds the address could create an account with any email they like. Password reset still needs email.

## 8. What the app sends with every page

Safety headers on every response: no showing the app inside another site's frame, no guessing file types, other sites see only the app's address (not the full page address), the camera and location are switched off, the microphone works only on the app's own pages (for the Speak button; it starts only when pressed), and the "X-Powered-By" label is removed.
A content security policy is sent, but **only the three safe parts of it** (no framing, no `<base>` tricks, no plug-in objects). The part that would limit which scripts may run is **left out on purpose**: it needs a fresh one-time code on every request, and it has not been shown in a real browser that the app still works with it. So injected scripts are not blocked by it yet.
`Strict-Transport-Security` is left to the hosting service (it only matters over https).

## 9. How to check that it works

1. **Settings:** `npm run check:settings`. It lists every missing or badly shaped setting **by name only** and never prints a value. To check the hosting service's settings instead of your file, run the command in an environment that has those settings. When the app starts in production mode it writes the same list to its log; it never refuses to start because of it.
2. **App is up:** open `<your app address>/api/health`. You should see exactly `{"status":"ok"}`. It needs no sign-in and shows nothing else. It says the app is running, not that the database is reachable.
3. **Sign up** with a new email, open the emailed link (it must land on the app and sign you in), sign out and sign in again.
4. **Upload a small PDF.** Within a minute or two its status must move on from "waiting" to ready. If it does not move, the timer is the first thing to check (section 5).
5. **Timer check in the SQL editor:** `select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;` should show recent runs that succeeded.

## 9b. How production deploys happen

Every push to `main` runs `.github/workflows/vercel-deploy.yml`, which deploys to Vercel production with the owner's token (repo secret `VERCEL_TOKEN`). Vercel's Hobby plan only lets its Git integration build commits the owner wrote, so this is what makes other people's merges go live. You can also run it by hand: Actions, "Deploy to Vercel (production)", Run workflow.

## 10. How to undo

- **Stop book processing:** `select cron.unschedule('ulm-ingestion-driver-every-1min');` (stops the timer), or delete the two vault secrets on the Vault page (the timer then does nothing). Turn it back on by creating the secrets again / running the timer part of the first file.
- **Stop the "cards are due" notifications:** `select cron.unschedule('ulm-due-cards-every-15min');`, or delete the vault secret `cron_secret` (the timer then does nothing). People can also turn notifications off in Settings.
- **Take the app down:** stop or delete it at the hosting service. The database and the files stay where they are.
- **A bad setting:** put the old value back and restart. Remember that changing `API_KEY_ENCRYPTION_SECRET` makes stored AI keys unreadable; put the old one back to read them again.
- **The database files have no undo file.** Before changing a database that has real data, take a backup (Supabase dashboard, Database, Backups). To go back, restore the backup. Do not try to undo by hand.
- **A wrong bucket setting:** change it back in the Storage page. It must stay private.
