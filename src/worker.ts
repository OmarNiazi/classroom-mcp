/** Entry point. Checks who is calling, then hands over to the MCP server or the sign-in pages. */
import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { env } from 'cloudflare:workers';
import { handleMcp } from './mcp.ts';
import { ACCESS_SCOPE, handleSignIn, renewAccess, type SignInEnv, type Student } from './sign-in.ts';

const NINETY_DAYS = 90 * 24 * 60 * 60;

const server = new OAuthProvider<Env>({
  // Only reached with a valid token, so ctx.props is always a signed-in student.
  apiRoute: '/mcp',
  apiHandler: {
    fetch: (request, _env, ctx) => handleMcp(request, ctx.props as Student),
  },
  defaultHandler: {
    fetch(request, env) {
      const { pathname } = new URL(request.url);
      if (pathname === '/authorize' || pathname === '/google/callback') return handleSignIn(request, env as SignInEnv);
      return env.ASSETS.fetch(request);
    },
  },

  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  resourceMetadata: { resource: `${env.PUBLIC_URL}/mcp`, resource_name: 'Google Classroom' },
  scopesSupported: [ACCESS_SCOPE],
  requiredScopes: [ACCESS_SCOPE],

  // The two ways an app can introduce itself. Newer apps use the first, older ones the second.
  clientIdMetadataDocumentEnabled: true,
  clientRegistrationEndpoint: '/register',

  // A connection lasts as long as it is used, and is deleted after 90 idle days.
  // The first covers a new connection, and the second starts over at each renewal.
  refreshTokenTTL: NINETY_DAYS,
  refreshTokenIdleTTL: NINETY_DAYS,
  tokenExchangeCallback: renewAccess,
});

export default {
  fetch(request, env, ctx) {
    const { origin, pathname, search } = new URL(request.url);
    if (origin !== env.PUBLIC_URL) return Response.redirect(env.PUBLIC_URL + pathname + search, 308);
    return server.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
