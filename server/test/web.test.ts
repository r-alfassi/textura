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
      testEnv.DB.prepare(`UPDATE businesses SET language = 'he', instagram = NULL WHERE id IN ('web-gallery', 'web-bakery')`),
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

  it('refuses a callback whose state was not started in this browser, and offers a next step', async () => {
    const start = await get('/app/sign-in');
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
    const forged = await get(`/callback?code=google-code&state=${encodeURIComponent(state)}`);
    expect(forged.status).toBe(400);
    expect(forged.headers.getSetCookie().join(';')).not.toContain('__Host-brand-web-session=');
    const html = await forged.text();
    expect(html).toContain('Your sign-in timed out or opened in another browser.');
    expect(html).toContain('<a href="/app/sign-in">Sign in</a>');
    expect(html).toContain('<title>Sign-in didn&#39;t finish · Textura</title>');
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
    // Name, role and document count; no raw id.
    expect(html).toContain('<p class="meta"><span>Editor</span><span>3 documents</span></p>');
    expect(html).not.toMatch(/<code[^>]*>web-gallery/);
    expect(html).not.toContain('Your role:');
    expect(html).toContain('<title>Your brands · Textura</title>');
    expect(html).toContain('<a class="home" href="/app">Textura</a>');
  });

  it('shows a brand page with documents grouped by kind, notes and lessons, and no scores yet', async () => {
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' }, '/app/b/web-gallery');
    const res = await get('/app/b/web-gallery', { headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    expectSecurityHeaders(res);
    const html = await res.text();

    // Only kinds with documents get a section, under a bare heading; the rest share one muted line.
    const kinds = [...html.matchAll(/data-kind="([^"]+)"/g)].map((m) => m[1]);
    expect(kinds).toEqual(['voice', 'example', 'method_note']);
    expect(html).toContain('<p class="muted not-added">Not added yet: Readers, Story, Channel formats</p>');
    expect(html).not.toMatch(/\(\d+\)/);
    expect(html).not.toContain('None yet');
    expect(html).toContain('<h3>Voice</h3>\n<details class="card">');
    expect(html).not.toContain('class="intro"');

    // Every card starts closed, Voice included, and its summary holds only the title.
    expect(html).not.toMatch(/<details[^>]*\sopen/);
    const summaries = [...html.matchAll(/<details class="card">\n<summary([^>]*)>([\s\S]*?)<\/summary>/g)];
    expect(summaries).toHaveLength(3);
    for (const [, attrs, inner] of summaries) {
      expect(attrs).toBe(' dir="auto"');
      expect(inner).toMatch(/^<h4( lang="(he|en)")?>[^<]*<\/h4>$/);
    }
    expect(html).not.toContain('class="preview"');
    expect(html).not.toContain('class="updated"');

    const voice = html.slice(html.indexOf('data-kind="voice"'), html.indexOf('data-kind="example"'));
    expect(voice).toContain('<summary dir="auto"><h4 lang="he">הקול שלנו</h4></summary>');
    expect(voice).toContain('<div class="text" lang="he"><p dir="auto">אנחנו מדברים כמו משפחה.</p></div>');
    // Source, version and date sit at the end, in a collapsed "Where this came from"; no slug anywhere.
    const prov = voice.slice(voice.indexOf('<details class="prov">'));
    expect(prov).toBe(
      '<details class="prov"><summary>Where this came from</summary><p>Source: <span dir="auto" lang="en">brand folder</span></p><p>Version 3</p><p>Updated 20 Dec 2026</p></details>\n</details>\n</section>\n<section class="kind" '
    );
    expect(voice.indexOf('<details class="prov">')).toBeGreaterThan(voice.indexOf('<div class="text"'));
    expect(html).not.toContain('Slug');
    expect(html).not.toContain('Versions:');
    expect(html).not.toContain('<code dir="ltr">main</code>');

    const examples = html.slice(html.indexOf('data-kind="example"'), html.indexOf('data-kind="method_note"'));
    expect(examples).toContain('<p>Updated 22 Dec 2026</p>');
    expect(examples).not.toContain('Source:');
    const method = html.slice(html.indexOf('data-kind="method_note"'));
    expect(method).toContain('<h3>Writing rules</h3>');
    expect(method).toContain('Ask for the photographer.');

    // Neutral section names and a plain header: role as text, no chips, no top strip.
    expect(html).toContain('<h2>Brand documents</h2>');
    expect(html).toContain('<h2>Notes</h2>');
    expect(html).toContain('<h2>Lessons</h2>');
    expect(html).not.toMatch(/Method notes|Format notes|Lessons from edits|Brand server|Feedback<|Textura knows|Your notes|learned from your/);
    expect(html).not.toMatch(/\b[Yy]ou(r)?\b/);
    expect(html).toContain('<h1 dir="auto" lang="he">גלריה ברחוב</h1>\n<p class="meta"><span>Role: Editor</span></p>');
    expect(html).not.toMatch(/class="chips?"|Writes in|class="strip"/);
    expect(html).not.toMatch(/Id: |Language: |Your role: /);
    expect(html).toContain('<title>גלריה ברחוב · Textura</title>');
    expect(html).toContain('<p class="back"><a href="/app">All brands</a></p>');

    // One plain, non-sticky line of links to the sections that have content.
    expect(html).toContain(
      '<nav class="toc" aria-label="On this page"><a href="#docs">Brand documents</a><a href="#feedback">Notes</a><a href="#lessons">Lessons</a></nav>'
    );
    expect(html).not.toContain('sticky');
    expect(html).toContain('<a class="skip" href="#main">Skip to main content</a>');
    expect(html).toContain('<main id="main">');

    // Light theme only, in the neutral palette: no dark mode, no warm accent.
    expect(html).not.toContain('prefers-color-scheme');
    expect(html).not.toContain('light dark');
    expect(html).toContain('color-scheme: light;');
    expect(html).not.toMatch(/#9A3B26|#F7F5F0|#EFEBE3/i);

    // Notes: date and scope in words, no id or raw kind, status only when not in use.
    const notes = html.slice(html.indexOf('<section id="feedback">'), html.indexOf('<section id="lessons">'));
    expect(notes).toContain('<blockquote dir="auto" lang="he">אף פעם לא לפתוח בשאלה</blockquote>');
    expect(notes).toMatch(/<span>Noted \d{1,2} [A-Z][a-z]{2} \d{4}<\/span><span>For all writing<\/span><\/p>/);
    expect(notes).toContain('About: <span dir="auto" lang="en">general</span>');
    expect(notes).not.toMatch(/#\d|>rule<|>active<|Applies to/);

    // Lessons: times seen in words, no id, no status while confirmed.
    const lessons = html.slice(html.indexOf('<section id="lessons">'));
    expect(lessons).toContain('Prefers a statement opening.');
    expect(lessons).toContain('<span>Seen in 1 draft</span>');
    expect(lessons).not.toMatch(/#\d|confirmed/);
    expect(lessons).toContain('<div class="text" lang="he"><p dir="auto" class="plain">איך הכול התחיל?</p></div>');

    // Scores stay hidden until they have data.
    expect(html).not.toContain('id="scores"');
    expect(html).not.toContain('#scores');
    expect(html).not.toContain('Crusty');
    expect(html).not.toMatch(/<form|method="post"/i);
  });

  it('never skips a heading level on a brand page', async () => {
    await testEnv.DB.prepare(
      `INSERT INTO brand_docs (business_id, kind, slug, title, body) VALUES
       ('web-gallery', 'story', 'deep', 'Deep', '### Starts deep\n\n# Top\n\n#### Far below\n\n> ## In a quote')`
    ).run();
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const html = await (await get('/app/b/web-gallery', { headers: { Cookie: cookie } })).text();
    const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]));
    expect(levels[0]).toBe(1);
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    levels.forEach((level, i) => {
      if (i > 0) expect(level, `heading ${i}: ${levels.join(',')}`).toBeLessThanOrEqual(levels[i - 1] + 1);
    });
    expect(levels).toContain(5);
    expect(Math.max(...levels)).toBeLessThanOrEqual(6);
    // h1 brand, h2 sections, h3 kinds, h4 card titles.
    expect(html).toMatch(/<h3>Story<\/h3>[\s\S]*?<summary dir="auto"><h4 lang="en">Deep<\/h4><\/summary>/);

    const list = await (await get('/app', { headers: { Cookie: cookie } })).text();
    expect([...list.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]))).toEqual([1, 2]);
  });

  it('drops a leading heading that repeats the title and a leading Source line, and keeps that source', async () => {
    await testEnv.DB.prepare(
      `INSERT INTO brand_docs (business_id, kind, slug, title, body, source) VALUES
       ('web-gallery', 'audience', 'locals', 'The locals', '# "The Locals"\n\nSource: our survey, Dec 2026.\n\nPeople who walk the street every day. They know it.', NULL)`
    ).run();
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const html = await (await get('/app/b/web-gallery', { headers: { Cookie: cookie } })).text();
    const card = html.slice(html.indexOf('data-kind="audience"'), html.indexOf('data-kind="example"'));
    expect(card).toContain('<h3>Readers</h3>\n<details class="card">');
    expect(card).toContain('<summary dir="auto"><h4 lang="en">The locals</h4></summary>\n<div class="text" lang="en"><p dir="auto">People who walk the street every day. They know it.</p></div>');
    expect(card).not.toMatch(/<h[5-6][^>]*>.*The Locals/);
    expect(card.match(/Source:/g)).toHaveLength(1);
    expect(card).toContain('<details class="prov"><summary>Where this came from</summary><p>Source: <span dir="auto" lang="en">our survey, Dec 2026.</span></p>');
    expect(card).not.toContain('class="caveat"');
  });

  it("keeps the sentences of Voice's Source paragraph that are not the source visible", async () => {
    // The real Voice pattern: a stored source, and a body that opens with its own Source paragraph.
    const body =
      "# Roey's voice\n\nSource: voice/main.md in the brand repo, decided by the owner on Dec 12 2026, a LinkedIn post (Dec 3 2025) and a cover letter (Dec 8 2025), and the decisions on the Dec 29 2026 call. The voice describes patterns. It holds no lines to copy.\n\n**Pillars**\n\n1. **Thinking out loud with peers, not teaching.**";
    const source =
      'Brand draft (rev 22, Dec 29 2026), approved by the owner in writing on Dec 29 2026. Built from voice/main.md in the brand repo (Dec 12 2026) and the decisions on the Dec 29 2026 call.';
    await testEnv.DB.batch([
      testEnv.DB.prepare(`DELETE FROM brand_docs WHERE business_id = 'web-bakery'`),
      testEnv.DB.prepare(`INSERT INTO brand_docs (business_id, kind, slug, title, body, source) VALUES ('web-bakery', 'voice', 'roey', ?1, ?2, ?3)`).bind(
        "Roey's voice",
        body,
        source
      ),
    ]);
    const { cookie } = await webSignIn({ sub: 'w-baker', email: 'web-baker@example.com' });
    const html = await (await get('/app/b/web-bakery', { headers: { Cookie: cookie } })).text();
    const card = html.slice(html.indexOf('<details class="card">'), html.indexOf('</section>'));
    // Visible, inside the card body and before the content, outside the fold.
    expect(card).toContain(
      '</summary>\n<p class="caveat" dir="auto" lang="en">The voice describes patterns. It holds no lines to copy.</p>\n<div class="text" lang="en"><p dir="auto"><strong>Pillars</strong></p>'
    );
    const fold = card.slice(card.indexOf('<details class="prov">'));
    expect(fold).not.toContain('The voice describes patterns');
    // Both sources stay, in the fold: the stored one, its "Built from" sentence, and the document's own line.
    expect(fold).toContain('<p>Source: <span dir="auto" lang="en">Brand draft (rev 22, Dec 29 2026), approved by the owner in writing on Dec 29 2026. Built from voice/main.md');
    expect(fold).toContain('<p>In the document: <span dir="auto" lang="en">voice/main.md in the brand repo, decided by the owner on Dec 12 2026,');
    expect(card).not.toMatch(/<h[4-6][^>]*>Roey&#39;s voice<\/h[4-6]>[\s\S]*<h[4-6][^>]*>Roey&#39;s voice/);
  });

  it('keeps caveats in a stored source visible and folds away only where it came from', async () => {
    await testEnv.DB.prepare(
      `INSERT INTO brand_docs (business_id, kind, slug, title, body, source) VALUES
       ('web-gallery', 'story', 'interview', 'Interview statements', '> right now - a strategist', ?1)`
    )
      .bind(
        'brand/interview.md in the repo: direct statements from Nov 8 2026, as written. Interview evidence, not accepted brand conclusions or public copy. Name the client only when the owner names it for a piece.'
      )
      .run();
    await testEnv.DB.prepare(
      `INSERT INTO brand_docs (business_id, kind, slug, title, body, source) VALUES
       ('web-gallery', 'example', 'post-2', 'A post', 'Ok, it is time.', 'LinkedIn post, Dec 3 2025. Paragraph breaks are a best guess.')`
    ).run();
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const html = await (await get('/app/b/web-gallery', { headers: { Cookie: cookie } })).text();
    const story = html.slice(html.indexOf('data-kind="story"'), html.indexOf('data-kind="example"'));
    expect(story).toContain(
      '<summary dir="auto"><h4 lang="en">Interview statements</h4></summary>\n<p class="caveat" dir="auto" lang="en">Interview evidence, not accepted brand conclusions or public copy. Name the client only when the owner names it for a piece.</p>\n<div class="text"'
    );
    expect(story).toContain(
      '<details class="prov"><summary>Where this came from</summary><p>Source: <span dir="auto" lang="en">brand/interview.md in the repo: direct statements from Nov 8 2026, as written.</span></p>'
    );
    expect(story.slice(story.indexOf('class="prov"'))).not.toContain('Interview evidence');
    const examples = html.slice(html.indexOf('data-kind="example"'), html.indexOf('data-kind="method_note"'));
    expect(examples).toContain('<p class="caveat" dir="auto" lang="en">Paragraph breaks are a best guess.</p>');
  });

  it('shows role and Instagram as plain text, status words for notes and lessons not in use, and the empty states', async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare(`UPDATE businesses SET language = 'en', instagram = '@webbakery' WHERE id = 'web-bakery'`),
      testEnv.DB.prepare(
        `INSERT INTO feedback (business_id, quote, kind, about, applies_to, status) VALUES
         ('web-bakery', 'Less flour talk', 'preference', 'captions', 'carousel,reel', 'replaced')`
      ),
      testEnv.DB.prepare(
        `INSERT INTO edit_lessons (business_id, draft_ref, before_text, after_text, lesson, status, times_seen)
         VALUES ('web-bakery', 'reel 1', 'a', 'b', 'Shorter hooks.', 'hypothesis', 3)`
      ),
    ]);
    const { cookie } = await webSignIn({ sub: 'w-baker', email: 'web-baker@example.com' });
    const html = await (await get('/app/b/web-bakery', { headers: { Cookie: cookie } })).text();
    expect(html).toContain('<p class="meta"><span>Role: Owner</span><span>Instagram <span dir="ltr">@webbakery</span></span></p>');
    expect(html).not.toMatch(/Writes in|class="chip/);
    expect(html).toContain('<span>For carousel, reel</span><span>Replaced by a newer note</span>');
    expect(html).toContain('<span>Seen in 3 drafts</span>');
    expect(html).toContain('<span>Not confirmed yet</span>');

    await testEnv.DB.batch([
      testEnv.DB.prepare(`DELETE FROM feedback WHERE business_id = 'web-bakery'`),
      testEnv.DB.prepare(`DELETE FROM edit_lessons WHERE business_id = 'web-bakery'`),
      testEnv.DB.prepare(`UPDATE businesses SET language = 'fr' WHERE id = 'web-bakery'`),
    ]);
    const empty = await (await get('/app/b/web-bakery', { headers: { Cookie: cookie } })).text();
    expect(empty).toContain('<p class="muted">No notes yet. Feedback on drafts shows up here.</p>');
    expect(empty).toContain('<p class="muted">No lessons yet. They come from edits to drafts.</p>');
    expect(empty).not.toMatch(/lang="fr"|>fr</);
    // With only documents to show, there is no "On this page" line.
    expect(empty).not.toContain('<nav');
  });

  it('sets lang only on text that is clearly one script', async () => {
    const { contentLang } = await import('../src/web');
    expect(contentLang('הצלמניה | The PhotoHouse')).toBe('');
    expect(contentLang('גלריה ברחוב')).toBe('he');
    expect(contentLang('Hard rules (yes or no)')).toBe('en');
    expect(contentLang('אנחנו כותבים על הצילום, עם מילה אחת: PhotoHouse')).toBe('');
    expect(contentLang('2026')).toBe('');

    await testEnv.DB.prepare(`UPDATE businesses SET name = 'הצלמניה | The PhotoHouse' WHERE id = 'web-gallery'`).run();
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const page = await (await get('/app/b/web-gallery', { headers: { Cookie: cookie } })).text();
    expect(page).toContain('<h1 dir="auto">הצלמניה | The PhotoHouse</h1>');
    const list = await (await get('/app', { headers: { Cookie: cookie } })).text();
    expect(list).toContain('<h2 dir="auto"><a href="/app/b/web-gallery">הצלמניה | The PhotoHouse</a></h2>');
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
    expect(otherHtml).toContain("We couldn&#39;t find that page, or you don&#39;t have access to it.");
    expect(otherHtml).toContain('<a href="/app">Go to your brands</a>');
  });

  it('turns away a Google account with no membership', async () => {
    const { callback } = await webSignIn({ sub: 'w-stranger', email: 'web-stranger@example.com' });
    expect(callback.status).toBe(403);
    expect(callback.headers.getSetCookie().join(';')).not.toContain('__Host-brand-web-session=');
    const html = await callback.text();
    expect(html).toContain("Ask the brand's owner to invite this email address in Textura.");
    expect(html).toContain('<strong dir="ltr">web-stranger@example.com</strong>');
    expect(html).toContain('<a href="/app/sign-in">Sign in with another account</a>');
  });

  it('escapes every value from the database', async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare(`UPDATE businesses SET name = '<script>alert(1)</script>' WHERE id = 'web-gallery'`),
      testEnv.DB.prepare(
        `INSERT INTO brand_docs (business_id, kind, slug, title, body, source) VALUES
         ('web-gallery', 'story', 's"><img src=x>', '<b>bold</b>', '<iframe src="https://example.com"></iframe> & more. Next.', '"quoted" <src>. Careful <b>now</b>.')`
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
    // The provenance and the visible caveat line are escaped too; the slug is not shown at all.
    expect(html).toContain('Source: <span dir="auto" lang="en">&#34;quoted&#34; &#60;src&#62;.</span>');
    expect(html).toContain('<p class="caveat" dir="auto" lang="en">Careful &#60;b&#62;now&#60;/b&#62;.</p>');
    expect(html).toContain('<summary dir="auto"><h4 lang="en">&#60;b&#62;bold&#60;/b&#62;</h4></summary>');
    expect(html).not.toContain('img src=x');
  });

  it('renders the markdown of brand documents', async () => {
    await testEnv.DB.prepare(
      `INSERT INTO brand_docs (business_id, kind, slug, title, body) VALUES
       ('web-gallery', 'method_note', 'md-check', 'Rules', '## Hard rules\n\n1. **No** posture?\n2. One idea?\n\n<b>raw</b>')`
    ).run();
    const { cookie } = await webSignIn({ sub: 'w-manager', email: 'web-manager@example.com' });
    const html = await (await get('/app/b/web-gallery', { headers: { Cookie: cookie } })).text();
    expect(html).toContain('<h5 dir="auto">Hard rules</h5>');
    expect(html).toContain('<ol dir="auto"><li dir="auto"><strong>No</strong> posture?</li><li dir="auto">One idea?</li></ol>');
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
    const page = await out.text();
    expect(page).toContain("<p>You&#39;re signed out.</p>");
    expect(page).toContain('<a href="/app/sign-in">Sign in</a>');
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
