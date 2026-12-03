-- Daily session length: a new person starts at 12 minutes, not 8 (the feature list says 10 to 15).
--
-- Changes only the DEFAULT of public.user_settings.session_target_minutes. No row is written: a person who has a settings row keeps the number in it,
-- also when it is the old default 8 (the database can't tell a chosen 8 from one that was never touched). It can be changed in Settings.
--
-- Safe to apply twice. Changes no other table and no earlier file.

alter table public.user_settings alter column session_target_minutes set default 12;
