/**
 * Connecting an AI app to a student's Classroom:
 *
 *   1. The app sends the student to /authorize, where we ask if they trust it.
 *   2. They approve, and we send them to Google.
 *   3. Google sends them back to /google/callback, and we send them back to the app.
 *
 * Google's tokens go into the app's grant, encrypted with a key that only the app
 * holds. The app never sees them, and the server cannot read them between requests.
 */
import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  OAuthError,
  type AuthRequest,
  type OAuthHelpers,
  type TokenExchangeCallbackOptions,
  type TokenExchangeCallbackResult,
} from '@cloudflare/workers-oauth-provider';
import { finishGoogleSignIn, googleConsentUrl, GoogleError, refreshGoogleAccess } from './google.ts';
import { consentPage, missingPermissionsPage, problemPage } from './pages.ts';

export const ACCESS_SCOPE = 'classroom:read';

/** What the server knows about a signed-in student. */
export interface Student {
  googleAccessToken: string;
  googleAccessExpiresAt: number;
  googleRefreshToken: string;
  timeZone: string;
}

/** Kept while the student is away on Google's page. */
interface PendingSignIn {
  codeVerifier: string;
  timeZone: string;
}

/** The OAuth library adds its helpers to the environment. */
export type SignInEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

export async function handleSignIn(request: Request, env: SignInEnv): Promise<Response> {
  try {
    if (new URL(request.url).pathname === '/google/callback') return await finishSignIn(request, env);
    if (request.method === 'POST') return await answerConsent(request, env);
    return await askForConsent(request, env);
  } catch (error) {
    // The library only sets redirectTo once it has checked that the address belongs to the app.
    if (error instanceof AuthorizationError && error.redirectTo) return redirect(error.redirectTo);
    if (error instanceof AuthorizationError) return html(problemPage(error.description), 400);
    if (error instanceof CimdFetchError) return html(problemPage('This app could not be verified.'), 400);
    throw error;
  }
}

async function askForConsent(request: Request, env: SignInEnv): Promise<Response> {
  const appRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
  const app = await env.OAUTH_PROVIDER.describeConsent(appRequest);
  const { handle, headers } = await env.OAUTH_PROVIDER.beginConsent(appRequest);
  return html(consentPage(app, handle), 200, headers);
}

async function answerConsent(request: Request, env: SignInEnv): Promise<Response> {
  const form = await request.formData();
  const handle = String(form.get('handle'));

  if (form.get('decision') !== 'allow') {
    const denied = await env.OAUTH_PROVIDER.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }

  const approved = await env.OAUTH_PROVIDER.approveConsent(request, handle, { scope: [ACCESS_SCOPE] });
  const timeZone = firstValidTimeZone(form.get('timeZone'), request.cf?.timezone);
  const google = await startGoogleSignIn(env, approved.request, timeZone, approved.headers);
  return redirect(google.url, google.headers);
}

async function finishSignIn(request: Request, env: SignInEnv): Promise<Response> {
  const { request: appRequest, data, headers } = await env.OAUTH_PROVIDER.finishUpstream<PendingSignIn>(request);
  const code = new URL(request.url).searchParams.get('code');
  if (!code) return redirect(authorizationErrorRedirect(appRequest, 'access_denied'), headers);

  try {
    const google = await finishGoogleSignIn(env, code, data.codeVerifier);
    if (google.missingPermissions.length > 0) {
      const retry = await startGoogleSignIn(env, appRequest, data.timeZone, headers);
      return html(missingPermissionsPage(google.missingPermissions, retry.url), 200, retry.headers);
    }

    const student: Student = {
      googleAccessToken: google.accessToken,
      googleAccessExpiresAt: google.expiresAt,
      googleRefreshToken: google.refreshToken,
      timeZone: data.timeZone,
    };
    const { redirectTo } = await env.OAUTH_PROVIDER.completeAuthorization({
      request: appRequest,
      userId: google.accountId,
      scope: appRequest.scope,
      metadata: {},
      props: student,
    });
    return redirect(redirectTo, headers);
  } catch (error) {
    if (!(error instanceof GoogleError)) throw error;
    console.error(error.message);
    return redirect(authorizationErrorRedirect(appRequest, 'server_error'), headers);
  }
}

async function startGoogleSignIn(env: SignInEnv, appRequest: AuthRequest, timeZone: string, headers: Headers) {
  const pending: PendingSignIn = { codeVerifier: crypto.randomUUID() + crypto.randomUUID(), timeZone };
  const upstream = await env.OAUTH_PROVIDER.beginUpstream(appRequest, { data: pending, headers });
  return { url: await googleConsentUrl(env, upstream.state, pending.codeVerifier), headers: upstream.headers };
}

/**
 * Runs whenever an app gets or renews its access to this server. The app's token is made
 * to expire just before Google's, so a tool call never finds Google's token expired.
 */
export async function renewAccess(options: TokenExchangeCallbackOptions<Env>): Promise<TokenExchangeCallbackResult> {
  const student = options.props as Student;
  if (options.grantType !== 'refresh_token') {
    return { accessTokenTTL: lifetimeInSeconds(student.googleAccessExpiresAt) };
  }

  try {
    const google = await refreshGoogleAccess(options.env, student.googleRefreshToken);
    return {
      newProps: { ...student, googleAccessToken: google.accessToken, googleAccessExpiresAt: google.expiresAt },
      accessTokenTTL: lifetimeInSeconds(google.expiresAt),
    };
  } catch (error) {
    // The student removed our access, or it lapsed. This error deletes the grant and
    // makes the app ask them to sign in again.
    if (error instanceof GoogleError && error.code === 'invalid_grant') {
      throw new OAuthError('invalid_grant', { description: 'Google access was removed. Sign in again.' });
    }
    throw new OAuthError('temporarily_unavailable', {
      description: 'Google could not be reached. Try again in a moment.',
      statusCode: 503,
    });
  }
}

const SAFETY_MARGIN_SECONDS = 60;
const SHORTEST_LIFETIME_SECONDS = 60;

function lifetimeInSeconds(expiresAt: number): number {
  const secondsLeft = Math.floor((expiresAt - Date.now()) / 1000) - SAFETY_MARGIN_SECONDS;
  return Math.max(secondsLeft, SHORTEST_LIFETIME_SECONDS);
}

function firstValidTimeZone(...candidates: unknown[]): string {
  const isValid = (zone: unknown): zone is string => {
    if (typeof zone !== 'string' || !zone) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  };
  return candidates.find(isValid) ?? 'UTC';
}

function redirect(location: string, headers = new Headers()): Response {
  headers.set('location', location);
  return new Response(null, { status: 302, headers });
}

function html(body: string, status = 200, headers = new Headers()): Response {
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(body, { status, headers });
}
