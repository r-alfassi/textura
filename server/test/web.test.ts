import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exports } from 'cloudflare:workers';
import { cookiesFrom, mockGoogle, seedBusiness, seedMember, testEnv } from './helpers';

const BASE = 'http://localhost:8787';
const worker = (exports as unknown as { default: { fetch: (r: Request) => Promise<Response> } }).default;
const get = (path: string, init: RequestInit = {}) => worker.fetch(new Request(BASE + path, { redirect: 'manual', ...init }));

/** The full web sign-in: /app/sign-in, Google (mocked), /callback. Returns the session's Cookie header. */
async function webSignIn(account: { sub: string; email: string }, next?: string) {
  const jar = new Map<string, string>();
  const start = await get(`/app/sign-in${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  expect(start.status).toBe(302);
  const google = new URL(start.headers.get('Location')!);
  expect(google.origin).toBe('https://accounts.google.com');
  expect(google.searchParams.get('redirect_uri')).toBe(`${BASE}/callback`);
  const state = google.searchParams.get('state')!;
  expect(state.startsWith('web.')).toBe(true);
  let cookie = cookiesFrom(start, jar);

  mockGoogle({ ...account, email_verified: true });
  const callback = await get(`/callback?code=google-code&state=${encodeURIComponent(state)}`, { headers: { Cookie: cookie } });
  cookie = cookiesFrom(callback, jar);
  vi.restoreAllMocks();
  return { callback, cookie, state };
}

function expectSecurityHeaders(res: Response) {
  const csp = res.headers.get('Content-Security-Policy')!;
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain('unsafe-inline');
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(res.headers.get('Cache-Control')).toBe('no-store');
}

describe('web view', () => {
  beforeEach(async () => {
    await seedBusiness('web-gallery', 'גלריה ברחוב');
    await seedBusiness('web-bakery', 'Web Bakery');
    await seedMember('w-manager', 'web-manager@example.com', 'web-gallery', 'editor');
    await seedMember('w-baker', 'web-baker@example.com', 'web-bakery', 'owner');
    await testEnv.DB.batch([
      testEnv.DB.prepare(`DELETE FROM brand_docs WHERE business_id IN ('web-gallery', 'web-bakery')`),
      testEnv.DB.prepare(`DELETE FROM feedback WHERE business_id IN ('web-gallery', 'web-bakery')`),
      testEnv.DB.prepare(`DELETE FROM edit_lessons WHERE business_id IN ('web-gallery', 'web-bakery')`),
      testEnv.DB.prepare(
        `INSERT INTO brand_docs (business_id, kind, slug, title, body, source, version, updated_at) VALUES
         ('web-gallery', 'voice', 'main', 'הקול שלנו', 'אנחנו מדברים כמו משפחה.', 'brand folder', 3, '2026-12-20 10:00:00'),
         ('web-gallery', 'method_note', 'discovery', 'Discovery', 'Ask for the photographer.', NULL, 1, '2026-12-21 10:00:00'),
         ('web-gallery', 'example', 'post-1', 'First post', 'An old photo of the street.', NULL, 1, '2026-12-22 10:00:00'),
         ('web-bakery', 'voice', 'main', 'Bakery voice', 'Crusty and warm.', NULL, 1, '2026-12-22 10:00:00')`
      ),
      testEnv.DB.prepare(
        `INSERT INTO feedback (business_id, quote, kind, about) VALUES ('web-gallery', 'אף פעם לא לפתוח בשאלה', 'rule', 'general')`
      ),
      testEnv.DB.prepare(
        `INSERT INTO edit_lessons (business_id, draft_ref, before_text, after_text, lesson, status)
         VALUES ('web-gallery', 'carousel 2026-12-29', 'איך הכול התחיל?', 'ככה הכול התחיל.', 'Prefers a statement opening.', 'confirmed')`
      ),
    ]);
  });
  afterEach(() => vi.restoreAllMocks());

  it('sends a signed-out visitor to sign-in', async () => {
    const list = await get('/app');
    expect(list.status).toBe(302);
    expect(list.headers.get('Location')).toBe('/app/sign-in?next=%2Fapp');
    expectSecurityHeaders(list);

    const brand = await get('/app/b/web-gallery');
    expect(brand.status).toBe(302);
    expect(brand.headers.get('Location')).toBe('/app/sign-in?next=%2Fapp%2Fb%2Fweb-gallery');

    const bogus = await get('/app', { headers: { Cookie: '__Host-brand-web-session=not-a-session' } });
    expect(bogus.status).toBe(302);
  });

  it('starts sign-in with a state bound to a secure cookie', async () => {
    const start = await get('/app/sign-in');
    const cookie = start.headers.getSetCookie().find((c) => c.startsWith('__Host-brand-web-signin='))!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Max-Age=');
  });

  it('refuses a callback whose state was not started in this browser', async () => {
    const start = await get('/app/sign-in');
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
    const forged = await get(`/callback?code=google-code&state=${encodeURIComponent(state)}`);
    expect(forged.status).toBe(400);
    expect(forged.headers.getSetCookie().join(';')).not.toContain('__Host-brand-web-session=');
  });

  it('signs a member in and lists only their brands', async () => {
    const { callback, cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    expect(callback.status).toBe(302);
    expect(callback.headers.get('Location')).toBe('/app');
    const session = callback.headers.getSetCookie().find((c) => c.startsWith('__Host-brand-web-session='))!;
    expect(session).toMatch(/HttpOnly; Secure; SameSite=Lax; Max-Age=\d+/);

    const list = await get('/app', { headers: { Cookie: cookie } });
    expect(list.status).toBe(200);
    expectSecurityHeaders(list);
    const html = await list.text();
    expect(html).toContain('Your brands');
    expect(html).toContain('גלריה ברחוב');
    expect(html).toContain('href="/app/b/web-gallery"');
    expect(html).not.toContain('Web Bakery');
    expect(html).toContain('/app/sign-out');
  });

  it('shows a brand page with documents grouped by kind, feedback, lessons and a scores placeholder', async () => {
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' }, '/app/b/web-gallery');
    const res = await get('/app/b/web-gallery', { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expectSecurityHeaders(res);
    const html = await res.text();

    const kinds = [...html.matchAll(/data-kind="([^"]+)"/g)].map((m) => m[1]);
    expect(kinds).toEqual(['voice', 'audience', 'story', 'example', 'format_note', 'method_note']);
    const voice = html.slice(html.indexOf('data-kind="voice"'), html.indexOf('data-kind="audience"'));
    expect(voice).toContain('<summary dir="auto">הקול שלנו</summary>');
    expect(voice).toContain('<code dir="ltr">main</code>');
    expect(voice).toContain('Source: <span dir="auto">brand folder</span>');
    expect(voice).toContain('Versions: 3');
    expect(voice).toContain('Updated 2026-12-20');
    expect(voice).toContain('<p dir="auto">אנחנו מדברים כמו משפחה.</p>');
    const method = html.slice(html.indexOf('data-kind="method_note"'));
    expect(method).toContain('Ask for the photographer.');

    expect(html).toContain('<blockquote dir="auto">אף פעם לא לפתוח בשאלה</blockquote>');
    expect(html).toContain('Prefers a statement opening.');
    expect(html).toContain('איך הכול התחיל?');
    expect(html).toContain('<section id="scores">');
    expect(html).not.toContain('Crusty');
    expect(html).not.toMatch(/<form|method="post"/i);
  });

  it('shows a kind outside the known list as its own group', async () => {
    // The CHECK constraint allows only known kinds, so render one straight from the grouping helper.
    const { groupDocs } = await import('../src/web');
    const groups = groupDocs([
      { kind: 'voice', slug: 'main', title: 'V', source: null, body: 'b', version: 1, updated_at: '2026-12-01' },
      { kind: 'palette', slug: 'colors', title: 'P', source: null, body: 'b', version: 1, updated_at: '2026-12-01' },
    ]);
    expect(groups.map(([k, d]) => `${k}:${d.length}`)).toEqual([
      'voice:1', 'audience:0', 'story:0', 'example:0', 'format_note:0', 'method_note:0', 'palette:1',
    ]);
  });

  it('returns 404 for a brand the person is not a member of, the same as one that does not exist', async () => {
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const other = await get('/app/b/web-bakery', { headers: { Cookie: cookie } });
    const missing = await get('/app/b/no-such-brand', { headers: { Cookie: cookie } });
    expect(other.status).toBe(404);
    expect(missing.status).toBe(404);
    const otherHtml = await other.text();
    expect(otherHtml).not.toContain('Web Bakery');
    expect(otherHtml).not.toContain('Crusty');
    const noNonce = (h: string) => h.replace(/nonce="[^"]+"/, '');
    expect(noNonce(otherHtml)).toBe(noNonce(await missing.text()));
  });

  it('turns away a Google account with no membership', async () => {
    const { callback } = await webSignIn({ sub: 'w-stranger', email: 'web-stranger@example.com' });
    expect(callback.status).toBe(403);
    expect(callback.headers.getSetCookie().join(';')).not.toContain('__Host-brand-web-session=');
  });

  it('escapes every value from the database', async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare(`UPDATE businesses SET name = '<script>alert(1)</script>' WHERE id = 'web-gallery'`),
      testEnv.DB.prepare(
        `INSERT INTO brand_docs (business_id, kind, slug, title, body, source) VALUES
         ('web-gallery', 'story', 's"><img src=x>', '<b>bold</b>', '<iframe src="https://example.com"></iframe> & more', '"quoted" <src>')`
      ),
      testEnv.DB.prepare(
        `INSERT INTO feedback (business_id, quote, kind, about) VALUES ('web-gallery', '</blockquote><script>x()</script>', 'rule', '<i>about</i>')`
      ),
    ]);
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const list = await (await get('/app', { headers: { Cookie: cookie } })).text();
    expect(list).not.toContain('<script>alert(1)</script>');
    expect(list).toContain('&#60;script&#62;alert(1)&#60;/script&#62;');

    const html = await (await get('/app/b/web-gallery', { headers: { Cookie: cookie } })).text();
    expect(html).not.toMatch(/<script|<iframe|<img|<b>bold|<i>about/);
    expect(html).toContain('&#60;iframe src=&#34;https://example.com&#34;&#62;&#60;/iframe&#62; &#38; more');
    expect(html).toContain('&#60;/blockquote&#62;&#60;script&#62;x()&#60;/script&#62;');
    expect(html).toContain('s&#34;&#62;&#60;img src=x&#62;');
  });

  it('renders the markdown of brand documents', async () => {
    await testEnv.DB.prepare(
      `INSERT INTO brand_docs (business_id, kind, slug, title, body) VALUES
       ('web-gallery', 'method_note', 'md-check', 'Rules', '## Hard rules\n\n1. **No** posture?\n2. One idea?\n\n<b>raw</b>')`
    ).run();
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const html = await (await get('/app/b/web-gallery', { headers: { Cookie: cookie } })).text();
    expect(html).toContain('<h4 dir="auto">Hard rules</h4>');
    expect(html).toContain('<ol dir="auto"><li><strong>No</strong> posture?</li><li>One idea?</li></ol>');
    expect(html).toContain('&#60;b&#62;raw&#60;/b&#62;');
    expect(html).not.toContain('<b>raw');
  });

  it('serves no POST, PUT, PATCH or DELETE under /app', async () => {
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      for (const path of ['/app', '/app/b/web-gallery', '/app/sign-in', '/app/sign-out', '/app/b/web-gallery/scores']) {
        const res = await get(path, { method, headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: method === 'DELETE' ? undefined : 'x=1' });
        expect(res.status, `${method} ${path}`).toBe(405);
        expect(res.headers.get('Allow')).toBe('GET');
      }
    }
    const doc = await testEnv.DB.prepare(`SELECT body FROM brand_docs WHERE business_id = 'web-gallery' AND slug = 'main'`).first();
    expect(doc).toEqual({ body: 'אנחנו מדברים כמו משפחה.' });
  });

  it('signs out and ends the session', async () => {
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const out = await get('/app/sign-out', { headers: { Cookie: cookie } });
    expect(out.status).toBe(200);
    expect(out.headers.getSetCookie().join(';')).toContain('__Host-brand-web-session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
    const after = await get('/app', { headers: { Cookie: cookie } });
    expect(after.status).toBe(302);
  });

  it('loses access at once when the membership is removed', async () => {
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    await testEnv.DB.prepare(`DELETE FROM members WHERE user_id = 'w-manager' AND business_id = 'web-gallery'`).run();
    const res = await get('/app/b/web-gallery', { headers: { Cookie: cookie } });
    expect(res.status).toBe(404);
  });

  it('keeps the MCP sign-in and home page working', async () => {
    expect((await get('/')).status).toBe(200);
    const mcp = await get('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(mcp.status).toBe(401);
  });
});
