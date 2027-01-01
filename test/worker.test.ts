/**
 * Runs the built Worker in Cloudflare's local runtime and connects to it the way real
 * apps do, with the MCP SDK's own sign-in code. Only Google is made up.
 */
import { Client, StreamableHTTPClientTransport, UnauthorizedError } from '@modelcontextprotocol/client';
import { convertV4MiniflareOptions, Miniflare, Response as WorkerResponse } from 'miniflare';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fakeClassroom } from './fake-classroom.ts';
import { call } from './helpers.ts';

const ROOT = join(import.meta.dirname, '..');
const SITE = 'http://localhost:8787';
const APP_CALLBACK = 'https://app.test/callback';
const SCOPES = ['courses', 'announcements', 'student-submissions.me'].map(
  (name) => `https://www.googleapis.com/auth/classroom.${name}.readonly`,
);

const buildFolder = mkdtempSync(join(tmpdir(), 'classroom-mcp-'));
let worker: Miniflare;

/** What the made-up Google answers, and what it was asked. Tests that change an answer change it back. */
const google = {
  grantedScopes: SCOPES,
  refreshError: '' as '' | 'invalid_grant' | 'internal_failure',
  tokenRequests: [] as URLSearchParams[],
  classroomTokens: new Set<string | null>(),
};

const { fetch: classroom } = fakeClassroom([
  { id: '1', name: 'Computer Networks', coursework: [{ id: 'a', title: 'Quiz 1' }] },
]);

async function answerAsGoogle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (url.href === 'https://app.test/client.json') {
    return Response.json({
      client_id: url.href,
      client_name: 'Verified App',
      redirect_uris: [APP_CALLBACK],
      token_endpoint_auth_method: 'none',
    });
  }
  if (url.host === 'classroom.googleapis.com') {
    google.classroomTokens.add(request.headers.get('authorization'));
    return classroom(url);
  }
  assert.equal(url.href, 'https://oauth2.googleapis.com/token');
  const form = new URLSearchParams(await request.text());
  google.tokenRequests.push(form);
  if (form.get('grant_type') === 'refresh_token') {
    if (google.refreshError) return Response.json({ error: google.refreshError }, { status: 400 });
    return Response.json({ access_token: 'google-access-2', expires_in: 3600 });
  }
  return Response.json({
    access_token: 'google-access-1',
    refresh_token: 'google-refresh',
    expires_in: 3600,
    scope: ['openid', ...google.grantedScopes].join(' '),
    id_token: `header.${btoa(JSON.stringify({ sub: '1234567890' }))}.signature`,
  });
}

before(async () => {
  execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run', '--outdir', buildFolder], {
    cwd: ROOT,
    stdio: 'pipe',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  worker = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      rootPath: buildFolder,
      scriptPath: 'worker.js',
      compatibilityDate: '2026-12-01',
      compatibilityFlags: ['global_fetch_strictly_public'],
      kvNamespaces: ['OAUTH_KV'],
      serviceBindings: { ASSETS: (request: Request) => new WorkerResponse(`file for ${new URL(request.url).pathname}`) },
      bindings: { PUBLIC_URL: SITE, GOOGLE_CLIENT_ID: 'our-client', GOOGLE_CLIENT_SECRET: 'our-secret' },
      outboundService: async (request: Request) => {
        const response = await answerAsGoogle(request);
        return new WorkerResponse(await response.text(), { status: response.status, headers: { 'content-type': 'application/json' } });
      },
    }),
  );
  await worker.ready;
});

after(async () => {
  await worker.dispose();
  rmSync(buildFolder, { recursive: true, force: true });
});

/** Sends a request to the Worker, as if it ran at SITE. Redirects are left to the caller. */
async function send(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const body = request.body ? await request.arrayBuffer() : undefined;
  const response = await worker.dispatchFetch(request.url, {
    method: request.method,
    headers: Object.fromEntries(request.headers),
    body,
    redirect: 'manual',
  });
  return response as unknown as Response;
}

/** A student's browser: it keeps cookies, and can press the buttons on our pages. */
class Browser {
  #cookies = new Map<string, string>();

  async open(url: string | URL, form?: Record<string, string>): Promise<Response> {
    const response = await send(url, {
      method: form ? 'POST' : 'GET',
      headers: { cookie: [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ') },
      body: form && new URLSearchParams(form),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(cookie) ?? [];
      if (/max-age=0/i.test(cookie)) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
    return response;
  }

  /** Approves our page and returns the Google address it leads to. */
  async approve(authorizeUrl: URL, decision = 'allow'): Promise<URL> {
    const page = await (await this.open(authorizeUrl)).text();
    const handle = /name="handle" value="([^"]+)"/.exec(page)![1]!;
    const response = await this.open(authorizeUrl, { handle, decision, timeZone: 'Asia/Karachi' });
    assert.equal(response.status, 302, await response.text());
    return new URL(response.headers.get('location')!);
  }

  /** Comes back from Google with an approved sign-in. */
  returnFromGoogle(googleUrl: URL, result: Record<string, string> = { code: 'google-code' }): Promise<Response> {
    const callback = new URL(googleUrl.searchParams.get('redirect_uri')!);
    callback.search = new URLSearchParams({ state: googleUrl.searchParams.get('state')!, ...result }).toString();
    return this.open(callback);
  }
}

/** An AI app that has not signed in yet. `clientMetadataUrl` makes it introduce itself by web address. */
function newApp(clientMetadataUrl?: string) {
  let authorizeUrl: URL | undefined;
  let client: any, tokens: any, discovery: any, verifier: string;
  const authProvider = {
    redirectUrl: APP_CALLBACK,
    clientMetadataUrl,
    clientMetadata: { client_name: 'Test <App>', redirect_uris: [APP_CALLBACK], token_endpoint_auth_method: 'none' },
    clientInformation: () => client,
    saveClientInformation: (value: unknown) => void (client = value),
    tokens: () => tokens,
    saveTokens: (value: unknown) => void (tokens = value),
    redirectToAuthorization: (url: URL) => void (authorizeUrl = url),
    saveCodeVerifier: (value: string) => void (verifier = value),
    codeVerifier: () => verifier,
    saveDiscoveryState: (value: unknown) => void (discovery = value),
    discoveryState: () => discovery,
  };
  const newTransport = () => new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), { authProvider, fetch: send });
  const newClient = () => new Client({ name: 'test', version: '1.0.0' }, { versionNegotiation: { mode: 'auto' } });

  return {
    tokens: () => tokens,
    /** Tries to connect, is refused, and returns the address the student has to open. */
    async startSignIn(): Promise<URL> {
      await assert.rejects(newClient().connect(newTransport()), UnauthorizedError);
      return authorizeUrl!;
    },
    async finishSignIn(redirect: Response) {
      const location = new URL(redirect.headers.get('location')!);
      assert.equal(location.origin + location.pathname, APP_CALLBACK);
      await newTransport().finishAuth(location.searchParams);
    },
    async connect() {
      const connected = newClient();
      await connected.connect(newTransport());
      return connected;
    },
    refresh: () =>
      send(`${SITE}/token`, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: client?.client_id ?? clientMetadataUrl,
          resource: `${SITE}/mcp`,
        }),
      }),
  };
}

async function signedInApp(clientMetadataUrl?: string) {
  const app = newApp(clientMetadataUrl);
  const browser = new Browser();
  const googleUrl = await browser.approve(await app.startSignIn());
  await app.finishSignIn(await browser.returnFromGoogle(googleUrl));
  return app;
}

for (const [kind, metadataUrl] of [['registers itself'], ['has a web address', 'https://app.test/client.json']] as const) {
  test(`an app that ${kind} can connect and use the tools`, async () => {
    const app = await signedInApp(metadataUrl);
    const client = await app.connect();
    const { text } = await call(client, 'list_work');
    assert.match(text, /^Times are Asia\/Karachi\. Now: \w{3} \d{4}-\d\d-\d\d \d\d:\d\d\.\n/);
    assert.match(text, /no due date \| Computer Networks \| Quiz 1 \| to do$/);
    assert.deepEqual([...google.classroomTokens], ['Bearer google-access-1']);
    await client.close();
  });
}

test('the consent page names the app, where access goes, and cannot be framed', async () => {
  const response = await new Browser().open(await newApp().startSignIn());
  const page = await response.text();
  assert.match(page, /Connect Test &#60;App&#62; to Google Classroom\?/);
  assert.match(page, /has not been verified[\s\S]*<strong>app\.test<\/strong>/);
  assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.match(await (await new Browser().open(await newApp('https://app.test/client.json').startSignIn())).text(), /Verified App/);
});

test('Google is asked for read-only access that can be renewed', async () => {
  const { searchParams } = await new Browser().approve(await newApp().startSignIn());
  assert.deepEqual(searchParams.get('scope')!.split(' '), ['openid', ...SCOPES]);
  assert.equal(searchParams.get('access_type'), 'offline');
  assert.equal(searchParams.get('code_challenge_method'), 'S256');
  assert.equal(searchParams.get('redirect_uri'), `${SITE}/google/callback`);
});

test('saying no, here or at Google, sends the student back to the app', async () => {
  const refusedHere = await new Browser().approve(await newApp().startSignIn(), 'deny');
  assert.equal(refusedHere.searchParams.get('error'), 'access_denied');

  const browser = new Browser();
  const googleUrl = await browser.approve(await newApp().startSignIn());
  const refusedThere = await browser.returnFromGoogle(googleUrl, { error: 'access_denied' });
  assert.equal(new URL(refusedThere.headers.get('location')!).searchParams.get('error'), 'access_denied');
});

test('unticked boxes are explained, and trying again works', async () => {
  const app = newApp();
  const browser = new Browser();
  const googleUrl = await browser.approve(await app.startSignIn());
  let page: string;
  try {
    google.grantedScopes = SCOPES.slice(0, 1);
    page = await (await browser.returnFromGoogle(googleUrl)).text();
  } finally {
    google.grantedScopes = SCOPES;
  }
  assert.match(page, /see class announcements<\/li><li>see your own coursework and grades/);
  const retry = new URL(/class="button" href="([^"]+)"/.exec(page)![1]!.replaceAll('&#38;', '&'));
  await app.finishSignIn(await browser.returnFromGoogle(retry));
  assert.ok(app.tokens().access_token);
});

test('a made-up or stolen callback is refused and does not disturb the real sign-in', async () => {
  const app = newApp();
  const browser = new Browser();
  const googleUrl = await browser.approve(await app.startSignIn());

  const forged = await browser.open(`${SITE}/google/callback?state=forged&error=x`);
  assert.equal(forged.status, 400);
  const otherBrowser = await new Browser().returnFromGoogle(googleUrl);
  assert.equal(otherBrowser.status, 400);

  await app.finishSignIn(await browser.returnFromGoogle(googleUrl));
  assert.ok(app.tokens().access_token);
});

test('renewing access also renews it with Google', async () => {
  const app = await signedInApp();
  assert.ok(app.tokens().expires_in <= 3600 - 60, 'expires before the Google token');

  const response = await app.refresh();
  assert.equal(response.status, 200);
  assert.equal(google.tokenRequests.at(-1)!.get('refresh_token'), 'google-refresh');

  const { access_token } = (await response.json()) as { access_token: string };
  google.classroomTokens.clear();
  // Without version negotiation this is an older app, which the same address has to serve.
  const client = new Client({ name: 'test', version: '1.0.0' });
  const requestInit = { headers: { authorization: `Bearer ${access_token}` } };
  await client.connect(new StreamableHTTPClientTransport(new URL(`${SITE}/mcp`), { requestInit, fetch: send }));
  await call(client, 'list_courses');
  assert.deepEqual([...google.classroomTokens], ['Bearer google-access-2']);
  await client.close();
});

test('an outage at Google keeps the connection, but removed access ends it', async () => {
  const app = await signedInApp();
  try {
    google.refreshError = 'internal_failure';
    assert.equal((await app.refresh()).status, 503);
    google.refreshError = '';
    assert.equal((await app.refresh()).status, 200);

    const removed = await signedInApp();
    google.refreshError = 'invalid_grant';
    assert.equal((await removed.refresh()).status, 400);
    google.refreshError = '';
    assert.equal((await removed.refresh()).status, 400, 'the grant is gone for good');
  } finally {
    google.refreshError = '';
  }
});

test('a connection is deleted after 90 days without use', async () => {
  await signedInApp();
  const { keys } = await (await worker.getKVNamespace('OAUTH_KV')).list({ prefix: 'grant:' });
  const latest = Math.max(...keys.map(({ expiration }) => expiration ?? Infinity));
  assert.ok(Math.abs(latest - Date.now() / 1000 - 90 * 86_400) < 60, `expires at ${latest}`);
});

test('only the account number is readable in storage', async () => {
  await signedInApp();
  const storage = await worker.getKVNamespace('OAUTH_KV');
  const { keys } = await storage.list();
  const stored = await Promise.all(keys.map(async ({ name, metadata }) => name + JSON.stringify(metadata) + (await storage.get(name))));
  assert.ok(stored.some((entry) => entry.startsWith('grant:1234567890:')));
  assert.doesNotMatch(stored.join('\n'), /google-access|google-refresh|Karachi/);
});

test('the website is served here, and visitors to an old address are sent here', async () => {
  assert.equal(await (await send(`${SITE}/privacy`)).text(), 'file for /privacy');

  const moved = await send('https://old-address.test/privacy?from=readme');
  assert.equal(moved.status, 308);
  assert.equal(moved.headers.get('location'), `${SITE}/privacy?from=readme`);
});

test('calls without a valid token are refused and pointed to sign-in', async () => {
  for (const headers of [undefined, { authorization: 'Bearer invented' }]) {
    const response = await send(`${SITE}/mcp`, { method: 'POST', headers });
    assert.equal(response.status, 401);
    assert.match(response.headers.get('www-authenticate') ?? '', /oauth-protected-resource\/mcp/);
  }
});
