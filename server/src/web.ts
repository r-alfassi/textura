import { previewText, renderMarkdown, stripLeadingRepeats } from './markdown';
import { docCounts, memberships, signIn, webBrand, type FeedbackRow, type Membership, type WebDoc, type WebLesson } from './db';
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
      return htmlResponse((n) => messagePage(n, "Sign-in didn't finish", SIGN_IN_LOST, SIGN_IN), 400, [clear]);
    }
    const key = await signInKey(state);
    const pending = await env.OAUTH_KV.get<PendingSignIn>(key, 'json');
    if (!pending) {
      return htmlResponse((n) => messagePage(n, "Sign-in didn't finish", SIGN_IN_LOST, SIGN_IN), 400, [clear]);
    }
    await env.OAUTH_KV.delete(key);

    const code = url.searchParams.get('code');
    if (url.searchParams.get('error') || !code) {
      return htmlResponse(
        (n) => messagePage(n, 'Sign-in cancelled', 'Google sign-in was cancelled, so you are not signed in.', { href: `${PREFIX}/sign-in`, label: 'Try again' }),
        400,
        [clear]
      );
    }
    const user = await googleUser(env, code, pending.verifier);
    const mine = await signIn(env.DB, user);
    if (mine.length === 0) {
      return htmlResponse((n) => noAccessPage(n, user.email), 403, [clear]);
    }
    const token = await startSession(env, user.sub, user.email);
    return redirect(safeNext(pending.next), [clear, ['Set-Cookie', setCookie(SESSION_COOKIE, token, SESSION_TTL_SECONDS)]]);
  } catch (error) {
    console.error('web sign-in error', error);
    return htmlResponse(
      (n) => messagePage(n, 'Something went wrong', "Sign-in didn't finish on our side. Please try again in a minute.", SIGN_IN),
      500,
      [clear]
    );
  }
}

async function signOut(request: Request, env: Env): Promise<Response> {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await env.OAUTH_KV.delete(await sessionKey(token));
  return htmlResponse((n) => messagePage(n, 'Signed out', "You're signed out.", SIGN_IN), 200, [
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

    if (path === PREFIX) {
      const counts = await docCounts(env.DB, session.userId);
      return htmlResponse((n) => brandListPage(n, session.email, mine, counts));
    }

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
    // TODO: the scores view (see scoresSection below).

    return notFound(session.email);
  } catch (error) {
    console.error('web view error', error);
    return htmlResponse(
      (n) => messagePage(n, 'Something went wrong', "This page didn't load. Please try again in a minute.", YOUR_BRANDS),
      500
    );
  }
}

const notFound = (email: string) =>
  htmlResponse(
    (n) => messagePage(n, 'Page not found', "We couldn't find that page, or you don't have access to it.", YOUR_BRANDS, email),
    404
  );

const SIGN_IN_LOST = 'Your sign-in timed out or opened in another browser.';

// ---------- HTML ----------

// TODO: offer a Hebrew interface (lang="he" dir="rtl" on the shell, translated
// labels) that can follow the brand's language. Brand content already carries
// its own lang and dir; only the interface's own words are English for now.

const CSS = `
  :root {
    color-scheme: light dark;
    --bg: #F7F5F0; --card: #fff; --ink: #1F1B16; --muted: #6B645A; --line: #DDD7CC;
    --accent: #9A3B26; --soft: #EFEBE3; --shadow: 0 1px 2px rgba(31, 27, 22, .06), 0 2px 8px rgba(31, 27, 22, .04);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #1A1714; --card: #221E1A; --ink: #ECE6DC; --muted: #A39B8F; --line: #3A342D;
      --accent: #E8A58F; --soft: #2B2621; --shadow: none;
    }
  }
  * { box-sizing: border-box; }
  html { scroll-padding-block-start: 3.5rem; }
  body { font-family: "Segoe UI", system-ui, -apple-system, "Noto Sans Hebrew", "Arial Hebrew", Arial, sans-serif; margin: 0; font-size: 1rem; line-height: 1.6; color: var(--ink); background: var(--bg); }
  a { color: var(--accent); text-underline-offset: .15em; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: .2rem; }
  .skip { position: absolute; inset-inline-start: .75rem; inset-block-start: -3rem; background: var(--card); color: var(--accent); padding: .5rem .75rem; border-radius: .4rem; z-index: 10; }
  .skip:focus { inset-block-start: .75rem; }
  header.top { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: baseline; justify-content: space-between; padding: .75rem 1.25rem; background: var(--card); border-block-end: 1px solid var(--line); }
  .wordmark { font-weight: 700; font-size: 1.125rem; letter-spacing: .02em; color: var(--accent); text-decoration: none; }
  main { max-width: 48rem; margin: 0 auto; padding: 1.25rem 1.25rem 3rem; }
  h1 { font-size: 2rem; line-height: 1.2; margin: .5rem 0 .75rem; }
  h2 { font-size: 1.375rem; line-height: 1.3; margin: 2.5rem 0 .75rem; padding-block-end: .35rem; border-block-end: 1px solid var(--line); }
  h3 { font-size: 1.125rem; line-height: 1.35; margin: 1.75rem 0 .25rem; }
  .muted { color: var(--muted); font-size: .9rem; }
  .intro { color: var(--muted); margin: 0 0 .75rem; }
  .back { margin: 0; font-size: .9rem; }
  .chips { display: flex; flex-wrap: wrap; gap: .4rem; margin: 0 0 1rem; padding: 0; list-style: none; }
  .chip { display: inline-block; padding: .1rem .65rem; border: 1px solid var(--line); border-radius: 999px; background: var(--soft); font-size: .85rem; color: var(--ink); }
  .strip { background: var(--card); border: 1px solid var(--line); border-radius: .6rem; padding: .75rem 1rem; margin: 0 0 1rem; box-shadow: var(--shadow); }
  .strip ul { display: flex; flex-wrap: wrap; gap: .25rem 1.25rem; list-style: none; margin: 0; padding: 0; }
  .strip .n { font-weight: 700; color: var(--accent); margin-inline-start: .3rem; }
  .strip p { margin: .4rem 0 0; }
  nav.toc { position: sticky; inset-block-start: 0; z-index: 5; background: var(--bg); border-block-end: 1px solid var(--line); margin: 0 -1.25rem; padding: .5rem 1.25rem; overflow-x: auto; }
  nav.toc ul { display: flex; gap: 1.25rem; list-style: none; margin: 0; padding: 0; white-space: nowrap; font-size: .95rem; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: .6rem; padding: .85rem 1rem; margin: .6rem 0; box-shadow: var(--shadow); }
  .card > summary { display: grid; grid-template-columns: 1rem 1fr auto; column-gap: .6rem; align-items: baseline; cursor: pointer; list-style: none; }
  .card > summary::-webkit-details-marker, .prov > summary::-webkit-details-marker, .pair > summary::-webkit-details-marker { display: none; }
  .card > summary::before, .prov > summary::before, .pair > summary::before { content: ""; display: inline-block; width: .45rem; height: .45rem; border-inline-end: 2px solid var(--muted); border-block-end: 2px solid var(--muted); transform: rotate(-45deg); }
  .card[open] > summary::before, .prov[open] > summary::before, .pair[open] > summary::before { transform: rotate(45deg); }
  @media (prefers-reduced-motion: no-preference) { summary::before { transition: transform .15s ease; } }
  .card > summary h4 { grid-column: 2; margin: 0; font-size: 1.0625rem; line-height: 1.4; }
  .card > summary .updated { grid-column: 3; color: var(--muted); font-size: .85rem; white-space: nowrap; }
  .card > summary .preview { grid-column: 2 / 4; color: var(--muted); font-size: .95rem; margin-block-start: .15rem; }
  .card > summary::before, .prov > summary::before, .pair > summary::before { align-self: center; }
  @media (max-width: 32rem) {
    .card > summary .updated { grid-column: 2 / 4; grid-row: 2; }
    .card > summary .preview { grid-row: 3; }
  }
  .card[open] > summary { border-block-end: 1px solid var(--line); padding-block-end: .75rem; margin-block-end: .75rem; }
  .card[open] > summary .preview { display: none; }
  .prov, .pair { margin-block-start: 1rem; font-size: .9rem; color: var(--muted); }
  .prov > summary, .pair > summary { cursor: pointer; list-style: none; display: inline-flex; gap: .5rem; align-items: baseline; }
  .prov p { margin: .4rem 0 0; overflow-wrap: anywhere; }
  .meta { color: var(--muted); font-size: .875rem; margin: .5rem 0 0; }
  .meta span + span::before { content: " · "; }
  .text { max-width: 68ch; line-height: 1.7; overflow-wrap: anywhere; }
  .text p, .text li { margin: .45rem 0; }
  .text p.plain { white-space: pre-wrap; }
  .text h5, .text h6 { margin: 1.25rem 0 .35rem; line-height: 1.35; }
  .text h5 { font-size: 1rem; }
  .text h6 { font-size: .9375rem; color: var(--muted); }
  .text ul, .text ol { padding-inline-start: 1.4rem; margin: .45rem 0; }
  .text hr { border: 0; border-block-start: 1px solid var(--line); margin: 1.25rem 0; }
  .text pre { background: var(--soft); padding: .6rem .8rem; border-radius: .4rem; overflow-x: auto; line-height: 1.5; }
  .text .table { overflow-x: auto; }
  .text table { border-collapse: collapse; margin: .75rem 0; font-size: .92rem; line-height: 1.5; }
  .text th, .text td { border-block-end: 1px solid var(--line); padding: .4rem .75rem .4rem 0; text-align: start; vertical-align: top; }
  .text th { font-weight: 600; color: var(--muted); }
  blockquote { margin: .6rem 0; padding: .4rem .9rem; border-inline-start: 3px solid var(--accent); background: var(--soft); border-start-end-radius: .4rem; border-end-end-radius: .4rem; overflow-wrap: anywhere; }
  blockquote.note { white-space: pre-wrap; font-size: 1.0625rem; }
  .text blockquote p { margin: .3rem 0; }
  .lesson { margin: 0; font-weight: 600; }
  .label { color: var(--muted); font-size: .85rem; margin: .75rem 0 .1rem; }
  ul.brands { list-style: none; padding: 0; }
  ul.brands h2 { border: 0; margin: 0 0 .4rem; padding: 0; font-size: 1.25rem; }
  ul.brands h2 a { text-decoration: none; }
  ul.brands .chips { margin: 0; align-items: center; }
  .placeholder { border: 1px dashed var(--line); border-radius: .6rem; padding: .75rem 1rem; color: var(--muted); }
  code { font-size: .875em; }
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
<meta name="color-scheme" content="light dark">
<title>${escape(title)} · Textura</title>
<style nonce="${nonce}">${CSS}</style>
<body>
<a class="skip" href="#main">Skip to main content</a>
<header class="top"><a class="wordmark" href="${PREFIX}">Textura</a>${who}</header>
<main id="main">
${body}
</main>
</body>
</html>`;
}

interface NextStep {
  href: string;
  label: string;
}

const SIGN_IN: NextStep = { href: `${PREFIX}/sign-in`, label: 'Sign in' };
const YOUR_BRANDS: NextStep = { href: PREFIX, label: 'Go to your brands' };

function messagePage(nonce: string, title: string, message: string, next?: NextStep, email?: string): string {
  const link = next ? `<p><a href="${escape(next.href)}">${escape(next.label)}</a></p>` : '';
  return shell(nonce, title, `<h1>${escape(title)}</h1>\n<p>${escape(message)}</p>\n${link}`, email);
}

function noAccessPage(nonce: string, email: string): string {
  return shell(
    nonce,
    'No access yet',
    `<h1>This Google account has no access yet</h1>
<p>You signed in as <strong dir="ltr">${escape(email)}</strong>.</p>
<p>Ask the brand's owner to invite this email address in Textura. Then sign in again.</p>
<p><a href="${PREFIX}/sign-in">Sign in with another account</a></p>`
  );
}

const brandHref = (id: string) => `${PREFIX}/b/${escape(encodeURIComponent(id))}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A stored timestamp as "29 Dec 2026". Anything that is not a date shows as nothing. */
export function formatDay(timestamp: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(timestamp ?? '');
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** Plain text as paragraphs, each with its own direction, so Hebrew reads right to left. */
function paragraphs(text: string): string {
  const parts = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  return parts.map((p) => `<p dir="auto" class="plain">${escape(p)}</p>`).join('\n');
}

const LANGUAGE_NAMES: Record<string, string> = { he: 'Hebrew', en: 'English' };
const ROLE_NAMES: Record<string, string> = { owner: 'Owner', editor: 'Editor' };

/**
 * The language of a piece of brand content, for its lang attribute: the script
 * most of its letters are in (Hebrew or Latin), else the brand's own language.
 * A Hebrew brand often keeps English documents, and a screen reader should
 * read each in its own language. Returns '' when neither is known.
 */
export function contentLang(text: string, brandLanguage: string): string {
  const hebrew = (text.match(/[\u05D0-\u05EA]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  if (hebrew > latin) return 'he';
  if (latin > hebrew) return 'en';
  return LANGUAGE_NAMES[brandLanguage] ? brandLanguage : '';
}

const langAttr = (text: string, brandLanguage: string) => {
  const lang = contentLang(text, brandLanguage);
  return lang ? ` lang="${lang}"` : '';
};

const roleChip = (role: string) => (ROLE_NAMES[role] ? `<li class="chip">${ROLE_NAMES[role]}</li>` : '');

export function brandListPage(nonce: string, email: string, mine: Membership[], docCounts: Record<string, number> = {}): string {
  const count = (id: string) => {
    const n = docCounts[id] ?? 0;
    return n === 0 ? 'No documents yet' : n === 1 ? '1 document' : `${n} documents`;
  };
  const list = mine.length
    ? `<ul class="brands">${mine
        .map(
          (b) =>
            `<li class="card"><h2 dir="auto"${langAttr(b.name, '')}><a href="${brandHref(b.id)}">${escape(b.name)}</a></h2>
<ul class="chips">${roleChip(b.role)}<li class="muted">${count(b.id)}</li></ul></li>`
        )
        .join('\n')}</ul>`
    : `<p>This account isn't on any brand yet. Ask the brand's owner to invite this email address in Textura.</p>`;
  return shell(nonce, 'Your brands', `<h1>Your brands</h1>\n${list}`, email);
}

const KIND_LABELS: Record<string, string> = {
  voice: 'Voice',
  audience: 'Readers',
  story: 'Story',
  example: 'Examples',
  format_note: 'Channel formats',
  method_note: 'Writing rules',
};

/** One plain line under each kind's heading: what it is and how Textura uses it. */
const KIND_INTROS: Record<string, string> = {
  voice: 'How you sound. Textura follows this in every draft.',
  audience: 'Who you write for. Textura picks one per piece.',
  story: "Your own words about who you are. Textura draws on them and doesn't quote them.",
  example: 'Your best pieces. They show Textura how you write, not lines to copy.',
  method_note: 'Checks Textura runs on every draft before it reaches you.',
  format_note: 'How a piece is shaped for each channel.',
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

const kindId = (kind: string) => `kind-${escape(kind)}`;

function docCard(d: WebDoc, brandLanguage: string, open: boolean): string {
  const { body, source: sourceInBody } = stripLeadingRepeats(d.body, d.title);
  const source = d.source || sourceInBody;
  const preview = previewText(body);
  const updated = formatDay(d.updated_at);
  const provLines = [
    source ? `<p>Source: <span dir="auto"${langAttr(source, brandLanguage)}>${escape(source)}</span></p>` : '',
    d.version > 1 ? `<p>Version ${escape(String(d.version))}</p>` : '',
  ].join('');
  const prov = provLines ? `\n<details class="prov"><summary>Where this came from</summary>${provLines}</details>` : '';
  return `<details class="card"${open ? ' open' : ''}>
<summary><h4 dir="auto"${langAttr(d.title, brandLanguage)}>${escape(d.title)}</h4>${updated ? `<span class="updated">Updated ${updated}</span>` : ''}${
    preview ? `<span class="preview" dir="auto"${langAttr(preview, brandLanguage)}>${escape(preview)}</span>` : ''
  }</summary>
<div class="text"${langAttr(body, brandLanguage)}>${renderMarkdown(body)}</div>${prov}
</details>`;
}

const appliesToLabel = (value: string) => {
  const list = value.split(',').map((s) => s.trim()).filter(Boolean);
  if (list.length === 0 || list.includes('all')) return 'For all writing';
  return `For ${list.join(', ')}`;
};

function feedbackCard(f: FeedbackRow, brandLanguage: string): string {
  const status = f.status === 'active' ? '' : f.status === 'replaced' ? 'Replaced by a newer note' : 'No longer used';
  const noted = formatDay(f.created_at);
  return `<div class="card">
<blockquote class="note" dir="auto"${langAttr(f.quote, brandLanguage)}>${escape(f.quote)}</blockquote>
<p class="meta">${noted ? `<span>Noted ${noted}</span>` : ''}<span>${escape(appliesToLabel(f.applies_to))}</span>${
    status ? `<span>${status}</span>` : ''
  }</p>
<p class="meta">About: <span dir="auto"${langAttr(f.about, brandLanguage)}>${escape(f.about)}</span></p>
</div>`;
}

const LESSON_STATUS: Record<string, string> = { hypothesis: 'Not confirmed yet', rejected: 'No longer used' };

function lessonCard(l: WebLesson, brandLanguage: string): string {
  const status = l.status === 'confirmed' ? '' : LESSON_STATUS[l.status] ?? 'No longer used';
  const seen = l.times_seen === 1 ? 'Seen in 1 draft' : `Seen in ${escape(String(l.times_seen))} drafts`;
  const updated = formatDay(l.updated_at);
  return `<div class="card">
<p class="lesson" dir="auto"${langAttr(l.lesson, brandLanguage)}>${escape(l.lesson)}</p>
<p class="meta"><span>${seen}</span>${updated ? `<span>Last ${updated}</span>` : ''}${status ? `<span>${status}</span>` : ''}</p>
<p class="meta">Draft: <span dir="auto"${langAttr(l.draft_ref, brandLanguage)}>${escape(l.draft_ref)}</span></p>
<details class="pair"><summary>Before and after</summary>
<p class="label">Before</p><div class="text"${langAttr(l.before_text, brandLanguage)}>${paragraphs(l.before_text)}</div>
<p class="label">After</p><div class="text"${langAttr(l.after_text, brandLanguage)}>${paragraphs(l.after_text)}</div>
</details>
</div>`;
}

/**
 * Placeholder for the scoring feature. Not rendered for now: an empty section
 * tells an owner nothing. Bring it back (and its "On this page" link) once
 * scores have a data model.
 * TODO: scores as their own view at /app/b/<id>/scores (drafts, dates, a score
 * per criterion linked to the writing rule it tests), plus a summary line in
 * the brand page's top strip.
 */
export function scoresSection(): string {
  return `<section id="scores">
<h2>Scores</h2>
<div class="placeholder"><p>Scores are not available yet.</p></div>
</section>`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function brandPage(
  nonce: string,
  email: string,
  membership: Membership,
  data: Awaited<ReturnType<typeof webBrand>>
): string {
  const b = data.business!;
  const groups = groupDocs(data.docs);
  const filled = groups.filter(([, docs]) => docs.length > 0);
  const empty = groups.filter(([kind, docs]) => docs.length === 0 && (DOC_KINDS as readonly string[]).includes(kind));
  const emptyNames = empty.map(([kind]) => kindLabel(kind)).join(', ');

  const sections = filled
    .map(([kind, docs]) => {
      const intro = KIND_INTROS[kind] ? `\n<p class="intro">${KIND_INTROS[kind]}</p>` : '';
      const cards = docs.map((d, i) => docCard(d, b.language, kind === 'voice' && i === 0)).join('\n');
      return `<section class="kind" id="${kindId(kind)}" data-kind="${escape(kind)}">
<h3>${escape(kindLabel(kind))}</h3>${intro}
${cards}
</section>`;
    })
    .join('\n');
  const notAdded = empty.length ? `\n<p class="muted not-added">Not added yet: ${escape(emptyNames)}</p>` : '';
  const docsBody = filled.length ? sections : '<p>No documents yet.</p>';

  const feedback = data.feedback.length
    ? data.feedback.map((f) => feedbackCard(f, b.language)).join('\n')
    : '<p class="muted">No notes yet. Tell Textura what to change in a draft and it shows up here.</p>';
  const lessons = data.lessons.length
    ? data.lessons.map((l) => lessonCard(l, b.language)).join('\n')
    : '<p class="muted">Nothing learned yet. When you edit a draft, Textura notes what you changed.</p>';

  const language = LANGUAGE_NAMES[b.language] ? `<li class="chip">Writes in ${LANGUAGE_NAMES[b.language]}</li>` : '';
  const instagram = b.instagram ? `<li class="chip" dir="ltr">Instagram ${escape(b.instagram)}</li>` : '';
  const chips = language + roleChip(membership.role) + instagram;

  const counts = filled
    .map(([kind, docs]) => `<li>${escape(kindLabel(kind))}<span class="n">${docs.length}</span></li>`)
    .join('');
  const strip = `<div class="strip">
${counts ? `<ul>${counts}</ul>` : '<p>No documents yet.</p>'}
<p class="muted">${[
    data.feedback.length ? plural(data.feedback.length, 'note', 'notes') : 'No notes yet',
    data.lessons.length ? plural(data.lessons.length, 'lesson from your edits', 'lessons from your edits') : 'No lessons yet',
    empty.length ? `Nothing yet for ${emptyNames}` : '',
  ]
    .filter(Boolean)
    .map(escape)
    .join(' · ')}</p>
</div>`;

  const navItems = [
    ...filled.map(([kind]) => `<li><a href="#${kindId(kind)}">${escape(kindLabel(kind))}</a></li>`),
    '<li><a href="#feedback">Your notes</a></li>',
    '<li><a href="#lessons">What Textura learned</a></li>',
  ].join('');

  return shell(
    nonce,
    b.name,
    `<p class="back"><a href="${PREFIX}">Your brands</a></p>
<h1 dir="auto"${langAttr(b.name, b.language)}>${escape(b.name)}</h1>
${chips ? `<ul class="chips">${chips}</ul>` : ''}
${strip}
<nav class="toc" aria-label="On this page"><ul>${navItems}</ul></nav>
<section id="docs">
<h2>What Textura knows about you</h2>
${docsBody}${notAdded}
</section>
<section id="feedback">
<h2>Your notes to Textura</h2>
${feedback}
</section>
<section id="lessons">
<h2>What Textura learned from your edits</h2>
${lessons}
</section>`,
    email
  );
}
