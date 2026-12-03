#!/usr/bin/env python3
"""Planted mistakes for the shared library (card F24 part 2): one row or function rule is broken at a time in the THROWAWAY database of scripts/test-promotions.sh,
the database test must fail, and the real file is applied again (it can be applied twice). No file of the app is changed.
  ULM_PR_GROUPS_MUTATIONS=1 agent-job test -- scripts/test-promotions.sh
"""
import os, re, subprocess, sys
FILE = "supabase/migrations/20261203001200_shared_library.sql"
DB = os.environ["ULM_PR_DB_CONTAINER"]
good = open(FILE).read()

def apply(sql):
    r = subprocess.run(["docker", "exec", "-i", DB, "psql", "-U", "postgres", "-X", "-q", "-1", "-v", "ON_ERROR_STOP=1"], input=sql, text=True, capture_output=True)
    return r.returncode == 0, r.stderr[-300:]

def tests():
    r = subprocess.run(["npx", "vitest", "run", "--config", "vitest.promotions.config.ts", "--reporter=verbose", "integration-promotions/groups.itest.ts"], text=True, capture_output=True)
    out = r.stdout + r.stderr
    return r.returncode, [l.strip()[:150] for l in out.splitlines() if "×" in l], out[-600:]

MEMBER = "exists (select 1 from public.group_members m where m.group_id = p_group and m.user_id = auth.uid())"
PLANTS = [
    ("everybody_is_in_every_group", MEMBER, "true"),
    ("groups_read_by_all", "study_groups for select to authenticated using (public.in_group(id))", "study_groups for select to authenticated using (true)"),
    ("members_read_by_all", "group_members for select to authenticated using (public.in_group(group_id))", "group_members for select to authenticated using (true)"),
    ("copies_read_by_all", "group_books for select to authenticated using (public.in_group(group_id))", "group_books for select to authenticated using (true)"),
    ("code_column_readable", "grant select (id, owner_id, name, made_at) on", "grant select (id, owner_id, name, made_at, code) on"),
    ("members_written_directly", "grant select on public.group_members, public.group_books to authenticated;", "grant select, update, delete on public.group_members, public.group_books to authenticated; drop policy if exists planted on public.group_members; create policy planted on public.group_members for all to authenticated using (user_id = auth.uid());"),
    ("connector_allowed_in_functions", "if caller is null or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then", "if caller is null then"),
    ("connector_reads_tables", "->> 'ulm_connector', '') <> 'true')\n      with check", "->> 'ulm_connector', '') <> 'never')\n      with check"),
    ("any_code_for_members", "return (select code from public.study_groups where id = p_group and owner_id = caller);", "return (select code from public.study_groups where id = p_group);"),
    ("anyone_changes_the_code", "set code = public.new_group_code() where id = p_group and owner_id = caller", "set code = public.new_group_code() where id = p_group"),
    ("anyone_removes_members", "if not exists (select 1 from public.study_groups where id = p_group and owner_id = caller) or p_user = caller then", "if p_user = caller then"),
    ("anyone_ends_the_group", "delete from public.study_groups where id = p_group and owner_id = caller;", "delete from public.study_groups where id = p_group;"),
    ("sharing_without_membership", "if not exists (select 1 from public.group_members where group_id = p_group and user_id = caller) then\n    raise", "if false then\n    raise"),
    ("another_persons_book", "where b.id = p_book and b.user_id = caller and b.status", "where b.id = p_book and b.status"),
    ("binned_book_shared", "and b.status = 'ready' and b.deleted_at is null", "and b.status = 'ready'"),
    ("others_copies_taken_back", "where group_id = p_group and user_id = caller and book_id = p_book;\nend;", "where group_id = p_group and book_id = p_book;\nend;"),
    ("share_does_not_wait_for_the_bin", "and b.deleted_at is null\n    for share;", "and b.deleted_at is null;"),
    ("join_does_not_wait_for_the_code", "'[^0-9A-Za-z]', '', 'g')) for share;", "'[^0-9A-Za-z]', '', 'g'));"),
    ("bin_keeps_sharing", "if new.deleted_at is not null and old.deleted_at is null then", "if false then"),
    ("hidden_points_kept", "points = case when p_show then p_points end", "points = p_points"),
    ("hidden_points_refreshed", "where user_id = caller and show_points;", "where user_id = caller;"),
    ("everyones_points_refreshed", "where user_id = caller and show_points;", "where show_points;"),
    ("wrong_codes_unlimited", "tried_at > now() - interval '1 hour') >= 10", "tried_at > now() - interval '1 hour') >= 1000"),
]
only = [n for n in os.environ.get("ONLY", "").split(",") if n]
PLANTS = [p for p in PLANTS if not only or p[0] in only]
if only and len(PLANTS) != len(only):
    print("UNKNOWN NAME IN ONLY"); sys.exit(1)
bad = 0
rc, failed, tail = tests()
if rc != 0:
    print("THE CLEAN RUN FAILED", failed, tail); sys.exit(1)
print("clean run: passes", flush=True)
for name, old, new in PLANTS:
    if good.count(old) != 1:
        print(f"PLANT {name}: PATTERN FOUND {good.count(old)} TIMES"); bad += 1; continue
    ok, err = apply(good.replace(old, new))
    if not ok:
        print(f"PLANT {name}: DID NOT APPLY {err}"); bad += 1
    else:
        rc, failed, tail = tests()
        if rc == 0: print(f"PLANT {name}: NOT CAUGHT"); bad += 1
        elif not failed: print(f"PLANT {name}: RUN FAILED WITH NO FAILING TEST (not counted) {tail}"); bad += 1
        else: print(f"PLANT {name}: caught -> {failed[0]}")
    ok, err = apply("drop policy if exists planted on public.group_members;\n" + good)
    if not ok: print("COULD NOT PUT THE REAL FILE BACK", err); sys.exit(1)
    sys.stdout.flush()
rc, failed, tail = tests()
print("clean run at the end:", "passes" if rc == 0 else f"FAILED {failed}")
print(f"planted {len(PLANTS)}, not caught or broken {bad}")
sys.exit(1 if bad or rc else 0)
