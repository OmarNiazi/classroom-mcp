/** Google's half of sign-in: its consent page, and trading codes for access. */

const CLASSROOM_SCOPES: Record<string, string> = {
  'https://www.googleapis.com/auth/classroom.courses.readonly': 'see your classes',
  'https://www.googleapis.com/auth/classroom.announcements.readonly': 'see class announcements',
  'https://www.googleapis.com/auth/classroom.student-submissions.me.readonly': 'see your own coursework and grades',
};

/** `openid` only gives an account number, not a name or email. It tells students apart. */
const REQUESTED_SCOPES = ['openid', ...Object.keys(CLASSROOM_SCOPES)];

export interface GoogleAccess {
  accessToken: string;
  /** Milliseconds since 1970, like Date.now(). */
  expiresAt: number;
}

export interface GoogleSignIn extends GoogleAccess {
  accountId: string;
  refreshToken: string;
  /** Plain-English permissions the student left unticked on Google's page. */
  missingPermissions: string[];
}

export class GoogleError extends Error {
  /** Google's own error code, such as `invalid_grant`. */
  readonly code: string;

  constructor(code: string) {
    super(`Google sign-in failed: ${code}`);
    this.code = code;
  }
}

const callbackUrl = (env: Env) => `${env.PUBLIC_URL}/google/callback`;

/** The Google page where the student picks an account and approves access. */
export async function googleConsentUrl(env: Env, state: string, codeVerifier: string): Promise<string> {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: callbackUrl(env),
    response_type: 'code',
    scope: REQUESTED_SCOPES.join(' '),
    state,
    code_challenge: await sha256Base64Url(codeVerifier),
    code_challenge_method: 'S256',
    // Together these make Google return a refresh token every time. Choosing the
    // account matters because most students have a school one and a personal one.
    access_type: 'offline',
    prompt: 'consent select_account',
  }).toString();
  return url.href;
}

/** Trades the code Google sent to our callback for the student's access. */
export async function finishGoogleSignIn(env: Env, code: string, codeVerifier: string): Promise<GoogleSignIn> {
  const tokens = await requestTokens(env, {
    grant_type: 'authorization_code',
    code,
    code_verifier: codeVerifier,
    redirect_uri: callbackUrl(env),
  });
  if (!tokens.refresh_token || !tokens.id_token) throw new GoogleError('incomplete_response');

  const granted = (tokens.scope ?? '').split(' ');
  return {
    ...toAccess(tokens),
    accountId: accountIdFrom(tokens.id_token),
    refreshToken: tokens.refresh_token,
    missingPermissions: Object.entries(CLASSROOM_SCOPES)
      .filter(([scope]) => !granted.includes(scope))
      .map(([, description]) => description),
  };
}

export async function refreshGoogleAccess(env: Env, refreshToken: string): Promise<GoogleAccess> {
  return toAccess(await requestTokens(env, { grant_type: 'refresh_token', refresh_token: refreshToken }));
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  scope?: string;
}

async function requestTokens(env: Env, grant: Record<string, string>): Promise<TokenResponse> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      ...grant,
    }),
  });
  if (!response.ok) {
    const { error } = await response.json<{ error?: string }>().catch(() => ({ error: undefined }));
    throw new GoogleError(error ?? `http_${response.status}`);
  }
  return response.json<TokenResponse>();
}

const toAccess = (tokens: TokenResponse): GoogleAccess => ({
  accessToken: tokens.access_token,
  expiresAt: Date.now() + tokens.expires_in * 1000,
});

/** Reads the ID token without checking its signature: it came straight from Google over HTTPS. */
function accountIdFrom(idToken: string): string {
  const payload = idToken.split('.')[1] ?? '';
  const { sub } = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/'))) as { sub: string };
  return sub;
}

async function sha256Base64Url(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}
