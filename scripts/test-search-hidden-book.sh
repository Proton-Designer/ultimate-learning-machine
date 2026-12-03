#!/bin/bash
# Local check (Docker; Postgres from the Supabase image + PostgREST, both throwaway) that the app's plain-text search query leaves out a hidden
# book and finds it again once restored: the exact query lib/self-mastery/semantic-search.ts sends (books!inner(title,deleted_at) + deleted_at is null).
# The other search (match_source_chunks) is covered by section 8c of supabase/tests/ulm_schema.test.sql.
#   agent-job test -- scripts/test-search-hidden-book.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
NET=ulm-sh-net; DB=ulm-sh-db; REST=ulm-sh-rest; PORT=54654
SECRET="local-only-jwt-secret-for-the-search-test-0123456789"
A="aaaaaaaa-0000-0000-0000-00000000000a"
cleanup() { docker rm -f "$DB" "$REST" >/dev/null 2>&1; docker network rm "$NET" >/dev/null 2>&1; }
trap cleanup EXIT; cleanup
docker network create "$NET" >/dev/null || exit 2
docker run -d --name "$DB" --network "$NET" -e POSTGRES_PASSWORD=local-only "${ULM_PG_IMAGE:-supabase/postgres:17.6.1.066}" >/dev/null || exit 2
for _ in $(seq 1 90); do docker exec "$DB" pg_isready -U postgres -q 2>/dev/null && break; sleep 2; done; sleep 10
admin() { docker exec -i -e PGPASSWORD=local-only "$DB" psql -h localhost -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
pg() { docker exec -i "$DB" psql -U postgres -X -At -v ON_ERROR_STOP=1 "$@"; }
admin < supabase/tests/local-stubs.sql || exit 2
admin <<'SQL' || exit 2
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
alter role authenticator with password 'local-only';
SQL
for f in supabase/migrations/*.sql; do pg -q < "$f" >/dev/null 2>&1 || { echo "ERROR: migration did not apply: $f"; exit 2; }; done
pg -q <<SQL || exit 2
insert into auth.users (id, aud, role, email) values ('$A', 'authenticated', 'authenticated', 'a@test.invalid');
begin; set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"$A","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '$A', true);
insert into public.books (id, title) values ('a1000000-0000-0000-0000-0000000000e1', 'Findable book');
insert into public.book_sections (id, book_id, title) values ('a2000000-0000-0000-0000-0000000000e1', 'a1000000-0000-0000-0000-0000000000e1', 'S');
insert into public.source_chunks (id, book_id, section_id, text) values ('a3000000-0000-0000-0000-0000000000e1', 'a1000000-0000-0000-0000-0000000000e1', 'a2000000-0000-0000-0000-0000000000e1', 'a sentence about uniquewordzebra');
insert into public.source_chunks (id, book_id, section_id, text, embedding, embedding_model) values
  ('a3000000-0000-0000-0000-0000000000e2', 'a1000000-0000-0000-0000-0000000000e1', 'a2000000-0000-0000-0000-0000000000e1', 'quokka passage never indexed', null, null),
  ('a3000000-0000-0000-0000-0000000000e3', 'a1000000-0000-0000-0000-0000000000e1', 'a2000000-0000-0000-0000-0000000000e1', 'quokka passage indexed now', array_fill(0.1::real, array[384])::vector, 'openai:text-embedding-3-small'),
  ('a3000000-0000-0000-0000-0000000000e4', 'a1000000-0000-0000-0000-0000000000e1', 'a2000000-0000-0000-0000-0000000000e1', 'quokka passage indexed by another provider', array_fill(0.1::real, array[384])::vector, 'google:gemini-embedding-001');
insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('a4000000-0000-0000-0000-0000000000e1', 'a1000000-0000-0000-0000-0000000000e1', 'a2000000-0000-0000-0000-0000000000e1', 'a3000000-0000-0000-0000-0000000000e1', 'L', 'q');
insert into public.lesson_promotions (id, lesson_id, accepted_text) values ('a6000000-0000-0000-0000-0000000000e1', 'a4000000-0000-0000-0000-0000000000e1', 'Do it');
insert into public.lesson_verdicts (promotion_id, verdict) values ('a6000000-0000-0000-0000-0000000000e1', 'adopted');
commit;
SQL
docker run -d --name "$REST" --network "$NET" -p "127.0.0.1:$PORT:3000" -e PGRST_DB_URI="postgres://authenticator:local-only@$DB:5432/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET="$SECRET" postgrest/postgrest:v12.2.3 >/dev/null || exit 2
for _ in $(seq 1 30); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
H=$(printf '{"alg":"HS256","typ":"JWT"}' | b64); P=$(printf '{"sub":"%s","role":"authenticated","aud":"authenticated","exp":%s}' "$A" $(( $(date +%s) + 3600 )) | b64)
TOK="$H.$P.$(printf '%s.%s' "$H" "$P" | openssl dgst -sha256 -hmac "$SECRET" -binary | b64)"
U="http://127.0.0.1:$PORT"
# PostgREST answers PGRST002 until it has loaded the schema: wait for a real answer before the first check
for _ in $(seq 1 60); do curl -s -H "Authorization: Bearer $TOK" "$U/source_chunks?limit=0" | grep -q PGRST002 || break; sleep 1; done
# the app's plain-text query: this user's chunks, with the book joined and hidden books left out
search() { curl -s -G -H "Authorization: Bearer $TOK" "$U/source_chunks" --data-urlencode "select=id,book_id,text,books!inner(title,deleted_at)" --data-urlencode "user_id=eq.$A" --data-urlencode "books.deleted_at=is.null" --data-urlencode "text=ilike.*uniquewordzebra*"; }
# the same without the hidden-book filter, to show the filter is what hides it
search_unfiltered() { curl -s -G -H "Authorization: Bearer $TOK" "$U/source_chunks" --data-urlencode "select=id,book_id,text,books(title)" --data-urlencode "user_id=eq.$A" --data-urlencode "text=ilike.*uniquewordzebra*"; }
n() { python3 -c 'import json,sys; print(len(json.load(sys.stdin)))'; }
fail=0
check() { # label want got
  if [ "$3" = "$2" ]; then echo "ok: $1 -> $3"; else echo "ERROR: $1: wanted $2 got $3"; fail=1; fi
}
check "visible book: the text search finds the chunk" 1 "$(search | n)"
[ $fail -ne 0 ] && { echo "answer was: $(search | head -c 400)"; }
curl -s -H "Authorization: Bearer $TOK" -H "Content-Type: application/json" -d '{"p_book_id":"a1000000-0000-0000-0000-0000000000e1"}' "$U/rpc/delete_book" >/dev/null
check "hidden book: the app's text search finds nothing" 0 "$(search | n)"
check "hidden book: WITHOUT the filter the chunk is still readable (the table's own rule does not hide it)" 1 "$(search_unfiltered | n)"
curl -s -H "Authorization: Bearer $TOK" -H "Content-Type: application/json" -d '{"p_book_id":"a1000000-0000-0000-0000-0000000000e1"}' "$U/rpc/restore_book" >/dev/null
check "restored book: the text search finds it again" 1 "$(search | n)"
# 15e P7: the app's second lookup, for a search by meaning: plain matches among chunks the key's model cannot see (no vector, or another model's)
notindexed() { curl -s -G -H "Authorization: Bearer $TOK" "$U/source_chunks" --data-urlencode "select=id,book_id,text,books!inner(title,deleted_at)" --data-urlencode "user_id=eq.$A" --data-urlencode "books.deleted_at=is.null" --data-urlencode "text=ilike.*quokka*" --data-urlencode 'or=(embedding.is.null,embedding_model.is.null,embedding_model.neq."openai:text-embedding-3-small")'; }
ids() { python3 -c 'import json,sys; print(",".join(sorted(r["text"].split(" passage ")[1] for r in json.load(sys.stdin))))'; }
check "not-indexed lookup: finds the never-indexed chunk and the other provider's, not the one indexed for this model" "indexed by another provider,never indexed" "$(notindexed | ids)"
curl -s -H "Authorization: Bearer $TOK" -H "Content-Type: application/json" -d '{"p_book_id":"a1000000-0000-0000-0000-0000000000e1"}' "$U/rpc/delete_book" >/dev/null
check "not-indexed lookup: a hidden book is left out" 0 "$(notindexed | n)"
curl -s -H "Authorization: Bearer $TOK" -H "Content-Type: application/json" -d '{"p_book_id":"a1000000-0000-0000-0000-0000000000e1"}' "$U/rpc/restore_book" >/dev/null
check "not-indexed lookup: back after restore" 2 "$(notindexed | n)"
[ $fail -eq 0 ] && echo "SEARCH HIDDEN-BOOK CHECK PASSED"
exit $fail
