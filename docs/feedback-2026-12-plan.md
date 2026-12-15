# Tester feedback plan (December 2026)

Source: Kareem's voice note and "ULM Fixes" note (screenshots from iPhone Safari).
Decisions: Rayan, 2026-12-14. Order: one UI pass first, then features.

## 1. UI pass (first PR set)
- Phone-first. Main target: iPhone Safari.
- Theme: black base, soft rounded tiles (like the "007 / Today" reference), dark green accent.
- New ULM logo (SVG), made by Claude.
- Remove the "ULM / Sign out" top bar. Sign out moves to Settings.
- Approve a clickable mockup before code.

## 2. Reader
- New "Book" mode, Kindle feel: serif font, sepia or dark paper, tap or swipe to turn pages,
  "% read · min left" at the bottom, no sentence highlight. Setting: pages or plain scroll.
- Page and Fast modes stay as they are.
- Add a link to the speed test (/read/speed-test).

## 3. Feed
- True full screen: no header, no bottom nav, a small back button.
- More interactive: animated slides with voice, and more quick tap quizzes.
  AI image per idea is an option (user's key). No generated video.
- Remove a card mid-swipe: hides the lesson and its cards everywhere, with Undo.

## 4. Review and audio
- Voice answers: one toggle per session, listens on every card, choice remembered.
- Driving mode: listen-only first (reads question, pause, reads answer, no rating).
- Stories and podcasts: paid voice (OpenAI TTS on the user's key, counted in the AI cap).
- "In your own words": show the lesson title in the prompt. Keep the prompt.

## 5. Content
- Delete a lesson or idea from the library = hide it, keep review history (same as books).
- "Lesson from my life": the user explains it in their own words; AI makes the cards automatically.

## 6. Friends
- Group members see each other's reading progress (% per book, words today).
  Update the privacy text in the guide and the Shared library page.
- Leaderboard by points, with a podium: weekly AND monthly, shown in each group.

## 7. Memory palaces
- Easy way to add more stops to an existing route with photos
  (example: apartment route already mapped, add new stops by taking or uploading a photo).

## 8. Settings
- UI for the $10/month AI cap, the 7 pm reminder time, and the AI provider/model.

## Repo rules to keep
- Server actions return values, never throw.
- Every new page: app/(app)/__tests__/signed-out.test.ts, lib/usage/features.ts, and the newest
  migration's feature_opens_feature check.
- After a merge to main, Ayman pushes his own commit so Vercel builds.
