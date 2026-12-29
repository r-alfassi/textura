import { renderMarkdown } from './markdown';
import { memberships, signIn, webBrand, type FeedbackRow, type Membership, type WebDoc, type WebLesson } from './db';
import { DOC_KINDS, type Env } from './env';
import { googleAuthorizeUrl, googleUser, newVerifier } from './google';
import { escape } from './pages';

/**
 * A read-only web view of the brands a person is a member of.
 *
 * Sign-in reuses the Google OAuth client and its one redirect URI (/callback):
 * a web sign-in's state starts with "web.", which never occurs in the MCP flow's
 * state (base64url, no dots), so auth.ts hands those callbacks to webCallback().
 *
 * The web session is separate from MCP tokens: a random token in an HttpOnly,
 * Secure, SameSite=Lax cookie, stored hashed in OAUTH_KV with an expiry.
 * Every route here is GET; nothing writes to the database except the existing
 * signIn() step that every Google sign-in runs (user row, invites to memberships).
 */

export const PREFIX = '/app';
const WEB_STATE_PREFIX = 'web.';
const SESSION_COOKIE = '__Host-brand-web-session';
const SIGNIN_COOKIE = '__Host-brand-web-signin';
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const SIGNIN_TTL_SECONDS = 10 * 60;

interface WebSession {
  userId: string;
  email: string;
  expires: number;
}

interface PendingSignIn {
  verifier: string;
  next: string;
}

export const isWebPath = (path: string) => path === PREFIX || path.startsWith(`${PREFIX}/`);
export const isWebState = (state: string | null) => !!state && state.startsWith(WEB_STATE_PREFIX);

// ---------- small helpers ----------

function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let s = '';
  for (const b of buf) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('Cookie');
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

const setCookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const clearCookie = (name: string) => `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

const sessionKey = async (token: string) => `web-session:${await sha256Hex(token)}`;
const signInKey = async (state: string) => `web-signin:${await sha256Hex(state)}`;

/** Only our own paths may be a post-sign-in destination. */
function safeNext(value: string | null): string {
  if (value && /^\/app(\/b\/[A-Za-z0-9._~%-]{1,200})?$/.test(value)) return value;
  return PREFIX;
}

/** Headers every response under /app carries. */
function securityHeaders(nonce?: string): Headers {
  return new Headers({
    'Content-Security-Policy': [
      "default-src 'none'",
      nonce ? `style-src 'nonce-${nonce}'` : "style-src 'none'",
      "img-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  });
}

function htmlResponse(render: (nonce: string) => string, status = 200, extra: [string, string][] = []): Response {
  const nonce = randomToken(16);
  const headers = securityHeaders(nonce);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  for (const [k, v] of extra) headers.append(k, v);
  return new Response(render(nonce), { status, headers });
}

function redirect(location: string, extra: [string, string][] = []): Response {
  const headers = securityHeaders();
  headers.set('Location', location);
  for (const [k, v] of extra) headers.append(k, v);
  return new Response(null, { status: 302, headers });
}

// ---------- sessions ----------

async function readSession(request: Request, env: Env): Promise<WebSession | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const session = await env.OAUTH_KV.get<WebSession>(await sessionKey(token), 'json');
  if (!session || session.expires <= Date.now()) return null;
  return session;
}

async function startSession(env: Env, userId: string, email: string): Promise<string> {
  const token = randomToken();
  const session: WebSession = { userId, email, expires: Date.now() + SESSION_TTL_SECONDS * 1000 };
  await env.OAUTH_KV.put(await sessionKey(token), JSON.stringify(session), { expirationTtl: SESSION_TTL_SECONDS });
  return token;
}

// ---------- sign-in, callback, sign-out ----------

async function beginSignIn(request: Request, env: Env): Promise<Response> {
  const next = safeNext(new URL(request.url).searchParams.get('next'));
  const state = WEB_STATE_PREFIX + randomToken();
  const verifier = newVerifier();
  const pending: PendingSignIn = { verifier, next };
  await env.OAUTH_KV.put(await signInKey(state), JSON.stringify(pending), { expirationTtl: SIGNIN_TTL_SECONDS });
  return redirect(await googleAuthorizeUrl(env, state, verifier), [
    ['Set-Cookie', setCookie(SIGNIN_COOKIE, state, SIGNIN_TTL_SECONDS)],
  ]);
}

/** Google's redirect back to /callback for a web sign-in. */
export async function webCallback(request: Request, env: Env): Promise<Response> {
  const clear: [string, string] = ['Set-Cookie', clearCookie(SIGNIN_COOKIE)];
  try {
    const url = new URL(request.url);
    const state = url.searchParams.get('state') ?? '';
    const bound = readCookie(request, SIGNIN_COOKIE);
    // The state must match the cookie set in this browser when the sign-in began (CSRF).
    if (!bound || (await sha256Hex(bound)) !== (await sha256Hex(state))) {
      return htmlResponse((n) => messagePage(n, 'Sign-in not completed', 'This sign-in was not started in this browser.', true), 400, [clear]);
    }
    const key = await signInKey(state);
    const pending = await env.OAUTH_KV.get<PendingSignIn>(key, 'json');
    if (!pending) {
      return htmlResponse((n) => messagePage(n, 'Sign-in not completed', 'This sign-in expired or was already used.', true), 400, [clear]);
    }
    await env.OAUTH_KV.delete(key);

    const code = url.searchParams.get('code');
    if (url.searchParams.get('error') || !code) {
      return htmlResponse((n) => messagePage(n, 'Sign-in cancelled', 'Google sign-in was cancelled.', true), 400, [clear]);
    }
    const user = await googleUser(env, code, pending.verifier);
    const mine = await signIn(env.DB, user);
    if (mine.length === 0) {
      return htmlResponse(
        (n) =>
          shell(
            n,
            'No access',
            `<h1>This Google account has no access</h1>
<p>You signed in as <strong dir="ltr">${escape(user.email)}</strong>. A business owner needs to invite this address first.</p>
<p><a href="${PREFIX}/sign-in">Sign in with another account</a></p>`
          ),
        403,
        [clear]
      );
    }
    const token = await startSession(env, user.sub, user.email);
    return redirect(safeNext(pending.next), [clear, ['Set-Cookie', setCookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS)]]);
  } catch (error) {
    console.error('web sign-in error', error);
    return htmlResponse((n) => messagePage(n, 'Something went wrong', 'Sign-in did not complete.', true), 500, [clear]);
  }
}

async function signOut(request: Request, env: Env): Promise<Response> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await env.OAUTH_KV.delete(await sessionKey(token));
  return htmlResponse((n) => messagePage(n, 'Signed out', 'You are signed out.', true), 200, [
    ['Set-Cookie', clearCookie(SESSION_COOKIE)],
  ]);
}

// ---------- router ----------

/** Every request under /app. Only GET is served. */
export async function webHandler(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET') {
    const headers = securityHeaders();
    headers.set('Allow', 'GET');
    headers.set('Content-Type', 'text/plain; charset=utf-8');
    return new Response('Method not allowed', { status: 405, headers });
  }
  try {
    const url = new URL(request.url);
    const path = url.pathname.length > PREFIX.length ? url.pathname.replace(/\/+$/, '') : url.pathname;

    if (path === `${PREFIX}/sign-in`) return await beginSignIn(request, env);
    if (path === `${PREFIX}/sign-out`) return await signOut(request, env);

    const session = await readSession(request, env);
    if (!session) return redirect(`${PREFIX}/sign-in?next=${encodeURIComponent(safeNext(path))}`);

    // Membership is read fresh on every request, so a removed member loses access at once.
    const mine = await memberships(env.DB, session.userId);

    if (path === PREFIX) return htmlResponse((n) => brandListPage(n, session.email, mine));

    const brandMatch = path.match(/^\/app\/b\/([^/]+)$/);
    if (brandMatch) {
      let id: string;
      try {
        id = decodeURIComponent(brandMatch[1]);
      } catch {
        return notFound(session.email);
      }
      const membership = mine.find((m) => m.id === id);
      // Not a member and no such brand look the same: 404, with no hint the brand exists.
      if (!membership) return notFound(session.email);
      const data = await webBrand(env.DB, membership.id);
      if (!data.business) return notFound(session.email);
      return htmlResponse((n) => brandPage(n, session.email, membership, data));
    }

    // Route-ready spot for scoring: a later /app/b/<id>/scores page goes here,
    // behind the same membership check as the brand page. No data model yet.

    return notFound(session.email);
  } catch (error) {
    console.error('web view error', error);
    return htmlResponse((n) => messagePage(n, 'Something went wrong', 'This page could not be loaded.'), 500);
  }
}

const notFound = (email: string) =>
  htmlResponse(
    (n) => shell(n, 'Not found', `<h1>Not found</h1><p>There is nothing here.</p><p><a href="${PREFIX}">Back to your brands</a></p>`, email),
    404
  );

// ---------- HTML ----------

const CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans Hebrew", sans-serif; margin: 0; line-height: 1.6; color: #1d1d1f; background: #fafafa; }
  header { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: baseline; justify-content: space-between; padding: .75rem 1.25rem; background: #fff; border-bottom: 1px solid #e5e5ea; }
  header .home { font-weight: 600; color: inherit; text-decoration: none; }
  main { max-width: 46rem; margin: 0 auto; padding: 1.25rem; }
  h1 { font-size: 1.5rem; margin: .5rem 0 1rem; }
  h2 { font-size: 1.2rem; margin: 2rem 0 .75rem; padding-bottom: .25rem; border-bottom: 1px solid #e5e5ea; }
  h3 { font-size: 1.05rem; margin: 1.5rem 0 .5rem; }
  a { color: #0060df; }
  .muted { color: #6e6e73; font-size: .9rem; }
  .card { background: #fff; border: 1px solid #e5e5ea; border-radius: .6rem; padding: .75rem 1rem; margin: .6rem 0; }
  .card summary { cursor: pointer; font-weight: 600; }
  .meta { color: #6e6e73; font-size: .85rem; margin: .25rem 0 0; }
  .meta span + span::before { content: " · "; }
  .text { overflow-wrap: anywhere; }
  .text p, .text li { margin: .4rem 0; }
  .text p.plain { white-space: pre-wrap; }
  .text h3, .text h4, .text h5, .text h6 { margin: 1.1rem 0 .4rem; line-height: 1.3; }
  .text h3 { font-size: 1.1rem; } .text h4 { font-size: 1rem; } .text h5, .text h6 { font-size: .95rem; }
  .text ul, .text ol { padding-inline-start: 1.4rem; margin: .4rem 0; }
  .text blockquote { white-space: normal; margin: .5rem 0; }
  .text hr { border: 0; border-top: 1px solid #e5e5ea; margin: 1rem 0; }
  .text pre { background: #f2f2f7; padding: .6rem .8rem; border-radius: .4rem; overflow-x: auto; }
  .text .table { overflow-x: auto; }
  .text table { border-collapse: collapse; margin: .5rem 0; font-size: .92rem; }
  .text th, .text td { border: 1px solid #e5e5ea; padding: .3rem .5rem; text-align: start; vertical-align: top; }
  .text th { background: #f2f2f7; }
  blockquote { margin: 0; padding-inline-start: .75rem; border-inline-start: 3px solid #c7c7cc; white-space: pre-wrap; overflow-wrap: anywhere; }
  ul.brands { list-style: none; padding: 0; }
  ul.brands a { font-weight: 600; }
  nav.toc { display: flex; flex-wrap: wrap; gap: .25rem 1rem; font-size: .95rem; }
  .placeholder { border: 1px dashed #c7c7cc; border-radius: .6rem; padding: .75rem 1rem; color: #6e6e73; }
  code { font-size: .85em; }
`;

function shell(nonce: string, title: string, body: string, email?: string): string {
  const who = email
    ? `<span class="muted">Signed in as <span dir="ltr">${escape(email)}</span> · <a href="${PREFIX}/sign-out">Sign out</a></span>`
    : '';
  return `<!doctype html>
<html lang="en" dir="ltr">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escape(title)} · Brand server</title>
<style nonce="${nonce}">${CSS}</style>
<body>
<header><a class="home" href="${PREFIX}">Brand server</a>${who}</header>
<main>
${body}
</main>
</body>
</html>`;
}

function messagePage(nonce: string, title: string, message: string, offerSignIn = false): string {
  const link = offerSignIn ? `<p><a href="${PREFIX}/sign-in">Sign in with Google</a></p>` : '';
  return shell(nonce, title, `<h1>${escape(title)}</h1><p>${escape(message)}</p>${link}`);
}

const brandHref = (id: string) => `${PREFIX}/b/${escape(encodeURIComponent(id))}`;
const day = (timestamp: string | null | undefined) => escape((timestamp ?? '').slice(0, 10));

/** Plain text as paragraphs, each with its own direction, so Hebrew reads right to left. */
function paragraphs(text: string): string {
  const parts = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return parts.map((p) => `<p dir="auto" class="plain">${escape(p)}</p>`).join('\n');
}

function brandListPage(nonce: string, email: string, mine: Membership[]): string {
  const list = mine.length
    ? `<ul class="brands">${mine
        .map(
          (b) =>
            `<li class="card"><a href="${brandHref(b.id)}" dir="auto">${escape(b.name)}</a>
<p class="meta"><span><code dir="ltr">${escape(b.id)}</code></span><span>Your role: ${escape(b.role)}</span></p></li>`
        )
        .join('\n')}</ul>`
    : '<p>This account is not a member of any brand yet.</p>';
  return shell(nonce, 'Your brands', `<h1>Your brands</h1>\n${list}`, email);
}

const KIND_LABELS: Record<string, string> = {
  voice: 'Voice',
  audience: 'Audience',
  story: 'Story',
  example: 'Examples',
  format_note: 'Format notes',
  method_note: 'Method notes',
};

const kindLabel = (kind: string) => {
  if (KIND_LABELS[kind]) return KIND_LABELS[kind];
  const words = kind.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The known kinds in a fixed order, then any other kind present, alphabetically. */
export function groupDocs(docs: WebDoc[]): [string, WebDoc[]][] {
  const known = DOC_KINDS as readonly string[];
  const others = [...new Set(docs.map((d) => d.kind))].filter((k) => !known.includes(k)).sort();
  return [...known, ...others].map((kind) => [kind, docs.filter((d) => d.kind === kind)]);
}

function docCard(d: WebDoc): string {
  const source = d.source ? `<span>Source: <span dir="auto">${escape(d.source)}</span></span>` : '';
  return `<details class="card">
<summary dir="auto">${escape(d.title)}</summary>
<p class="meta"><span>Slug: <code dir="ltr">${escape(d.slug)}</code></span>${source}<span>Versions: ${escape(String(d.version))}</span><span>Updated ${day(d.updated_at)}</span></p>
<div class="text">${renderMarkdown(d.body)}</div>
</details>`;
}

function feedbackCard(f: FeedbackRow): string {
  const status = f.status === 'replaced' && f.replaced_by ? `Replaced by #${escape(String(f.replaced_by))}` : escape(f.status);
  return `<div class="card">
<blockquote dir="auto">${escape(f.quote)}</blockquote>
<p class="meta"><span>#${escape(String(f.id))}</span><span>${day(f.created_at)}</span><span>${escape(f.kind)}</span><span>${status}</span><span>Applies to: ${escape(f.applies_to)}</span><span>About: <span dir="auto">${escape(f.about)}</span></span></p>
</div>`;
}

function lessonCard(l: WebLesson): string {
  return `<div class="card">
<p dir="auto"><strong>${escape(l.lesson)}</strong></p>
<p class="meta"><span>#${escape(String(l.id))}</span><span>${escape(l.status)}</span><span>Seen ${escape(String(l.times_seen))} times</span><span>Draft: <span dir="auto">${escape(l.draft_ref)}</span></span><span>Updated ${day(l.updated_at)}</span></p>
<details><summary>Before and after</summary>
<div class="text"><p class="muted">Before</p>${paragraphs(l.before_text)}<p class="muted">After</p>${paragraphs(l.after_text)}</div>
</details>
</div>`;
}

/** Placeholder for the scoring feature. Replace the body once scores have a data model. */
export function scoresSection(): string {
  return `<section id="scores">
<h2>Scores</h2>
<div class="placeholder"><p>Scores are not available yet.</p></div>
</section>`;
}

function brandPage(
  nonce: string,
  email: string,
  membership: Membership,
  data: Awaited<ReturnType<typeof webBrand>>
): string {
  const b = data.business!;
  const groups = groupDocs(data.docs)
    .map(([kind, docs]) => {
      const items = docs.length ? docs.map(docCard).join('\n') : '<p class="muted">None yet.</p>';
      return `<section class="kind" data-kind="${escape(kind)}">
<h3>${escape(kindLabel(kind))} <span class="muted">(${docs.length})</span></h3>
${items}
</section>`;
    })
    .join('\n');
  const feedback = data.feedback.length ? data.feedback.map(feedbackCard).join('\n') : '<p class="muted">None yet.</p>';
  const lessons = data.lessons.length ? data.lessons.map(lessonCard).join('\n') : '<p class="muted">None yet.</p>';
  const instagram = b.instagram ? `<span>Instagram: <span dir="ltr">${escape(b.instagram)}</span></span>` : '';

  return shell(
    nonce,
    b.name,
    `<p><a href="${PREFIX}">All brands</a></p>
<h1 dir="auto">${escape(b.name)}</h1>
<p class="meta"><span>Id: <code dir="ltr">${escape(b.id)}</code></span>${instagram}<span>Language: ${escape(b.language)}</span><span>Your role: ${escape(membership.role)}</span></p>
<nav class="toc"><a href="#docs">Brand documents</a><a href="#feedback">Feedback</a><a href="#lessons">Lessons</a><a href="#scores">Scores</a></nav>
<section id="docs">
<h2>Brand documents</h2>
${groups}
</section>
<section id="feedback">
<h2>Feedback <span class="muted">(${data.feedback.length})</span></h2>
${feedback}
</section>
<section id="lessons">
<h2>Lessons from edits <span class="muted">(${data.lessons.length})</span></h2>
${lessons}
</section>
${scoresSection()}`,
    email
  );
}
