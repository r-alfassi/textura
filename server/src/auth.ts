import { AuthorizationError, CimdFetchError, authorizationErrorRedirect } from '@cloudflare/workers-oauth-provider';
import { signIn } from './db';
import { SCOPE, type Env, type Props } from './env';
import { googleAuthorizeUrl, googleUser, newVerifier } from './google';
import { consentPage, errorPage, homePage, noAccessPage } from './pages';
import { isWebPath, isWebState, webCallback, webHandler } from './web';

const html = (body: string, status = 200, headers = new Headers()) => {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  return new Response(body, { status, headers });
};

/** Everything outside /mcp: the consent page, the Google round trip, the read-only web view, and a plain home page. */
export const authHandler: ExportedHandler<Env> = {
  async fetch(request, env) {
    const url = new URL(request.url);
    const oauth = env.OAUTH_PROVIDER;
    // The read-only web view handles its own errors and headers.
    if (isWebPath(url.pathname)) return webHandler(request, env);
    // Google's one redirect URI serves both flows; a web sign-in's state starts with "web.".
    if (url.pathname === '/callback' && request.method === 'GET' && isWebState(url.searchParams.get('state'))) {
      return webCallback(request, env);
    }
    try {
      if (url.pathname === '/authorize' && request.method === 'GET') {
        const authRequest = await oauth.parseAuthRequest(request);
        const details = await oauth.describeConsent(authRequest);
        const consent = await oauth.beginConsent(authRequest);
        return html(consentPage(details, consent.handle), 200, consent.headers);
      }

      if (url.pathname === '/authorize' && request.method === 'POST') {
        const form = await request.formData();
        const handle = String(form.get('handle') ?? '');
        if (form.get('decision') !== 'approve') {
          const denied = await oauth.denyConsent(request, handle);
          return new Response(null, { status: 302, headers: denied.headers });
        }
        const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE, 'offline_access'] });
        const verifier = newVerifier();
        const { state, headers } = await oauth.beginUpstream(approved.request, {
          data: { verifier },
          headers: approved.headers,
        });
        headers.set('Location', await googleAuthorizeUrl(env, state, verifier));
        return new Response(null, { status: 302, headers });
      }

      if (url.pathname === '/callback' && request.method === 'GET') {
        const { request: original, data, headers } = await oauth.finishUpstream<{ verifier: string }>(request);
        const code = url.searchParams.get('code');
        if (url.searchParams.get('error') || !code) {
          headers.set('Location', authorizationErrorRedirect(original, 'access_denied'));
          return new Response(null, { status: 302, headers });
        }
        const user = await googleUser(env, code, data.verifier);
        const mine = await signIn(env.DB, user);
        if (mine.length === 0) return html(noAccessPage(user.email), 403, headers);

        const props: Props = { userId: user.sub, email: user.email };
        const { redirectTo } = await oauth.completeAuthorization({
          request: original,
          userId: encodeURIComponent(user.sub),
          metadata: { email: user.email },
          scope: original.scope,
          props,
        });
        headers.set('Location', redirectTo);
        return new Response(null, { status: 302, headers });
      }

      if (url.pathname === '/' && request.method === 'GET') return html(homePage());
      return new Response('Not found', { status: 404 });
    } catch (error) {
      if (error instanceof AuthorizationError && error.redirectTo) {
        return Response.redirect(error.redirectTo, 302);
      }
      if (error instanceof AuthorizationError) return html(errorPage(error.description), 400);
      if (error instanceof CimdFetchError) return html(errorPage('לא הצלחנו לאמת את האפליקציה שמבקשת גישה.'), 400);
      console.error('auth error', error);
      return html(errorPage('ההתחברות לא הושלמה.'), 500);
    }
  },
};
