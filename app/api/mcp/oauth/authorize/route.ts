import { NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/supabase/auth";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { getOAuthClient, mintAuthorizationCode, parseScopeParam } from "@/lib/mcp/oauth";
import { renderConsentPage, renderErrorPage, renderLoginRequiredPage } from "@/lib/mcp/authorize-page";
import type { McpScope } from "@/lib/mcp/tokens";
import { publicOrigin } from "@/lib/mcp/public-origin";
import { BODY_LIMIT_AUTHORIZE, NO_STORE, readLimitedText } from "@/lib/mcp/http-safety";
import { connectorEnabled, connectorOffResponse } from "@/lib/mcp/enabled";
import { authorizeReturnPath, isAllowedResource, isSameOriginRequest } from "@/lib/mcp/authorize-guards";
import { noteAuthFailure, tooManyAuthFailuresResponse } from "@/lib/mcp/auth-failure-limit";

/**
 * RFC 6749 sec 4.1 authorization endpoint, with a MANDATORY consent step —
 * see lib/mcp/authorize-page.ts's header for exactly why that step is not
 * optional, even though this app has exactly one user forever.
 *
 * "No login screen, no consent screen for a second user who doesn't exist"
 * (PROGRAM-PLAN.md's original framing) survives HALF true after the R2
 * red-team: no *login* screen beyond ULM's own existing one (this route
 * checks the session ULM already has — a plain cookie, nothing new), but
 * a confirmation step DOES exist, because "which user" was never the
 * question a consent screen answers here — "does this look like the app you
 * meant to connect" is, and DCR's public /register endpoint means that
 * question can be asked by a stranger, not just by Claude.
 *
 * SIGN-IN RETURNS HERE (P4-13). An unauthenticated visitor gets a "sign in
 * first" page linking to /login?next=<this authorize URL>; app/login honours
 * a same-origin `next` (lib/auth/safe-next.ts), so the connector flow resumes
 * instead of dumping the user on Home. (This app is multi-tenant: the
 * signed-out branch is a normal first-connect case, not a rare one.)
 *
 * ALSO P4-13:
 *   - an omitted `scope` means READ only (was read+write); a client that wants
 *     to write must ask, and the consent page lists exactly what is requested.
 *   - `resource` (RFC 8707), if present, must be this server's /api/mcp.
 *   - the consent POST must carry a same-origin Origin (or Referer).
 */

/** Our own origin: the ONE fixed public address from settings (never a request header, never the request's own address). */
function ownOrigins(): string[] {
  const own = publicOrigin();
  return own ? [own] : [];
}

interface ResolvedAuthorize {
  clientId: string;
  clientName: string | null;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string | null;
  resource: string | null;
  scopes: McpScope[];
  accountEmail: string | null;
}

type ResolveResult =
  | { stage: "client_error"; message: string }
  | { stage: "needs_login" }
  | { stage: "ready"; resolved: ResolvedAuthorize };

/**
 * Shared by GET (render the consent page) and POST (act on the decision) —
 * both need the identical validation, and re-running it on POST rather than
 * trusting the hidden form fields blindly is what makes the POST handler
 * correct even against a tampered form submission.
 */
async function resolveAuthorizeRequest(params: URLSearchParams, origins: string[]): Promise<ResolveResult> {
  const clientId = params.get("client_id");
  const redirectUriParam = params.get("redirect_uri");
  const responseType = params.get("response_type");
  const codeChallenge = params.get("code_challenge");
  const codeChallengeMethod = params.get("code_challenge_method");
  const state = params.get("state");
  const resource = params.get("resource");
  const scopeParam = params.get("scope");

  if (!clientId) return { stage: "client_error", message: "Missing client_id." };
  if (!redirectUriParam) return { stage: "client_error", message: "Missing redirect_uri." };

  const serviceClient = createServiceRoleClient();
  const client = await getOAuthClient(serviceClient, clientId);
  if (!client) return { stage: "client_error", message: "Unknown client_id. Register the client before authorizing it." };

  // Exact string match, never a prefix/host comparison — see RFC 6749 sec
  // 3.1.2.3 and lib/mcp/oauth.ts's isValidRedirectUri, which only governs
  // what CAN be registered, not what's presented at authorize time.
  if (!client.redirect_uris.includes(redirectUriParam)) {
    return { stage: "client_error", message: "redirect_uri does not match any URI registered for this client." };
  }

  // From here on, redirectUriParam is a value this client registered for
  // itself — safe to redirect errors to, per RFC 6749 sec 4.1.2.1.
  if (responseType !== "code") {
    return { stage: "client_error", message: "Only response_type=code is supported." };
  }
  if (codeChallengeMethod !== "S256" || !codeChallenge) {
    return { stage: "client_error", message: "PKCE with code_challenge_method=S256 is required." };
  }
  const parsedScopes = parseScopeParam(scopeParam);
  if (parsedScopes === null) {
    return { stage: "client_error", message: "The app asked for a permission ULM does not have." };
  }
  // P4-13: omitted scope = read only. Write access has to be asked for explicitly.
  const scopes: McpScope[] = parsedScopes.length > 0 ? parsedScopes : ["read"];
  if (!isAllowedResource(resource, origins)) {
    return { stage: "client_error", message: "The requested resource is not this server's connector address." };
  }

  const user = await getAuthedUser();
  if (!user) return { stage: "needs_login" };

  return {
    stage: "ready",
    resolved: {
      clientId,
      clientName: client.client_name,
      redirectUri: redirectUriParam,
      codeChallenge,
      codeChallengeMethod,
      state,
      resource,
      scopes,
      accountEmail: user.email ?? null,
    },
  };
}

/** /login?next=<the GET authorize URL for these params> -- sign-in returns straight back to the consent screen. */
function loginUrlFor(params: URLSearchParams): string {
  return `/login?next=${encodeURIComponent(authorizeReturnPath(params))}`;
}

function redirectWithError(redirectUri: string, state: string | null, error: string, description: string): Response {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  url.searchParams.set("error_description", description);
  if (state) url.searchParams.set("state", state);
  return noStoreRedirect(url);
}

/** A redirect that is never cached (it can carry a code). */
function noStoreRedirect(url: URL): Response {
  const response = NextResponse.redirect(url.toString(), 302);
  for (const [k, v] of Object.entries(NO_STORE)) response.headers.set(k, v);
  return response;
}

function html(body: string, status = 200): Response {
  return new NextResponse(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE } });
}

/**
 * P4-14: a "client_error" page (bad/missing client_id, unknown client,
 * redirect_uri mismatch) is exactly the shape a client guessing at
 * credentials produces, so it consumes a per-IP auth-failure bucket like
 * every other credential-failure path; over the limit it becomes 429.
 */
async function clientErrorResponse(request: Request, message: string): Promise<Response> {
  const verdict = await noteAuthFailure(createServiceRoleClient(), request);
  if (verdict.limited) return tooManyAuthFailuresResponse(verdict.retryAfterSeconds);
  return html(renderErrorPage(message), 400);
}

/** The longest address (query included) the consent page will read; every real request is far shorter. */
const MAX_AUTHORIZE_URL_LENGTH = 8192;

export async function GET(request: Request) {
  if (!connectorEnabled()) return connectorOffResponse();
  if (request.url.length > MAX_AUTHORIZE_URL_LENGTH) return html(renderErrorPage("This sign-in link is too long."), 414);
  const { searchParams } = new URL(request.url);
  const result = await resolveAuthorizeRequest(searchParams, ownOrigins());

  switch (result.stage) {
    case "client_error":
      return clientErrorResponse(request, result.message);
    case "needs_login":
      return html(renderLoginRequiredPage(loginUrlFor(searchParams)));
    case "ready": {
      const r = result.resolved;
      const hiddenFields: Record<string, string> = {
        client_id: r.clientId,
        redirect_uri: r.redirectUri,
        response_type: "code",
        code_challenge: r.codeChallenge,
        code_challenge_method: r.codeChallengeMethod,
        scope: r.scopes.join(" "),
      };
      if (r.state) hiddenFields.state = r.state;
      if (r.resource) hiddenFields.resource = r.resource;
      return html(
        renderConsentPage({
          clientName: r.clientName,
          clientId: r.clientId,
          redirectUri: r.redirectUri,
          scopes: r.scopes,
          accountEmail: r.accountEmail,
          hiddenFields,
          formAction: "/api/mcp/oauth/authorize",
        })
      );
    }
  }
}

export async function POST(request: Request) {
  if (!connectorEnabled()) return connectorOffResponse();
  // P4-13: refuse a consent decision that didn't come from our own page,
  // before reading the form or touching the session.
  const origins = ownOrigins();
  if (!isSameOriginRequest(request.headers, origins)) {
    return html(renderErrorPage("This request didn't come from the ULM consent screen. Start the connection again from your app."), 403);
  }

  // The body is cut off at a limit BEFORE it is parsed (a consent form is a handful of short fields).
  const text = await readLimitedText(request, BODY_LIMIT_AUTHORIZE);
  if (text === null) return html(renderErrorPage("That request is too large. Start the connection again from your app."), 413);
  const params = new URLSearchParams(text);
  const form = params;

  const result = await resolveAuthorizeRequest(params, origins);

  switch (result.stage) {
    case "client_error":
      return clientErrorResponse(request, result.message);
    case "needs_login":
      // The session that rendered the GET consent page has gone away
      // between then and now (e.g. it expired mid-decision) — never mint a
      // code without re-confirming a live session immediately beforehand.
      return html(renderLoginRequiredPage(loginUrlFor(params)));
    case "ready": {
      const r = result.resolved;
      const decision = form.get("decision");

      if (decision === "deny") {
        return redirectWithError(r.redirectUri, r.state, "access_denied", "The user denied the request.");
      }
      if (decision !== "allow") {
        return html(renderErrorPage("Missing or invalid decision."), 400);
      }

      const user = await getAuthedUser();
      if (!user) return html(renderLoginRequiredPage(loginUrlFor(params)));

      const supabase = await createClient();
      const mintResult = await mintAuthorizationCode(supabase, {
        clientId: r.clientId,
        userId: user.id,
        redirectUri: r.redirectUri,
        codeChallenge: r.codeChallenge,
        codeChallengeMethod: r.codeChallengeMethod,
        resource: r.resource,
        scopes: r.scopes,
      });
      if (!mintResult.ok) {
        return redirectWithError(r.redirectUri, r.state, "server_error", mintResult.message);
      }

      const url = new URL(r.redirectUri);
      url.searchParams.set("code", mintResult.code);
      if (r.state) url.searchParams.set("state", r.state);
      return noStoreRedirect(url);
    }
  }
}
