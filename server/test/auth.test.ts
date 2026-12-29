import { afterEach, describe, expect, it, vi } from 'vitest';
import { exports } from 'cloudflare:workers';
import { challengeFor } from '../src/google';
import { seedBusiness, testEnv } from './helpers';

const BASE = 'http://localhost:8787';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const worker = (exports as unknown as { default: { fetch: (r: Request) => Promise<Response> } }).default;
const get = (path: string, init: RequestInit = {}) => worker.fetch(new Request(BASE + path, { redirect: 'manual', ...init }));

function cookiesFrom(res: Response, jar: Map<string, string>) {
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    jar.set(pair.slice(0, i), pair.slice(i + 1));
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

function mockGoogle(user: { sub: string; email: string; email_verified: boolean }) {
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get('code')).toBe('google-code');
      expect(body.get('code_verifier')).toBeTruthy();
      return Response.json({ access_token: 'google-access' });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json({ ...user, name: 'Test' });
    return real(input as never, init);
  });
}

async function signInFlow(googleAccount: { sub: string; email: string; email_verified: boolean }) {
  const reg = await get('/oauth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Claude',
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  expect(reg.status).toBe(201);
  const { client_id } = (await reg.json()) as { client_id: string };

  const verifier = 'v'.repeat(50);
  const params = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: REDIRECT,
    code_challenge: await challengeFor(verifier),
    code_challenge_method: 'S256',
    state: 'client-state',
    scope: 'brand',
    resource: `${BASE}/mcp`,
  });
  const jar = new Map<string, string>();
  const consent = await get(`/authorize?${params}`);
  expect(consent.status).toBe(200);
  const page = await consent.text();
  expect(page).toContain('לתת ל-Claude גישה');
  const handle = page.match(/name="handle" value="([^"]+)"/)![1];
  let cookie = cookiesFrom(consent, jar);

  const approve = await get('/authorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie },
    body: new URLSearchParams({ handle, decision: 'approve' }),
  });
  expect(approve.status).toBe(302);
  const google = new URL(approve.headers.get('Location')!);
  expect(google.origin).toBe('https://accounts.google.com');
  expect(google.searchParams.get('redirect_uri')).toBe(`${BASE}/callback`);
  expect(google.searchParams.get('code_challenge_method')).toBe('S256');
  cookie = cookiesFrom(approve, jar);

  mockGoogle(googleAccount);
  const callback = await get(`/callback?code=google-code&state=${encodeURIComponent(google.searchParams.get('state')!)}`, {
    headers: { Cookie: cookie },
  });
  return { callback, client_id, verifier };
}

describe('sign-in', () => {
  afterEach(() => vi.restoreAllMocks());

  it('publishes metadata and challenges a request without a token', async () => {
    const meta = (await (await get('/.well-known/oauth-authorization-server')).json()) as Record<string, unknown>;
    expect(meta.registration_endpoint).toBe(`${BASE}/oauth/register`);
    expect(meta.client_id_metadata_document_supported).toBe(true);
    const mcp = await get('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(mcp.status).toBe(401);
    expect(mcp.headers.get('WWW-Authenticate')).toContain('resource_metadata');
  });

  it('turns away a Google account that was not invited', async () => {
    const { callback } = await signInFlow({ sub: 'g-1', email: 'stranger@example.com', email_verified: true });
    expect(callback.status).toBe(403);
    expect(await callback.text()).toContain('לא הוזמן');
  });

  it('turns away an unverified Google email', async () => {
    await seedBusiness('gallery', 'The Gallery');
    await testEnv.DB.prepare(`INSERT INTO invites (email, business_id) VALUES ('unverified@example.com', 'gallery')`).run();
    const { callback } = await signInFlow({ sub: 'g-2', email: 'unverified@example.com', email_verified: false });
    expect(callback.status).toBe(500);
  });

  it('signs in an invited account and serves its brand over MCP', async () => {
    await seedBusiness('gallery', 'The Gallery');
    await testEnv.DB.batch([
      testEnv.DB.prepare(`INSERT INTO invites (email, business_id, role) VALUES ('Manager@Example.com', 'gallery', 'editor')`),
      testEnv.DB.prepare(
        `INSERT INTO brand_docs (business_id, kind, slug, title, body) VALUES ('gallery', 'voice', 'main', 'Voice', 'We speak as a family.')`
      ),
    ]);
    const { callback, client_id, verifier } = await signInFlow({ sub: 'g-3', email: 'manager@example.com', email_verified: true });
    expect(callback.status).toBe(302);
    const back = new URL(callback.headers.get('Location')!);
    expect(back.origin + back.pathname).toBe(REDIRECT);
    expect(back.searchParams.get('state')).toBe('client-state');

    const token = await get('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: back.searchParams.get('code')!,
        client_id,
        redirect_uri: REDIRECT,
        code_verifier: verifier,
        resource: `${BASE}/mcp`,
      }),
    });
    expect(token.status).toBe(200);
    const { access_token, refresh_token } = (await token.json()) as { access_token: string; refresh_token?: string };
    expect(refresh_token).toBeTruthy();

    const rpc = (method: string, params: unknown) =>
      get('/mcp', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${access_token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }).then((r) => r.json() as Promise<{ result: { tools?: { name: string }[]; content?: { text: string }[] } }>);

    const tools = await rpc('tools/list', {});
    expect(tools.result.tools!.map((t) => t.name).sort()).toEqual(
      ['add_feedback', 'create_business', 'get_brand_context', 'invite_member', 'list_feedback', 'list_lessons', 'list_my_businesses', 'log_edit', 'save_brand_doc', 'set_lesson_status'].sort()
    );
    const brand = await rpc('tools/call', { name: 'get_brand_context', arguments: {} });
    expect(brand.result.content![0].text).toContain('We speak as a family.');

    const member = await testEnv.DB.prepare(`SELECT role FROM members WHERE user_id = 'g-3'`).first<{ role: string }>();
    expect(member?.role).toBe('editor');
  });
});
