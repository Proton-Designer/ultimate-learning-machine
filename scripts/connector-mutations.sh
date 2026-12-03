#!/bin/bash
# Planted mistakes for card 14a (the connector's sign-in part): break ONE thing in the code (restored from a saved copy after each run)
# and confirm a test FAILS. Every "must hold" item of the card has at least one plant. The clean run must pass first.
#   agent-job test -- scripts/connector-mutations.sh                    unit plants (no Docker): fakes, routes, guards
#   ULM_CN_MUTATIONS=1 agent-job test -- scripts/test-connector-login.sh   stack plants: the real database test must fail (Docker)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
export PATH="$HOME/.local/node/node-v24.23.0-darwin-arm64/bin:$PATH"
bad=0; n=0
ORIG=$(mktemp)
if [ -n "${ULM_CN_DB_CONTAINER:-}" ]; then MODE=stack; else MODE=unit; fi

run_tests() {
  if [ "$MODE" = stack ]; then npx vitest run --config vitest.connector.config.ts 2>&1
  else npx vitest run __tests__ lib/mcp lib/agent-api app/api/mcp app/.well-known lib/auth lib/supabase __tests__/proxy.test.ts --exclude 'lib/file-reading/**' --exclude '**/node_modules/**' 2>&1; fi
}

plant() { # name file old new
  local name="$1" file="$2" old="$3" new="$4"
  # ONLY="a,b" runs just those plants (a re-run after fixing a plant's text); the clean run still goes first
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
  n=$((n + 1))
  cp "$file" "$ORIG"
  if ! python3 - "$file" "$old" "$new" <<'PY'
import sys
p, old, new = sys.argv[1:4]
s = open(p).read()
if s.count(old) < 1:
    sys.exit(1)
open(p, "w").write(s.replace(old, new, 1))
PY
  then echo "PLANT $name: PATTERN NOT FOUND"; bad=$((bad + 1)); cp "$ORIG" "$file"; return; fi
  out=$(run_tests); rc=$?
  cp "$ORIG" "$file"
  if [ $rc -eq 0 ]; then echo "PLANT $name: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else echo "PLANT $name: caught -> $(echo "$out" | grep -m1 -E '^ *(FAIL|AssertionError|Error)|×' | cut -c1-150)"; fi
}

MIG=supabase/migrations/20261202000300_connector_session_guard.sql
# A planted mistake in a DATABASE file: patch a temp copy with a regex, apply it to the running local database (the file drops and re-creates its
# policies, so applying it again replaces them), run the stack tests, then apply the real file again. Stack mode only.
sqlplant() { # name regex replacement
  local name="$1" pattern="$2" repl="$3" tmp
  if [ -n "${ONLY:-}" ] && [[ ",$ONLY," != *",$name,"* ]]; then return; fi
  n=$((n + 1))
  tmp=$(mktemp)
  if ! python3 - "$MIG" "$tmp" "$pattern" "$repl" <<'PY'
import re, sys
src, dst, pattern, repl = sys.argv[1:5]
s = open(src).read()
new, k = re.subn(pattern, repl, s)
if k < 1:
    sys.exit(1)
open(dst, "w").write(new)
PY
  then echo "PLANT $name: PATTERN NOT FOUND"; bad=$((bad + 1)); rm -f "$tmp"; return; fi
  docker exec -i "$ULM_CN_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$tmp" >/dev/null 2>&1 || { echo "PLANT $name: the planted file did not apply"; bad=$((bad + 1)); rm -f "$tmp"; docker exec -i "$ULM_CN_DB_CONTAINER" psql -U postgres -X -q < "$MIG" >/dev/null 2>&1; return; }
  out=$(run_tests); rc=$?
  docker exec -i "$ULM_CN_DB_CONTAINER" psql -U postgres -X -q -v ON_ERROR_STOP=1 < "$MIG" >/dev/null 2>&1 || { echo "PLANT $name: could not put the real file back"; exit 2; }
  rm -f "$tmp"
  if [ $rc -eq 0 ]; then echo "PLANT $name: NOT CAUGHT (the tests still pass)"; bad=$((bad + 1))
  else echo "PLANT $name: caught -> $(echo "$out" | grep -m1 -E '^ *(FAIL|AssertionError|Error)|×' | cut -c1-150)"; fi
}

MIG2=supabase/migrations/20261202000400_connector_session_guard_more.sql
MIG3=supabase/migrations/20261202000500_connector_function_guards.sql
sqlplant3() { local keep=$MIG; MIG=$MIG3; sqlplant "$@"; MIG=$keep; } # the same, for the 14c1b file
sqlplant2() { local keep=$MIG; MIG=$MIG2; sqlplant "$@"; MIG=$keep; } # the same, for the 14c1 file
O=lib/mcp/oauth.ts; T=lib/mcp/tokens.ts; AU=lib/mcp/active-user.ts; AA=lib/mcp/act-as.ts; S=lib/mcp/session.ts
PO=lib/mcp/public-origin.ts; EN=lib/mcp/enabled.ts; AP=lib/mcp/authorize-page.ts; AF=lib/mcp/auth-failure-limit.ts
RA=app/api/mcp/oauth/authorize/route.ts; RT=app/api/mcp/oauth/token/route.ts; RR=app/api/mcp/oauth/register/route.ts
WK=app/.well-known/oauth-authorization-server/route.ts; RX=lib/auth/route-access.ts; G=lib/auth/source-guards.ts
GATE='  if (!connectorEnabled()) return connectorOffResponse();
'

out=$(run_tests) || { echo "THE CLEAN RUN FAILED"; echo "$out" | tail -20; exit 1; }
echo "clean run ($MODE): passes"

if [ "$MODE" = stack ]; then
  # the real database test: what fakes cannot see
  plant st_code_not_atomic "$O" '    .update({ used_at: new Date().toISOString() })
    .eq("code_hash", hash)
    .is("used_at", null)
    .select(' '    .update({ used_at: new Date().toISOString() })
    .eq("code_hash", hash)
    .select('
  plant st_code_never_marked_used "$O" '.update({ used_at: new Date().toISOString() })' '.update({ code_challenge_method: "S256" })'
  plant st_revoked_token_accepted "$T" '  if (row.revoked_at) return null;
  if (isTokenExpired(row.expires_at)) return null; // expired is as dead as revoked' '  if (isTokenExpired(row.expires_at)) return null; // expired is as dead as revoked'
  plant st_expired_token_accepted "$T" '  if (isTokenExpired(row.expires_at)) return null; // expired is as dead as revoked' ''
  plant st_raw_access_token_stored "$T" 'token_hash: hashToken(rawToken),' 'token_hash: rawToken,'
  plant st_raw_code_stored "$O" 'code_hash: sha256Hex(rawCode),' 'code_hash: rawCode,'
  plant st_raw_refresh_stored "$O" '    token_hash: sha256Hex(rawRefreshToken),
    access_token_id' '    token_hash: rawRefreshToken,
    access_token_id'
  plant st_code_for_other_person "$O" '    user_id: params.userId,
    redirect_uri: params.redirectUri,' '    user_id: "aaaaaaaa-4444-0000-0000-00000000000a",
    redirect_uri: params.redirectUri,'
  plant st_session_for_other_person "$S" '.setSubject(userId)' '.setSubject("aaaaaaaa-4444-0000-0000-00000000000a")'
  plant st_session_wrong_role "$S" 'role: "authenticated", aud: "authenticated"' 'role: "service_role", aud: "authenticated"'
  plant st_refresh_hash_not_sent "$O" 'p_refresh_token_hash: sha256Hex(rawRefreshToken),' 'p_refresh_token_hash: rawRefreshToken,'
  plant st_failures_not_counted "$AF" 'p_key: `authfail:${ipHash}`,' 'p_key: `authfail:${ipHash}:${Math.random()}`,'
  plant st_failure_key_not_hashed "$AF" 'p_key: `authfail:${ipHash}`,' 'p_key: `authfail:${request.headers.get("x-forwarded-for")}`,'
  # 14b: the read tools against the real database (a hidden book's rows stay visible to the owner's session unless the guard hides them)
  # NOT planted here on purpose (equivalent on a real database): the `.is(...)` hidden-book filters and the by-id guard (the inner join to `books` is already cut by the books row rule, so
  # the filter is a second layer; the unit plants cover each), and the answer-size cap (5 rows of 4000 characters never reach it; a unit plant covers it).
  plant st_read_book_guard_removed_entirely lib/mcp/registry.ts 'const GUARD_BOOK = (): BookGuard => ({ kind: "path", embed: "books!inner(id)", filter: "books.deleted_at" });' 'const GUARD_BOOK = (): BookGuard => ({ kind: "none", reason: "plant" });'
  plant st_read_book_not_joined lib/mcp/tools/read.ts 'return def.bookGuard.kind === "path" ? `${own}, ${def.bookGuard.embed}` : own;' 'return own;'
  plant st_read_registry_promotion_guard lib/mcp/registry.ts 'const GUARD_LESSON = (): BookGuard => ({ kind: "path", embed: "lessons!inner(books!inner(id))", filter: "lessons.books.deleted_at" });' 'const GUARD_LESSON = (): BookGuard => ({ kind: "none", reason: "plant" });'
  plant st_read_book_text_page_unlimited lib/mcp/tools/read.ts 'return Math.min(PAGE_SIZE, def.maxPageSize ?? PAGE_SIZE);' 'return 1000;'
  plant st_read_long_text_not_cut lib/mcp/tools/read.ts '  if (!max || typeof value !== "string" || value.length <= max) return value;' '  return value;'
  # 14c0: connector sessions cannot make, change or delete tokens and codes (the claim in the session and the restrictive policies)
  plant st_guard_claim_not_in_session "$S" ', [CONNECTOR_SESSION_CLAIM]: true' ''
  plant st_guard_claim_false_in_session "$S" '[CONNECTOR_SESSION_CLAIM]: true' '[CONNECTOR_SESSION_CLAIM]: false'
  sqlplant st_guard_tokens_insert_permissive '(mcp_access_tokens_no_connector_insert on public\.mcp_access_tokens as) restrictive' '\1 permissive'
  sqlplant st_guard_codes_all_permissive '(on public\.mcp_oauth_codes as) restrictive' '\1 permissive'
  sqlplant st_guard_tokens_only_insert_guarded '(create policy mcp_access_tokens_no_connector_(?:update|delete) on public\.mcp_access_tokens as restrictive for (?:update|delete)) to authenticated' '\1 to anon'
  sqlplant st_guard_codes_update_unguarded '(create policy mcp_oauth_codes_no_connector_update on public\.mcp_oauth_codes as restrictive for update) to authenticated' '\1 to anon'
  sqlplant st_guard_tokens_delete_unguarded '(create policy mcp_access_tokens_no_connector_delete on public\.mcp_access_tokens as restrictive for delete) to authenticated' '\1 to anon'
  sqlplant st_guard_codes_table_forgotten '(create policy mcp_oauth_codes_no_connector_\w+ on public\.mcp_oauth_codes as restrictive for \w+) to authenticated' '\1 to anon'
  sqlplant st_guard_tokens_table_forgotten '(create policy mcp_access_tokens_no_connector_\w+ on public\.mcp_access_tokens as restrictive for \w+) to authenticated' '\1 to anon'
  sqlplant st_guard_claim_name_differs "'ulm_connector'" "'ulm_connect'"
  sqlplant st_guard_claim_value_differs "<> 'true'" "<> 'yes'"
  sqlplant st_guard_everyone_refused "<> 'true'\)" "<> 'true' and false)"
  # 14c1: the same pattern on five more tables (supabase/migrations/20261202000400_connector_session_guard_more.sql). Each policy made permissive
  # (so the table's own row rule lets the connector through again) must be noticed by guard-more.itest.ts; three over-wide policies as well.
  for pol in user_api_keys:insert user_api_keys:update user_api_keys:delete user_api_keys:select user_ai_preferences:insert user_ai_preferences:update \
             user_ai_preferences:delete user_settings:insert user_settings:update user_settings:delete profiles:insert profiles:update profiles:delete \
             push_subscriptions:insert push_subscriptions:update push_subscriptions:delete push_subscriptions:select; do
    t=${pol%%:*}; c=${pol##*:}
    sqlplant2 "st_more_${t}_${c}_permissive" "(create policy ${t}_no_connector_${c} on public\\.${t} as) restrictive" '\1 permissive'
  done
  sqlplant2 st_more_profiles_update_also_blocks_reads '(create policy profiles_no_connector_update on public\.profiles as restrictive for) update' '\1 all'
  sqlplant2 st_more_settings_delete_also_blocks_reads '(create policy user_settings_no_connector_delete on public\.user_settings as restrictive for) delete' '\1 all'
  sqlplant2 st_more_ai_preferences_update_also_blocks_reads '(create policy user_ai_preferences_no_connector_update on public\.user_ai_preferences as restrictive for) update' '\1 all'
  sqlplant2 st_more_claim_name_differs "'ulm_connector'" "'ulm_connect'"
  sqlplant2 st_more_claim_value_differs "<> 'true'" "<> 'yes'"
  sqlplant2 st_more_everyone_refused "<> 'true'\)" "<> 'true' and false)"
  sqlplant2 st_more_api_keys_select_unguarded '(create policy user_api_keys_no_connector_select on public\.user_api_keys as restrictive for select) to authenticated' '\1 to anon'
  # 14c1b: ten database functions refuse connector sessions (supabase/migrations/20261202000500_connector_function_guards.sql): the guard taken out of each
  for fn in delete_book restore_book complete_session retry_book_ingestion unpark_ingestion_for_book confirm_storage_deleted cancel_book_agent_work mark_feedback_note_seen reader_save_position consume_key_check; do
    sqlplant3 "st_fn_${fn}_guard_removed" "(?s)  if coalesce\\(nullif\\(current_setting\\('request\\.jwt\\.claims', true\\), ''\\)::jsonb ->> 'ulm_connector', ''\\) = 'true' then\\n    raise exception '${fn}: not for connector sessions' using errcode = '42501';\\n  end if;\\n" ''
  done
  sqlplant3 st_fn_claim_name_differs "'ulm_connector'" "'ulm_connect'"
  sqlplant3 st_fn_claim_value_differs "= 'true' then" "= 'yes' then"
  sqlplant3 st_fn_everyone_refused "= 'true' then" "<> 'zzz' then"
  sqlplant3 st_fn_error_code_differs "using errcode = '42501'" "using errcode = '28000'"
  sqlplant3 st_fn_restore_book_not_definer '(restore_book\(p_book_id uuid\) RETURNS public\.books\n    LANGUAGE plpgsql) SECURITY DEFINER' '\1'
  sqlplant3 st_fn_delete_book_search_path_lost "(delete_book\\(p_book_id uuid\\) RETURNS jsonb\n    LANGUAGE plpgsql SECURITY DEFINER\n)    SET search_path TO 'public', 'pg_temp'\n" '\1'
  sqlplant3 st_fn_complete_session_made_definer '(complete_session\(p_session_id uuid, p_book_strengths jsonb DEFAULT .\{\}.::jsonb\) RETURNS jsonb\n    LANGUAGE plpgsql)' '\1 SECURITY DEFINER'
  sqlplant3 st_fn_body_changed_delete_book "hard_deleted := true;" "hard_deleted := false;"
  # (a changed body that no behaviour test looks at, e.g. the key-check limit, is caught by the text comparison: unit plant fnfile_body_changed_consume_key_check)
  echo "stack plants: $n planted, $bad not caught"
  [ $bad -eq 0 ]; exit $?
fi

# ---- 1. exact redirect address -------------------------------------------------------------------------------------------------
plant redirect_prefix_at_authorize "$RA" 'if (!client.redirect_uris.includes(redirectUriParam)) {' 'if (!client.redirect_uris.some((u) => redirectUriParam.startsWith(u))) {'
plant redirect_prefix_at_token "$O" 'if (row.redirect_uri !== params.redirectUri) {' 'if (!params.redirectUri.startsWith(row.redirect_uri)) {'
plant redirect_check_removed_at_token "$O" 'if (row.redirect_uri !== params.redirectUri) {' 'if (false) {'
plant redirect_any_scheme "$O" '  if (!/^https?:\/\/[^/\\?#\s]/i.test(uri) || /[\u0000-\u001f\u007f\\]/.test(uri)) return false;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  // an address with a login in it or a fragment is never a callback address (RFC 6749 3.1.2: no fragment)
  if (parsed.username || parsed.password || parsed.hash || uri.includes("#")) return false;
  if (parsed.protocol === "https:") return true;
  if (parsed.protocol === "http:") {
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]" || parsed.hostname === "::1";
  }
  return false;
}' '  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  // an address with a login in it or a fragment is never a callback address (RFC 6749 3.1.2: no fragment)
  if (parsed.username || parsed.password || parsed.hash || uri.includes("#")) return false;
  if (parsed.protocol === "https:") return true;
  if (parsed.protocol === "http:") {
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]" || parsed.hostname === "::1";
  }
  return true;
}'
plant redirect_http_any_host "$O" '    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]" || parsed.hostname === "::1";' '    return true;'
plant redirect_more_than_ten "$O" 'if (redirectUris.length > 10) {' 'if (false) {'
# ---- 2. PKCE -------------------------------------------------------------------------------------------------------------------
plant pkce_not_checked "$O" 'return timingSafeEqualStrings(computed, codeChallenge);' 'return true;'
plant pkce_plain_accepted_at_mint "$O" 'if (params.codeChallengeMethod !== "S256") {' 'if (false) {'
plant pkce_not_required_at_authorize "$RA" 'if (codeChallengeMethod !== "S256" || !codeChallenge) {' 'if (!codeChallenge) {'
plant pkce_challenge_not_required "$RA" 'if (codeChallengeMethod !== "S256" || !codeChallenge) {' 'if (codeChallengeMethod !== "S256") {'
# ---- 3. codes: once, and they expire ------------------------------------------------------------------------------------------
plant code_reusable "$O" '    .is("used_at", null)
    .select(' '    .select('
plant code_no_expiry_check "$O" 'if (new Date(row.expires_at).getTime() < Date.now()) {' 'if (false) {'
plant code_long_lived "$O" 'export const AUTH_CODE_TTL_SECONDS = 120;' 'export const AUTH_CODE_TTL_SECONDS = 86400;'
plant code_other_client_accepted "$O" 'if (!timingSafeEqualStrings(row.client_id, params.clientId)) {' 'if (false) {'
# ---- 4. refresh reuse cancels the chain ----------------------------------------------------------------------------------------
plant reuse_treated_as_invalid "$O" '    case "invalid":
    case "reuse":
    case "revoked":
      return { outcome: result.outcome };' '    case "invalid":
    case "reuse":
    case "revoked":
      return { outcome: "invalid" };'
plant refresh_ok_without_access_id "$O" 'if (!result.access_token_id || !Array.isArray(result.scopes)) return { outcome: "error" };' ''
# ---- 5. only hashes stored ------------------------------------------------------------------------------------------------------
plant raw_access_token_stored "$T" 'token_hash: hashToken(rawToken),' 'token_hash: rawToken,'
plant raw_code_stored "$O" 'code_hash: sha256Hex(rawCode),' 'code_hash: rawCode,'
plant raw_refresh_stored "$O" '    token_hash: sha256Hex(rawRefreshToken),
    access_token_id' '    token_hash: rawRefreshToken,
    access_token_id'
plant raw_ip_stored "$O" 'return createHmac("sha256", `ulm-mcp-registration-ip:${secret}`).update(ip, "utf8").digest("hex");' 'return ip;'
plant ip_hash_unkeyed "$O" '`ulm-mcp-registration-ip:${secret}`' '"ulm-mcp-registration-ip"'
# ---- 6. deleted / banned person, revoked / expired token ---------------------------------------------------------------------
plant deleted_person_active "$AU" '  if (user.deleted_at) return false;' ''
plant banned_person_active "$AU" '  if (user.banned_until && new Date(user.banned_until).getTime() > Date.now()) return false;' ''
plant active_check_skipped_at_acting "$AA" '  if (!(await isUserActive(serviceClient, verified.userId))) return null;' ''
plant active_check_skipped_at_token "$RT" 'if (!(await isUserActive(supabase, consumed.userId))) {' 'if (false) {'
plant revoked_token_accepted "$T" '  if (row.revoked_at) return null;
  if (isTokenExpired(row.expires_at)) return null; // expired is as dead as revoked' '  if (isTokenExpired(row.expires_at)) return null; // expired is as dead as revoked'
plant expired_token_accepted "$T" '  if (isTokenExpired(row.expires_at)) return null; // expired is as dead as revoked' ''
plant signs_even_when_inactive "$AA" '  if (!(await isUserActive(serviceClient, verified.userId))) return null;
' '  await isUserActive(serviceClient, verified.userId);
'
# ---- 7. consent: real redirect host, a click, same origin ---------------------------------------------------------------------
plant consent_shows_app_name_not_host "$AP" '<strong>${escapeHtml(redirectHost)}</strong>' '<strong>${escapeHtml(params.clientName ?? "")}</strong>'
plant consent_name_not_escaped "$AP" '${escapeHtml(params.clientName ?? "Unnamed app")}' '${params.clientName ?? "Unnamed app"}'
plant consent_same_origin_not_checked "$RA" 'if (!isSameOriginRequest(request.headers, origins)) {' 'if (false) {'
plant consent_default_allow "$RA" 'if (decision !== "allow") {' 'if (false) {'
plant consent_session_not_rechecked "$RA" '      const user = await getAuthedUser();
      if (!user) return html(renderLoginRequiredPage(loginUrlFor(params)));' '      const user = { id: "someone" };'
plant consent_resource_not_checked "$RA" 'if (!isAllowedResource(resource, origins)) {' 'if (false) {'
plant consent_default_scope_widened "$RA" ': ["read"];' ': ["read", "write", "jobs"];'
# ---- 8. limits on failed tries and on registration --------------------------------------------------------------------------
plant failures_not_counted_at_token "$RT" '  if (error === "invalid_grant" || error === "invalid_request") {' '  if (false) {'
plant failure_limit_huge "$AF" 'export const AUTH_FAILURE_LIMIT = 30;' 'export const AUTH_FAILURE_LIMIT = 30000;'
plant registration_not_limited "$O" 'if ((recent ?? []).length >= MAX_REGISTRATIONS_PER_IP_PER_HOUR) {' 'if (false) {'
plant registration_off_by_one "$O" 'if ((recent ?? []).length >= MAX_REGISTRATIONS_PER_IP_PER_HOUR) {' 'if ((recent ?? []).length > MAX_REGISTRATIONS_PER_IP_PER_HOUR) {'
plant registration_address_not_hashed_in_route "$RR" 'ipHash: requestIpHash(request.headers),' 'ipHash: null,'
# ---- 8b. open redirect, refresh client, no-store, body limits, consent honesty (lead points 1-5) ------------------------------
plant open_redirect_scope_error "$RA" 'return { stage: "client_error", message: "The app asked for a permission ULM does not have." };' 'return { stage: "ok_redirect" } as never;'
plant refresh_client_not_compared "$RT" '    if (!found || !timingSafeEqualStrings(found.clientId, refreshClientId)) return' '    if (!found) return'
plant refresh_client_id_optional "$RT" '    if (!refreshClientId) return tokenError(request, supabase, "invalid_request", "client_id is required.");' ''
plant refresh_active_not_checked "$RT" '    if (!(await isUserActive(supabase, found.userId))) return' '    if (false) return'
plant token_answer_cached "$RT" '    }, { headers: NO_STORE });' '    });'
plant token_error_cached "$RT" 'return NextResponse.json({ error, error_description: description }, { status, headers: NO_STORE });' 'return NextResponse.json({ error, error_description: description }, { status });'
plant authorize_page_cached "$RA" 'headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE }' 'headers: { "content-type": "text/html; charset=utf-8" }'
plant authorize_redirect_cached "$RA" '  for (const [k, v] of Object.entries(NO_STORE)) response.headers.set(k, v);' ''
plant register_answer_cached "$RR" 'return NextResponse.json(result.client, { status: 201 , headers: NO_STORE });' 'return NextResponse.json(result.client, { status: 201 });'
plant token_body_unlimited "$RT" 'const text = await readLimitedText(request, BODY_LIMIT_TOKEN);' 'const text = await request.text();'
plant register_body_unlimited "$RR" 'const text = await readLimitedText(request, BODY_LIMIT_REGISTER);' 'const text: string | null = await request.text();'
plant authorize_body_unlimited "$RA" 'const text = await readLimitedText(request, BODY_LIMIT_AUTHORIZE);' 'const text: string | null = await request.text();'
plant limit_ignores_lying_length "lib/mcp/http-safety.ts" '    if (total > maxBytes) {' '    if (false) {'
plant limit_ignores_declared_length "lib/mcp/http-safety.ts" '    if (!Number.isFinite(n) || n < 0 || n > maxBytes) return null;' ''
plant redirect_userinfo_allowed "$O" '  if (parsed.username || parsed.password || parsed.hash || uri.includes("#")) return false;' ''
plant redirect_fragment_allowed "$O" '|| parsed.hash || uri.includes("#")) return false;' ') return false;'
plant redirect_length_unlimited "$O" '  if (uri.length > MAX_REDIRECT_URI_LENGTH) return false;' ''
plant consent_no_account "$AP" '<strong>${escapeHtml(params.accountEmail ?? "your account")}</strong>' '<strong>your account</strong>'
plant consent_scope_words_hidden "$AP" '${escapeHtml(SCOPE_PLAIN_WORDS[sc] ?? "An unknown permission")}' ''
plant consent_no_viewport "$AP" '<meta name="viewport" content="width=device-width, initial-scale=1">' ''
plant registration_unknown_address_unlimited "$O" 'return hashRegistrationIp(clientIpFromHeaders(headers) ?? UNKNOWN_ADDRESS);' 'return hashRegistrationIp(clientIpFromHeaders(headers));'
plant register_ignores_shared_helper "$RR" 'ipHash: requestIpHash(request.headers),' 'ipHash: hashRegistrationIp(clientIpFromHeaders(request.headers)),'
plant failed_tries_ignores_shared_helper "$AF" 'const ipHash = requestIpHash(request.headers);' 'const ipHash = hashRegistrationIp(clientIpFromHeaders(request.headers));'
plant authorize_url_unlimited "$RA" '  if (request.url.length > MAX_AUTHORIZE_URL_LENGTH) return' '  if (false) return'
plant redirect_empty_host_allowed "$O" "  if (!/^https?:\\/\\/[^/\\\\?#\\s]/i.test(uri) || /[\\u0000-\\u001f\\u007f\\\\]/.test(uri)) return false;" ''
plant redirect_backslash_control_allowed "$O" ' || /[\u0000-\u001f\u007f\\]/.test(uri)) return false;' ') return false;'
plant consent_site_not_first "$AP" '<div class="client-name"><strong>${escapeHtml(redirectHost)}</strong></div>' '<div class="client-name">${escapeHtml(params.clientName ?? "Unnamed app")}</div>'
plant consent_not_checked_line "$AP" '<div class="client-detail">ULM has not checked this app.</div>' ''
plant consent_calls_itself_missing "$AP" 'The app calls itself' 'The app is'
plant token_refresh_scope_from_request "$RT" 'scope: grant.scopes.join(" ")' 'scope: String(form.get("scope") ?? grant.scopes.join(" "))'

# ---- 9. nothing secret in logs ---------------------------------------------------------------------------------------------------
plant log_new_access_token "$O" '  const newAccessToken = generateRawToken();' '  const newAccessToken = generateRawToken();
  console.log(newAccessToken);'
plant log_code "$O" '  const rawCode = randomToken(CODE_PREFIX);' '  const rawCode = randomToken(CODE_PREFIX);
  console.info(rawCode);'
plant log_refresh_token "$O" '  const rawRefreshToken = randomToken(REFRESH_PREFIX);' '  const rawRefreshToken = randomToken(REFRESH_PREFIX);
  console.warn(rawRefreshToken);'
plant log_caller_address "$AF" '  const ipHash = requestIpHash(request.headers);' '  const ipHash = requestIpHash(request.headers);
  console.log(request.headers.get("x-forwarded-for"));'
# ---- 14b: the read tools and the entry route ------------------------------------------------------------------------------------
RD=lib/mcp/tools/read.ts; AUD=lib/mcp/audit.ts; ENT=app/api/mcp/route.ts; RG14=lib/mcp/registry.ts; EX=lib/agent-api/execute.ts
plant read_hidden_books_self_open "$RD" '      return query.is("deleted_at", null);' '      return query;'
plant read_hidden_books_path_open "$RD" '      return query.is(def.bookGuard.filter, null);' '      return query;'
plant read_hidden_book_by_id "$RD" '    idQuery = applyBookGuard(idQuery, def);' ''
plant read_hidden_book_in_list "$RD" '  query = applyBookGuard(query, def);
  if (args.filter) {' '  if (args.filter) {'
plant read_book_not_joined "$RD" 'return def.bookGuard.kind === "path" ? `${own}, ${def.bookGuard.embed}` : own;' 'return own;'
plant read_by_id_not_own_rows "$RD" '.eq(def.idColumn, args.id).eq("user_id", userId)' '.eq(def.idColumn, args.id)'
plant read_list_not_own_rows "$RD" 'select(select, { count: "exact" }).eq("user_id", userId)' 'select(select, { count: "exact" })'
plant read_any_field_allowed "$RD" 'const invalid = fields.filter((f) => !maximal.has(f));' 'const invalid: string[] = [];'
plant read_ids_floor_widened "$RD" '  if (detail === "ids") return []; // the floor: id and updated_at only; `fields` does not widen it' ''
plant read_page_size_unlimited "$RD" 'return Math.min(PAGE_SIZE, def.maxPageSize ?? PAGE_SIZE);' 'return 1000;'
plant read_answer_cap_off "$RD" '  while (text.length > MAX_ANSWER_CHARS && items.length > 1) {' '  while (false) {'
plant read_one_row_cap_off "$RD" '    if (text.length > MAX_ANSWER_CHARS) throw new ToolInputError(`That' '    if (false) throw new ToolInputError(`That'
plant read_required_filter_off "$RD" '  if (def.requiredFilter) {' '  if (false) {'
plant read_any_filter_allowed "$RD" '      if (!def.filterableColumns.includes(col)) {' '      if (false) {'
plant read_long_text_not_cut "$RD" '  if (!max || typeof value !== "string" || value.length <= max) return value;' '  return value;'
plant read_writes_something "$RD" '  const { data, error, count } = await query.range(offset, offset + pageSize - 1);' '  await supabase.from(def.table).update({}).eq("user_id", userId);
  const { data, error, count } = await query.range(offset, offset + pageSize - 1);'
plant registry_book_text_open "$RG14" '        maxPageSize: 5,' '        maxPageSize: 500,'
plant audit_args_unbounded "$AUD" '    args: boundAuditArgs(entry.args),' '    args: entry.args ?? {},'
plant audit_long_text_kept "$AUD" 'return value.length > AUDIT_MAX_STRING_CHARS ? `<long text, ${value.length} characters>` : storable(value);' 'return value;'
plant audit_size_cap_off "$AUD" '  if (json.length <= AUDIT_MAX_ARGS_BYTES) return bounded;' '  return bounded;'
plant entry_answers_cached "$ENT" '  for (const [name, value] of Object.entries(NO_STORE)) headers.set(name, value);' ''
plant entry_get_gate_missing "$ENT" 'export async function GET() {
  if (!connectorEnabled()) return connectorOffResponse();' 'export async function GET() {'
plant entry_post_gate_missing "$ENT" 'export async function POST(request: Request) {
  if (!connectorEnabled()) return connectorOffResponse();' 'export async function POST(request: Request) {'
plant entry_delete_gate_missing "$ENT" 'export async function DELETE() {
  if (!connectorEnabled()) return connectorOffResponse();' 'export async function DELETE() {'
plant entry_failed_tries_not_counted "$ENT" '  const verdict = await noteAuthFailure(createServiceRoleClient(), request);' '  const verdict = { limited: false as const, retryAfterSeconds: 0 };'
plant entry_token_not_required "$ENT" 'verifyToken, { required: true, resourceUrl: origin }' 'verifyToken, { required: false, resourceUrl: origin }'
plant entry_scope_check_off "$EX" '  if (!tokenAllowsOperation(auth.scopes, requiredScope, operation)) {' '  if (false) {'
plant entry_rate_limit_off "$EX" '  if (!rateLimit.ok) {' '  if (false) {'
plant entry_audit_not_failing_the_call "$EX" '    return failure("audit_failed", AUDIT_FAILED_MESSAGE);' '    void 0;'
# ---- 14b round 2 (lead's points on the entry route and the audit record) --------------------------------------------------------
plant entry_address_from_request "$ENT" 'withMcpAuth(limitedHandler, verifyToken, { required: true, resourceUrl: origin })' 'withMcpAuth(limitedHandler, verifyToken, { required: true })'
plant entry_address_hard_coded "$ENT" '  const origin = publicOrigin();' '  const origin = "https://ulm.example.com";'
plant entry_body_unlimited "$ENT" 'const text = await readLimitedText(request, BODY_LIMIT_MCP);' 'const text: string | null = await request.text();'
plant entry_limit_skipped "$ENT" '  if (request.method !== "POST") return baseHandler(request);
  const text' '  return baseHandler(request);
  const text'
plant entry_rebuilt_request_drops_auth "$ENT" '  (forwarded as Request & { auth?: unknown }).auth = (request as Request & { auth?: unknown }).auth;' ''
plant entry_counts_tokenless_requests "$ENT" '  if (!carriedToken(request)) return noStore(response);' ''
plant entry_get_open "$ENT" '  if (!connectorEnabled()) return connectorOffResponse();
  return methodNotAllowed();
}
export async function POST' '  if (!connectorEnabled()) return connectorOffResponse();
  return new Response("open", { status: 200 });
}
export async function POST'
plant entry_delete_open "$ENT" '  return methodNotAllowed();
}
' '  return new Response("open", { status: 200 });
}
'
plant audit_unexpected_error_text_kept "$EX" ': UNEXPECTED_ERROR_SUMMARY;' ': (e instanceof Error ? e.message.slice(0, 500) : "Unknown error");'
plant audit_expected_error_unbounded "$EX" '(e as Error).message.slice(0, AUDIT_EXPECTED_ERROR_CHARS)' '(e as Error).message'
plant audit_every_rate_limit_denial "$EX" 'if (code !== "rate_limited" || shouldAuditRateLimitDenial(auth.tokenId)) {' 'if (true) {'
plant audit_rate_limit_never_again "$EX" 'if (last !== undefined && now - last < RATE_LIMIT_AUDIT_WINDOW_MS) return false;' 'if (last !== undefined) return false;'
plant audit_rate_limit_window_never_set "$EX" '  lastRateLimitAudit.set(tokenId, now);
  return true;' '  return true;'
# ---- 14c0: the claim that marks a connector session -------------------------------------------------------------------------------
plant claim_not_in_session "$S" ', [CONNECTOR_SESSION_CLAIM]: true' ''
plant claim_value_false "$S" '[CONNECTOR_SESSION_CLAIM]: true' '[CONNECTOR_SESSION_CLAIM]: false'
plant claim_name_changed "$S" 'export const CONNECTOR_SESSION_CLAIM = "ulm_connector";' 'export const CONNECTOR_SESSION_CLAIM = "ulm_connect";'
# ---- 10. off unless switched on, with a fixed public address -------------------------------------------------------------------
plant switch_not_required "$EN" '  if ((env.ULM_CONNECTOR_ENABLED ?? "").trim() !== "true") return false;' ''
plant switch_any_value "$EN" '.trim() !== "true") return false;' '.trim() === "") return false;'
plant public_address_not_required "$EN" '  return publicOrigin(env) !== null;' '  return true;'
plant legacy_secret_not_required "$EN" '"SUPABASE_LEGACY_JWT_SECRET",
' ''
plant gate_missing_at_token "$RT" "$GATE" ''
plant gate_missing_at_register "$RR" "$GATE" ''
plant gate_missing_at_authorize "$RA" "$GATE" ''
plant gate_missing_at_well_known "$WK" "$GATE" ''
plant origin_http_any_host "$PO" 'if (url.protocol === "https:") return url.origin;' 'if (url.protocol === "https:" || url.protocol === "http:") return url.origin;'
plant origin_loopback_in_production "$PO" ' && env.NODE_ENV !== "production"' ''
plant origin_credentials_allowed "$PO" '  if (url.username || url.password || url.search || url.hash) return null;' ''
plant origin_path_allowed "$PO" '  if (url.pathname !== "/" || raw.replace(/\/+$/, "").includes("/", raw.indexOf("//") + 2)) return null;' ''
plant authorize_trusts_request_origin "$RA" '  return own ? [own] : [];' '  return own ? [own, "https://evil.example.com"] : [];'
plant well_known_uses_request_host "$WK" '  const origin = publicOrigin();
  if (!origin) return connectorOffResponse();' '  const origin = new URL(request.url).origin;'
# ---- 11. the signed session ------------------------------------------------------------------------------------------------------
plant session_issuer_missing "$S" '    .setIssuer(`${url.replace(/\/+$/, "")}/auth/v1`)
' ''
plant session_long_lived "$S" 'export const SESSION_TTL_SECONDS = 5 * 60;' 'export const SESSION_TTL_SECONDS = 24 * 60 * 60;'
plant session_for_other_id "$S" '.setSubject(userId)' '.setSubject("00000000-0000-0000-0000-000000000000")'
plant session_wrong_role "$S" 'role: "authenticated", aud: "authenticated"' 'role: "service_role", aud: "authenticated"'
plant session_secret_in_error "$S" 'throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL environment variable.");' 'throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL environment variable. " + secret);'
plant act_as_signs_unchecked_id "$AA" 'jwt = await mintSessionJwt(verified.userId);' 'jwt = await mintSessionJwt(rawToken);'
# ---- 12. scopes ----------------------------------------------------------------------------------------------------------------------
plant kill_list_scope_back "$T" 'export const MCP_SCOPES = ["read", "write", "jobs"] as const;' 'export const MCP_SCOPES = ["read", "write", "jobs", "kill_list"] as const;'
plant jobs_scope_widened "$T" '  return scopes.includes("jobs") && JOBS_SCOPE_OPERATIONS.has(operation);' '  return scopes.includes("jobs");'
# ---- 13. the proxy and the guards ----------------------------------------------------------------------------------------------
plant open_paths_by_prefix "$RX" 'if (PUBLIC_PAGES.includes(pathname) || PUBLIC_ROUTE_HANDLERS.includes(pathname)) return "public";' 'if (PUBLIC_PAGES.includes(pathname) || PUBLIC_ROUTE_HANDLERS.some((p) => pathname.startsWith(p))) return "public";'
plant oauth_route_dropped_from_list "$RX" '  "/api/mcp/oauth/token",
' ''
plant guard_gate_not_checked "$G" '    if (!CONNECTOR_GATE.test(h.body)) {' '    if (false) {'
plant guard_same_origin_not_checked "$G" '      if (same < 0) problems.push(' '      if (false) problems.push('
plant guard_cookie_session_not_required "$G" '    if (!/\bgetAuthedUser\s*\(/.test(code)) problems.push(' '    if (false) problems.push('
plant guard_signer_import_not_checked "$G" '    if (imports.some(resolves)) problems.push(' '    if (false) problems.push('
plant guard_admin_exception_too_wide "$G" '        if (uses.some((name) => name !== "getUserById")) problems.push(' '        if (false) problems.push('
plant guard_service_role_list_too_wide "$G" '  "/api/mcp",
].map(' '  "/api/mcp",
  "/api/mcp/oauth/x",
].map('

# ---- 14c1b: the function guards file changes nothing but the guard lines (the text comparison in __tests__/connector-function-guards.test.ts) -----
M3=supabase/migrations/20261202000500_connector_function_guards.sql
plant fnfile_body_changed_delete_book "$M3" 'hard_deleted := true;' 'hard_deleted := false;'
plant fnfile_body_changed_complete_session "$M3" 'used_freeze boolean := false;' 'used_freeze boolean := true;'
plant fnfile_body_changed_consume_key_check "$M3" 'v_max constant integer := 10;' 'v_max constant integer := 100;'
plant fnfile_search_path_changed "$M3" "SET search_path TO 'public', 'pg_temp'" "SET search_path TO 'public'"
plant fnfile_definer_dropped "$M3" 'LANGUAGE plpgsql SECURITY DEFINER' 'LANGUAGE plpgsql'
plant fnfile_guard_text_differs "$M3" "'delete_book: not for connector sessions'" "'delete_book: not allowed'"
plant fnfile_guard_not_first "$M3" "begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'ulm_connector', '') = 'true' then
    raise exception 'restore_book: not for connector sessions' using errcode = '42501';
  end if;
  if caller is null then" "begin
  if caller is null then"
plant fnfile_grant_added "$M3" '-- Safe to apply twice (CREATE OR REPLACE).' '-- Safe to apply twice (CREATE OR REPLACE).
grant execute on function public.delete_book(uuid) to anon;'
plant fnfile_extra_function "$M3" '-- Safe to apply twice (CREATE OR REPLACE).' '-- Safe to apply twice (CREATE OR REPLACE).
create or replace function public.book_is_deleted_x() returns integer language sql as $$ select 1 $$;'
plant fnfile_guard_removed_from_one "$M3" "    raise exception 'unpark_ingestion_for_book: not for connector sessions' using errcode = '42501';" "    null;"

echo "unit plants: $n planted, $bad not caught"
[ $bad -eq 0 ]
